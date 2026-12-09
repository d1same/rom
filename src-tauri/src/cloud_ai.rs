use futures_util::StreamExt;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::diag;
use crate::ollama::AiChunkEvent;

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

    let is_fast_turn = request_id.starts_with("orb-voice-")
        || request_id.starts_with("agent-")
        || request_id.starts_with("locate-");
    let base_max_tokens = if is_fast_turn { 420 } else { 960 };

    let candidates = build_gemini_quota_chain(&primary_model);
    let client = shared_http_client()?;
    let mut selected_resp: Option<(reqwest::Response, String, Instant)> = None;
    let mut last_err = String::new();
    let total_started = Instant::now();
    let img_count = images_base64.as_ref().map(|v| v.len()).unwrap_or(0);
    let img_kb: usize = images_base64
        .as_ref()
        .map(|v| v.iter().map(|s| s.len() / 1024).sum())
        .unwrap_or(0);
    diag::log_line(
        "AI",
        &format!(
            "stream_gemini start req={} primary={} imgs={}({}KB) prompt_chars={}",
            request_id,
            primary_model,
            img_count,
            img_kb,
            user_prompt.len()
        ),
    );

    for model in candidates {
        // Hard 22-second wall-clock cap across candidate retries so Kibo never sits in "Thinking..." for minutes!
        if total_started.elapsed() > Duration::from_secs(22) {
            diag::log_line("AI", &format!("stream_gemini budget exceeded ({}ms) req={}", total_started.elapsed().as_millis(), request_id));
            if last_err.is_empty() {
                last_err = "Google Gemini timed out before responding.".to_string();
            }
            break;
        }
        let skip_thinking_cfg = unsupported_thinking_models()
            .lock()
            .map(|s| s.contains(&model))
            .unwrap_or(false);
        let mut thinking_mode = if skip_thinking_cfg {
            ThinkingMode::None
        } else {
            recommended_thinking_mode(&model)
        };
        // Gemini's maxOutputTokens includes hidden thinking tokens; give thinking models headroom so visible text isn't starved!
        let max_tokens = match thinking_mode {
            ThinkingMode::Level(_) | ThinkingMode::Budget(1..) => base_max_tokens.max(1024),
            _ => base_max_tokens,
        };

        let attempt_started = Instant::now();
        let url = format!("{}/{}:streamGenerateContent?alt=sse", GEMINI_API_BASE, model);
        let mut resp = {
            let body = build_gemini_body(
                system_prompt,
                user_prompt,
                images_base64.as_deref(),
                max_tokens,
                thinking_mode,
            );
            match tokio::time::timeout(
                Duration::from_secs(16),
                client
                    .post(&url)
                    .header("x-goog-api-key", key)
                    .header("content-type", "application/json")
                    .json(&body)
                    .send(),
            )
            .await
            {
                Ok(Ok(r)) => r,
                Ok(Err(e)) => {
                    diag::log_line(
                        "AI",
                        &format!("model={} network_err in {}ms: {}", model, attempt_started.elapsed().as_millis(), e),
                    );
                    last_err = format!("NETWORK_ERROR: Could not reach Google Gemini ({})", e);
                    continue;
                }
                Err(_) => {
                    diag::log_line(
                        "AI",
                        &format!("model={} header_timeout in {}ms", model, attempt_started.elapsed().as_millis()),
                    );
                    last_err = "NETWORK_ERROR: Google Gemini timed out before streaming.".to_string();
                    continue;
                }
            }
        };

        // Self-healing step-down if a model rejects MINIMAL -> try LOW -> only then strip thinkingConfig
        if resp.status().as_u16() == 400 && thinking_mode != ThinkingMode::None {
            let err_body = resp.text().await.unwrap_or_default();
            diag::log_line(
                "AI",
                &format!(
                    "model={} mode={:?} HTTP 400 in {}ms: {}",
                    model,
                    thinking_mode,
                    attempt_started.elapsed().as_millis(),
                    err_body.chars().take(160).collect::<String>()
                ),
            );
            let low_err = err_body.to_ascii_lowercase();
            if low_err.contains("thinking") || low_err.contains("budget") || low_err.contains("level") {
                let fallback_mode = match thinking_mode {
                    ThinkingMode::Level("MINIMAL") => ThinkingMode::Level("LOW"),
                    _ => {
                        if let Ok(mut set) = unsupported_thinking_models().lock() {
                            set.insert(model.clone());
                        }
                        ThinkingMode::None
                    }
                };
                thinking_mode = fallback_mode;
                let body = build_gemini_body(
                    system_prompt,
                    user_prompt,
                    images_base64.as_deref(),
                    max_tokens,
                    thinking_mode,
                );
                resp = match client
                    .post(&url)
                    .header("x-goog-api-key", key)
                    .header("content-type", "application/json")
                    .json(&body)
                    .send()
                    .await
                {
                    Ok(r) => r,
                    Err(e) => {
                        last_err = format!("NETWORK_ERROR: Could not reach Google Gemini ({})", e);
                        continue;
                    }
                };
                // If LOW also returned 400, strip thinkingConfig and cache
                if resp.status().as_u16() == 400 && thinking_mode != ThinkingMode::None {
                    let err2 = resp.text().await.unwrap_or_default();
                    diag::log_line(
                        "AI",
                        &format!(
                            "model={} retry_mode={:?} HTTP 400: {}",
                            model,
                            thinking_mode,
                            err2.chars().take(140).collect::<String>()
                        ),
                    );
                    if let Ok(mut set) = unsupported_thinking_models().lock() {
                        set.insert(model.clone());
                    }
                    let body = build_gemini_body(
                        system_prompt,
                        user_prompt,
                        images_base64.as_deref(),
                        max_tokens,
                        ThinkingMode::None,
                    );
                    resp = match client
                        .post(&url)
                        .header("x-goog-api-key", key)
                        .header("content-type", "application/json")
                        .json(&body)
                        .send()
                        .await
                    {
                        Ok(r) => r,
                        Err(e) => {
                            last_err = format!("NETWORK_ERROR: Could not reach Google Gemini ({})", e);
                            continue;
                        }
                    };
                }
            } else {
                last_err = format!(
                    "Google Gemini HTTP 400: {}",
                    err_body.chars().take(180).collect::<String>()
                );
                continue;
            }
        }

        let status = resp.status();
        if status.is_success() {
            diag::log_line(
                "AI",
                &format!(
                    "model={} mode={:?} HTTP 200 headers in {}ms",
                    model,
                    thinking_mode,
                    attempt_started.elapsed().as_millis()
                ),
            );
            selected_resp = Some((resp, model, attempt_started));
            break;
        }

        let code = status.as_u16();
        let err_body = resp.text().await.unwrap_or_default();
        diag::log_line(
            "AI",
            &format!(
                "model={} HTTP {} in {}ms: {}",
                model,
                code,
                attempt_started.elapsed().as_millis(),
                err_body.chars().take(160).collect::<String>()
            ),
        );
        if code == 401 || code == 403 {
            return Err("Google Gemini rejected the API key. Double-check your AI Studio key in Settings -> Brain & Safety.".to_string());
        }
        if code == 429 {
            mark_model_rate_limited(&model);
            last_err = "Google Gemini rate limit reached. Make sure your AI Studio API key is linked to your Paid / Google AI Ultra billing project.".to_string();
            continue;
        }
        if code == 404 {
            last_err = format!("Gemini model '{}' was not found. Click Refresh Models in Settings -> Brain & Safety.", model);
            continue;
        }
        let snippet: String = err_body.chars().take(180).collect();
        last_err = format!("Google Gemini HTTP {}: {}", code, snippet);
    }

    let Some((resp, active_model, _attempt_started)) = selected_resp else {
        diag::log_line("AI", &format!("stream_gemini FAILED req={}: {}", request_id, last_err));
        return Err(if last_err.is_empty() {
            "Google Gemini request failed.".to_string()
        } else {
            last_err
        });
    };

    let mut full = String::new();
    let mut byte_buf: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    let mut first_chunk_ms: Option<u128> = None;

    while let Some(chunk_res) = match tokio::time::timeout(Duration::from_secs(18), stream.next()).await {
        Ok(opt) => opt,
        Err(_) => {
            diag::log_line("AI", &format!("stream_gemini chunk TIMEOUT req={} model={} after {}ms", request_id, active_model, total_started.elapsed().as_millis()));
            return Err("Google Gemini stream timed out while waiting for tokens.".to_string());
        }
    } {
        let bytes = chunk_res.map_err(|e| format!("NETWORK_ERROR: Stream interrupted ({})", e))?;
        byte_buf.extend_from_slice(&bytes);

        while let Some(nl) = byte_buf.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = byte_buf.drain(..=nl).collect();
            let line = String::from_utf8_lossy(&raw_line).trim().to_string();
            if let Some(payload) = line.strip_prefix("data:") {
                let json_str = payload.trim();
                if json_str.is_empty() || json_str == "[DONE]" {
                    continue;
                }
                if let Some(delta) = extract_gemini_sse_text(json_str) {
                    if first_chunk_ms.is_none() {
                        first_chunk_ms = Some(total_started.elapsed().as_millis());
                    }
                    full.push_str(&delta);
                    let _ = app.emit(
                        "rom://ai-chunk",
                        AiChunkEvent {
                            request_id: request_id.to_string(),
                            delta,
                            done: false,
                        },
                    );
                }
            }
        }
    }

    diag::log_line(
        "AI",
        &format!(
            "stream_gemini done req={} model={} first_chunk={}ms total={}ms chars={}",
            request_id,
            active_model,
            first_chunk_ms.unwrap_or(0),
            total_started.elapsed().as_millis(),
            full.len()
        ),
    );

    let _ = app.emit(
        "rom://ai-chunk",
        AiChunkEvent {
            request_id: request_id.to_string(),
            delta: String::new(),
            done: true,
        },
    );

    Ok(full)
}

