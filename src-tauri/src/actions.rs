use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

use crate::{policy, security, win32};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebSearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebSearchResponse {
    pub query: String,
    pub results: Vec<WebSearchResult>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchResult {
    pub launched: bool,
    pub target: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetDiagResult {
    pub command_label: String,
    pub output: String,
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlookEmailSummary {
    pub entry_id: String,
    pub store_id: String,
    pub folder_name: String,
    pub sender_name: String,
    pub sender_email: String,
    pub subject: String,
    pub received_time: String,
    pub unread: bool,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceReviewResult {
    pub target_label: String,
    pub monitor_index: Option<usize>,
    pub window_title: String,
    pub ocr_text: String,
    pub image_base64: Option<String>,
    pub black_frame_detected: bool,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventSummary {
    pub subject: String,
    pub start: String,
    pub end: String,
    pub location: String,
    pub organizer: String,
    pub is_all_day: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalculatorResult {
    pub expression: String,
    pub result: String,
    pub calculator_opened: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedFileExcerpt {
    pub file_name: String,
    pub extension: String,
    pub size_kb: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizeDownloadsResult {
    pub moved_count: usize,
    pub summary_lines: Vec<String>,
}

// =========================================================================
// 1. ZERO-API-KEY PRIVACY-SAFE WEB SEARCH (DuckDuckGo HTML)
// =========================================================================

fn strip_html_tags(input: &str) -> String {
    let re = Regex::new(r"<[^>]+>").unwrap();
    let plain = re.replace_all(input, " ");
    plain
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn extract_real_url(raw_href: &str) -> String {
    if let Some(pos) = raw_href.find("uddg=") {
        let rest = &raw_href[pos + 5..];
        let encoded = rest.split('&').next().unwrap_or(rest);
        let decoded = percent_decode(encoded);
        if decoded.starts_with("http://") || decoded.starts_with("https://") {
            return decoded;
        }
    }
    if raw_href.starts_with("//") {
        format!("https:{}", raw_href)
    } else {
        raw_href.to_string()
    }
}

/// Performs a fast, reliable zero-API-key live web search using DuckDuckGo HTML,
/// automatically falling back to DuckDuckGo Lite and Wikipedia OpenSearch if throttled.
pub async fn web_search(query: &str, max_results: usize) -> Result<WebSearchResponse, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("Enter a search query first.".to_string());
    }
    let limit = max_results.clamp(1, 8);

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    // 1. Primary: DuckDuckGo HTML
    let mut results = Vec::new();
    let html_url = format!("https://html.duckduckgo.com/html/?q={}", percent_encode(q));
    if let Ok(resp) = client
        .get(&html_url)
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(raw_bytes) = resp.bytes().await {
                let capped = if raw_bytes.len() > 2 * 1024 * 1024 {
                    &raw_bytes[..2 * 1024 * 1024]
                } else {
                    &raw_bytes[..]
                };
                let html = String::from_utf8_lossy(capped).to_string();
                if let (Ok(link_re), Ok(snip_re)) = (
                    Regex::new(r#"(?s)<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#),
                    Regex::new(r#"(?s)class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div|span)>"#),
                ) {
                    let snippets: Vec<String> = snip_re
                        .captures_iter(&html)
                        .filter_map(|c| c.get(1).map(|m| strip_html_tags(m.as_str())))
                        .collect();

                    for (idx, cap) in link_re.captures_iter(&html).enumerate() {
                        if results.len() >= limit {
                            break;
                        }
                        let href = cap.get(1).map(|m| m.as_str()).unwrap_or("");
                        let title = strip_html_tags(cap.get(2).map(|m| m.as_str()).unwrap_or(""));
                        let clean_url = extract_real_url(href);
                        if title.is_empty() || !security::is_safe_http_url(&clean_url) {
                            continue;
                        }
                        let snippet = snippets.get(idx).cloned().unwrap_or_default();
                        results.push(WebSearchResult {
                            title,
                            url: clean_url,
                            snippet,
                        });
                    }
                }
            }
        }
    }

    // 2. Fallback: DuckDuckGo Lite (lightweight HTML endpoint, rarely throttled)
    if results.is_empty() {
        let lite_url = format!("https://lite.duckduckgo.com/lite/?q={}", percent_encode(q));
        if let Ok(resp) = client.get(&lite_url).send().await {
            if resp.status().is_success() {
                if let Ok(raw_bytes) = resp.bytes().await {
                    let capped = &raw_bytes[..raw_bytes.len().min(1024 * 1024)];
                    let html = String::from_utf8_lossy(capped).to_string();
                    if let (Ok(link_re), Ok(snip_re)) = (
                        Regex::new(r#"(?s)<a[^>]*class=['"]result-link['"][^>]*href=['"]([^'"]+)['"][^>]*>(.*?)</a>"#),
                        Regex::new(r#"(?s)<td[^>]*class=['"]result-snippet['"][^>]*>(.*?)</td>"#),
                    ) {
                        let snippets: Vec<String> = snip_re
                            .captures_iter(&html)
                            .filter_map(|c| c.get(1).map(|m| strip_html_tags(m.as_str())))
                            .collect();
                        for (idx, cap) in link_re.captures_iter(&html).enumerate() {
                            if results.len() >= limit {
                                break;
                            }
                            let href = cap.get(1).map(|m| m.as_str()).unwrap_or("");
                            let title = strip_html_tags(cap.get(2).map(|m| m.as_str()).unwrap_or(""));
                            let clean_url = extract_real_url(href);
                            if title.is_empty() || !security::is_safe_http_url(&clean_url) {
                                continue;
                            }
                            results.push(WebSearchResult {
                                title,
                                url: clean_url,
                                snippet: snippets.get(idx).cloned().unwrap_or_default(),
                            });
                        }
                    }
                }
            }
        }
    }

    // 3. Fallback: Wikipedia OpenSearch API (fast, reliable factual reference)
    if results.is_empty() {
        let wiki_url = format!(
            "https://en.wikipedia.org/w/api.php?action=opensearch&search={}&limit={}&namespace=0&format=json",
            percent_encode(q),
            limit
        );
        if let Ok(resp) = client.get(&wiki_url).send().await {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let (Some(titles), Some(descs), Some(urls)) = (
                    val.get(1).and_then(|v| v.as_array()),
                    val.get(2).and_then(|v| v.as_array()),
                    val.get(3).and_then(|v| v.as_array()),
                ) {
                    for i in 0..titles.len().min(limit) {
                        let title = titles[i].as_str().unwrap_or("").trim().to_string();
                        let snippet = descs.get(i).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                        let u = urls.get(i).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                        if !title.is_empty() && security::is_safe_http_url(&u) {
                            results.push(WebSearchResult {
                                title,
                                url: u,
                                snippet,
                            });
                        }
                    }
                }
            }
        }
    }

    Ok(WebSearchResponse {
        query: q.to_string(),
        results,
    })
}

fn is_public_internet_url(raw: &str) -> bool {
    if !security::is_safe_http_url(raw) {
        return false;
    }
    let Ok(parsed) = reqwest::Url::parse(raw) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let h = host.to_lowercase();
    if h == "localhost"
        || h.ends_with(".local")
        || h.ends_with(".internal")
        || h == "::1"
        || h == "[::1]"
    {
        return false;
    }
    if let Ok(ip) = h.trim_matches(['[', ']']).parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                !v4.is_private()
                    && !v4.is_loopback()
                    && !v4.is_link_local()
                    && !v4.is_unspecified()
            }
            std::net::IpAddr::V6(v6) => !v6.is_loopback() && !v6.is_unspecified(),
        };
    }
    true
}

/// Safely fetches a concise plain-text excerpt from a public web URL (SSRF-hardened, 256 KB cap).
pub async fn fetch_web_snippet(url: &str) -> Result<String, String> {
    if !is_public_internet_url(url) {
        return Err("Refused non-public or malformed URL.".to_string());
    }
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 4 || !is_public_internet_url(attempt.url().as_str()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let capped = &bytes[..bytes.len().min(256 * 1024)];
    let html = String::from_utf8_lossy(capped).to_string();

    // Strip script & style blocks before stripping HTML tags
    let no_scripts = Regex::new(r"(?is)<(?:script|style|noscript|svg)[^>]*>.*?</(?:script|style|noscript|svg)>")
        .map(|re| re.replace_all(&html, " ").to_string())
        .unwrap_or(html);
    let plain = strip_html_tags(&no_scripts);
    Ok(plain.chars().take(2200).collect())
}

/// Locates Classic Microsoft Outlook (`OUTLOOK.EXE`) on standard Windows Office install paths.
fn find_classic_outlook_exe() -> Option<PathBuf> {
    let candidates = [
        r"C:\Program Files\Microsoft Office\root\Office16\OUTLOOK.EXE",
        r"C:\Program Files (x86)\Microsoft Office\root\Office16\OUTLOOK.EXE",
        r"C:\Program Files\Microsoft Office\Office16\OUTLOOK.EXE",
        r"C:\Program Files (x86)\Microsoft Office\Office16\OUTLOOK.EXE",
        r"C:\Program Files\Microsoft Office\root\Office15\OUTLOOK.EXE",
        r"C:\Program Files (x86)\Microsoft Office\root\Office15\OUTLOOK.EXE",
    ];
    for p in candidates {
        let pb = PathBuf::from(p);
        if pb.exists() {
            return Some(pb);
        }
    }
    None
}

/// Opens the exact email message inside Classic Outlook (`OUTLOOK.EXE`) using local Outlook COM automation
/// (zero cloud auth, zero passwords — matches the notification's sender & subject across all mounted Inbox
/// stores, pops open the message inspector with `.Display()`, and brings Classic Outlook to the front!).
fn open_classic_outlook_message(title: Option<&str>, detail: Option<&str>) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let raw_title = title.unwrap_or("").trim();
        let raw_detail = detail.unwrap_or("").trim();

        // If Classic Outlook isn't running yet, launch OUTLOOK.EXE directly (never New Outlook!)
        if !win32::is_process_window_open("outlook.exe") {
            if let Some(exe) = find_classic_outlook_exe() {
                let _ = launch_via_shell_start(&exe.to_string_lossy());
                std::thread::sleep(Duration::from_millis(900));
            }
        }

        // First check if the message is already popped out in a Classic Outlook window
        let subject_hint = raw_detail
            .split(" — ")
            .next()
            .map(|s| s.trim())
            .filter(|s| s.len() >= 4)
            .unwrap_or(raw_title);
        if !subject_hint.is_empty() && win32::focus_window_by_process("outlook.exe", Some(subject_hint)) {
            return Ok(format!("Switched to Classic Outlook message: {}", subject_hint));
        }

        // Use local Outlook.Application COM via safe env vars (zero shell injection risk!)
        // Handles truncated toast previews ("..."), newline/dash separators, subfolders, and pops the exact message to front!
        let ps_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$title = ($env:ROM_MAIL_TITLE + '').Trim()
$detail = ($env:ROM_MAIL_DETAIL + '').Trim()
# Strip source badge prefix like "OUTLOOK CLASSIC · " or "OUTLOOK · "
if ($title -match '·\s*(.+)$') { $title = $Matches[1].Trim() }
# Normalize ellipsis and split detail cleanly on em-dash, newline, or pipe
$cleanDetail = ($detail -replace '(\.\.\.|…)+$', '').Trim()
$parts = @()
if ($cleanDetail) { $parts = $cleanDetail -split '\s+—\s+|\r?\n|\s+\|\s+' }
$subjHint = if ($parts.Count -ge 1 -and $parts[0].Trim().Length -ge 3) { ($parts[0].Trim() -replace '(\.\.\.|…)+$', '').Trim() } else { '' }
$bodyHint = if ($parts.Count -ge 2 -and $parts[1].Trim().Length -ge 5) { ($parts[1].Trim() -replace '(\.\.\.|…)+$', '').Trim() } else { '' }
$senderHint = ($title -replace '(\.\.\.|…)+$', '').Trim()
# Build meaningful word tokens (>= 3 chars) for resilient fuzzy matching even when toasts truncate subjects
$allText = ($senderHint + ' ' + $subjHint + ' ' + $bodyHint).ToLower()
$tokens = @($allText -split '[^a-z0-9]+' | Where-Object { $_.Length -ge 3 -and $_ -notin @('outlook','classic','new','mail','from','the','and','for','you','with','this','that') } | Select-Object -Unique -First 10)

$ol = $null
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch {}
if (-not $ol) {
  try { $ol = New-Object -ComObject Outlook.Application } catch {}
}
if (-not $ol) { Write-Output 'NO_COM'; exit 0 }

$ns = $ol.GetNamespace('MAPI')
$bestItem = $null
$bestScore = 0

function Score-Items($folder) {
  if (-not $folder) { return }
  $items = $folder.Items
  if (-not $items -or $items.Count -eq 0) { return }
  try { $items.Sort('[ReceivedTime]', $true) } catch {}
  $max = [Math]::Min(60, $items.Count)
  for ($i = 1; $i -le $max; $i++) {
    $it = $items.Item($i)
    if (-not $it) { continue }
    $subj = ($it.Subject + '').Trim()
    $from = ($it.SenderName + '').Trim()
    $fromEmail = ($it.SenderEmailAddress + '').Trim()
    $subjLow = $subj.ToLower()
    $fromLow = ($from + ' ' + $fromEmail).ToLower()
    $score = 0
    if ($subjHint -and $subj) {
      $sh = $subjHint.ToLower()
      if ($subjLow -eq $sh) { $score += 12 }
      elseif ($subjLow.Contains($sh) -or ($sh.Length -ge 6 -and $sh.Contains($subjLow))) { $score += 8 }
    }
    if ($senderHint -and $from) {
      $fh = $senderHint.ToLower()
      if ($from.ToLower() -eq $fh) { $score += 6 }
      elseif ($fromLow.Contains($fh) -or ($fh.Length -ge 4 -and $fh.Contains($from.ToLower()))) { $score += 4 }
      if ($subjLow.Contains($fh)) { $score += 5 }
    }
    # Word-overlap fallback handles truncated toasts or swapped title/subject cleanly
    if ($tokens.Count -gt 0) {
      $metaLow = $subjLow + ' ' + $fromLow
      $tokHits = 0
      foreach ($tk in $tokens) {
        if ($metaLow.Contains($tk)) { $tokHits++ }
      }
      $score += ($tokHits * 2)
    }
    if ($bodyHint -and $score -gt 0) {
      $b = ($it.Body + '')
      $probe = $bodyHint.Substring(0, [Math]::Min(24, $bodyHint.Length)).ToLower()
      if ($b.Length -gt 0 -and $b.ToLower().Contains($probe)) { $score += 3 }
    }
    if ($score -gt $script:bestScore) {
      $script:bestScore = $score
      $script:bestItem = $it
    }
  }
}

try {
  foreach ($store in $ns.Stores) {
    try {
      $inbox = $store.GetDefaultFolder(6)
      Score-Items $inbox
      # Check first-level Inbox subfolders too if no high-confidence match yet
      if ($script:bestScore -lt 8 -and $inbox -and $inbox.Folders) {
        $sfIdx = 0
        foreach ($sub in $inbox.Folders) {
          $sfIdx++
          if ($sfIdx -gt 8) { break }
          try { Score-Items $sub } catch {}
        }
      }
    } catch {}
  }
} catch {}
if (-not $bestItem) {
  try { Score-Items ($ns.GetDefaultFolder(6)) } catch {}
}

if ($bestItem -and $bestScore -ge 3) {
  try {
    try {
      $exp = $ol.ActiveExplorer()
      if ($exp) {
        $exp.ClearSelection()
        $exp.AddToSelection($bestItem)
      }
    } catch {}
    $bestItem.Display($false)
    $insp = $bestItem.GetInspector
    if ($insp) {
      try { $insp.WindowState = 2 } catch {}
      $insp.Activate()
    }
    Write-Output ("OPENED:" + ($bestItem.Subject + ''))
    exit 0
  } catch {}
}

try {
  $exp = $ol.ActiveExplorer()
  if ($exp) { $exp.Activate() }
} catch {}
Write-Output ("FOCUSED_INBOX:score=" + $bestScore)
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_MAIL_TITLE", raw_title)
            .env("ROM_MAIL_DETAIL", raw_detail)
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        if let Ok(o) = out {
            let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
            crate::diag::log_line(
                "OUTLOOK",
                &format!(
                    "classic open title='{}' -> '{}'",
                    raw_title.chars().take(40).collect::<String>(),
                    stdout.chars().take(80).collect::<String>()
                ),
            );
            if let Some(opened_subj) = stdout.strip_prefix("OPENED:") {
                let s = opened_subj.trim();
                std::thread::sleep(Duration::from_millis(80));
                let _ = win32::focus_window_by_process("outlook.exe", if s.is_empty() { None } else { Some(s) });
                return Ok(format!(
                    "Opened message in Classic Outlook{}",
                    if s.is_empty() { String::new() } else { format!(": {}", s) }
                ));
            }
        }

        // Always guarantee Classic Outlook comes to foreground
        if win32::focus_window_by_process("outlook.exe", None) {
            return Ok("Switched to Classic Outlook".to_string());
        }
        if let Some(exe) = find_classic_outlook_exe() {
            launch_via_shell_start(&exe.to_string_lossy())?;
            return Ok("Launched Classic Outlook".to_string());
        }
        Err("Classic Outlook (OUTLOOK.EXE) was not found.".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (title, detail);
        Err("Classic Outlook integration is Windows-only.".to_string())
    }
}

/// Focuses New Outlook (`olk.exe`) and opens the matching email message row via Windows UIA!
fn open_new_outlook_message(title: Option<&str>, detail: Option<&str>) -> Result<String, String> {
    let raw_t = title.unwrap_or("").trim();
    let raw_d = detail.unwrap_or("").trim();
    let hint = detail
        .and_then(|d| d.split(" — ").next())
        .map(|s| s.trim())
        .filter(|s| s.len() >= 4)
        .or(title);

    if win32::is_process_window_open("olk.exe") {
        // First check if the message is already popped out in its own New Outlook window
        if let Some(h) = hint {
            if !h.is_empty() && win32::focus_window_by_process("olk.exe", Some(h)) {
                // Also try clicking the matching row inside the main list if that focused the main window
                if let Some(opened) = crate::uia::open_matching_email_in_outlook_window(raw_t, raw_d) {
                    return Ok(format!("Opened email in New Outlook: {}", opened));
                }
                return Ok("Switched to New Outlook".to_string());
            }
        }
        if let Some(opened) = crate::uia::open_matching_email_in_outlook_window(raw_t, raw_d) {
            return Ok(format!("Opened email in New Outlook: {}", opened));
        }
        if win32::focus_window_by_process("olk.exe", None) {
            return Ok("Switched to New Outlook".to_string());
        }
    }

    launch_via_shell_start("ms-outlook:")?;
    Ok("Opened New Outlook".to_string())
}

/// Reads recent Inbox emails directly from local Classic Outlook (`OUTLOOK.EXE`) via MAPI COM.
/// Strictly read-only, zero cloud credentials, zero passwords!
pub fn read_classic_outlook_emails(
    limit: usize,
    unread_only: bool,
) -> Result<Vec<OutlookEmailSummary>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let max_items = limit.clamp(1, 15);
        let ps_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$max = [int]$env:ROM_MAIL_LIMIT
$unreadOnly = ($env:ROM_MAIL_UNREAD_ONLY -eq '1')

$ol = $null
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch {}
if (-not $ol) {
  try { $ol = New-Object -ComObject Outlook.Application } catch {}
}
if (-not $ol) {
  Write-Output 'ERR:Classic Outlook is not running or COM is unavailable.'
  exit 0
}

$ns = $ol.GetNamespace('MAPI')
$collected = New-Object System.Collections.ArrayList

function Scan-Inbox($folder, $storeName) {
  if (-not $folder) { return }
  $items = $folder.Items
  if (-not $items -or $items.Count -eq 0) { return }
  try { $items.Sort('[ReceivedTime]', $true) } catch {}
  $scanMax = [Math]::Min(35, $items.Count)
  for ($i = 1; $i -le $scanMax; $i++) {
    $it = $items.Item($i)
    if (-not $it) { continue }
    # Class 43 = MailItem
    if ($it.Class -ne 43) { continue }
    $isUnread = [bool]$it.UnRead
    if ($unreadOnly -and -not $isUnread) { continue }
    $subj = ($it.Subject + '').Trim()
    $sender = ($it.SenderName + '').Trim()
    $senderEmail = ($it.SenderEmailAddress + '').Trim()
    $recv = ''
    try { $recv = $it.ReceivedTime.ToString('yyyy-MM-dd HH:mm') } catch {}
    $body = ($it.Body + '') -replace '\r?\n+', ' '
    $body = ($body -replace '\s+', ' ').Trim()
    if ($body.Length -gt 280) { $body = $body.Substring(0, 280) }
    $storeId = ''
    try { $storeId = ($folder.StoreID + '') } catch {}
    $obj = [PSCustomObject]@{
      entryId = ($it.EntryID + '')
      storeId = $storeId
      folderName = if ($storeName) { $storeName } else { 'Inbox' }
      senderName = $sender
      senderEmail = $senderEmail
      subject = $subj
      receivedTime = $recv
      unread = $isUnread
      preview = $body
    }
    [void]$collected.Add($obj)
    if ($collected.Count -ge ($max * 2)) { break }
  }
}

try {
  foreach ($store in $ns.Stores) {
    try {
      $inbox = $store.GetDefaultFolder(6)
      Scan-Inbox $inbox ($store.DisplayName + '')
    } catch {}
  }
} catch {}

if ($collected.Count -eq 0) {
  try { Scan-Inbox ($ns.GetDefaultFolder(6)) 'Inbox' } catch {}
}

$sorted = $collected | Sort-Object -Property receivedTime -Descending | Select-Object -First $max
if (-not $sorted) {
  Write-Output '[]'
} else {
  $json = ConvertTo-Json -InputObject @($sorted) -Depth 3 -Compress
  Write-Output $json
}
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_MAIL_LIMIT", max_items.to_string())
            .env("ROM_MAIL_UNREAD_ONLY", if unread_only { "1" } else { "0" })
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed to query Classic Outlook: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Some(err_msg) = stdout.strip_prefix("ERR:") {
            return Err(err_msg.trim().to_string());
        }
        if stdout.is_empty() || stdout == "[]" {
            return Ok(Vec::new());
        }
        serde_json::from_str::<Vec<OutlookEmailSummary>>(&stdout)
            .map_err(|e| format!("Could not parse Outlook emails: {}", e))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (limit, unread_only);
        Err("Classic Outlook integration is Windows-only.".to_string())
    }
}

/// Opens a specific Classic Outlook email message by its exact MAPI EntryID (or falls back to subject match).
pub fn open_classic_outlook_by_id(
    entry_id: &str,
    store_id: Option<&str>,
    subject_fallback: Option<&str>,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let ps_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$eid = ($env:ROM_MAIL_ENTRY_ID + '').Trim()
$sid = ($env:ROM_MAIL_STORE_ID + '').Trim()
$ol = $null
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch {}
if (-not $ol) {
  try { $ol = New-Object -ComObject Outlook.Application } catch {}
}
if (-not $ol -or -not $eid) { Write-Output 'MISS'; exit 0 }
$ns = $ol.GetNamespace('MAPI')
$item = $null
try {
  if ($sid) { $item = $ns.GetItemFromID($eid, $sid) }
  else { $item = $ns.GetItemFromID($eid) }
} catch {}
if ($item) {
  $item.Display()
  $insp = $item.GetInspector
  if ($insp) { $insp.Activate() }
  Write-Output ("OPENED:" + ($item.Subject + ''))
} else {
  Write-Output 'MISS'
}
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_MAIL_ENTRY_ID", entry_id.trim())
            .env("ROM_MAIL_STORE_ID", store_id.unwrap_or("").trim())
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        if let Ok(o) = out {
            let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if let Some(subj) = stdout.strip_prefix("OPENED:") {
                let s = subj.trim();
                let _ = win32::focus_window_by_process("outlook.exe", if s.is_empty() { None } else { Some(s) });
                return Ok(format!("Opened email in Classic Outlook: {}", s));
            }
        }
        open_classic_outlook_message(subject_fallback, None)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (entry_id, store_id, subject_fallback);
        Err("Classic Outlook integration is Windows-only.".to_string())
    }
}

/// Creates a SAFE ready-to-review reply draft (or new email draft) inside Classic Outlook (`OUTLOOK.EXE`).
/// Calls `.Display()` ONLY — NEVER auto-sends without human review!
pub fn create_classic_outlook_draft(
    entry_id: Option<&str>,
    store_id: Option<&str>,
    to: Option<&str>,
    subject: Option<&str>,
    body: &str,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let ps_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$eid = ($env:ROM_DRAFT_ENTRY_ID + '').Trim()
$sid = ($env:ROM_DRAFT_STORE_ID + '').Trim()
$toAddr = ($env:ROM_DRAFT_TO + '').Trim()
$subj = ($env:ROM_DRAFT_SUBJECT + '').Trim()
$draftBody = ($env:ROM_DRAFT_BODY + '')

$ol = $null
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch {}
if (-not $ol) {
  try { $ol = New-Object -ComObject Outlook.Application } catch {}
}
if (-not $ol) { Write-Output 'ERR:Classic Outlook is not running.'; exit 0 }

$ns = $ol.GetNamespace('MAPI')
$draft = $null
if ($eid) {
  try {
    $orig = if ($sid) { $ns.GetItemFromID($eid, $sid) } else { $ns.GetItemFromID($eid) }
    if ($orig) {
      $draft = $orig.Reply()
      $draft.Body = $draftBody + "`r`n`r`n" + ($draft.Body + '')
    }
  } catch {}
}
if (-not $draft) {
  $draft = $ol.CreateItem(0)
  if ($toAddr) { $draft.To = $toAddr }
  if ($subj) { $draft.Subject = $subj }
  $draft.Body = $draftBody
}
# Display ONLY — never auto-send!
$draft.Display()
$insp = $draft.GetInspector
if ($insp) { $insp.Activate() }
Write-Output ("DRAFT:" + ($draft.Subject + ''))
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_DRAFT_ENTRY_ID", entry_id.unwrap_or("").trim())
            .env("ROM_DRAFT_STORE_ID", store_id.unwrap_or("").trim())
            .env("ROM_DRAFT_TO", to.unwrap_or("").trim())
            .env("ROM_DRAFT_SUBJECT", subject.unwrap_or("").trim())
            .env("ROM_DRAFT_BODY", body)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed to open Classic Outlook draft: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Some(err_msg) = stdout.strip_prefix("ERR:") {
            return Err(err_msg.trim().to_string());
        }
        let subj_clean = stdout.strip_prefix("DRAFT:").unwrap_or("").trim();
        let _ = win32::focus_window_by_process("outlook.exe", if subj_clean.is_empty() { None } else { Some(subj_clean) });
        Ok(format!(
            "Opened draft in Classic Outlook for your review{}",
            if subj_clean.is_empty() { String::new() } else { format!(": {}", subj_clean) }
        ))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (entry_id, store_id, to, subject, body);
        Err("Classic Outlook integration is Windows-only.".to_string())
    }
}

/// Scans all connected monitors to locate a specific workspace (e.g., HaloPSA / Cordon / RMM / Tickets / Teams),
/// captures that screen, and runs fast local Windows WinRT OCR so Rom can actually review your tickets!
pub fn scan_workspace_screen(
    app: &tauri::AppHandle,
    target_keywords: &[&str],
) -> Result<WorkspaceReviewResult, String> {
    let monitors = win32::list_monitors_with_context(app);

    // 1. Find the monitor whose visible window matches any target keyword (e.g. "halo", "ticket", "cordon")
    let matched_mon = monitors
        .iter()
        .find(|m| {
            let title_low = m.top_window.as_deref().unwrap_or("").to_lowercase();
            target_keywords.iter().any(|kw| title_low.contains(kw))
        })
        .cloned()
        .or_else(|| monitors.iter().find(|m| m.has_rom).cloned())
        .or_else(|| monitors.first().cloned());

    let Some(mon) = matched_mon else {
        return Err("No active display detected to review.".to_string());
    };

    let cap = win32::capture_screen_region(mon.x, mon.y, mon.width as i32, mon.height as i32)?;
    let ocr_text = if !cap.black_frame_detected {
        base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &cap.image_base64)
            .ok()
            .and_then(|bytes| crate::ocr::recognize_png_bytes(&bytes).ok())
            .unwrap_or_default()
    } else {
        String::new()
    };

    let win_title = mon
        .top_window
        .clone()
        .unwrap_or_else(|| mon.label.clone());

    Ok(WorkspaceReviewResult {
        target_label: mon.label,
        monitor_index: Some(mon.index),
        window_title: win_title,
        ocr_text: ocr_text.chars().take(4200).collect(),
        image_base64: if cap.black_frame_detected {
            None
        } else {
            Some(cap.image_base64)
        },
        black_frame_detected: cap.black_frame_detected,
    })
}

