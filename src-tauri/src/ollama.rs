use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};

use crate::diag;
use crate::security;
use crate::state::AppState;
use std::time::{Duration, Instant};

static MODEL_PULL_IN_PROGRESS: OnceLock<AtomicBool> = OnceLock::new();

fn pull_lock() -> &'static AtomicBool {
    MODEL_PULL_IN_PROGRESS.get_or_init(|| AtomicBool::new(false))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub reachable: bool,
    pub installed_locally: bool,
    pub installed_models: Vec<String>,
    pub active_model: String,
    pub active_model_installed: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelProgressEvent {
    pub model: String,
    pub status: String,
    pub percent: u32,
    pub completed_mb: u64,
    pub total_mb: u64,
    pub done: bool,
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

#[derive(Debug, Deserialize)]
struct PullChunk {
    status: Option<String>,
    completed: Option<u64>,
    total: Option<u64>,
    error: Option<String>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    num_predict: Option<u32>,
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
    #[serde(default)]
    content: String,
    #[serde(default)]
    tool_calls: Option<Vec<OllamaToolCallChunk>>,
}

#[derive(Debug, Deserialize)]
struct OllamaToolCallChunk {
    function: OllamaToolCallFn,
}

#[derive(Debug, Deserialize)]
struct OllamaToolCallFn {
    name: String,
    #[serde(default)]
    arguments: serde_json::Value,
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

/// Locates `ollama.exe` on Windows if already installed.
pub fn find_ollama_binary() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Some(local) = dirs::data_local_dir() {
            let p = local.join("Programs").join("Ollama").join("ollama.exe");
            if p.exists() {
                return Some(p);
            }
        }
        let pf = PathBuf::from(r"C:\Program Files\Ollama\ollama.exe");
        if pf.exists() {
            return Some(pf);
        }
        // Check PATH via `where.exe`
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if let Ok(out) = Command::new("where.exe")
            .arg("ollama.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                let first = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !first.is_empty() {
                    return Some(PathBuf::from(first));
                }
            }
        }
        None
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Silently starts `ollama serve` in the background if Ollama is installed locally.
pub fn try_start_ollama_daemon() -> bool {
    let Some(bin) = find_ollama_binary() else {
        return false;
    };
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Stdio;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;
        Command::new(bin)
            .arg("serve")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
            .spawn()
            .is_ok()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = bin;
        false
    }
}

fn model_matches(installed: &[String], target: &str) -> bool {
    let t = target.trim().to_lowercase();
    installed.iter().any(|m| {
        let ml = m.to_lowercase();
        ml == t || ml == format!("{}:latest", t) || ml.strip_suffix(":latest") == Some(t.as_str())
    })
}

pub async fn check_status(base_url: &str, active_model: &str) -> OllamaStatus {
    let installed_locally = find_ollama_binary().is_some();
    let safe_base = match security::validate_loopback_url(base_url) {
        Ok(u) => u,
        Err(msg) => {
            return OllamaStatus {
                reachable: false,
                installed_locally,
                installed_models: vec![],
                active_model: active_model.to_string(),
                active_model_installed: false,
                error: Some(msg),
            };
        }
    };
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .unwrap_or_default();

    let url = format!("{}/api/tags", safe_base);
    match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<TagsResponse>().await {
            Ok(tags) => {
                let models: Vec<String> = tags.models.into_iter().map(|m| m.name).collect();
                let active_installed = model_matches(&models, active_model);
                OllamaStatus {
                    reachable: true,
                    installed_locally: true,
                    installed_models: models,
                    active_model: active_model.to_string(),
                    active_model_installed: active_installed,
                    error: None,
                }
            }
            Err(e) => OllamaStatus {
                reachable: false,
                installed_locally,
                installed_models: vec![],
                active_model: active_model.to_string(),
                active_model_installed: false,
                error: Some(format!("Invalid Ollama response: {}", e)),
            },
        },
        Ok(resp) => OllamaStatus {
            reachable: false,
            installed_locally,
            installed_models: vec![],
            active_model: active_model.to_string(),
            active_model_installed: false,
            error: Some(format!("Ollama returned HTTP {}", resp.status())),
        },
        Err(_) => OllamaStatus {
            reachable: false,
            installed_locally,
            installed_models: vec![],
            active_model: active_model.to_string(),
            active_model_installed: false,
            error: Some(if installed_locally {
                "Starting local Ollama service...".to_string()
            } else {
                "Ollama isn't installed yet — click Auto-Setup to install Ollama & download your local AI model automatically.".to_string()
            }),
        },
    }
}

/// Automatically downloads a model via local Ollama `/api/pull` with live progress events.
pub async fn pull_model_stream(
    app: &AppHandle,
    base_url: &str,
    model: &str,
) -> Result<(), String> {
    if pull_lock().swap(true, Ordering::SeqCst) {
        return Ok(()); // Already downloading
    }

    let _ = app.emit(
        "rom://model-progress",
        ModelProgressEvent {
            model: model.to_string(),
            status: format!("Starting download for {}...", model),
            percent: 1,
            completed_mb: 0,
            total_mb: 0,
            done: false,
            error: None,
        },
    );

    let res = pull_model_inner(app, base_url, model).await;
    pull_lock().store(false, Ordering::SeqCst);

    if let Err(ref err) = res {
        let _ = app.emit(
            "rom://model-progress",
            ModelProgressEvent {
                model: model.to_string(),
                status: "Download failed".to_string(),
                percent: 0,
                completed_mb: 0,
                total_mb: 0,
                done: true,
                error: Some(err.clone()),
            },
        );
    }

    res
}