/// Ultra-fast (~300-450ms), studio-accurate native audio transcription via Google Gemini!
/// Replaces slow CPU Whisper cold-loads and inaccurate Windows SAPI dictation when Gemini is active.
pub async fn transcribe_audio_with_gemini(
    api_key: &str,
    model_raw: &str,
    wav_base64: &str,
) -> Result<String, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Gemini API key not configured.".to_string());
    }
    // Always route lightweight voice STT to Google's highest-quota Flash-Lite bucket first
    // (30 RPM / 1500 RPD!) so voice transcription doesn't burn the main model's per-minute quota!
    let preferred = validate_gemini_model(if model_raw.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        model_raw
    })?;
    let mut candidates: Vec<String> = vec![
        "gemini-2.5-flash-lite".to_string(),
        "gemini-2.0-flash".to_string(),
        "gemini-2.5-flash".to_string(),
    ];
    if !candidates.iter().any(|c| c == &preferred) {
        candidates.push(preferred);
    }

    let client = shared_http_client()?;
    let clean_wav = wav_base64
        .trim()
        .strip_prefix("data:audio/wav;base64,")
        .unwrap_or(wav_base64.trim());

    let mut last_err = String::new();
    for model in candidates {
        let url = format!("{}/{}:generateContent", GEMINI_API_BASE, model);
        let skip_thinking = unsupported_thinking_models()
            .lock()
            .map(|s| s.contains(&model))
            .unwrap_or(false);
        let mode = if skip_thinking {
            ThinkingMode::None
        } else {
            recommended_thinking_mode(&model)
        };

        let mut gen_cfg = serde_json::json!({
            "temperature": 0.0,
            "maxOutputTokens": 180
        });
        apply_thinking_config(&mut gen_cfg, mode);

        let body = serde_json::json!({
            "contents": [{
                "role": "user",
                "parts": [
                    {
                        "inline_data": {
                            "mime_type": "audio/wav",
                            "data": clean_wav
                        }
                    },
                    {
                        "text": "Transcribe the spoken words accurately into clean plain text. Return ONLY the exact words spoken (no timestamps, no labels, no commentary). If only silence or background noise, return empty text."
                    }
                ]
            }],
            "generationConfig": gen_cfg
        });

        let stt_started = Instant::now();
        let resp = match client
            .post(&url)
            .timeout(Duration::from_secs(8))
            .header("x-goog-api-key", key)
            .header("content-type", "application/json")
            .json(&body)
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                diag::log_line(
                    "STT",
                    &format!("gemini {} net_err in {}ms: {}", model, stt_started.elapsed().as_millis(), e),
                );
                last_err = e.to_string();
                continue;
            }
        };

        if resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            let transcript = extract_gemini_sse_text(&txt).unwrap_or_default();
            let trimmed = transcript.trim().to_string();
            diag::log_line(
                "STT",
                &format!(
                    "gemini {} OK in {}ms wav={}KB chars={}",
                    model,
                    stt_started.elapsed().as_millis(),
                    clean_wav.len() / 1024,
                    trimmed.len()
                ),
            );
            return Ok(trimmed);
        } else {
            let code = resp.status().as_u16();
            let err_txt = resp.text().await.unwrap_or_default();
            diag::log_line(
                "STT",
                &format!(
                    "gemini {} HTTP {} in {}ms: {}",
                    model,
                    code,
                    stt_started.elapsed().as_millis(),
                    err_txt.chars().take(140).collect::<String>()
                ),
            );
            if code == 429 {
                mark_model_rate_limited(&model);
            } else if code == 400 && err_txt.to_ascii_lowercase().contains("thinking") {
                if let Ok(mut set) = unsupported_thinking_models().lock() {
                    set.insert(model.clone());
                }
            }
            last_err = format!("HTTP {}", code);
        }
    }

    Err(format!("Gemini audio transcription failed ({})", last_err))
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