/// Reads upcoming Calendar meetings/appointments directly from Classic Outlook via local COM (zero cloud auth).
pub fn read_classic_outlook_calendar(days_ahead: u32) -> Result<Vec<CalendarEventSummary>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let days = days_ahead.clamp(1, 14);
        let ps_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$days = [int]$env:ROM_CAL_DAYS
$ol = $null
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch {}
if (-not $ol) {
  try { $ol = New-Object -ComObject Outlook.Application } catch {}
}
if (-not $ol) { Write-Output 'ERR:Classic Outlook is not running.'; exit 0 }

$ns = $ol.GetNamespace('MAPI')
$cal = $ns.GetDefaultFolder(9)
if (-not $cal) { Write-Output '[]'; exit 0 }

$startDt = (Get-Date).Date
$endDt = $startDt.AddDays($days)
$items = $cal.Items
$items.Sort('[Start]')
$items.IncludeRecurrences = $true

$filter = "[Start] >= '" + $startDt.ToString('g') + "' AND [Start] < '" + $endDt.ToString('g') + "'"
$restricted = $items.Restrict($filter)
$list = New-Object System.Collections.ArrayList

foreach ($ev in $restricted) {
  if (-not $ev) { continue }
  $subj = ($ev.Subject + '').Trim()
  if (-not $subj) { continue }
  $st = ''
  $en = ''
  try { $st = $ev.Start.ToString('yyyy-MM-dd HH:mm') } catch {}
  try { $en = $ev.End.ToString('HH:mm') } catch {}
  [void]$list.Add([PSCustomObject]@{
    subject = $subj
    start = $st
    end = $en
    location = ($ev.Location + '').Trim()
    organizer = ($ev.Organizer + '').Trim()
    isAllDay = [bool]$ev.AllDayEvent
  })
  if ($list.Count -ge 20) { break }
}

