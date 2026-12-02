use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub reachable: bool,
    pub installed_models: Vec<String>,
    pub active_model: String,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TagsResponse {
    models: Vec<TagModel>,
}

#[derive(Debug, Deserialize)]
struct TagModel {
    name: String,
}

#[derive(Debug, Serialize)]
struct ChatMessage {
    role: String,
    content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    images: Option<Vec<String>>,
}

#[derive(Debug, Serialize)]
struct ChatOptions {
    num_ctx: u32,
    temperature: f32,
}

#[derive(Debug, Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<ChatMessage>,
    stream: bool,
    keep_alive: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    think: Option<bool>,
    options: ChatOptions,
}

#[derive(Debug, Deserialize)]
struct StreamChunk {
    message: Option<StreamChunkMessage>,
    done: Option<bool>,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StreamChunkMessage {
    content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChunkEvent {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiErrorEvent {
    pub request_id: String,
    pub message: String,
}

pub async fn check_status(base_url: &str, active_model: &str) -> OllamaStatus {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .unwrap_or_default();

    let url = format!("{}/api/tags", base_url.trim_end_matches('/'));
    match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<TagsResponse>().await {
            Ok(tags) => OllamaStatus {
                reachable: true,
                installed_models: tags.models.into_iter().map(|m| m.name).collect(),
                active_model: active_model.to_string(),
                error: None,
            },
            Err(e) => OllamaStatus {
                reachable: false,
                installed_models: vec![],
                active_model: active_model.to_string(),
                error: Some(format!("Invalid Ollama response: {}", e)),
            },
        },
        Ok(resp) => OllamaStatus {
            reachable: false,
            installed_models: vec![],
            active_model: active_model.to_string(),
            error: Some(format!("Ollama returned HTTP {}", resp.status())),
        },
        Err(_) => OllamaStatus {
            reachable: false,
            installed_models: vec![],
            active_model: active_model.to_string(),
            error: Some(
                "Ollama isn't running locally yet. Start Ollama and run `ollama pull gemma4:e2b`."
                    .to_string(),
            ),
        },
    }
}

pub async fn stream_chat(
    app: &AppHandle,
    base_url: &str,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
    keep_alive: &str,
    num_ctx: u32,
    request_id: &str,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;

    // Disable verbose chain-of-thought stalls on Qwen3 / Qwen3.5 so CPU replies stay instant & ADHD-snappy
    let disable_think = if model.to_lowercase().starts_with("qwen3") {
        Some(false)
    } else {
        None
    };

    let req_body = ChatRequest {
        model: model.to_string(),
        messages: vec![
            ChatMessage {
                role: "system".to_string(),
                content: system_prompt.to_string(),
                images: None,
            },
            ChatMessage {
                role: "user".to_string(),
                content: user_prompt.to_string(),
                images: images_base64,
            },
        ],
        stream: true,
        keep_alive: keep_alive.to_string(),
        think: disable_think,
        options: ChatOptions {
            num_ctx: num_ctx.clamp(2048, 8192),
            temperature: 0.35,
        },
    };

    let url = format!("{}/api/chat", base_url.trim_end_matches('/'));
    let resp = client
        .post(&url)
        .json(&req_body)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Could not reach local Ollama at {}. Is Ollama running? ({})",
                base_url, e
            )
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Ollama error ({}): {}. Tip: run `ollama pull {}`.",
            status, body, model
        ));
    }

    let mut full_text = String::new();
    let mut buffer = String::new();
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&chunk);
        buffer.push_str(&text);

        while let Some(newline_idx) = buffer.find('\n') {
            let line = buffer[..newline_idx].trim().to_string();
            buffer.drain(..=newline_idx);
            if line.is_empty() {
                continue;
            }
            if let Ok(parsed) = serde_json::from_str::<StreamChunk>(&line) {
                if let Some(err) = parsed.error {
                    let _ = app.emit(
                        "rom://ai-error",
                        AiErrorEvent {
                            request_id: request_id.to_string(),
                            message: err.clone(),
                        },
                    );
                    return Err(err);
                }
                let delta = parsed
                    .message
                    .map(|m| m.content)
                    .unwrap_or_default();
                let done = parsed.done.unwrap_or(false);
                if !delta.is_empty() {
                    full_text.push_str(&delta);
                }
                if !delta.is_empty() || done {
                    let _ = app.emit(
                        "rom://ai-chunk",
                        AiChunkEvent {
                            request_id: request_id.to_string(),
                            delta,
                            done,
                        },
                    );
                }
            }
        }
    }

    Ok(full_text)
}

/// Immediately unloads model weights from RAM (`keep_alive: 0`) so Rom returns to <100 MB idle.
pub async fn unload_model(base_url: &str, model: &str) -> Result<(), String> {
    let client = reqwest::Client::new();
    let url = format!("{}/api/generate", base_url.trim_end_matches('/'));
    let payload = serde_json::json!({
        "model": model,
        "keep_alive": 0
    });
    client
        .post(&url)
        .json(&payload)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}
