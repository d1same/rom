use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

use crate::{security, win32};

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

/// Performs a fast, zero-API-key web search via DuckDuckGo HTML and returns clean top results.
pub async fn web_search(query: &str, max_results: usize) -> Result<WebSearchResponse, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("Enter a search query first.".to_string());
    }

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    let url = format!("https://html.duckduckgo.com/html/?q={}", percent_encode(q));
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Web search request failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Web search returned HTTP {}", resp.status()));
    }
    let raw_bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let capped = if raw_bytes.len() > 2 * 1024 * 1024 {
        &raw_bytes[..2 * 1024 * 1024]
    } else {
        &raw_bytes[..]
    };
    let html = String::from_utf8_lossy(capped).to_string();

    let link_re = Regex::new(
        r#"(?s)<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#,
    )
    .map_err(|e| e.to_string())?;
    let snip_re = Regex::new(
        r#"(?s)class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div|span)>"#,
    )
    .map_err(|e| e.to_string())?;

    let snippets: Vec<String> = snip_re
        .captures_iter(&html)
        .filter_map(|c| c.get(1).map(|m| strip_html_tags(m.as_str())))
        .collect();

    let mut results = Vec::new();
    for (idx, cap) in link_re.captures_iter(&html).enumerate() {
        if results.len() >= max_results.clamp(1, 8) {
            break;
        }
        let href = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let title_raw = cap.get(2).map(|m| m.as_str()).unwrap_or("");
        let title = strip_html_tags(title_raw);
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

    Ok(WebSearchResponse {
        query: q.to_string(),
        results,
    })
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

    // Curated MSP & Windows SysAdmin quick-launch dictionary
    let mapped: Option<(&str, &str)> = match low.as_str() {
        "teams" | "microsoft teams" | "ms teams" => Some(("msteams:", "Microsoft Teams")),
        "outlook" | "mail" | "email" => Some(("outlook:", "Microsoft Outlook")),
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
