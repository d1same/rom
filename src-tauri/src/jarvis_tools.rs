//! Native Structured Tool Calling & Fast Deterministic Math Evaluator for Rom JARVIS v2.
//!
//! Instead of fragile regex routing or hoping an LLM emits magic strings, Rom passes
//! native JSON-Schema `tools` definitions to Ollama (e.g. Gemma 4 / Qwen2.5-VL / Qwen3)
//! and Google Gemini (`functionDeclarations`). Models invoke tools directly with structured
//! arguments or stream a crisp 1-2 sentence spoken answer.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JarvisToolCall {
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JarvisTurnResponse {
    pub text: String,
    pub tool_calls: Vec<JarvisToolCall>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JarvisChatMessage {
    pub role: String, // "user" | "assistant"
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteSearchTarget {
    pub site_name: String,
    pub url: String,
    pub query: String,
}

fn encode_url_query_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 16);
    for b in raw.trim().as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{:02X}", other)),
        }
    }
    out
}

fn encode_url_path_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 16);
    for b in raw.trim().as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            other => out.push_str(&format!("%{:02X}", other)),
        }
    }
    out
}

/// Deterministically builds an exact HTTPS search-results URL for major websites
/// (API/URL-first desktop automation — 100% accurate, <1ms, zero fragile pixel clicking).
pub fn build_site_search_url(site: &str, query: &str) -> Result<SiteSearchTarget, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("Search query cannot be empty.".to_string());
    }
    let clean_site = site
        .trim()
        .to_lowercase()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_start_matches("www.")
        .trim_end_matches('/')
        .to_string();
    if clean_site.is_empty() {
        return Err("Website name cannot be empty.".to_string());
    }

    let q_enc = encode_url_query_component(q);
    let path_enc = encode_url_path_segment(q);

    let (site_name, url) = match clean_site.as_str() {
        "amazon" | "amazon.com" | "amzn" => ("Amazon", format!("https://www.amazon.com/s?k={}", q_enc)),
        "youtube" | "youtube.com" | "yt" => ("YouTube", format!("https://www.youtube.com/results?search_query={}", q_enc)),
        "google" | "google.com" => ("Google", format!("https://www.google.com/search?q={}", q_enc)),
        "ebay" | "ebay.com" => ("eBay", format!("https://www.ebay.com/sch/i.html?_nkw={}", q_enc)),
        "walmart" | "walmart.com" => ("Walmart", format!("https://www.walmart.com/search?q={}", q_enc)),
        "best buy" | "bestbuy" | "bestbuy.com" => ("Best Buy", format!("https://www.bestbuy.com/site/searchpage.jsp?st={}", q_enc)),
        "target" | "target.com" => ("Target", format!("https://www.target.com/s?searchTerm={}", q_enc)),
        "costco" | "costco.com" => ("Costco", format!("https://www.costco.com/CatalogSearch?keyword={}", q_enc)),
        "newegg" | "newegg.com" => ("Newegg", format!("https://www.newegg.com/p/pl?d={}", q_enc)),
        "home depot" | "homedepot" | "homedepot.com" => ("Home Depot", format!("https://www.homedepot.com/s/{}", path_enc)),
        "lowes" | "lowe's" | "lowes.com" => ("Lowe's", format!("https://www.lowes.com/search?searchTerm={}", q_enc)),
        "etsy" | "etsy.com" => ("Etsy", format!("https://www.etsy.com/search?q={}", q_enc)),
        "microcenter" | "micro center" | "microcenter.com" => ("Micro Center", format!("https://www.microcenter.com/search/search_results.aspx?Ntt={}", q_enc)),
        "bhphoto" | "b&h" | "bhphotovideo" | "bhphotovideo.com" => ("B&H Photo", format!("https://www.bhphotovideo.com/c/search?q={}", q_enc)),
        "reddit" | "reddit.com" => ("Reddit", format!("https://www.reddit.com/search/?q={}", q_enc)),
        "github" | "github.com" => ("GitHub", format!("https://github.com/search?q={}", q_enc)),
        "wikipedia" | "wiki" | "wikipedia.org" => ("Wikipedia", format!("https://en.wikipedia.org/w/index.php?search={}", q_enc)),
        "bing" | "bing.com" => ("Bing", format!("https://www.bing.com/search?q={}", q_enc)),
        "duckduckgo" | "ddg" | "duckduckgo.com" => ("DuckDuckGo", format!("https://duckduckgo.com/?q={}", q_enc)),
        "maps" | "google maps" | "googlemaps" => ("Google Maps", format!("https://www.google.com/maps/search/{}", path_enc)),
        "linkedin" | "linkedin.com" => ("LinkedIn", format!("https://www.linkedin.com/search/results/all/?keywords={}", q_enc)),
        "stackoverflow" | "stack overflow" | "stackoverflow.com" => ("Stack Overflow", format!("https://stackoverflow.com/search?q={}", q_enc)),
        "imdb" | "imdb.com" => ("IMDb", format!("https://www.imdb.com/find/?q={}", q_enc)),
        "spotify" | "open.spotify.com" => ("Spotify", format!("https://open.spotify.com/search/{}", path_enc)),
        "netflix" | "netflix.com" => ("Netflix", format!("https://www.netflix.com/search?q={}", q_enc)),
        "twitch" | "twitch.tv" => ("Twitch", format!("https://www.twitch.tv/search?term={}", q_enc)),
        "x" | "twitter" | "x.com" | "twitter.com" => ("X", format!("https://x.com/search?q={}", q_enc)),
        "npm" | "npmjs" | "npmjs.com" => ("npm", format!("https://www.npmjs.com/search?q={}", q_enc)),
        "crates" | "crates.io" => ("crates.io", format!("https://crates.io/search?q={}", q_enc)),
        "microsoft learn" | "ms learn" | "mslearn" | "learn.microsoft.com" => ("Microsoft Learn", format!("https://learn.microsoft.com/en-us/search/?terms={}", q_enc)),
        "apple" | "apple.com" => ("Apple", format!("https://www.apple.com/us/search/{}", path_enc)),
        "mdn" | "developer.mozilla.org" => ("MDN", format!("https://developer.mozilla.org/en-US/search?q={}", q_enc)),
        "powershell gallery" | "psgallery" => ("PowerShell Gallery", format!("https://www.powershellgallery.com/packages?q={}", q_enc)),
        "cve" | "nvd" => ("NVD CVE", format!("https://nvd.nist.gov/vuln/search/results?query={}", q_enc)),
        "yelp" | "yelp.com" => ("Yelp", format!("https://www.yelp.com/search?find_desc={}", q_enc)),
        "zillow" | "zillow.com" => ("Zillow", format!("https://www.zillow.com/homes/{}_rb/", path_enc)),
        "gmail" | "mail.google.com" | "google mail" => ("Gmail", format!("https://mail.google.com/mail/u/0/#search/{}", q_enc)),
        "outlook web" | "owa" | "outlook.office.com" => ("Outlook Web", format!("https://outlook.office.com/mail/search/{}", path_enc)),
        other => {
            // If it looks like a real public domain (e.g. "ikea.com", "nike.com"), run a clean site-scoped Google search
            if other.contains('.')
                && !other.contains(' ')
                && !other.contains('/')
                && other.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
            {
                let scoped = encode_url_query_component(&format!("site:{} {}", other, q));
                return Ok(SiteSearchTarget {
                    site_name: other.to_string(),
                    url: format!("https://www.google.com/search?q={}", scoped),
                    query: q.to_string(),
                });
            }
            return Err(format!("Unsupported direct site '{}'", site.trim()));
        }
    };

    Ok(SiteSearchTarget {
        site_name: site_name.to_string(),
        url,
        query: q.to_string(),
    })
}