if ($list.Count -eq 0) {
  Write-Output '[]'
} else {
  Write-Output (ConvertTo-Json -InputObject @($list) -Depth 3 -Compress)
}
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_CAL_DAYS", days.to_string())
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed to read Classic Outlook Calendar: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Some(err) = stdout.strip_prefix("ERR:") {
            return Err(err.trim().to_string());
        }
        if stdout.is_empty() || stdout == "[]" {
            return Ok(Vec::new());
        }
        serde_json::from_str::<Vec<CalendarEventSummary>>(&stdout)
            .map_err(|e| format!("Could not parse calendar events: {}", e))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = days_ahead;
        Err("Classic Outlook Calendar is Windows-only.".to_string())
    }
}

/// Searches Classic Outlook Inbox & Sent Items locally by keyword/sender/subject (zero cloud auth).
pub fn search_classic_outlook_emails(
    query: &str,
    limit: usize,
) -> Result<Vec<OutlookEmailSummary>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let q = query.trim();
        if q.is_empty() {
            return read_classic_outlook_emails(limit, false);
        }
        let max_items = limit.clamp(1, 10);
        let ps_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$q = ($env:ROM_MAIL_SEARCH_Q + '').Trim().ToLower()
$max = [int]$env:ROM_MAIL_LIMIT
$tokens = @($q -split '\s+' | Where-Object { $_.Length -ge 2 })