/// Extracts any Gemini native `functionCall` entries from an SSE `data: {...}` JSON payload.
pub fn extract_gemini_function_calls(json_str: &str) -> Vec<crate::jarvis_tools::JarvisToolCall> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json_str) else {
        return Vec::new();
    };
    let Some(parts) = v
        .get("candidates")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for p in parts {
        if let Some(fc) = p.get("functionCall") {
            if let Some(name) = fc.get("name").and_then(|n| n.as_str()) {
                let args = fc.get("args").cloned().unwrap_or_else(|| serde_json::json!({}));
                out.push(crate::jarvis_tools::JarvisToolCall {
                    name: name.to_string(),
                    arguments: args,
                });
            }
        }
    }
    out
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
    let candidates = build_gemini_quota_chain(&primary_model);
    let client = shared_http_client()?;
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

    let mut selected_resp: Option<(reqwest::Response, String)> = None;
    let mut last_err = String::new();

    for model in candidates {
        if total_started.elapsed() > Duration::from_secs(22) {
            break;
        }
        let skip_thinking = unsupported_thinking_models()
            .lock()
            .map(|s| s.contains(&model))
            .unwrap_or(false);
        let thinking_mode = if skip_thinking {
            ThinkingMode::None
        } else {
            recommended_thinking_mode(&model)
        };
        let max_tokens = match thinking_mode {
            ThinkingMode::Level(_) | ThinkingMode::Budget(1..) => 1024,
            _ => 420,
        };
        let mut gen_cfg = serde_json::json!({
            "temperature": 0.45,
            "maxOutputTokens": max_tokens
        });
        apply_thinking_config(&mut gen_cfg, thinking_mode);

        let mut body = serde_json::json!({
            "contents": contents,
            "generationConfig": gen_cfg
        });
        if !system_prompt.trim().is_empty() {
            body["system_instruction"] = serde_json::json!({
                "parts": [{ "text": system_prompt }]
            });
        }
        if enable_tools {
            body["tools"] = crate::jarvis_tools::gemini_jarvis_tools(allow_actions);
        }

        let url = format!("{}/{}:streamGenerateContent?alt=sse", GEMINI_API_BASE, model);
        let mut resp = match tokio::time::timeout(
            Duration::from_secs(16),
            client
                .post(&url)
                .header("x-goog-api-key", key)
                .header("content-type", "application/json")
                .json(&body)
                .send(),
        )
        .await
        {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                last_err = e.to_string();
                continue;
            }
            Err(_) => {
                last_err = "Google Gemini timed out before streaming.".to_string();
                continue;
            }
        };
        // Self-heal if model rejects thinkingConfig on tool-calling turns
        if resp.status().as_u16() == 400
            && body
                .get("generationConfig")
                .and_then(|g| g.get("thinkingConfig"))
                .is_some()
        {
            let err_body = resp.text().await.unwrap_or_default();
            let low_err = err_body.to_ascii_lowercase();
            if low_err.contains("thinking") || low_err.contains("budget") || low_err.contains("level") {
                if let Ok(mut set) = unsupported_thinking_models().lock() {
                    set.insert(model.clone());
                }
                if let Some(gc) = body.get_mut("generationConfig").and_then(|g| g.as_object_mut()) {
                    gc.remove("thinkingConfig");
                }
                resp = match tokio::time::timeout(
                    Duration::from_secs(16),
                    client
                        .post(&url)
                        .header("x-goog-api-key", key)
                        .header("content-type", "application/json")
                        .json(&body)
                        .send(),
                )
                .await
                {
                    Ok(Ok(r)) => r,
                    Ok(Err(e)) => {
                        last_err = e.to_string();
                        continue;
                    }
                    Err(_) => {
                        last_err = "Google Gemini timed out on retry.".to_string();
                        continue;
                    }
                };
            } else {
                last_err = format!("Google Gemini HTTP 400: {}", err_body.chars().take(160).collect::<String>());
                continue;
            }
        }
        if resp.status().is_success() {
            selected_resp = Some((resp, model));
            break;
        }
        let code = resp.status().as_u16();
        let err_body = resp.text().await.unwrap_or_default();
        if code == 401 || code == 403 {
            return Err("Google Gemini rejected the API key. Check Settings -> Brain & Safety.".to_string());
        }
        if code == 429 {
            mark_model_rate_limited(&model);
        }
        last_err = format!("Google Gemini HTTP {}: {}", code, err_body.chars().take(160).collect::<String>());
    }

    let Some((resp, active_model)) = selected_resp else {
        return Err(if last_err.is_empty() {
            "Google Gemini request failed.".to_string()
        } else {
            last_err
        });
    };

    let mut full = String::new();
    let mut tool_calls: Vec<crate::jarvis_tools::JarvisToolCall> = Vec::new();
    let mut byte_buf: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    let mut first_ms: Option<u128> = None;

    while let Some(chunk_res) = match tokio::time::timeout(Duration::from_secs(18), stream.next()).await {
        Ok(opt) => opt,
        Err(_) => return Err("Google Gemini stream timed out.".to_string()),
    } {
        let bytes = chunk_res.map_err(|e| format!("Stream interrupted ({})", e))?;
        byte_buf.extend_from_slice(&bytes);
        while let Some(nl) = byte_buf.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = byte_buf.drain(..=nl).collect();
            let line = String::from_utf8_lossy(&raw_line).trim().to_string();
            if let Some(payload) = line.strip_prefix("data:") {
                let json_str = payload.trim();
                if json_str.is_empty() || json_str == "[DONE]" {
                    continue;
                }
                let fcs = extract_gemini_function_calls(json_str);
                if !fcs.is_empty() {
                    if first_ms.is_none() {
                        first_ms = Some(total_started.elapsed().as_millis());
                    }
                    tool_calls.extend(fcs);
                }
                if let Some(delta) = extract_gemini_sse_text(json_str) {
                    if first_ms.is_none() {
                        first_ms = Some(total_started.elapsed().as_millis());
                    }
                    full.push_str(&delta);
                    if tool_calls.is_empty() {
                        let _ = app.emit(
                            "rom://ai-chunk",
                            AiChunkEvent {
                                request_id: request_id.to_string(),
                                delta,
                                done: false,
                            },
                        );
                    }
                }
            }
        }
    }

    if tool_calls.is_empty() {
        let _ = app.emit(
            "rom://ai-chunk",
            AiChunkEvent {
                request_id: request_id.to_string(),
                delta: String::new(),
                done: true,
            },
        );
    }

    diag::log_line(
        "AI",
        &format!(
            "gemini_jarvis_turn done req={} model={} first={}ms total={}ms chars={} tools={}",
            request_id,
            active_model,
            first_ms.unwrap_or(0),
            total_started.elapsed().as_millis(),
            full.len(),
            tool_calls.len()
        ),
    );

    Ok(crate::jarvis_tools::JarvisTurnResponse {
        text: full,
        tool_calls,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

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
