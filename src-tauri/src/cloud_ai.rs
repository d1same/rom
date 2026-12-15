use crate::ai_requests::{local_token_limit, stream::{self, Format}};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::AppHandle;

use crate::diag;

const GEMINI_API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta/models";

/// Persistent HTTP/2 connection-pooled client so back-to-back voice, vision, and agent calls
/// reuse the warm TLS socket to Google Gemini (saves ~300-500ms handshake per call!).
/// Note: omits total-request `.timeout()` so long SSE streams never abort mid-sentence;
/// header timeouts are enforced via `tokio::time::timeout` around `.send()`.
fn shared_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(8))
                .read_timeout(Duration::from_secs(18))
                .redirect(reqwest::redirect::Policy::none())
                .pool_idle_timeout(Duration::from_secs(45))
                .pool_max_idle_per_host(6)
                .tcp_keepalive(Duration::from_secs(15))
                .tcp_nodelay(true)
                .build()
                .map_err(|e| format!("HTTP client error: {}", e))
        })
        .as_ref()
        .map_err(|e| e.clone())
}

/// Models discovered at runtime not to support `thinkingConfig.thinkingBudget` (self-healing cache).
fn unsupported_thinking_models() -> &'static Mutex<HashSet<String>> {
    static SET: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Tracks Google Gemini models that recently returned HTTP 429 so we automatically rotate
/// to a sibling GA Gemini model's quota bucket for 35 seconds.
fn rate_limited_models() -> &'static Mutex<HashMap<String, Instant>> {
    static MAP: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn mark_model_rate_limited(model: &str) {
    if let Ok(mut map) = rate_limited_models().lock() {
        map.insert(model.to_string(), Instant::now() + Duration::from_secs(35));
    }
}

fn is_model_rate_limited(model: &str) -> bool {
    if let Ok(mut map) = rate_limited_models().lock() {
        let now = Instant::now();
        map.retain(|_, until| *until > now);
        map.contains_key(model)
    } else {
        false
    }
}

/// Builds a Google-Gemini-only GA candidate chain so an HTTP 429 on one model
/// seamlessly rotates to GA Paid-tier siblings without ever switching to experimental models or Local AI.
pub fn build_gemini_quota_chain(primary: &str) -> Vec<String> {
    let siblings = [
        primary,
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.0-flash",
    ];
    let mut active: Vec<String> = Vec::new();
    let mut cooled: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for m in siblings {
        let trimmed = m.trim();
        if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
            continue;
        }
        if is_model_rate_limited(trimmed) {
            cooled.push(trimmed.to_string());
        } else {
            active.push(trimmed.to_string());
        }
    }
    if active.is_empty() {
        cooled
    } else {
        active.truncate(4);
        active
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiTestResult {
    pub ok: bool,
    pub model: String,
    pub latency_ms: u64,
    pub reply: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModelOption {
    pub id: String,
    pub display_name: String,
    pub description: String,
}

fn gemini_model_rank(id: &str) -> i32 {
    let low = id.to_ascii_lowercase();
    let mut score = 0;
    if low.starts_with("gemini-3.8") {
        score += 460;
    } else if low.starts_with("gemini-3.6") {
        score += 430;
    } else if low.starts_with("gemini-3.5") {
        score += 410;
    } else if low.starts_with("gemini-4-hydrogen") {
        score += 400;
    } else if low.starts_with("gemini-4") {
        score += 390;
    } else if low.starts_with("gemini-3") {
        score += 360;
    } else if low.starts_with("gemini-2.5") {
        score += 320;
    } else if low.starts_with("gemini-2.0") {
        score += 240;
    } else if low.starts_with("gemma-4") {
        score += 180;
    } else if low.starts_with("gemini-") {
        score += 120;
    }
    if low.contains("flash") && !low.contains("lite") {
        score += 35;
    }
    if low.contains("flash-lite") {
        score += 25;
    }
    if low.contains("preview") || low.contains("exp") {
        score -= 8;
    }
    score
}

/// Parses Google's `/v1beta/models` JSON response into clean, production Paid/GA Gemini models only
/// (filters out experimental/preview/dated clutter, Gemma, and non-chat models).
pub fn parse_gemini_models_json(raw: &str) -> Vec<GeminiModelOption> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Vec::new();
    };
    let Some(arr) = v.get("models").and_then(|m| m.as_array()) else {
        return Vec::new();
    };

    let mut out: Vec<GeminiModelOption> = Vec::new();
    for item in arr {
        let Some(full_name) = item.get("name").and_then(|n| n.as_str()) else {
            continue;
        };
        let id = full_name.strip_prefix("models/").unwrap_or(full_name).trim();
        let low = id.to_ascii_lowercase();

        // Keep ONLY production Gemini chat/vision models (exclude Gemma, legacy 1.x, experimental/preview snapshots)
        if !low.starts_with("gemini-") || low.starts_with("gemini-1.") {
            continue;
        }
        if low.contains("embedding")
            || low.contains("imagen")
            || low.contains("veo")
            || low.contains("tts")
            || low.contains("aqa")
            || low.contains("robotics")
            || low.contains("learnlm")
            || low.contains("tuning")
            || low.contains("live-")
            || low.contains("computer-use")
            || low.contains("audio")
            || low.contains("image-generation")
            || low.contains("-exp")
            || low.contains("experimental")
            || low.contains("preview")
            || low.ends_with("-latest")
            || low.ends_with("-001")
            || low.ends_with("-002")
        {
            continue;
        }
        let supports_gen = item
            .get("supportedGenerationMethods")
            .and_then(|m| m.as_array())
            .map(|methods| {
                methods
                    .iter()
                    .any(|x| x.as_str() == Some("generateContent"))
            })
            .unwrap_or(true);
        if !supports_gen {
            continue;
        }
        let display_name = item
            .get("displayName")
            .and_then(|d| d.as_str())
            .unwrap_or(id)
            .to_string();
        let description = item
            .get("description")
            .and_then(|d| d.as_str())
            .unwrap_or("")
            .chars()
            .take(120)
            .collect();
        out.push(GeminiModelOption {
            id: id.to_string(),
            display_name,
            description,
        });
    }

    out.sort_by(|a, b| {
        gemini_model_rank(&b.id)
            .cmp(&gemini_model_rank(&a.id))
            .then_with(|| a.id.cmp(&b.id))
    });
    out.truncate(12);
    out
}