$ol = $null
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch {}
if (-not $ol) {
  try { $ol = New-Object -ComObject Outlook.Application } catch {}
}
if (-not $ol) { Write-Output 'ERR:Classic Outlook is not running.'; exit 0 }

$ns = $ol.GetNamespace('MAPI')
$hits = New-Object System.Collections.ArrayList

function Search-Folder($folder, $label) {
  if (-not $folder) { return }
  $items = $folder.Items
  if (-not $items -or $items.Count -eq 0) { return }
  try { $items.Sort('[ReceivedTime]', $true) } catch {}
  $scanMax = [Math]::Min(120, $items.Count)
  for ($i = 1; $i -le $scanMax; $i++) {
    $it = $items.Item($i)
    if (-not $it -or $it.Class -ne 43) { continue }
    $subj = ($it.Subject + '').Trim()
    $sender = ($it.SenderName + '').Trim()
    $bodyRaw = ($it.Body + '') -replace '\r?\n+', ' '
    $bodyShort = ($bodyRaw -replace '\s+', ' ').Trim()
    if ($bodyShort.Length -gt 260) { $bodyShort = $bodyShort.Substring(0, 260) }
    $hay = ($subj + ' ' + $sender + ' ' + $bodyShort).ToLower()

    $matched = $true
    foreach ($tk in $tokens) {
      if (-not $hay.Contains($tk)) { $matched = $false; break }
    }
    if (-not $matched) { continue }

    $recv = ''
    try { $recv = $it.ReceivedTime.ToString('yyyy-MM-dd HH:mm') } catch {}
    $storeId = ''
    try { $storeId = ($folder.StoreID + '') } catch {}
    [void]$hits.Add([PSCustomObject]@{
      entryId = ($it.EntryID + '')
      storeId = $storeId
      folderName = $label
      senderName = $sender
      senderEmail = ($it.SenderEmailAddress + '').Trim()
      subject = $subj
      receivedTime = $recv
      unread = [bool]$it.UnRead
      preview = $bodyShort
    })
    if ($hits.Count -ge $max) { break }
  }
}