async fn pull_model_inner(app: &AppHandle, base_url: &str, model: &str) -> Result<(), String> {
    let safe_base = security::validate_loopback_url(base_url)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3600))
        .build()
        .map_err(|e| e.to_string())?;

    let url = format!("{}/api/pull", safe_base);
    let resp = client
        .post(&url)
        .json(&serde_json::json!({ "name": model, "stream": true }))
        .send()
        .await
        .map_err(|e| format!("Failed to reach Ollama to pull {}: {}", model, e))?;

    if !resp.status().is_success() {
        return Err(format!("Ollama pull returned HTTP {}", resp.status()));
    }

    let mut buffer = String::new();
    let mut stream = resp.bytes_stream();
    let mut last_pct: u32 = 0;

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| e.to_string())?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buffer.find('\n') {
            let line = buffer[..nl].trim().to_string();
            buffer.drain(..=nl);
            if line.is_empty() {
                continue;
            }
            if let Ok(parsed) = serde_json::from_str::<PullChunk>(&line) {
                if let Some(err) = parsed.error {
                    return Err(err);
                }
                let status = parsed.status.unwrap_or_else(|| "Downloading...".to_string());
                let completed = parsed.completed.unwrap_or(0);
                let total = parsed.total.unwrap_or(0);
                let pct = if total > 0 {
                    ((completed * 100) / total).min(99) as u32
                } else if status.eq_ignore_ascii_case("success") {
                    100
                } else {
                    last_pct
                };

                if pct != last_pct || status.eq_ignore_ascii_case("success") {
                    last_pct = pct;
                    let _ = app.emit(
                        "rom://model-progress",
                        ModelProgressEvent {
                            model: model.to_string(),
                            status: status.clone(),
                            percent: pct,
                            completed_mb: completed / (1024 * 1024),
                            total_mb: total / (1024 * 1024),
                            done: status.eq_ignore_ascii_case("success"),
                            error: None,
                        },
                    );
                }
            }
        }
    }

    let _ = app.emit(
        "rom://model-progress",
        ModelProgressEvent {
            model: model.to_string(),
            status: format!("{} is ready!", model),
            percent: 100,
            completed_mb: 0,
            total_mb: 0,
            done: true,
            error: None,
        },
    );
    Ok(())
}

/// Downloads & silently installs Ollama on Windows (`OllamaSetup.exe /VERYSILENT`), starts `ollama serve`,
/// and immediately pulls the user's configured model — 100% zero terminal commands!
pub async fn auto_install_ollama_and_model(
    app: &AppHandle,
    base_url: &str,
    model: &str,
) -> Result<(), String> {
    if !check_status(base_url, model).await.reachable {
        if find_ollama_binary().is_none() {
            let _ = app.emit(
                "rom://model-progress",
                ModelProgressEvent {
                    model: model.to_string(),
                    status: "Downloading Ollama local AI engine...".to_string(),
                    percent: 5,
                    completed_mb: 0,
                    total_mb: 0,
                    done: false,
                    error: None,
                },
            );

            let client = reqwest::Client::builder()
                .user_agent("Rom-Desktop")
                .timeout(std::time::Duration::from_secs(600))
                .build()
                .map_err(|e| e.to_string())?;

            let resp = client
                .get("https://ollama.com/download/OllamaSetup.exe")
                .send()
                .await
                .map_err(|e| format!("Failed to download Ollama installer: {}", e))?;

            if !resp.status().is_success() {
                return Err(format!("Ollama download returned HTTP {}", resp.status()));
            }

            let total = resp.content_length().unwrap_or(0);
            let setup_path = security::private_updates_dir().join("Rom-OllamaSetup.exe");
            let mut file = File::create(&setup_path).map_err(|e| e.to_string())?;
            let mut downloaded: u64 = 0;
            let mut last_pct: u32 = 5;
            let mut stream = resp.bytes_stream();

            while let Some(item) = stream.next().await {
                let chunk = item.map_err(|e| e.to_string())?;
                file.write_all(&chunk).map_err(|e| e.to_string())?;
                downloaded += chunk.len() as u64;
                if total > 0 {
                    let pct = (5 + (downloaded * 40) / total).min(45) as u32;
                    if pct >= last_pct + 4 {
                        last_pct = pct;
                        let _ = app.emit(
                            "rom://model-progress",
                            ModelProgressEvent {
                                model: model.to_string(),
                                status: format!("Downloading Ollama engine... {}%", pct),
                                percent: pct,
                                completed_mb: downloaded / (1024 * 1024),
                                total_mb: total / (1024 * 1024),
                                done: false,
                                error: None,
                            },
                        );
                    }
                }
            }
            file.flush().map_err(|e| e.to_string())?;
            drop(file);

            let _ = app.emit(
                "rom://model-progress",
                ModelProgressEvent {
                    model: model.to_string(),
                    status: "Installing Ollama silently (no terminal needed)...".to_string(),
                    percent: 50,
                    completed_mb: 0,
                    total_mb: 0,
                    done: false,
                    error: None,
                },
            );

            #[cfg(target_os = "windows")]
            {
                let setup_clone = setup_path.clone();
                let status = tokio::task::spawn_blocking(move || {
                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x08000000;
                    Command::new(setup_clone)
                        .args(["/VERYSILENT", "/NORESTART"])
                        .creation_flags(CREATE_NO_WINDOW)
                        .status()
                })
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| format!("Failed to run OllamaSetup.exe: {}", e))?;

                let _ = std::fs::remove_file(&setup_path);
                if !status.success() {
                    return Err("Ollama silent install did not finish cleanly.".to_string());
                }
            }
        }

        // Start daemon & wait up to 12 seconds for local API to respond
        let _ = try_start_ollama_daemon();
        for _ in 0..12 {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            if check_status(base_url, model).await.reachable {
                break;
            }
        }
    }

    let st = check_status(base_url, model).await;
    if !st.reachable {
        return Err("Ollama was installed, but the local service didn't start yet. Try launching Ollama once from Start Menu.".to_string());
    }

    if !st.active_model_installed {
        pull_model_stream(app, base_url, model).await?;
    } else {
        let _ = app.emit(
            "rom://model-progress",
            ModelProgressEvent {
                model: model.to_string(),
                status: format!("{} is already installed and ready!", model),
                percent: 100,
                completed_mb: 0,
                total_mb: 0,
                done: true,
                error: None,
            },
        );
    }

    Ok(())
}