/// Core lean tool schema in OpenAI / Ollama format (zero-bloat so models pick cleanly).
pub fn ollama_jarvis_tools(allow_actions: bool) -> Value {
    let mut tools = vec![
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "search_website",
                "description": "Instantly open search results on a major website in the browser (Amazon, YouTube, Google, eBay, Walmart, Best Buy, Target, Costco, Newegg, Micro Center, Reddit, GitHub, Wikipedia, Google Maps, Spotify, Netflix, LinkedIn, Stack Overflow, Apple, etc.). ALWAYS prefer this over act_on_screen when the user wants to search a known website (e.g. 'search for mac mini on amazon').",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "site": {
                            "type": "string",
                            "description": "Website name (e.g. 'amazon', 'youtube', 'google', 'best buy', 'ebay', 'reddit')."
                        },
                        "query": {
                            "type": "string",
                            "description": "Exact item or topic to search for (e.g. 'mac mini', 'usb-c cable')."
                        }
                    },
                    "required": ["site", "query"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "switch_to_app_or_tab",
                "description": "Bring a buried/minimized Windows app OR a background browser tab (e.g. 'halo', 'it glue', 'n-able', 'outlook', 'gmail', 'teams', 'amazon', 'excel') directly to the foreground so the user or Rom can see and work in it.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target": {
                            "type": "string",
                            "description": "App name or browser tab name (e.g. 'halo', 'outlook', 'gmail', 'it glue', 'n-able', 'teams')."
                        }
                    },
                    "required": ["target"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "check_outlook",
                "description": "Read unread emails, search emails, check today/upcoming calendar meetings, or prepare an unsent email draft across Classic Outlook AND New Outlook (automatically confirms with the user before writing/sending drafts). For Gmail searches, use search_website(site='gmail', query=...).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "mode": {
                            "type": "string",
                            "enum": ["unread_emails", "search_emails", "today_calendar", "create_draft"],
                            "description": "Outlook operation to perform."
                        },
                        "query": {
                            "type": "string",
                            "description": "Search keywords when mode is 'search_emails'."
                        },
                        "to": {
                            "type": "string",
                            "description": "Recipient name or email when mode is 'create_draft'."
                        },
                        "subject": {
                            "type": "string",
                            "description": "Email subject when mode is 'create_draft'."
                        },
                        "body": {
                            "type": "string",
                            "description": "Plain-text email body when mode is 'create_draft'."
                        }
                    },
                    "required": ["mode"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "network_check",
                "description": "Run a fast, safe read-only Windows network diagnostic: ping a host, look up DNS records, inspect local IP/network info, or test a TCP port (e.g. 'example.com:443').",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "kind": {
                            "type": "string",
                            "enum": ["ping", "dns", "ip", "port"],
                            "description": "Diagnostic type."
                        },
                        "target": {
                            "type": "string",
                            "description": "Hostname, IP address, or host:port (optional for 'ip')."
                        }
                    },
                    "required": ["kind"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "calculate",
                "description": "Compute exact math, arithmetic, percentages, or conversions (e.g. '24 * 18', '15% of 320', '(1200 + 450) / 3'). Always use this for math instead of estimating.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "expression": {
                            "type": "string",
                            "description": "Math expression using numbers, +, -, *, /, ^, %, parentheses, or 'X% of Y'."
                        }
                    },
                    "required": ["expression"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "open_app_or_url",
                "description": "Launch a Windows desktop app (e.g. 'chrome', 'spotify', 'outlook', 'calculator', 'notepad') OR open a website URL directly (e.g. 'https://www.amazon.com').",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target": {
                            "type": "string",
                            "description": "App name or https:// URL to open."
                        }
                    },
                    "required": ["target"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "web_lookup",
                "description": "Search the live internet for fresh facts, news, weather, prices, error codes, or documentation. Do NOT use this when the user wants you to search inside an already-open website on their screen — use act_on_screen for that.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "description": "Concise search query."
                        }
                    },
                    "required": ["query"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "remember_fact",
                "description": "Save or update a durable personal preference, workflow rule, or fact about the user in long-term memory.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "Short 2-5 word memory title." },
                        "fact": { "type": "string", "description": "Concise factual statement to remember." },
                        "category": {
                            "type": "string",
                            "enum": ["preference", "fact", "workflow", "client_env"],
                            "description": "Memory category."
                        }
                    },
                    "required": ["title", "fact", "category"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "schedule_reminder",
                "description": "Schedule a one-shot or recurring reminder/routine for the user.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "What to remind the user about." },
                        "minutes_from_now": { "type": "number", "description": "Minutes from now until due (e.g. 15, 60)." },
                        "repeat_rule": {
                            "type": "string",
                            "enum": ["none", "daily", "weekdays"],
                            "description": "Optional repeat cadence."
                        }
                    },
                    "required": ["title", "minutes_from_now"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "inspect_screen",
                "description": "Capture and read what is currently visible on the user's active screen or a named window (e.g. 'amazon', 'outlook', 'monitor 2') when you need visual context to answer.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_hint": {
                            "type": "string",
                            "description": "Optional app, website, or monitor name (leave empty for active window)."
                        }
                    }
                }
            }
        }),
    ];

    if allow_actions {
        tools.insert(
            0,
            serde_json::json!({
                "type": "function",
                "function": {
                    "name": "act_on_screen",
                    "description": "Interact directly with an ALREADY-OPEN desktop app or custom web page on screen: click a specific product/button/link, scroll through tickets/emails/results, search inside a custom/internal website (like HaloPSA/Jira/Outlook), fill a form, or type a reply. For searching major sites like Amazon/YouTube/Google, prefer search_website instead. ALWAYS call a tool instead of explaining manual steps.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "goal": {
                                "type": "string",
                                "description": "Clear, concrete task to execute on screen (e.g. 'Search for USB-C cable on Amazon', 'Scroll down this ticket and summarize it')."
                            },
                            "target_app": {
                                "type": "string",
                                "description": "Optional app or website name visible in a window title (e.g. 'amazon', 'youtube', 'chrome', 'outlook')."
                            }
                        },
                        "required": ["goal"]
                    }
                }
            }),
        );
    }

    Value::Array(tools)
}

