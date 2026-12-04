use futures_util::StreamExt;
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::ollama::AiChunkEvent;

const GEMINI_API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta/models";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiTestResult {
    pub ok: bool,
    pub model: String,
    pub latency_ms: u64,
    pub reply: String,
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

/// Extracts concatenated text delta from a single Gemini SSE `data: {...}` JSON payload.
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

fn build_gemini_body(
    system_prompt: &str,
    user_prompt: &str,
    images_base64: Option<&[String]>,
) -> serde_json::Value {
    let mut parts: Vec<serde_json::Value> = Vec::new();
    if let Some(imgs) = images_base64 {
        for b64 in imgs.iter().take(3) {
            let clean = b64
                .trim()
                .strip_prefix("data:image/png;base64,")
                .or_else(|| b64.trim().strip_prefix("data:image/jpeg;base64,"))
                .unwrap_or(b64.trim());
            if !clean.is_empty() {
                parts.push(serde_json::json!({
                    "inline_data": {
                        "mime_type": "image/png",
                        "data": clean
                    }
                }));
            }
        }
    }
    parts.push(serde_json::json!({ "text": user_prompt }));

    let mut body = serde_json::json!({
        "contents": [
            {
                "role": "user",
                "parts": parts
            }
        ],
        "generationConfig": {
            "temperature": 0.6,
            "maxOutputTokens": 1024
        }
    });

    if !system_prompt.trim().is_empty() {
        body["system_instruction"] = serde_json::json!({
            "parts": [{ "text": system_prompt }]
        });
    }
    body
}

/// Streams a response from Google Gemini (AI Studio) with native Vision support,
/// emitting `rom://ai-chunk` token deltas in real time.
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
    let model = validate_gemini_model(if model_raw.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        model_raw
    })?;

    let url = format!("{}/{}:streamGenerateContent?alt=sse", GEMINI_API_BASE, model);
    let body = build_gemini_body(system_prompt, user_prompt, images_base64.as_deref());

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let resp = client
        .post(&url)
        .header("x-goog-api-key", key)
        .header("content-type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("NETWORK_ERROR: Could not reach Google Gemini ({})", e))?;

    let status = resp.status();
    if !status.is_success() {
        let code = status.as_u16();
        let err_body = resp.text().await.unwrap_or_default();
        if code == 400 || code == 401 || code == 403 {
            return Err("Google Gemini rejected the API key. Double-check your free key in Settings -> Brain & Safety.".to_string());
        }
        if code == 429 {
            return Err("Google Gemini free-tier rate limit reached for this minute. Wait a few seconds and try again.".to_string());
        }
        if code == 404 {
            return Err(format!("Gemini model '{}' was not found. Try switching to gemini-2.5-flash in Settings.", model));
        }
        let snippet: String = err_body.chars().take(180).collect();
        return Err(format!("Google Gemini HTTP {}: {}", code, snippet));
    }

    let mut full = String::new();
    let mut line_buf = String::new();
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let bytes = chunk_res.map_err(|e| format!("NETWORK_ERROR: Stream interrupted ({})", e))?;
        let text = String::from_utf8_lossy(&bytes);
        line_buf.push_str(&text);

        while let Some(nl) = line_buf.find('\n') {
            let line = line_buf[..nl].trim().to_string();
            line_buf.drain(..=nl);
            if let Some(payload) = line.strip_prefix("data:") {
                let json_str = payload.trim();
                if json_str.is_empty() || json_str == "[DONE]" {
                    continue;
                }
                if let Some(delta) = extract_gemini_sse_text(json_str) {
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

/// Quick 1-click connection test for Google Gemini right inside Settings.
pub async fn test_gemini_connection(
    api_key: &str,
    model_raw: &str,
) -> Result<GeminiTestResult, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Paste your free Google Gemini API key first.".to_string());
    }
    let model = validate_gemini_model(if model_raw.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        model_raw
    })?;

    let url = format!("{}/{}:generateContent", GEMINI_API_BASE, model);
    let body = build_gemini_body(
        "Reply briefly in plain text.",
        "Say 'Rom is online.' in 3 words.",
        None,
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let started = Instant::now();
    let resp = client
        .post(&url)
        .header("x-goog-api-key", key)
        .header("content-type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach Google Gemini: {}", e))?;

    let latency_ms = started.elapsed().as_millis() as u64;
    let status = resp.status();
    let txt = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let code = status.as_u16();
        if code == 400 || code == 401 || code == 403 {
            return Err("Invalid API key. Get a free key at aistudio.google.com/apikey.".to_string());
        }
        if code == 429 {
            return Err("Free-tier rate limit hit — key works, just wait a few seconds.".to_string());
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
        let sample = r#"{"candidates":[{"content":{"parts":[{"text":"Hello "},{"text":"Rom!"}]}}]}"#;
        assert_eq!(extract_gemini_sse_text(sample).as_deref(), Some("Hello Rom!"));
        assert_eq!(extract_gemini_sse_text("{}"), None);
    }
}