/// Fetches the live list of production Google Gemini models available for the user's API key.
pub async fn list_gemini_models(api_key: &str) -> Result<Vec<GeminiModelOption>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Paste your Google AI Studio API key first.".to_string());
    }
    let client = shared_http_client()?;
    let resp = client
        .get(GEMINI_API_BASE)
        .header("x-goog-api-key", key)
        .send()
        .await
        .map_err(|e| format!("Could not reach Google Gemini models list: {}", e))?;

    let status = resp.status();
    let txt = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Could not fetch Gemini models (HTTP {}).", status.as_u16()));
    }
    Ok(parse_gemini_models_json(&txt))
}

/// Strictly validates Gemini model identifiers to prevent URL path injection.
pub fn validate_gemini_model(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("Invalid Gemini model name.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == '_')
    {
        return Err("Gemini model name contains unsupported characters.".to_string());
    }
    Ok(trimmed.to_string())
}

/// Extracts concatenated non-thought text delta from a single Gemini SSE `data: {...}` JSON payload.
pub fn extract_gemini_sse_text(json_str: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json_str).ok()?;
    let parts = v
        .get("candidates")?
        .get(0)?
        .get("content")?
        .get("parts")?
        .as_array()?;

    let mut out = String::new();
    for p in parts {
        // Never leak hidden model reasoning/thought chunks into spoken speech or JSON tool outputs
        if p.get("thought").and_then(|b| b.as_bool()) == Some(true) {
            continue;
        }
        if let Some(txt) = p.get("text").and_then(|t| t.as_str()) {
            out.push_str(txt);
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Model-generation-aware Gemini thinking configuration:
/// - Gemini 3+ / 4+: uses `thinkingLevel` (`"MINIMAL"` for Flash, `"LOW"` for Pro/Hydrogen)
/// - Gemini 2.5: uses `thinkingBudget` (`0` for Flash/Lite, `128` for Pro)
/// - Gemini 2.0 / Gemma / legacy: no `thinkingConfig`
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThinkingMode {
    Level(&'static str),
    Budget(u32),
    None,
}

pub fn recommended_thinking_mode(model: &str) -> ThinkingMode {
    let low = model.to_ascii_lowercase();
    if low.starts_with("gemma-") || low.starts_with("gemini-2.0") || low.starts_with("gemini-1.") {
        return ThinkingMode::None;
    }
    if low.starts_with("gemini-3") || low.starts_with("gemini-4") {
        if low.contains("flash") {
            return ThinkingMode::Level("MINIMAL");
        }
        return ThinkingMode::Level("LOW");
    }
    if low.starts_with("gemini-2.5") {
        if low.contains("flash") {
            return ThinkingMode::Budget(0);
        }
        return ThinkingMode::Budget(128);
    }
    ThinkingMode::None
}

fn apply_thinking_config(gen_cfg: &mut serde_json::Value, mode: ThinkingMode) {
    match mode {
        ThinkingMode::Level(lvl) => {
            gen_cfg["thinkingConfig"] = serde_json::json!({ "thinkingLevel": lvl });
        }
        ThinkingMode::Budget(budget) => {
            gen_cfg["thinkingConfig"] = serde_json::json!({ "thinkingBudget": budget });
        }
        ThinkingMode::None => {}
    }
}

fn detect_image_mime_and_clean(raw: &str) -> (&'static str, &str) {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("data:image/jpeg;base64,") {
        return ("image/jpeg", rest);
    }
    if let Some(rest) = trimmed.strip_prefix("data:image/jpg;base64,") {
        return ("image/jpeg", rest);
    }
    if let Some(rest) = trimmed.strip_prefix("data:image/webp;base64,") {
        return ("image/webp", rest);
    }
    if let Some(rest) = trimmed.strip_prefix("data:image/png;base64,") {
        return ("image/png", rest);
    }
    // Raw JPEG base64 always starts with "/9j/" (0xFF 0xD8 0xFF)
    if trimmed.starts_with("/9j/") {
        ("image/jpeg", trimmed)
    } else {
        ("image/png", trimmed)
    }
}

fn build_gemini_body(
    system_prompt: &str,
    user_prompt: &str,
    images_base64: Option<&[String]>,
    max_output_tokens: u32,
    thinking_mode: ThinkingMode,
) -> serde_json::Value {
    let mut parts: Vec<serde_json::Value> = Vec::new();
    if let Some(imgs) = images_base64 {
        for b64 in imgs.iter().take(2) {
            let (mime, clean) = detect_image_mime_and_clean(b64);
            if !clean.is_empty() {
                parts.push(serde_json::json!({
                    "inline_data": {
                        "mime_type": mime,
                        "data": clean
                    }
                }));
            }
        }
    }
    parts.push(serde_json::json!({ "text": user_prompt }));

    let mut gen_cfg = serde_json::json!({
        "temperature": 0.55,
        "maxOutputTokens": max_output_tokens
    });
    apply_thinking_config(&mut gen_cfg, thinking_mode);

    let mut body = serde_json::json!({
        "contents": [
            {
                "role": "user",
                "parts": parts
            }
        ],
        "generationConfig": gen_cfg
    });

    if !system_prompt.trim().is_empty() {
        body["system_instruction"] = serde_json::json!({
            "parts": [{ "text": system_prompt }]
        });
    }
    body
}

fn next_thinking_mode(mode: ThinkingMode, details: &str) -> Option<ThinkingMode> {
    let lower = details.to_ascii_lowercase();
    if !["thinking", "budget", "level"].iter().any(|key| lower.contains(key)) {
        return None;
    }
    match mode {
        ThinkingMode::None => None,
        ThinkingMode::Level("MINIMAL") => Some(ThinkingMode::Level("LOW")),
        _ => Some(ThinkingMode::None),
    }
}

fn configure_stream(body: &mut serde_json::Value, base_limit: u32, mode: ThinkingMode) {
    let config = &mut body["generationConfig"];
    // Thinking tokens count towards Gemini's output limit.
    config["maxOutputTokens"] = match mode {
        ThinkingMode::Level(_) | ThinkingMode::Budget(1..) => base_limit.max(1024),
        _ => base_limit,
    }.into();
    if let Some(map) = config.as_object_mut() {
        map.remove("thinkingConfig");
    }
    apply_thinking_config(config, mode);
}

/// One header budget includes candidate retries, error bodies and thinking-mode negotiation.
/// Streaming has separate progress deadlines so long answers can finish normally.
async fn begin_stream(
    key: &str, primary: &str, mut body: serde_json::Value, base_limit: u32,
) -> Result<reqwest::Response, String> {
    let client = shared_http_client()?;
    tokio::time::timeout(Duration::from_secs(22), async {
        let mut last_error = "Google Gemini request failed.".to_string();
        for model in build_gemini_quota_chain(primary) {
            let mut mode = if unsupported_thinking_models().lock().is_ok_and(|set| set.contains(&model)) {
                ThinkingMode::None
            } else {
                recommended_thinking_mode(&model)
            };
            let url = format!("{GEMINI_API_BASE}/{model}:streamGenerateContent?alt=sse");
            loop {
                configure_stream(&mut body, base_limit, mode);
                let started = Instant::now();
                let request = client.post(&url).header("x-goog-api-key", key).json(&body).send();
                let response = match tokio::time::timeout(Duration::from_secs(16), request).await {
                    Ok(Ok(r)) => r,
                    Ok(Err(e)) => {
                        last_error = format!("NETWORK_ERROR: Could not reach Google Gemini ({e})");
                        break;
                    }
                    Err(_) => {
                        last_error = "Google Gemini timed out before streaming.".into();
                        break;
                    }
                };
                let code = response.status().as_u16();
                diag::log_line("AI", &format!(
                    "model={model} mode={mode:?} HTTP {code} headers in {}ms",
                    started.elapsed().as_millis(),
                ));
                match code {
                    200..=299 => return Ok(response),
                    401 | 403 => return Err("Google Gemini rejected the API key. Check Settings -> Brain & Safety.".into()),
                    429 => {
                        mark_model_rate_limited(&model);
                        last_error = "Google Gemini rate limit reached. Try again shortly.".into();
                    }
                    404 => {
                        last_error = format!("Gemini model '{model}' was not found. Refresh Models in Settings -> Brain & Safety.");
                    }
                    _ => {
                        let details = response.text().await.unwrap_or_default();
                        if code == 400 {
                            if let Some(next) = next_thinking_mode(mode, &details) {
                                if next == ThinkingMode::None {
                                    if let Ok(mut set) = unsupported_thinking_models().lock() {
                                        set.insert(model.clone());
                                    }
                                }
                                mode = next;
                                continue;
                            }
                        }
                        last_error = format!("Google Gemini HTTP {code}: {}", details.chars().take(180).collect::<String>());
                    }
                }
                break;
            }
        }
        Err(last_error)
    }).await.map_err(|_| "Google Gemini timed out before streaming.".to_string())?
}

/// Streams a response from Google Gemini (AI Studio) with native Vision support,
/// HTTP/2 connection pooling, low-latency thinking budgets, and real-time `rom://ai-chunk` emission.
pub async fn stream_gemini(
    app: &AppHandle,
    api_key: &str,
    model_raw: &str,
    system_prompt: &str,
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
    request_id: &str,
) -> Result<String, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Google Gemini API key is not set. Add your free key in Settings -> Brain & Safety.".to_string());
    }
    let primary_model = validate_gemini_model(if model_raw.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        model_raw
    })?;

    let total_started = Instant::now();
    let limit = local_token_limit(request_id).unwrap_or(960);
    let body = build_gemini_body(
        system_prompt, user_prompt, images_base64.as_deref(), limit, ThinkingMode::None,
    );
    let resp = begin_stream(key, &primary_model, body, limit).await?;
    Ok(stream::receive(
        app, resp, Format::Gemini, false, request_id, total_started,
        tokio::time::Instant::now() + Duration::from_secs(18),
    ).await?.text)
}