foreach ($store in $ns.Stores) {
  try { Search-Folder ($store.GetDefaultFolder(6)) ($store.DisplayName + ' Inbox') } catch {}
  if ($hits.Count -ge $max) { break }
}
if ($hits.Count -lt $max) {
  try { Search-Folder ($ns.GetDefaultFolder(5)) 'Sent Items' } catch {}
}

if ($hits.Count -eq 0) {
  Write-Output '[]'
} else {
  Write-Output (ConvertTo-Json -InputObject @($hits) -Depth 3 -Compress)
}
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_MAIL_SEARCH_Q", q)
            .env("ROM_MAIL_LIMIT", max_items.to_string())
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed to search Classic Outlook: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Some(err) = stdout.strip_prefix("ERR:") {
            return Err(err.trim().to_string());
        }
        if stdout.is_empty() || stdout == "[]" {
            return Ok(Vec::new());
        }
        serde_json::from_str::<Vec<OutlookEmailSummary>>(&stdout)
            .map_err(|e| format!("Could not parse Outlook search results: {}", e))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (query, limit);
        Err("Classic Outlook search is Windows-only.".to_string())
    }
}

/// Hands-on Windows Calculator Assistant:
/// Validates a clean arithmetic expression, computes the exact result safely, AND opens Windows Calculator
/// and punches the expression in live so you see it happen right on your desktop!
pub fn run_calculator_task(raw_expr: &str) -> Result<CalculatorResult, String> {
    // Normalize common math words/symbols into strict arithmetic chars only (zero injection!)
    let normalized = raw_expr
        .replace(',', "")
        .replace(['×', 'x', 'X'], "*")
        .replace('÷', "/")
        .replace('$', "");

    // Convert "X% of Y" or "Y + X%" cleanly if present
    let expr: String = normalized
        .chars()
        .filter(|c| c.is_ascii_digit() || matches!(c, '.' | '+' | '-' | '*' | '/' | '(' | ')' | ' '))
        .collect::<String>()
        .trim()
        .to_string();

    if expr.is_empty() || !expr.chars().any(|c| c.is_ascii_digit()) {
        return Err("Couldn't find a valid math expression to calculate.".to_string());
    }
    if expr.len() > 80 {
        return Err("Math expression is too long.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        // Safe DataTable.Compute evaluates pure arithmetic with ZERO PowerShell code execution!
        let ps_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$expr = ($env:ROM_CALC_EXPR + '').Trim()
$dt = New-Object System.Data.DataTable
$val = $dt.Compute($expr, '')
if ($null -eq $val) { Write-Output 'ERR:Invalid math expression.'; exit 0 }
$numStr = [string]$val

# Launch Windows Calculator and punch the math in live so the user sees it!
Start-Process calc.exe
Start-Sleep -Milliseconds 650
$wshell = New-Object -ComObject WScript.Shell
$focused = $wshell.AppActivate('Calculator')
if ($focused) {
  Start-Sleep -Milliseconds 180
  $keys = $expr.Replace(' ', '').Replace('+', '{+}').Replace('(', '{(}').Replace(')', '{)}')
  $wshell.SendKeys('{ESC}' + $keys + '=')
}
Write-Output ("OK:" + $numStr + "|OPENED:" + $(if ($focused) { '1' } else { '0' }))
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_CALC_EXPR", &expr)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Calculator task failed: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Some(err) = stdout.strip_prefix("ERR:") {
            return Err(err.trim().to_string());
        }
        let mut result_str = String::new();
        let mut opened = false;
        if let Some(rest) = stdout.strip_prefix("OK:") {
            let mut parts = rest.split("|OPENED:");
            result_str = parts.next().unwrap_or("").trim().to_string();
            opened = parts.next().unwrap_or("0").trim() == "1";
        }
        if result_str.is_empty() {
            return Err("Could not evaluate that math expression.".to_string());
        }
        Ok(CalculatorResult {
            expression: expr,
            result: result_str,
            calculator_opened: opened,
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Calculator automation is Windows-only.".to_string())
    }
}

/// Reads and extracts clean text from the newest (or matching) file in `%USERPROFILE%\Downloads`.
/// Strictly read-only, validated by `policy::validate_safe_user_file_path` and scrubbed of secrets!
pub fn read_recent_download_text(query: Option<&str>) -> Result<DownloadedFileExcerpt, String> {
    let dl_dir = dirs::download_dir().ok_or_else(|| "Downloads folder not found.".to_string())?;
    let needle = query.unwrap_or("").trim().to_lowercase();

    let mut files: Vec<(std::time::SystemTime, PathBuf, String, u64)> = Vec::new();
    let entries = fs::read_dir(&dl_dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let fname = entry.file_name().to_string_lossy().to_string();
        if fname.starts_with('.') || fname.ends_with(".crdownload") || fname.ends_with(".tmp") {
            continue;
        }
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        if !matches!(
            ext.as_str(),
            "txt" | "md" | "csv" | "log" | "json" | "xml" | "html" | "docx" | "pdf"
        ) {
            continue;
        }
        if !needle.is_empty() && !fname.to_lowercase().contains(&needle) {
            continue;
        }
        let meta = entry.metadata().ok();
        let modified = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        let size_kb = meta.map(|m| m.len() / 1024).unwrap_or(0);
        files.push((modified, p, fname, size_kb));
    }

    files.sort_by(|a, b| b.0.cmp(&a.0));
    let (_, path, fname, size_kb) = files
        .into_iter()
        .next()
        .ok_or_else(|| "No readable downloaded document (PDF, DOCX, TXT, CSV, LOG) found in Downloads.".to_string())?;

    policy::validate_safe_user_file_path(&path)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let extracted = if matches!(ext.as_str(), "txt" | "md" | "csv" | "log" | "json" | "xml" | "html") {
        let raw = fs::read(&path).map_err(|e| e.to_string())?;
        let capped = &raw[..raw.len().min(200 * 1024)];
        String::from_utf8_lossy(capped).to_string()
    } else if ext == "docx" {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let ps = r#"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($env:ROM_DOC_PATH)
$entry = $zip.GetEntry('word/document.xml')
if ($entry) {
  $sr = New-Object System.IO.StreamReader($entry.Open())
  $xml = $sr.ReadToEnd()
  $sr.Close()
  $zip.Dispose()
  $plain = ($xml -replace '<[^>]+>', ' ') -replace '\s+', ' '
  Write-Output $plain.Trim()
} else { $zip.Dispose() }
"#;
            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", ps])
                .env("ROM_DOC_PATH", path.to_string_lossy().as_ref())
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        }
        #[cfg(not(target_os = "windows"))]
        String::new()
    } else {
        // Basic text stream extraction for text-based PDFs (safe, offline, zero external deps)
        let raw = fs::read(&path).map_err(|e| e.to_string())?;
        let capped = &raw[..raw.len().min(600 * 1024)];
        let lossy = String::from_utf8_lossy(capped);
        let re = Regex::new(r#"\(([A-Za-z0-9 ,.;:!?$%@#&/'"\-_]{3,160})\)"#).unwrap();
        let mut chunks = Vec::new();
        for cap in re.captures_iter(&lossy) {
            if let Some(m) = cap.get(1) {
                chunks.push(m.as_str().trim());
                if chunks.len() >= 180 {
                    break;
                }
            }
        }
        if chunks.is_empty() {
            "This PDF appears to be a scanned/compressed image PDF. Open it on screen and ask Rom to \"look at my screen\" to read it with Vision!".to_string()
        } else {
            chunks.join(" ")
        }
    };

    let safe_text: String = policy::redact_sensitive_text(&extracted)
        .chars()
        .take(3600)
        .collect();

    Ok(DownloadedFileExcerpt {
        file_name: fname,
        extension: ext,
        size_kb,
        text: safe_text,
    })
}

/// Safely organizes loose top-level files in `%USERPROFILE%\Downloads` into neat category folders.
/// Strictly enforces Tier-0 safety: NEVER deletes files, NEVER overwrites, ONLY touches `%USERPROFILE%\Downloads`.
pub fn organize_downloads_safe() -> Result<OrganizeDownloadsResult, String> {
    let dl_dir = dirs::download_dir().ok_or_else(|| "Downloads folder not found.".to_string())?;
    policy::validate_safe_user_file_path(&dl_dir)?;

    let mut moved_count = 0usize;
    let mut bucket_counts: std::collections::BTreeMap<&'static str, usize> =
        std::collections::BTreeMap::new();

    let entries = fs::read_dir(&dl_dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let src = entry.path();
        if !src.is_file() {
            continue;
        }
        let fname = entry.file_name().to_string_lossy().to_string();
        if fname.starts_with('.')
            || fname.ends_with(".crdownload")
            || fname.ends_with(".tmp")
            || fname.ends_with(".part")
            || fname.eq_ignore_ascii_case("desktop.ini")
        {
            continue;
        }
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let bucket: &'static str = match ext.as_str() {
            "pdf" | "doc" | "docx" | "txt" | "md" | "rtf" | "ppt" | "pptx" => "Documents",
            "xls" | "xlsx" | "csv" => "Spreadsheets",
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" => "Images",
            "zip" | "7z" | "rar" | "tar" | "gz" => "Archives",
            "exe" | "msi" | "msix" | "iso" => "Installers",
            "mp4" | "mkv" | "mov" | "mp3" | "wav" | "m4a" => "Media",
            _ => continue,
        };

        let dest_dir = dl_dir.join(bucket);
        policy::validate_safe_user_file_path(&dest_dir)?;
        let _ = fs::create_dir_all(&dest_dir);

        let mut dest = dest_dir.join(&fname);
        if dest.exists() {
            let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
            let suffix = chrono::Local::now().format("%H%M%S");
            dest = dest_dir.join(format!("{}_{}.{}", stem, suffix, ext));
        }
        if fs::rename(&src, &dest).is_ok() {
            moved_count += 1;
            *bucket_counts.entry(bucket).or_insert(0) += 1;
        }
    }

    let summary_lines = bucket_counts
        .into_iter()
        .map(|(folder, cnt)| format!("{}: {} file{}", folder, cnt, if cnt == 1 { "" } else { "s" }))
        .collect();

    Ok(OrganizeDownloadsResult {
        moved_count,
        summary_lines,
    })
}

/// Focuses the exact app that sent a notification (or launches it if minimized/closed).
/// Smartly detects Classic Outlook (`OUTLOOK.EXE`) vs New Outlook (`olk.exe`) and opens the exact email message!
pub fn open_notification_app(
    app_hint: &str,
    title: Option<&str>,
    detail: Option<&str>,
) -> Result<String, String> {
    let hint = app_hint.trim();
    let low = hint.to_lowercase();

    // Smart Outlook Classic vs New Outlook routing!
    if low == "outlook_classic" {
        return open_classic_outlook_message(title, detail);
    }
    if low == "outlook_new" {
        return open_new_outlook_message(title, detail);
    }
    if low == "outlook" || low == "mail" {
        if win32::is_process_window_open("outlook.exe")
            || (!win32::is_process_window_open("olk.exe") && find_classic_outlook_exe().is_some())
        {
            return open_classic_outlook_message(title, detail);
        }
        return open_new_outlook_message(title, detail);
    }

    // 1. Try focusing an already-open window matching the app hint first
    let focus_candidates: Vec<&str> = match low.as_str() {
        "teams" => vec!["microsoft teams", "teams"],
        "halo" => vec!["halopsa", "halo"],
        "cordon" => vec!["cordon"],
        "rmm" | "n-able" => vec!["n-able", "take control", "rmm"],
        "slack" => vec!["slack"],
        "discord" => vec!["discord"],
        "edge" | "browser" => vec!["edge", "chrome", "brave"],
        "chrome" => vec!["chrome"],
        _ => vec![hint],
    };

    for cand in &focus_candidates {
        if !cand.is_empty() && win32::focus_window_beacon(cand) {
            return Ok(format!("Switched to {}", cand));
        }
    }

    // 2. Also try focusing by the notification title (e.g. caller name or ticket ID!)
    if let Some(t) = title {
        let trimmed = t.trim();
        if trimmed.len() >= 3 && win32::focus_window_beacon(trimmed) {
            return Ok(format!("Switched to \"{}\"", trimmed));
        }
    }

    // 3. Not currently open — try launching the app cleanly
    if !hint.is_empty() {
        if let Ok(res) = launch_app_or_tool(hint) {
            return Ok(res.message);
        }
    }

    Err(format!("Couldn't find or open app \"{}\".", hint))
}

// =========================================================================
// 2. SMART WINDOWS APP, SYSADMIN TOOL & START-MENU LAUNCHER
// =========================================================================

fn find_start_menu_shortcut(query: &str) -> Option<PathBuf> {
    let needle = query.trim().to_lowercase();
    if needle.len() < 2
        || needle.contains('/')
        || needle.contains('\\')
        || needle.contains("..")
    {
        return None;
    }

    // Only scan trusted Windows Start Menu Programs folders for .lnk shortcuts
    // (never auto-execute arbitrary .exe files sitting on the Desktop)
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(pd) = std::env::var("ProgramData") {
        roots.push(PathBuf::from(pd).join(r"Microsoft\Windows\Start Menu\Programs"));
    }
    if let Some(app_data) = dirs::data_dir() {
        roots.push(app_data.join(r"Microsoft\Windows\Start Menu\Programs"));
    }

    let mut best: Option<(usize, PathBuf)> = None;
    for root in roots {
        scan_shortcuts_recursive(&root, &needle, 0, &mut best);
    }
    best.map(|(_, p)| p)
}

fn scan_shortcuts_recursive(
    dir: &PathBuf,
    needle: &str,
    depth: usize,
    best: &mut Option<(usize, PathBuf)>,
) {
    if depth > 3 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            scan_shortcuts_recursive(&path, needle, depth + 1, best);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("lnk"))
            .unwrap_or(false)
        {
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            if stem == needle {
                *best = Some((100, path));
                return;
            } else if stem.contains(needle) {
                let score = 50usize.saturating_sub(stem.len().saturating_sub(needle.len()));
                if best.as_ref().map(|(b, _)| score > *b).unwrap_or(true) {
                    *best = Some((score, path));
                }
            }
        }
    }
}