/// Same tool schemas formatted for Google Gemini `v1beta` `tools: [{ functionDeclarations: [...] }]`.
pub fn gemini_jarvis_tools(allow_actions: bool) -> Value {
    let arr = ollama_jarvis_tools(allow_actions);
    let decls: Vec<Value> = arr
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|item| item.get("function").cloned())
        .collect();
    serde_json::json!([{ "functionDeclarations": decls }])
}

// =========================================================================
// FAST ZERO-DEPENDENCY DETERMINISTIC MATH EVALUATOR (<0.1ms)
// =========================================================================

const MAX_MATH_LEN: usize = 256;
const MAX_MATH_DEPTH: usize = 64;

/// Evaluates arithmetic expressions safely without eval/shells:
/// supports `+`, `-`, `*`, `/`, `^`, parentheses, decimals, and `X% of Y` / `X%`.
pub fn evaluate_math_expression(raw: &str) -> Result<String, String> {
    use std::sync::OnceLock;
    static PCT_OF_RE: OnceLock<regex::Regex> = OnceLock::new();
    static PCT_SOLO_RE: OnceLock<regex::Regex> = OnceLock::new();
    static LEAD_RE: OnceLock<regex::Regex> = OnceLock::new();

    if raw.len() > MAX_MATH_LEN {
        return Err("Math expression is too long (max 256 characters).".to_string());
    }
    let mut s = raw
        .trim()
        .replace(',', "")
        .replace('×', "*")
        .replace('÷', "/")
        .replace('−', "-");

    // Normalize natural phrasing: "15% of 240" -> "(15 / 100) * 240"
    let pct_re = PCT_OF_RE.get_or_init(|| {
        regex::Regex::new(r"(?i)(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)").unwrap()
    });
    s = pct_re.replace_all(&s, "(($1 / 100) * $2)").to_string();

    // Normalize trailing standalone percent: "20%" -> "(20 / 100)"
    let pct_solo = PCT_SOLO_RE.get_or_init(|| regex::Regex::new(r"(\d+(?:\.\d+)?)\s*%").unwrap());
    s = pct_solo.replace_all(&s, "($1 / 100)").to_string();

    // Strip natural leading words like "what is", "calculate", "="
    let lead_re = LEAD_RE.get_or_init(|| {
        regex::Regex::new(r"(?i)^(?:what(?:'s|\s+is)\s+|calculate\s+|compute\s+|solve\s+)").unwrap()
    });
    s = lead_re.replace(&s, "").trim().trim_end_matches(['?', '=', '.']).to_string();

    let tokens = tokenize_math(&s)?;
    let mut pos = 0usize;
    let val = parse_expr(&tokens, &mut pos, 0)?;
    if pos != tokens.len() {
        return Err("Unexpected characters in math expression.".to_string());
    }
    if !val.is_finite() {
        return Err("Math result is undefined (division by zero or overflow).".to_string());
    }
    if (val - val.round()).abs() < 1e-9 && val.abs() < 1e15 {
        Ok(format!("{}", val.round() as i64))
    } else {
        let formatted = format!("{:.6}", val);
        Ok(formatted.trim_end_matches('0').trim_end_matches('.').to_string())
    }
}