/// Quick 1-click connection test for Google Gemini right inside Settings.
pub async fn test_gemini_connection(
    api_key: &str,
    model_raw: &str,
) -> Result<GeminiTestResult, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Paste your Google AI Studio API key first.".to_string());
    }
    let model = validate_gemini_model(if model_raw.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        model_raw
    })?;

    let url = format!("{}/{}:generateContent", GEMINI_API_BASE, model);
    let mode = recommended_thinking_mode(&model);
    let body = build_gemini_body(
        "Reply briefly in plain text.",
        "Say 'Rom is online.' in 3 words.",
        None,
        64,
        mode,
    );

    let client = shared_http_client()?;

    let started = Instant::now();
    let mut resp = client
        .post(&url)
        .header("x-goog-api-key", key)
        .header("content-type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach Google Gemini: {}", e))?;

    if resp.status().as_u16() == 400 && mode != ThinkingMode::None {
        let err_txt = resp.text().await.unwrap_or_default();
        let low_err = err_txt.to_ascii_lowercase();
        if low_err.contains("thinking") || low_err.contains("budget") || low_err.contains("level") {
            let retry_mode = match mode {
                ThinkingMode::Level("MINIMAL") => ThinkingMode::Level("LOW"),
                _ => {
                    if let Ok(mut set) = unsupported_thinking_models().lock() {
                        set.insert(model.clone());
                    }
                    ThinkingMode::None
                }
            };
            let retry_body = build_gemini_body(
                "Reply briefly in plain text.",
                "Say 'Rom is online.' in 3 words.",
                None,
                64,
                retry_mode,
            );
            resp = client
                .post(&url)
                .header("x-goog-api-key", key)
                .header("content-type", "application/json")
                .json(&retry_body)
                .send()
                .await
                .map_err(|e| format!("Could not reach Google Gemini: {}", e))?;
        } else {
            return Err(format!(
                "Gemini HTTP 400: {}",
                err_txt.chars().take(160).collect::<String>()
            ));
        }
    }

    let latency_ms = started.elapsed().as_millis() as u64;
    let status = resp.status();
    let txt = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let code = status.as_u16();
        if code == 401 || code == 403 {
            return Err("Invalid API key. Create a Paid / Ultra-linked key at aistudio.google.com/apikey.".to_string());
        }
        if code == 429 {
            return Err("Rate limit hit — verify your AI Studio key is on a Billing / Ultra-credit project.".to_string());
        }
        let snippet: String = txt.chars().take(160).collect();
        return Err(format!("Gemini HTTP {}: {}", code, snippet));
    }

    let reply = extract_gemini_sse_text(&txt).unwrap_or_else(|| "Connected!".to_string());
    Ok(GeminiTestResult {
        ok: true,
        model,
        latency_ms,
        reply: reply.trim().to_string(),
    })
}