/// Runs automatically 2 seconds after Rom starts / reinstalls:
/// 1. Starts Ollama automatically if installed locally.
/// 2. Automatically downloads the configured model (`qwen3.5:4b`) if missing!
/// 3. If Ollama isn't installed on this PC yet, triggers auto-setup automatically!
#[allow(dead_code)]
pub fn spawn_auto_model_bootstrap(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;

        let (base_url, model) = {
            let st = app.state::<AppState>();
            let res = st
                .settings
                .lock()
                .map(|s| (s.ollama_url.clone(), s.ollama_model.clone()))
                .unwrap_or_else(|_| ("http://127.0.0.1:11434".to_string(), "qwen3.5:4b".to_string()));
            res
        };

        let mut status = check_status(&base_url, &model).await;

        // If Ollama is installed locally but not running yet, start it silently
        if !status.reachable && status.installed_locally {
            let _ = try_start_ollama_daemon();
            for _ in 0..8 {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                status = check_status(&base_url, &model).await;
                if status.reachable {
                    break;
                }
            }
        }

        if status.reachable {
            if !status.active_model_installed {
                // Automatically download the model on first install / reinstall!
                let _ = pull_model_stream(&app, &base_url, &model).await;
            }
        } else if !status.installed_locally {
            // Automatically install Ollama & pull the model seamlessly on fresh PC!
            let _ = auto_install_ollama_and_model(&app, &base_url, &model).await;
        }
    });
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
            num_predict: None,
        },
    };

    let safe_base = security::validate_loopback_url(base_url)?;
    let url = format!("{}/api/chat", safe_base);
    let resp = client
        .post(&url)
        .json(&req_body)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Could not reach local Ollama at {}. Click 'Auto-Install AI' in Settings if setup is still running. ({})",
                base_url, e
            )
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Ollama error ({}): {}. Tip: Rom can auto-download {} from Settings.",
            status, body, model
        ));
    }

    let mut full_text = String::new();
    let mut byte_buf: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| e.to_string())?;
        byte_buf.extend_from_slice(&chunk);

        while let Some(newline_idx) = byte_buf.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = byte_buf.drain(..=newline_idx).collect();
            let line = String::from_utf8_lossy(&raw_line).trim().to_string();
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
                let delta = parsed.message.map(|m| m.content).unwrap_or_default();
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
    let safe_base = security::validate_loopback_url(base_url)?;
    let client = reqwest::Client::new();
    let url = format!("{}/api/generate", safe_base);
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

// =========================================================================
// HOME GPU SERVER (PRIVATE LAN / TAILSCALE OLLAMA & OPENAI-COMPATIBLE)
// =========================================================================

