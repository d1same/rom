use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};

use crate::security;
use crate::state::AppState;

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