fn launch_via_shell_start(target: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Start-Process -FilePath $env:ROM_LAUNCH_TARGET",
            ])
            .env("ROM_LAUNCH_TARGET", target)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = target;
        Err("App launcher is Windows-only.".to_string())
    }
}

/// Launches built-in Windows SysAdmin consoles, MSP apps, URLs, or any Start Menu shortcut by name.
pub fn launch_app_or_tool(query: &str) -> Result<LaunchResult, String> {
    let raw = query.trim();
    if raw.is_empty() {
        return Err("Tell Rom which app or tool to open.".to_string());
    }
    if policy::is_forbidden_system_command(raw) {
        return Err("Blocked by Rom's OS Safety Policy: Registry and sensitive Windows system changes are disabled.".to_string());
    }
    let low = raw.to_lowercase();

    // Direct URL opening (strict http/https validation only)
    if low.starts_with("http://") || low.starts_with("https://") {
        if !security::is_safe_http_url(raw) {
            return Err("Refused malformed or unsafe URL.".to_string());
        }
        launch_via_shell_start(raw)?;
        return Ok(LaunchResult {
            launched: true,
            target: raw.to_string(),
            message: format!("Opened URL: {}", raw),
        });
    }

    // Smart Outlook Classic vs New Outlook launch (never hijacks Classic Outlook users into New Outlook!)
    if matches!(
        low.as_str(),
        "outlook" | "mail" | "email" | "outlook classic" | "classic outlook" | "outlook new" | "new outlook"
    ) {
        if low.contains("new") {
            let msg = open_new_outlook_message(None, None)?;
            return Ok(LaunchResult {
                launched: true,
                target: "New Outlook".to_string(),
                message: msg,
            });
        }
        if low.contains("classic")
            || win32::is_process_window_open("outlook.exe")
            || (!win32::is_process_window_open("olk.exe") && find_classic_outlook_exe().is_some())
        {
            if win32::focus_window_by_process("outlook.exe", None) {
                return Ok(LaunchResult {
                    launched: true,
                    target: "Classic Outlook".to_string(),
                    message: "Switched to Classic Outlook".to_string(),
                });
            }
            if let Some(exe) = find_classic_outlook_exe() {
                launch_via_shell_start(&exe.to_string_lossy())?;
                return Ok(LaunchResult {
                    launched: true,
                    target: "Classic Outlook".to_string(),
                    message: "Opened Classic Outlook".to_string(),
                });
            }
        }
        let msg = open_new_outlook_message(None, None)?;
        return Ok(LaunchResult {
            launched: true,
            target: "New Outlook".to_string(),
            message: msg,
        });
    }

    // Curated MSP & Windows SysAdmin quick-launch dictionary
    let mapped: Option<(&str, &str)> = match low.as_str() {
        "teams" | "microsoft teams" | "ms teams" => Some(("msteams:", "Microsoft Teams")),
        "edge" | "microsoft edge" => Some(("msedge.exe", "Microsoft Edge")),
        "chrome" | "google chrome" => Some(("chrome.exe", "Google Chrome")),
        "brave" => Some(("brave.exe", "Brave Browser")),
        "rdp" | "remote desktop" | "mstsc" => Some(("mstsc.exe", "Remote Desktop Connection")),
        "event viewer" | "eventvwr" | "events" => Some(("eventvwr.msc", "Event Viewer")),
        "services" | "services.msc" => Some(("services.msc", "Windows Services")),
        "device manager" | "devmgmt" => Some(("devmgmt.msc", "Device Manager")),
        "task manager" | "taskmgr" => Some(("taskmgr.exe", "Task Manager")),
        "network" | "network connections" | "adapters" | "ncpa" => Some(("ncpa.cpl", "Network Connections")),
        "control panel" | "control" => Some(("control.exe", "Control Panel")),
        "settings" | "windows settings" => Some(("ms-settings:", "Windows Settings")),
        "powershell" | "ps" => Some(("powershell.exe", "Windows PowerShell")),
        "terminal" | "wt" | "windows terminal" => Some(("wt.exe", "Windows Terminal")),
        "cmd" | "command prompt" => Some(("cmd.exe", "Command Prompt")),
        "notepad" => Some(("notepad.exe", "Notepad")),
        "calc" | "calculator" => Some(("calc.exe", "Calculator")),
        "explorer" | "file explorer" | "files" => Some(("explorer.exe", "File Explorer")),
        "regedit" | "registry" => Some(("regedit.exe", "Registry Editor")),
        "computer management" | "compmgmt" => Some(("compmgmt.msc", "Computer Management")),
        "disk management" | "diskmgmt" => Some(("diskmgmt.msc", "Disk Management")),
        "ad" | "active directory" | "aduc" => Some(("dsa.msc", "Active Directory Users & Computers")),
        "gpo" | "group policy" => Some(("gpmc.msc", "Group Policy Management")),
        "snipping tool" => Some(("ms-screenclip:", "Snipping Tool")),
        _ => None,
    };

    if let Some((cmd, friendly)) = mapped {
        launch_via_shell_start(cmd)?;
        return Ok(LaunchResult {
            launched: true,
            target: friendly.to_string(),
            message: format!("Opened {}", friendly),
        });
    }

    // Search Start Menu & Desktop shortcuts (catches Cordon, Take Control, N-able, Slack, VS Code, etc.)
    if let Some(shortcut) = find_start_menu_shortcut(raw) {
        let label = shortcut
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(raw)
            .to_string();
        launch_via_shell_start(&shortcut.to_string_lossy())?;
        return Ok(LaunchResult {
            launched: true,
            target: label.clone(),
            message: format!("Opened {}", label),
        });
    }

    // Check LocalAppData for Cordon specifically if not in Start Menu
    if low.contains("cordon") {
        if let Some(local) = dirs::data_local_dir() {
            for rel in [r"Programs\Cordon\cordon.exe", r"Cordon\cordon.exe"] {
                let p = local.join(rel);
                if p.exists() {
                    launch_via_shell_start(&p.to_string_lossy())?;
                    return Ok(LaunchResult {
                        launched: true,
                        target: "Cordon".to_string(),
                        message: "Opened Cordon".to_string(),
                    });
                }
            }
        }
    }

    // If a matching window is already open, jump straight to it!
    if win32::focus_window_beacon(raw) {
        return Ok(LaunchResult {
            launched: true,
            target: raw.to_string(),
            message: format!("Focused already-open window matching \"{}\"", raw),
        });
    }

    Err(format!(
        "Couldn't find an installed app or Start Menu shortcut matching \"{}\".",
        raw
    ))
}