#[derive(Debug, Clone)]
enum MathTok {
    Num(f64),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
}

fn tokenize_math(input: &str) -> Result<Vec<MathTok>, String> {
    let bytes = input.as_bytes();
    let mut i = 0;
    let mut out = Vec::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b.is_ascii_digit() || b == b'.' {
            let start = i;
            let mut saw_dot = b == b'.';
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_digit() || (bytes[i] == b'.' && !saw_dot)) {
                if bytes[i] == b'.' {
                    saw_dot = true;
                }
                i += 1;
            }
            let num: f64 = input[start..i]
                .parse()
                .map_err(|_| format!("Invalid number '{}'", &input[start..i]))?;
            out.push(MathTok::Num(num));
            continue;
        }
        match b {
            b'+' => out.push(MathTok::Plus),
            b'-' => out.push(MathTok::Minus),
            b'*' => out.push(MathTok::Star),
            b'/' => out.push(MathTok::Slash),
            b'^' => out.push(MathTok::Caret),
            b'(' => out.push(MathTok::LParen),
            b')' => out.push(MathTok::RParen),
            _ => return Err(format!("Unsupported math token '{}'", b as char)),
        }
        i += 1;
    }
    if out.is_empty() {
        return Err("Empty math expression.".to_string());
    }
    Ok(out)
}