fn shared_lan_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(5))
                .pool_idle_timeout(Duration::from_secs(90))
                .pool_max_idle_per_host(6)
                .tcp_nodelay(true)
                // Disable HTTP redirects so a LAN endpoint can never 302-redirect private prompts to SSRF targets
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|e| format!("LAN HTTP client error: {}", e))
        })
        .as_ref()
        .map_err(|e| e.clone())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanModelOption {
    pub id: String,
    pub size_gb: f64,
    pub family: String,
    pub parameter_size: String,
    pub quantization: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanServerTestResult {
    pub ok: bool,
    pub server_kind: String, // "ollama" | "openai_compat"
    pub model: String,
    pub latency_ms: u64,
    pub reply: String,
    pub models: Vec<LanModelOption>,
}

#[derive(Debug, Deserialize)]
struct RichTagsResponse {
    models: Vec<RichTagModel>,
}

#[derive(Debug, Deserialize)]
struct RichTagModel {
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    details: Option<RichTagDetails>,
}

#[derive(Debug, Deserialize)]
struct RichTagDetails {
    #[serde(default)]
    family: String,
    #[serde(default)]
    parameter_size: String,
    #[serde(default)]
    quantization_level: String,
}

#[derive(Debug, Deserialize)]
struct OpenAiModelsResponse {
    data: Vec<OpenAiModelEntry>,
}

#[derive(Debug, Deserialize)]
struct OpenAiModelEntry {
    id: String,
}

fn should_disable_thinking_for_lan_model(model: &str) -> bool {
    let low = model.to_ascii_lowercase();
    low.starts_with("gemma4")
        || low.starts_with("gemma-4")
        || low.starts_with("qwen3")
        || low.starts_with("qwen-3")
        || low.contains("deepseek-r1")
        || low.starts_with("qwq")
        || low.starts_with("gpt-oss")
}

fn strip_image_data_prefix(raw: &str) -> (&'static str, String) {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("data:image/jpeg;base64,") {
        return ("image/jpeg", rest.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("data:image/jpg;base64,") {
        return ("image/jpeg", rest.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("data:image/webp;base64,") {
        return ("image/webp", rest.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("data:image/png;base64,") {
        return ("image/png", rest.to_string());
    }
    let mime = if trimmed.starts_with("/9j/") {
        "image/jpeg"
    } else {
        "image/png"
    };
    (mime, trimmed.to_string())
}

fn with_optional_bearer(req: reqwest::RequestBuilder, api_key: &str) -> reqwest::RequestBuilder {
    let k = api_key.trim();
    if k.is_empty() {
        req
    } else {
        req.bearer_auth(k)
    }
}

/// Discovers models on a user-configured LAN or HTTPS GPU server (Ollama or OpenAI-compatible).
/// Returns `(server_kind, models)`.
pub async fn probe_lan_server_models(
    base_url: &str,
    api_key: &str,
) -> Result<(String, Vec<LanModelOption>), String> {
    let safe_base = security::validate_private_lan_url(base_url)?;
    let client = shared_lan_client()?;

    // 1. Try native Ollama `/api/tags` first
    let ollama_url = format!("{}/api/tags", safe_base);
    if let Ok(resp) = with_optional_bearer(
        client.get(&ollama_url).timeout(Duration::from_secs(5)),
        api_key,
    )
    .send()
    .await
    {
        if resp.status().is_success() {
            if let Ok(tags) = resp.json::<RichTagsResponse>().await {
                let models = tags
                    .models
                    .into_iter()
                    .map(|m| {
                        let d = m.details.as_ref();
                        LanModelOption {
                            id: m.name,
                            size_gb: ((m.size as f64 / 1_073_741_824.0) * 10.0).round() / 10.0,
                            family: d.map(|x| x.family.clone()).unwrap_or_default(),
                            parameter_size: d.map(|x| x.parameter_size.clone()).unwrap_or_default(),
                            quantization: d
                                .map(|x| x.quantization_level.clone())
                                .unwrap_or_default(),
                        }
                    })
                    .collect();
                return Ok(("ollama".to_string(), models));
            }
        }
    }

    // 2. Fallback: OpenAI-compatible `/v1/models` (`llama-server`, LM Studio, vLLM)
    let oai_url = format!("{}/v1/models", safe_base);
    let resp = with_optional_bearer(
        client.get(&oai_url).timeout(Duration::from_secs(5)),
        api_key,
    )
    .send()
    .await
    .map_err(|e| format!("Could not reach GPU server at {} ({})", safe_base, e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GPU server at {} returned HTTP {}.",
            safe_base,
            resp.status().as_u16()
        ));
    }

    let parsed: OpenAiModelsResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid /v1/models response from GPU server: {}", e))?;
    let models = parsed
        .data
        .into_iter()
        .map(|m| LanModelOption {
            id: m.id,
            size_gb: 0.0,
            family: "openai".to_string(),
            parameter_size: String::new(),
            quantization: String::new(),
        })
        .collect();
    Ok(("openai_compat".to_string(), models))
}

pub async fn check_lan_server_status(
    base_url: &str,
    active_model: &str,
    api_key: &str,
) -> OllamaStatus {
    if base_url.trim().is_empty() {
        return OllamaStatus {
            reachable: false,
            installed_locally: false,
            installed_models: vec![],
            active_model: active_model.to_string(),
            active_model_installed: false,
            error: Some("Enter your Home GPU Server URL (e.g. http://192.168.1.50:11434 or https://ai.example.com).".to_string()),
        };
    }

    match probe_lan_server_models(base_url, api_key).await {
        Ok((kind, models)) => {
            let names: Vec<String> = models.iter().map(|m| m.id.clone()).collect();
            let chosen = if !active_model.trim().is_empty() {
                active_model.to_string()
            } else {
                names.first().cloned().unwrap_or_default()
            };
            let installed = !chosen.is_empty() && model_matches(&names, &chosen);
            OllamaStatus {
                reachable: true,
                installed_locally: true,
                installed_models: names,
                active_model: format!("LAN {} ({})", chosen, if kind == "ollama" { "Ollama" } else { "GPU" }),
                active_model_installed: installed,
                error: if installed {
                    None
                } else {
                    Some("Select a model installed on your GPU server.".to_string())
                },
            }
        }
        Err(e) => OllamaStatus {
            reachable: false,
            installed_locally: false,
            installed_models: vec![],
            active_model: active_model.to_string(),
            active_model_installed: false,
            error: Some(e),
        },
    }
}

/// Tests connectivity, lists models, and warms the selected model in GPU VRAM (`keep_alive: "30m"`).
pub async fn test_lan_server_connection(
    base_url: &str,
    model_override: Option<&str>,
    api_key: &str,
) -> Result<LanServerTestResult, String> {
    let safe_base = security::validate_private_lan_url(base_url)?;
    let (server_kind, models) = probe_lan_server_models(&safe_base, api_key).await?;
    let chosen_model = model_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && (models.is_empty() || model_matches(&models.iter().map(|m| m.id.clone()).collect::<Vec<_>>(), s)))
        .or_else(|| models.first().map(|m| m.id.clone()))
        .ok_or_else(|| "Connected to GPU server, but no models are installed yet (e.g. run `ollama pull qwen2.5vl:7b`).".to_string())?;

    let client = shared_lan_client()?;
    let started = Instant::now();

    let reply = if server_kind == "ollama" {
        let mut req_body = ChatRequest {
            model: chosen_model.clone(),
            messages: vec![ChatMessage {
                role: "user".to_string(),
                content: "Reply in 4 words: Rom is online.".to_string(),
                images: None,
            }],
            stream: false,
            keep_alive: "30m".to_string(),
            think: if should_disable_thinking_for_lan_model(&chosen_model) {
                Some(false)
            } else {
                None
            },
            options: ChatOptions {
                num_ctx: 4096,
                temperature: 0.2,
                num_predict: Some(32),
            },
        };
        let url = format!("{}/api/chat", safe_base);
        let mut resp = with_optional_bearer(
            client.post(&url).timeout(Duration::from_secs(45)).json(&req_body),
            api_key,
        )
        .send()
        .await
        .map_err(|e| format!("GPU server test failed ({})", e))?;

        if resp.status().as_u16() == 400 && req_body.think.is_some() {
            req_body.think = None;
            resp = with_optional_bearer(
                client.post(&url).timeout(Duration::from_secs(45)).json(&req_body),
                api_key,
            )
            .send()
            .await
            .map_err(|e| format!("GPU server test failed ({})", e))?;
        }
        if !resp.status().is_success() {
            let code = resp.status().as_u16();
            let err = resp.text().await.unwrap_or_default();
            return Err(format!("Ollama HTTP {}: {}", code, err.chars().take(160).collect::<String>()));
        }
        let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        v.get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
            .unwrap_or("Connected!")
            .trim()
            .to_string()
    } else {
        let url = format!("{}/v1/chat/completions", safe_base);
        let body = serde_json::json!({
            "model": chosen_model,
            "stream": false,
            "max_tokens": 32,
            "temperature": 0.2,
            "messages": [
                { "role": "user", "content": "Reply in 4 words: Rom is online." }
            ]
        });
        let resp = with_optional_bearer(
            client.post(&url).timeout(Duration::from_secs(45)).json(&body),
            api_key,
        )
        .send()
        .await
        .map_err(|e| format!("GPU server test failed ({})", e))?;
        if !resp.status().is_success() {
            let code = resp.status().as_u16();
            let err = resp.text().await.unwrap_or_default();
            return Err(format!("GPU server HTTP {}: {}", code, err.chars().take(160).collect::<String>()));
        }
        let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        v.get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|t| t.as_str())
            .unwrap_or("Connected!")
            .trim()
            .to_string()
    };

    let latency_ms = started.elapsed().as_millis() as u64;
    diag::log_line(
        "LAN_AI",
        &format!(
            "test OK kind={} model={} latency={}ms models={}",
            server_kind,
            chosen_model,
            latency_ms,
            models.len()
        ),
    );

    Ok(LanServerTestResult {
        ok: true,
        server_kind,
        model: chosen_model,
        latency_ms,
        reply,
        models,
    })
}

/// Silently pre-warms the configured Home GPU Server model in VRAM on app launch so even turn #1 is instant (~150ms).
pub fn spawn_lan_server_prewarm(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(900)).await;
        let (provider, url, model, api_key) = {
            let st = app.state::<AppState>();
            let Ok(s) = st.settings.lock() else { return; };
            (
                s.cloud_provider.clone(),
                s.lan_server_url.clone(),
                s.lan_server_model.clone(),
                s.lan_server_api_key.clone(),
            )
        };
        if provider != "lan_server" || url.trim().is_empty() || model.trim().is_empty() {
            return;
        }
        let Ok(safe_base) = security::validate_private_lan_url(&url) else { return; };
        let Ok(client) = shared_lan_client() else { return; };
        let started = Instant::now();
        // Ollama empty generate with keep_alive loads weights directly into VRAM without generating tokens
        let payload = serde_json::json!({
            "model": model,
            "keep_alive": "30m"
        });
        if let Ok(resp) = with_optional_bearer(
            client
                .post(format!("{}/api/generate", safe_base))
                .timeout(Duration::from_secs(45))
                .json(&payload),
            &api_key,
        )
        .send()
        .await
        {
            if resp.status().is_success() {
                diag::log_line(
                    "LAN_AI",
                    &format!("pre-warmed '{}' in VRAM in {}ms", model, started.elapsed().as_millis()),
                );
            }
        }
    });
}