// =========================================================================
// 3. MICROSOFT TEAMS PHONE CALL CONTROLS (ANSWER / DECLINE / MUTE / HANG UP)
// =========================================================================

#[cfg(target_os = "windows")]
fn send_ctrl_shift_key(vk_letter: u16) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        VIRTUAL_KEY, VK_CONTROL, VK_SHIFT,
    };

    let make = |vk: u16, flags: KEYBD_EVENT_FLAGS| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };

    let inputs = [
        make(VK_CONTROL.0, KEYBD_EVENT_FLAGS(0)),
        make(VK_SHIFT.0, KEYBD_EVENT_FLAGS(0)),
        make(vk_letter, KEYBD_EVENT_FLAGS(0)),
        make(vk_letter, KEYEVENTF_KEYUP),
        make(VK_SHIFT.0, KEYEVENTF_KEYUP),
        make(VK_CONTROL.0, KEYEVENTF_KEYUP),
    ];

    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

/// Controls Microsoft Teams calls using native Teams hotkeys after focusing the Teams window:
/// - `answer`       -> Ctrl+Shift+S (Accept Audio Call)
/// - `answer_video` -> Ctrl+Shift+A (Accept Video Call)
/// - `decline`      -> Ctrl+Shift+D (Decline Call)
/// - `mute`         -> Ctrl+Shift+M (Toggle Microphone Mute)
/// - `hangup`       -> Ctrl+Shift+H (Leave / Hang Up Call)
/// - `video`        -> Ctrl+Shift+O (Toggle Camera)
pub fn control_teams_call(action: &str) -> Result<String, String> {
    let focused = win32::focus_window_beacon("microsoft teams")
        || win32::focus_window_beacon("teams");
    if !focused {
        return Err("Microsoft Teams window not found. Open Teams first.".to_string());
    }

    // Give DWM/Windows 120ms to complete focus switch before dispatching hotkey
    std::thread::sleep(Duration::from_millis(120));

    let (vk, msg): (u16, &str) = match action {
        "answer" => (b'S' as u16, "Answered Teams audio call (Ctrl+Shift+S)"),
        "answer_video" => (b'A' as u16, "Answered Teams video call (Ctrl+Shift+A)"),
        "decline" => (b'D' as u16, "Declined incoming Teams call (Ctrl+Shift+D)"),
        "mute" => (b'M' as u16, "Toggled Teams microphone mute (Ctrl+Shift+M)"),
        "hangup" => (b'H' as u16, "Hung up / left Teams call (Ctrl+Shift+H)"),
        "video" => (b'O' as u16, "Toggled Teams camera (Ctrl+Shift+O)"),
        _ => return Err(format!("Unknown Teams call action: {}", action)),
    };

    #[cfg(target_os = "windows")]
    send_ctrl_shift_key(vk);
    #[cfg(not(target_os = "windows"))]
    let _ = vk;

    Ok(msg.to_string())
}