/// Streams a JARVIS turn from Google Gemini with native `functionDeclarations` tool calling.
#[allow(clippy::too_many_arguments)]
pub async fn stream_gemini_jarvis_turn(
    app: &AppHandle,
    api_key: &str,
    model_raw: &str,
    system_prompt: &str,
    history: &[crate::jarvis_tools::JarvisChatMessage],
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
    allow_actions: bool,
    enable_tools: bool,
    request_id: &str,
) -> Result<crate::jarvis_tools::JarvisTurnResponse, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Google Gemini API key is not set. Add your key in Settings -> Brain & Safety.".to_string());
    }
    let primary_model = validate_gemini_model(if model_raw.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        model_raw
    })?;
    let total_started = Instant::now();

    let mut contents: Vec<serde_json::Value> = Vec::new();
    for h in history.iter().rev().take(8).rev() {
        let role = if h.role == "assistant" { "model" } else { "user" };
        if !h.content.trim().is_empty() {
            contents.push(serde_json::json!({
                "role": role,
                "parts": [{ "text": h.content }]
            }));
        }
    }
    let mut user_parts: Vec<serde_json::Value> = Vec::new();
    if let Some(ref imgs) = images_base64 {
        for b64 in imgs.iter().take(2) {
            let (mime, clean) = detect_image_mime_and_clean(b64);
            if !clean.is_empty() {
                user_parts.push(serde_json::json!({
                    "inline_data": { "mime_type": mime, "data": clean }
                }));
            }
        }
    }
    user_parts.push(serde_json::json!({ "text": user_prompt }));
    contents.push(serde_json::json!({ "role": "user", "parts": user_parts }));

    let mut body = serde_json::json!({
        "contents": contents,
        "generationConfig": { "temperature": 0.45 },
    });
    if !system_prompt.trim().is_empty() {
        body["system_instruction"] = serde_json::json!({
            "parts": [{ "text": system_prompt }]
        });
    }
    if enable_tools {
        body["tools"] = crate::jarvis_tools::gemini_jarvis_tools(allow_actions);
    }
    let resp = begin_stream(key, &primary_model, body, 420).await?;

    stream::receive(
        app, resp, Format::Gemini, enable_tools, request_id, total_started,
        tokio::time::Instant::now() + Duration::from_secs(18),
    ).await.map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_only_for_thinking_errors_and_resets_the_request_for_another_model() {
        let initial = ThinkingMode::Level("MINIMAL");
        assert_eq!(next_thinking_mode(initial, "Invalid image"), None);
        let fallback = next_thinking_mode(initial, "Thinking level unsupported").unwrap();
        assert_eq!(fallback, ThinkingMode::Level("LOW"));
        let mut body = build_gemini_body("Reply", "Hi", None, 420, initial);
        configure_stream(&mut body, 420, fallback);
        let config = &body["generationConfig"];
        assert_eq!(config["thinkingConfig"]["thinkingLevel"], "LOW");
        assert!(config["maxOutputTokens"].as_u64().unwrap() > 420);

        let off = next_thinking_mode(fallback, "Unsupported thinkingConfig").unwrap();
        configure_stream(&mut body, 420, off);
        let config = &body["generationConfig"];
        assert!(config.get("thinkingConfig").is_none());
        assert_eq!(config["maxOutputTokens"], 420);
        assert_eq!(next_thinking_mode(off, "Unsupported thinkingConfig"), None);
        assert_eq!(body["contents"][0]["parts"][0]["text"], "Hi");
    }

    #[test]
    fn validates_gemini_model_names() {
        assert_eq!(validate_gemini_model("gemini-2.5-flash").unwrap(), "gemini-2.5-flash");
        assert_eq!(
            validate_gemini_model("gemini-2.5-flash-lite").unwrap(),
            "gemini-2.5-flash-lite"
        );
        assert!(validate_gemini_model("../evil").is_err());
        assert!(validate_gemini_model("gemini?key=1").is_err());
        assert!(validate_gemini_model("").is_err());
    }

    #[test]
    fn extracts_text_from_gemini_sse_chunks() {
        let sample = r#"{"candidates":[{"content":{"parts":[{"thought":true,"text":"hidden"},{"text":"Hello "},{"text":"Rom!"}]}}]}"#;
        assert_eq!(extract_gemini_sse_text(sample).as_deref(), Some("Hello Rom!"));
        assert_eq!(extract_gemini_sse_text("{}"), None);
    }

    #[test]
    fn parses_and_sorts_gemini_model_list() {
        let raw = r#"{
            "models": [
                {"name": "models/text-embedding-004", "displayName": "Embed", "supportedGenerationMethods": ["embedContent"]},
                {"name": "models/gemini-2.5-flash-preview-05-20", "displayName": "Preview Clutter", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.0-flash-exp", "displayName": "Experimental Clutter", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.0-flash-001", "displayName": "Snapshot Clutter", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemma-3-27b-it", "displayName": "Gemma", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "displayName": "Gemini 2.5 Flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-4-hydrogen", "displayName": "Gemini 4 Hydrogen", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.8-flash", "displayName": "Gemini 3.8 Flash", "supportedGenerationMethods": ["generateContent"]}
            ]
        }"#;
        let list = parse_gemini_models_json(raw);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].id, "gemini-3.8-flash");
        assert_eq!(list[1].id, "gemini-4-hydrogen");
        assert_eq!(list[2].id, "gemini-2.5-flash");
    }

    #[test]
    fn picks_fast_thinking_budgets_and_detects_jpeg() {
        assert_eq!(recommended_thinking_mode("gemini-3.8-flash"), ThinkingMode::Level("MINIMAL"));
        assert_eq!(recommended_thinking_mode("gemini-4-hydrogen"), ThinkingMode::Level("LOW"));
        assert_eq!(recommended_thinking_mode("gemini-2.5-flash"), ThinkingMode::Budget(0));
        assert_eq!(recommended_thinking_mode("gemini-2.5-flash-lite"), ThinkingMode::Budget(0));
        assert_eq!(recommended_thinking_mode("gemini-2.5-pro"), ThinkingMode::Budget(128));
        assert_eq!(recommended_thinking_mode("gemini-2.0-flash"), ThinkingMode::None);
        assert_eq!(detect_image_mime_and_clean("/9j/4AAQSkZJRg==").0, "image/jpeg");
        assert_eq!(detect_image_mime_and_clean("iVBORw0KGgo=").0, "image/png");
    }

    #[test]
    fn builds_gemini_quota_chain_with_primary_first() {
        let chain = build_gemini_quota_chain("gemini-3.8-flash");
        assert_eq!(chain[0], "gemini-3.8-flash");
        assert!(chain.contains(&"gemini-2.5-flash-lite".to_string()));
        assert!(chain.len() <= 4);
    }
}