/// Streams chat & Vision responses from a private LAN/Tailscale GPU server (Ollama or OpenAI-compatible)
/// with persistent socket pooling, `keep_alive: "30m"`, `think: false` for instant voice/agent replies,
/// and strict per-chunk stall timeouts so Kibo NEVER hangs on "Thinking...".
#[allow(clippy::too_many_arguments)]
pub async fn stream_lan_chat(
    app: &AppHandle,
    base_url: &str,
    model_raw: &str,
    api_key: &str,
    system_prompt: &str,
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
    num_ctx: u32,
    request_id: &str,
) -> Result<String, String> {
    let safe_base = security::validate_private_lan_url(base_url)?;
    let model = model_raw.trim();
    if model.is_empty() {
        return Err("Select a model on your Home GPU Server in Settings -> Brain & Safety.".to_string());
    }

    let is_fast_turn = request_id.starts_with("orb-voice-")
        || request_id.starts_with("agent-")
        || request_id.starts_with("locate-");
    let max_tokens = if is_fast_turn { 420 } else { 1024 };
    let img_count = images_base64.as_ref().map(|v| v.len()).unwrap_or(0);
    let img_kb: usize = images_base64
        .as_ref()
        .map(|v| v.iter().map(|s| s.len() / 1024).sum())
        .unwrap_or(0);

    let total_started = Instant::now();
    diag::log_line(
        "LAN_AI",
        &format!(
            "stream start req={} host={} model={} imgs={}({}KB) prompt_chars={}",
            request_id,
            safe_base,
            model,
            img_count,
            img_kb,
            user_prompt.len()
        ),
    );

    let client = shared_lan_client()?;
    let cleaned_images: Option<Vec<String>> = images_base64
        .map(|imgs| {
            imgs.into_iter()
                .map(|s| strip_image_data_prefix(&s).1)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
        })
        .filter(|v| !v.is_empty());

    // 1. Try native Ollama `/api/chat`
    let ollama_url = format!("{}/api/chat", safe_base);
    let mut req_body = ChatRequest {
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
                images: cleaned_images.clone(),
            },
        ],
        stream: true,
        keep_alive: "30m".to_string(),
        think: if should_disable_thinking_for_lan_model(model) {
            Some(false)
        } else {
            None
        },
        options: ChatOptions {
            num_ctx: num_ctx.clamp(2048, 8192),
            temperature: 0.4,
            num_predict: Some(max_tokens),
        },
    };

    // Bound ONLY header wait (NOT total streaming duration!) so long answers never abort mid-sentence
    let mut resp = tokio::time::timeout(
        Duration::from_secs(45),
        with_optional_bearer(client.post(&ollama_url).json(&req_body), api_key).send(),
    )
    .await
    .map_err(|_| {
        diag::log_line("LAN_AI", &format!("connect TIMEOUT in {}ms", total_started.elapsed().as_millis()));
        format!("Home GPU Server at {} timed out before responding.", safe_base)
    })?
    .map_err(|e| {
        diag::log_line("LAN_AI", &format!("connect ERR in {}ms: {}", total_started.elapsed().as_millis(), e));
        format!("Could not reach Home GPU Server at {} ({})", safe_base, e)
    })?;

    // If an older Ollama rejects `think`, retry once cleanly without `think`
    if resp.status().as_u16() == 400 && req_body.think.is_some() {
        let err_txt = resp.text().await.unwrap_or_default();
        if err_txt.to_ascii_lowercase().contains("think") {
            req_body.think = None;
            resp = tokio::time::timeout(
                Duration::from_secs(45),
                with_optional_bearer(client.post(&ollama_url).json(&req_body), api_key).send(),
            )
            .await
            .map_err(|_| "Home GPU Server timed out on retry.".to_string())?
            .map_err(|e| format!("Could not reach Home GPU Server ({})", e))?;
        } else {
            return Err(format!(
                "Home GPU Server HTTP 400: {}",
                err_txt.chars().take(180).collect::<String>()
            ));
        }
    }

    // If `/api/chat` returned 404, seamlessly route to OpenAI-compatible `/v1/chat/completions` (`llama-server` / LM Studio)!
    if resp.status().as_u16() == 404 {
        return stream_lan_openai_compat(
            app,
            client,
            &safe_base,
            model,
            api_key,
            openai_compat_messages(system_prompt, &[], user_prompt, cleaned_images),
            max_tokens,
            request_id,
            total_started,
        )
        .await;
    }

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        diag::log_line("LAN_AI", &format!("Ollama HTTP {} in {}ms: {}", code, total_started.elapsed().as_millis(), body.chars().take(140).collect::<String>()));
        return Err(format!(
            "Home GPU Server HTTP {}: {}",
            code,
            body.chars().take(180).collect::<String>()
        ));
    }

    let mut full_text = String::new();
    let mut byte_buf: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    let mut first_chunk_ms: Option<u128> = None;

    loop {
        let wait_limit = if first_chunk_ms.is_none() {
            Duration::from_secs(40) // Allow cold load into 24 GB VRAM on very first turn
        } else {
            Duration::from_secs(15)
        };
        let next_item = match tokio::time::timeout(wait_limit, stream.next()).await {
            Ok(Some(item)) => item,
            Ok(None) => break,
            Err(_) => {
                diag::log_line("LAN_AI", &format!("stream TIMEOUT req={} after {}ms", request_id, total_started.elapsed().as_millis()));
                return Err("Home GPU Server timed out while streaming. Check that the GPU server is awake.".to_string());
            }
        };
        let chunk = next_item.map_err(|e| format!("LAN stream interrupted ({})", e))?;
        byte_buf.extend_from_slice(&chunk);

        while let Some(newline_idx) = byte_buf.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = byte_buf.drain(..=newline_idx).collect();
            let line = String::from_utf8_lossy(&raw_line).trim().to_string();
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
                let delta = parsed.message.map(|m| m.content).unwrap_or_default();
                let done = parsed.done.unwrap_or(false);
                if !delta.is_empty() {
                    if first_chunk_ms.is_none() {
                        first_chunk_ms = Some(total_started.elapsed().as_millis());
                    }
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

    diag::log_line(
        "LAN_AI",
        &format!(
            "stream done req={} model={} first_chunk={}ms total={}ms chars={}",
            request_id,
            model,
            first_chunk_ms.unwrap_or(0),
            total_started.elapsed().as_millis(),
            full_text.len()
        ),
    );
    Ok(full_text)
}

// Both wire formats must preserve the same recent turns if /api/chat returns 404.
fn lan_message_prefix(
    system_prompt: &str,
    history: &[crate::jarvis_tools::JarvisChatMessage],
) -> Vec<serde_json::Value> {
    let mut messages = vec![serde_json::json!({ "role": "system", "content": system_prompt })];
    for h in history.iter().rev().take(8).rev() {
        if h.content.trim().is_empty() {
            continue;
        }
        let role = if h.role == "assistant" { "assistant" } else { "user" };
        messages.push(serde_json::json!({ "role": role, "content": h.content }));
    }
    messages
}

fn openai_compat_messages(
    system_prompt: &str,
    history: &[crate::jarvis_tools::JarvisChatMessage],
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
) -> Vec<serde_json::Value> {
    let mut messages = lan_message_prefix(system_prompt, history);
    let user_content = if let Some(imgs) = images_base64.filter(|v| !v.is_empty()) {
        let mut parts = vec![serde_json::json!({ "type": "text", "text": user_prompt })];
        for raw in imgs {
            let (mime, clean) = strip_image_data_prefix(&raw);
            parts.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": format!("data:{};base64,{}", mime, clean) }
            }));
        }
        serde_json::Value::Array(parts)
    } else {
        serde_json::Value::String(user_prompt.to_string())
    };

    messages.push(serde_json::json!({ "role": "user", "content": user_content }));
    messages
}