fn parse_expr(toks: &[MathTok], pos: &mut usize, depth: usize) -> Result<f64, String> {
    if depth > MAX_MATH_DEPTH {
        return Err("Math expression is too deeply nested.".to_string());
    }
    let mut left = parse_term(toks, pos, depth + 1)?;
    while *pos < toks.len() {
        match toks[*pos] {
            MathTok::Plus => {
                *pos += 1;
                left += parse_term(toks, pos, depth + 1)?;
            }
            MathTok::Minus => {
                *pos += 1;
                left -= parse_term(toks, pos, depth + 1)?;
            }
            _ => break,
        }
    }
    Ok(left)
}

fn parse_term(toks: &[MathTok], pos: &mut usize, depth: usize) -> Result<f64, String> {
    if depth > MAX_MATH_DEPTH {
        return Err("Math expression is too deeply nested.".to_string());
    }
    let mut left = parse_unary(toks, pos, depth + 1)?;
    while *pos < toks.len() {
        match toks[*pos] {
            MathTok::Star => {
                *pos += 1;
                left *= parse_unary(toks, pos, depth + 1)?;
            }
            MathTok::Slash => {
                *pos += 1;
                let r = parse_unary(toks, pos, depth + 1)?;
                if r == 0.0 {
                    return Err("Division by zero.".to_string());
                }
                left /= r;
            }
            _ => break,
        }
    }
    Ok(left)
}

// Standard mathematical precedence: `-2^2 == -(2^2) == -4`, while `2^-3 == 0.125`.
fn parse_unary(toks: &[MathTok], pos: &mut usize, depth: usize) -> Result<f64, String> {
    if depth > MAX_MATH_DEPTH {
        return Err("Math expression is too deeply nested.".to_string());
    }
    if *pos < toks.len() {
        match toks[*pos] {
            MathTok::Plus => {
                *pos += 1;
                return parse_unary(toks, pos, depth + 1);
            }
            MathTok::Minus => {
                *pos += 1;
                return Ok(-parse_unary(toks, pos, depth + 1)?);
            }
            _ => {}
        }
    }
    parse_power(toks, pos, depth + 1)
}