// =========================================================================
// 4. SAFE READ-ONLY SYSADMIN NETWORK DIAGNOSTICS & WORKSTATION LOCK
// =========================================================================

fn sanitize_host(raw: &str) -> Result<String, String> {
    let host = raw.trim();
    // Reject empty, overlong, or leading '-' / '.' (prevents Windows ping/nslookup flag injection like `-t`)
    if host.is_empty()
        || host.len() > 120
        || host.starts_with('-')
        || host.starts_with('.')
        || host.starts_with('/')
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':'))
    {
        return Err("Invalid hostname or IP address.".to_string());
    }
    Ok(host.to_string())
}

/// Runs fast, strictly safe read-only network diagnostics (`ping`, `dns`, `myip`, `port`).
pub fn run_safe_net_diag(kind: &str, target: &str) -> Result<NetDiagResult, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let mut extra_envs: Vec<(&str, String)> = Vec::new();
        let (label, program, args): (String, &str, Vec<String>) = match kind {
            "ping" => {
                let host = sanitize_host(target)?;
                (
                    format!("ping -n 3 {}", host),
                    "ping.exe",
                    vec!["-n".into(), "3".into(), "-w".into(), "1500".into(), host],
                )
            }
            "dns" => {
                let host = sanitize_host(target)?;
                (format!("nslookup {}", host), "nslookup.exe", vec![host])
            }
            "ip" => (
                "Local IP & Gateway".to_string(),
                "powershell.exe",
                vec![
                    "-NoProfile".into(),
                    "-NonInteractive".into(),
                    "-Command".into(),
                    "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object InterfaceAlias, IPAddress | Format-Table -AutoSize".into(),
                ],
            ),
            "port" => {
                let mut parts = target.split(':');
                let host = sanitize_host(parts.next().unwrap_or(""))?;
                let port: u16 = parts
                    .next()
                    .and_then(|p| p.trim().parse().ok())
                    .unwrap_or(443);
                if port == 0 {
                    return Err("TCP port must be between 1 and 65535.".to_string());
                }
                extra_envs.push(("ROM_DIAG_HOST", host.clone()));
                extra_envs.push(("ROM_DIAG_PORT", port.to_string()));
                (
                    format!("Test-NetConnection {} -Port {}", host, port),
                    "powershell.exe",
                    vec![
                        "-NoProfile".into(),
                        "-NonInteractive".into(),
                        "-Command".into(),
                        "Test-NetConnection -ComputerName $env:ROM_DIAG_HOST -Port ([int]$env:ROM_DIAG_PORT) | Select-Object ComputerName, RemoteAddress, RemotePort, TcpTestSucceeded | Format-List".into(),
                    ],
                )
            }
            _ => return Err(format!("Unsupported diagnostic: {}", kind)),
        };

        let mut cmd = Command::new(program);
        cmd.args(&args).creation_flags(CREATE_NO_WINDOW);
        for (k, v) in extra_envs {
            cmd.env(k, v);
        }
        let out = cmd.output().map_err(|e| e.to_string())?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let combined = if stderr.is_empty() {
            stdout
        } else if stdout.is_empty() {
            stderr
        } else {
            format!("{}\n{}", stdout, stderr)
        };

        Ok(NetDiagResult {
            command_label: label,
            output: combined,
            ok: out.status.success(),
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (kind, target);
        Err("Network diagnostics are Windows-only.".to_string())
    }
}

pub fn lock_workstation() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::Shutdown::LockWorkStation;
        unsafe {
            LockWorkStation().map_err(|e| e.to_string())?;
        }
        Ok("Workstation locked.".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Lock workstation is Windows-only.".to_string())
    }
}