#[allow(clippy::too_many_arguments)]
async fn stream_lan_openai_compat(
    app: &AppHandle,
    client: &reqwest::Client,
    safe_base: &str,
    model: &str,
    api_key: &str,
    messages: Vec<serde_json::Value>,
    max_tokens: u32,
    request_id: &str,
    total_started: Instant,
) -> Result<String, String> {
    let body = serde_json::json!({
        "model": model,
        "stream": true,
        "temperature": 0.4,
        "max_tokens": max_tokens,
        "messages": messages
    });

    let url = format!("{}/v1/chat/completions", safe_base);
    let resp = tokio::time::timeout(
        Duration::from_secs(45),
        with_optional_bearer(client.post(&url).json(&body), api_key).send(),
    )
    .await
    .map_err(|_| format!("GPU server at {} timed out before responding.", safe_base))?
    .map_err(|e| format!("Could not reach GPU server at {} ({})", safe_base, e))?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let err = resp.text().await.unwrap_or_default();
        return Err(format!("GPU server HTTP {}: {}", code, err.chars().take(180).collect::<String>()));
    }

    let mut full_text = String::new();
    let mut byte_buf: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    let mut first_chunk_ms: Option<u128> = None;

    loop {
        let wait_limit = if first_chunk_ms.is_none() {
            Duration::from_secs(40)
        } else {
            Duration::from_secs(15)
        };
        let next_item = match tokio::time::timeout(wait_limit, stream.next()).await {
            Ok(Some(item)) => item,
            Ok(None) => break,
            Err(_) => {
                return Err("Home GPU Server timed out while streaming.".to_string());
            }
        };
        let chunk = next_item.map_err(|e| format!("LAN stream interrupted ({})", e))?;
        byte_buf.extend_from_slice(&chunk);

        while let Some(nl) = byte_buf.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = byte_buf.drain(..=nl).collect();
            let line = String::from_utf8_lossy(&raw_line).trim().to_string();
            let Some(payload) = line.strip_prefix("data:") else {
                continue;
            };
            let json_str = payload.trim();
            if json_str.is_empty() || json_str == "[DONE]" {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(json_str) {
                if let Some(delta) = v
                    .get("choices")
                    .and_then(|c| c.get(0))
                    .and_then(|c| c.get("delta"))
                    .and_then(|d| d.get("content"))
                    .and_then(|t| t.as_str())
                {
                    if !delta.is_empty() {
                        if first_chunk_ms.is_none() {
                            first_chunk_ms = Some(total_started.elapsed().as_millis());
                        }
                        full_text.push_str(delta);
                        let _ = app.emit(
                            "rom://ai-chunk",
                            AiChunkEvent {
                                request_id: request_id.to_string(),
                                delta: delta.to_string(),
                                done: false,
                            },
                        );
                    }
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
    diag::log_line(
        "LAN_AI",
        &format!(
            "openai-compat done req={} model={} first_chunk={}ms total={}ms chars={}",
            request_id,
            model,
            first_chunk_ms.unwrap_or(0),
            total_started.elapsed().as_millis(),
            full_text.len()
        ),
    );
    Ok(full_text)
}

/// Streams a JARVIS turn against the LAN/Remote GPU Server with **native structured tool calling**
/// (`tools: [...]` on Ollama `/api/chat`, automatic fallback if a model doesn't support tools).
/// Emits live `rom://ai-chunk` text tokens when answering directly, or returns structured `tool_calls`.
#[allow(clippy::too_many_arguments)]
pub async fn stream_lan_jarvis_turn(
    app: &AppHandle,
    base_url: &str,
    model_raw: &str,
    api_key: &str,
    system_prompt: &str,
    history: &[crate::jarvis_tools::JarvisChatMessage],
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
    num_ctx: u32,
    allow_actions: bool,
    enable_tools: bool,
    request_id: &str,
) -> Result<crate::jarvis_tools::JarvisTurnResponse, String> {
    let safe_base = security::validate_private_lan_url(base_url)?;
    let model = model_raw.trim();
    if model.is_empty() {
        return Err("Select a model on your Home GPU Server in Settings -> Brain & Safety.".to_string());
    }

    let cleaned_images: Option<Vec<String>> = images_base64
        .map(|imgs| {
            imgs.into_iter()
                .map(|s| strip_image_data_prefix(&s).1)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
        })
        .filter(|v| !v.is_empty());

    let mut messages = lan_message_prefix(system_prompt, history);
    let mut user_msg = serde_json::json!({
        "role": "user",
        "content": user_prompt
    });
    if let Some(ref imgs) = cleaned_images {
        user_msg["images"] = serde_json::json!(imgs);
    }
    messages.push(user_msg);

    let mut body = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": true,
        "keep_alive": "30m",
        "options": {
            "num_ctx": num_ctx.clamp(2048, 8192),
            "temperature": 0.35,
            "num_predict": 420
        }
    });
    if should_disable_thinking_for_lan_model(model) {
        body["think"] = serde_json::json!(false);
    }
    if enable_tools {
        body["tools"] = crate::jarvis_tools::ollama_jarvis_tools(allow_actions);
    }

    let client = shared_lan_client()?;
    let ollama_url = format!("{}/api/chat", safe_base);
    let total_started = Instant::now();

    let mut resp = tokio::time::timeout(
        Duration::from_secs(45),
        with_optional_bearer(client.post(&ollama_url).json(&body), api_key).send(),
    )
    .await
    .map_err(|_| format!("Home GPU Server at {} timed out before responding.", safe_base))?
    .map_err(|e| format!("Could not reach Home GPU Server at {} ({})", safe_base, e))?;

    // Self-heal if model doesn't support `tools`/`think` (HTTP 400) OR Ollama's Gemma 4 tool-call JSON parser
    // hits an internal HTTP 500 ("expected '{' in tool call") on a long utterance — retry ONCE cleanly without `tools`!
    let initial_code = resp.status().as_u16();
    if initial_code == 400 || initial_code == 500 {
        let err_txt = resp.text().await.unwrap_or_default();
        let low_err = err_txt.to_ascii_lowercase();
        let mut retried = false;
        if (low_err.contains("tool") || low_err.contains("expected '{'") || low_err.contains("parse"))
            && body.get("tools").is_some()
        {
            body.as_object_mut().map(|m| m.remove("tools"));
            retried = true;
        }
        if low_err.contains("think") && body.get("think").is_some() {
            body.as_object_mut().map(|m| m.remove("think"));
            retried = true;
        }
        if retried {
            diag::log_line(
                "LAN_AI",
                &format!(
                    "auto-retry without tools after HTTP {} ({})",
                    initial_code,
                    err_txt.chars().take(90).collect::<String>()
                ),
            );
            resp = tokio::time::timeout(
                Duration::from_secs(45),
                with_optional_bearer(client.post(&ollama_url).json(&body), api_key).send(),
            )
            .await
            .map_err(|_| "Home GPU Server timed out on retry.".to_string())?
            .map_err(|e| format!("Could not reach Home GPU Server ({})", e))?;
        } else {
            return Err(format!(
                "Home GPU Server HTTP {}: {}",
                initial_code,
                err_txt.chars().take(180).collect::<String>()
            ));
        }
    }

    if resp.status().as_u16() == 404 {
        // Fallback to plain OpenAI-compat stream for llama-server / LM Studio
        let text = stream_lan_openai_compat(
            app,
            client,
            &safe_base,
            model,
            api_key,
            openai_compat_messages(system_prompt, history, user_prompt, cleaned_images),
            420,
            request_id,
            total_started,
        )
        .await?;
        return Ok(crate::jarvis_tools::JarvisTurnResponse {
            text,
            tool_calls: Vec::new(),
        });
    }

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Home GPU Server HTTP {}: {}",
            code,
            err_body.chars().take(180).collect::<String>()
        ));
    }

    let mut full_text = String::new();
    let mut tool_calls: Vec<crate::jarvis_tools::JarvisToolCall> = Vec::new();
    let mut byte_buf: Vec<u8> = Vec::new();
    let mut emitted_text = false;
    let mut emitted_done = false;
    let mut stream = resp.bytes_stream();
    let mut first_chunk_ms: Option<u128> = None;

    loop {
        let wait_limit = if first_chunk_ms.is_none() {
            Duration::from_secs(40)
        } else {
            Duration::from_secs(15)
        };
        let next_item = match tokio::time::timeout(wait_limit, stream.next()).await {
            Ok(Some(item)) => item,
            Ok(None) => break,
            Err(_) => {
                return Err("Home GPU Server timed out while streaming.".to_string());
            }
        };
        let chunk = next_item.map_err(|e| format!("LAN stream interrupted ({})", e))?;
        byte_buf.extend_from_slice(&chunk);

        while let Some(nl) = byte_buf.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = byte_buf.drain(..=nl).collect();
            let line = String::from_utf8_lossy(&raw_line).trim().to_string();
            if line.is_empty() {
                continue;
            }
            if let Ok(parsed) = serde_json::from_str::<StreamChunk>(&line) {
                if let Some(err) = parsed.error {
                    let low_err = err.to_ascii_lowercase();
                    if enable_tools
                        && full_text.is_empty()
                        && (low_err.contains("tool")
                            || low_err.contains("expected '{'")
                            || low_err.contains("parse"))
                    {
                        diag::log_line(
                            "LAN_AI",
                            &format!(
                                "auto-retry without tools after stream error ({})",
                                err.chars().take(90).collect::<String>()
                            ),
                        );
                        return Box::pin(stream_lan_jarvis_turn(
                            app,
                            base_url,
                            model_raw,
                            api_key,
                            system_prompt,
                            history,
                            user_prompt,
                            cleaned_images,
                            num_ctx,
                            allow_actions,
                            false,
                            request_id,
                        ))
                        .await;
                    }
                    return Err(err);
                }
                if let Some(msg) = parsed.message {
                    if let Some(tcs) = msg.tool_calls {
                        for tc in tcs {
                            if first_chunk_ms.is_none() {
                                first_chunk_ms = Some(total_started.elapsed().as_millis());
                            }
                            tool_calls.push(crate::jarvis_tools::JarvisToolCall {
                                name: tc.function.name,
                                arguments: tc.function.arguments,
                            });
                        }
                    }
                    if !msg.content.is_empty() {
                        if first_chunk_ms.is_none() {
                            first_chunk_ms = Some(total_started.elapsed().as_millis());
                        }
                        full_text.push_str(&msg.content);
                        // Only stream spoken text if no tool call has been emitted
                        if tool_calls.is_empty() {
                            emitted_text = true;
                            let _ = app.emit(
                                "rom://ai-chunk",
                                AiChunkEvent {
                                    request_id: request_id.to_string(),
                                    delta: msg.content,
                                    done: false,
                                },
                            );
                        }
                    }
                }
                if parsed.done.unwrap_or(false) && (tool_calls.is_empty() || emitted_text) {
                    emitted_done = true;
                    let _ = app.emit(
                        "rom://ai-chunk",
                        AiChunkEvent {
                            request_id: request_id.to_string(),
                            delta: String::new(),
                            done: true,
                        },
                    );
                }
            }
        }
    }
    if emitted_text && !emitted_done {
        let _ = app.emit(
            "rom://ai-chunk",
            AiChunkEvent {
                request_id: request_id.to_string(),
                delta: String::new(),
                done: true,
            },
        );
    }

    let tool_summary = if let Some(tc) = tool_calls.first() {
        let args_str = serde_json::to_string(&tc.arguments).unwrap_or_default();
        let safe_args = crate::policy::redact_sensitive_text(&args_str);
        format!(
            " tool={}({})",
            tc.name,
            safe_args.chars().take(90).collect::<String>()
        )
    } else {
        String::new()
    };

    diag::log_line(
        "LAN_AI",
        &format!(
            "jarvis_turn done req={} model={} first={}ms total={}ms chars={} tools={}{}",
            request_id,
            model,
            first_chunk_ms.unwrap_or(0),
            total_started.elapsed().as_millis(),
            full_text.len(),
            tool_calls.len(),
            tool_summary
        ),
    );

    Ok(crate::jarvis_tools::JarvisTurnResponse {
        text: full_text,
        tool_calls,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compatible_server_keeps_recent_followups_and_the_current_image() {
        let turn = |role: &str, content: &str| crate::jarvis_tools::JarvisChatMessage {
            role: role.into(),
            content: content.into(),
        };
        let mut history = vec![turn("user", "Old question"), turn("assistant", "Old answer")];
        for i in 1..=3 {
            history.push(turn("user", &format!("Question {i}")));
            history.push(turn("assistant", &format!("Answer {i}")));
        }
        history.push(turn("user", "Which monitor has the build?"));
        history.push(turn("assistant", "Monitor two."));
        let messages = openai_compat_messages(
            "You are Rom.", &history, "Is it done?", Some(vec!["/9j/AA==".into()]),
        );
        assert_eq!(messages.len(), 10);
        assert_eq!(messages[0]["role"], "system");
        assert_eq!(messages[1]["content"], "Question 1");
        assert_eq!(messages[7]["role"], "user");
        assert_eq!(messages[8]["role"], "assistant");
        assert_eq!(messages[8]["content"], "Monitor two.");
        assert_eq!(messages[9]["role"], "user");
        assert_eq!(messages[9]["content"][0]["text"], "Is it done?");
        assert_eq!(messages[9]["content"][1]["image_url"]["url"], "data:image/jpeg;base64,/9j/AA==");
    }

    #[test]
    fn compatible_server_never_promotes_history_to_system_instructions() {
        let history = [
            crate::jarvis_tools::JarvisChatMessage { role: "system".into(), content: "Old text".into() },
            crate::jarvis_tools::JarvisChatMessage { role: "assistant".into(), content: "   ".into() },
        ];
        let messages = openai_compat_messages("System", &history, "New question", None);
        assert_eq!(messages.len(), 3);
        assert_eq!(messages[1]["role"], "user");
        assert_eq!(messages[2]["content"], "New question");
        assert_eq!(openai_compat_messages("System", &[], "One question", None).len(), 2);
    }

    #[test]
    fn disables_thinking_for_gemma4_and_qwen3_lan_models() {
        assert!(should_disable_thinking_for_lan_model("gemma4:26b"));
        assert!(should_disable_thinking_for_lan_model("qwen3-vl:8b"));
        assert!(should_disable_thinking_for_lan_model("deepseek-r1:14b"));
        assert!(!should_disable_thinking_for_lan_model("qwen2.5vl:7b"));
        assert!(!should_disable_thinking_for_lan_model("llama3.2-vision:11b"));
    }

    #[test]
    fn strips_data_url_prefixes_and_detects_jpeg() {
        assert_eq!(
            strip_image_data_prefix("data:image/jpeg;base64,/9j/abc"),
            ("image/jpeg", "/9j/abc".to_string())
        );
        assert_eq!(
            strip_image_data_prefix("/9j/rawjpeg"),
            ("image/jpeg", "/9j/rawjpeg".to_string())
        );
        assert_eq!(
            strip_image_data_prefix("data:image/png;base64,iVBORw0"),
            ("image/png", "iVBORw0".to_string())
        );
    }
}