fn parse_power(toks: &[MathTok], pos: &mut usize, depth: usize) -> Result<f64, String> {
    if depth > MAX_MATH_DEPTH {
        return Err("Math expression is too deeply nested.".to_string());
    }
    let base = parse_primary(toks, pos, depth + 1)?;
    if *pos < toks.len() && matches!(toks[*pos], MathTok::Caret) {
        *pos += 1;
        let exp = parse_unary(toks, pos, depth + 1)?;
        return Ok(base.powf(exp));
    }
    Ok(base)
}

fn parse_primary(toks: &[MathTok], pos: &mut usize, depth: usize) -> Result<f64, String> {
    if depth > MAX_MATH_DEPTH {
        return Err("Math expression is too deeply nested.".to_string());
    }
    if *pos >= toks.len() {
        return Err("Unexpected end of math expression.".to_string());
    }
    match toks[*pos] {
        MathTok::Num(n) => {
            *pos += 1;
            Ok(n)
        }
        MathTok::LParen => {
            *pos += 1;
            let val = parse_expr(toks, pos, depth + 1)?;
            if *pos >= toks.len() || !matches!(toks[*pos], MathTok::RParen) {
                return Err("Missing closing parenthesis.".to_string());
            }
            *pos += 1;
            Ok(val)
        }
        _ => Err("Expected number or '('.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_exact_arithmetic_and_percentages() {
        assert_eq!(evaluate_math_expression("24 * 18").unwrap(), "432");
        assert_eq!(evaluate_math_expression("(1200 + 450) / 3").unwrap(), "550");
        assert_eq!(evaluate_math_expression("15% of 240").unwrap(), "36");
        assert_eq!(evaluate_math_expression("2^10").unwrap(), "1024");
        assert_eq!(evaluate_math_expression("-2^2").unwrap(), "-4");
        assert_eq!(evaluate_math_expression("2^-3").unwrap(), "0.125");
        assert!(evaluate_math_expression("10 / 0").is_err());
        let deep = format!("{}1{}", "(".repeat(90), ")".repeat(90));
        assert!(evaluate_math_expression(&deep).is_err());
        let too_long = "1+".repeat(150);
        assert!(evaluate_math_expression(&too_long).is_err());
    }

    #[test]
    fn builds_ollama_and_gemini_tool_schemas() {
        let on = ollama_jarvis_tools(true);
        assert_eq!(on.as_array().unwrap().len(), 11);
        let off = ollama_jarvis_tools(false);
        assert_eq!(off.as_array().unwrap().len(), 10);
        let gem = gemini_jarvis_tools(true);
        assert_eq!(gem[0]["functionDeclarations"].as_array().unwrap().len(), 11);
    }

    #[test]
    fn builds_deterministic_site_search_urls() {
        let amz = build_site_search_url("Amazon", "mac mini m4").unwrap();
        assert_eq!(amz.site_name, "Amazon");
        assert_eq!(amz.url, "https://www.amazon.com/s?k=mac+mini+m4");

        let yt = build_site_search_url("youtube", "rust async").unwrap();
        assert_eq!(yt.url, "https://www.youtube.com/results?search_query=rust+async");

        let bb = build_site_search_url("best buy", "mac mini & cable").unwrap();
        assert_eq!(
            bb.url,
            "https://www.bestbuy.com/site/searchpage.jsp?st=mac+mini+%26+cable"
        );

        let domain = build_site_search_url("ikea.com", "standing desk").unwrap();
        assert!(domain.url.starts_with("https://www.google.com/search?q=site%3Aikea.com+"));

        assert!(build_site_search_url("this page", "mac mini").is_err());
        assert!(build_site_search_url("amazon", "   ").is_err());
    }
}
