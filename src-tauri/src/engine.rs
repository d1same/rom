use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

mod runtime;

pub use runtime::{is_server_running_for, prewarm_local_voice, stop_llama_server};

use crate::ai_requests::{local_token_limit, stream::{self, Format}};
use crate::diag;
use crate::ollama::{shared_lan_client, ModelProgressEvent};
use crate::security;
use crate::state::{app_data_dir, AppState};

const LLAMA_PORT: u16 = 11439;
const LLAMA_CPP_RELEASES_API: &str = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15";
// Verified direct release archive fallback when GitHub API is rate-limited on shared office NATs
const LLAMA_CPP_FALLBACK_URL: &str =
    "https://github.com/ggml-org/llama.cpp/releases/download/b12927/llama-b12927-bin-win-cpu-x64.zip";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinModelSpec {
    pub id: String,
    pub display_name: String,
    pub hf_repo: String,
    pub quant_hint: String,
    pub supports_vision: bool,
    pub approx_gb: f32,
    pub tagline: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub backend: String, // "builtin_llama" | "external_ollama"
    pub engine_installed: bool,
    pub server_running: bool,
    pub active_model: String,
    pub active_model_installed: bool,
    pub active_model_supports_vision: bool,
    pub installed_models: Vec<String>,
    pub models_dir: String,
    pub error: Option<String>,
}

static DOWNLOAD_LOCK: OnceLock<AtomicBool> = OnceLock::new();
static LAST_PROGRESS: OnceLock<Mutex<Option<ModelProgressEvent>>> = OnceLock::new();

fn download_lock() -> &'static AtomicBool {
    DOWNLOAD_LOCK.get_or_init(|| AtomicBool::new(false))
}

fn last_progress_slot() -> &'static Mutex<Option<ModelProgressEvent>> {
    LAST_PROGRESS.get_or_init(|| Mutex::new(None))
}

fn emit_progress(app: &AppHandle, ev: ModelProgressEvent) {
    if let Ok(mut g) = last_progress_slot().lock() {
        *g = Some(ev.clone());
    }
    let _ = app.emit("rom://model-progress", ev);
}

pub fn get_last_progress() -> Option<ModelProgressEvent> {
    last_progress_slot().lock().ok().and_then(|g| g.clone())
}

pub fn is_downloading() -> bool {
    download_lock().load(Ordering::Relaxed)
}

/// Curated 2026 Hugging Face GGUF catalog — zero Ollama install required!
pub fn builtin_catalog() -> Vec<BuiltinModelSpec> {
    vec![
        BuiltinModelSpec {
            id: "qwen3.5:4b".to_string(),
            display_name: "Qwen 3.5 4B (Best 16GB CPU + Vision)".to_string(),
            hf_repo: "unsloth/Qwen3.5-4B-GGUF".to_string(),
            quant_hint: "Q4_K_M".to_string(),
            supports_vision: true,
            approx_gb: 2.7,
            tagline: "Fastest 16 GB RAM CPU fit + native screenshot/OCR vision".to_string(),
        },
        BuiltinModelSpec {
            id: "gemma4:e2b".to_string(),
            display_name: "Gemma 4 E2B (Warm Human Tone + Vision)".to_string(),
            hf_repo: "unsloth/gemma-4-E2B-it-GGUF".to_string(),
            quant_hint: "Q4_K_M".to_string(),
            supports_vision: true,
            approx_gb: 3.4,
            tagline: "Google Gemma 4 — warmest human writing tone + native vision".to_string(),
        },
        BuiltinModelSpec {
            id: "phi4-mini".to_string(),
            display_name: "Phi-4 Mini (Ultra-Light CPU Text)".to_string(),
            hf_repo: "unsloth/Phi-4-mini-instruct-GGUF".to_string(),
            quant_hint: "Q4_K_M".to_string(),
            supports_vision: false,
            approx_gb: 2.5,
            tagline: "Blazing fast text-only fallback when RAM is super tight".to_string(),
        },
        BuiltinModelSpec {
            id: "gemma4:e4b".to_string(),
            display_name: "Gemma 4 E4B (24–32GB Sweet Spot)".to_string(),
            hf_repo: "unsloth/gemma-4-E4B-it-GGUF".to_string(),
            quant_hint: "Q4_K_M".to_string(),
            supports_vision: true,
            approx_gb: 5.5,
            tagline: "Stronger Tier 3 reasoning & vision for 24–32 GB RAM rigs".to_string(),
        },
    ]
}

pub fn find_spec(model_id: &str) -> BuiltinModelSpec {
    builtin_catalog()
        .into_iter()
        .find(|m| m.id.eq_ignore_ascii_case(model_id))
        .unwrap_or_else(|| builtin_catalog().remove(0))
}

pub fn engine_dir() -> PathBuf {
    let d = app_data_dir().join("engine");
    let _ = fs::create_dir_all(&d);
    d
}

pub fn models_root_dir() -> PathBuf {
    let d = app_data_dir().join("models");
    let _ = fs::create_dir_all(&d);
    d
}

fn safe_dir_name(model_id: &str) -> String {
    model_id
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

pub fn model_dir_for(model_id: &str) -> PathBuf {
    models_root_dir().join(safe_dir_name(model_id))
}

pub fn find_llama_server_exe() -> Option<PathBuf> {
    let root = engine_dir();
    let direct = root.join("llama-server.exe");
    if direct.exists() {
        return Some(direct);
    }
    // Check 1 level deep in case archive extracted into a subfolder
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path().join("llama-server.exe");
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

pub fn find_model_files(model_id: &str) -> (Option<PathBuf>, Option<PathBuf>) {
    let dir = model_dir_for(model_id);
    if !dir.exists() {
        return (None, None);
    }
    let mut main_gguf: Option<PathBuf> = None;
    let mut mmproj_gguf: Option<PathBuf> = None;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("gguf")).unwrap_or(false) {
                let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_lowercase();
                // Skip partial downloads
                if name.ends_with(".part") {
                    continue;
                }
                if name.contains("mmproj") {
                    mmproj_gguf = Some(p);
                } else {
                    main_gguf = Some(p);
                }
            }
        }
    }
    (main_gguf, mmproj_gguf)
}

pub fn list_installed_builtin_models() -> Vec<String> {
    builtin_catalog()
        .into_iter()
        .filter(|spec| find_model_files(&spec.id).0.is_some())
        .map(|spec| spec.id)
        .collect()
}

pub fn get_engine_status(active_model: &str, backend: &str) -> EngineStatus {
    let installed = list_installed_builtin_models();
    let (main, projector) = find_model_files(active_model);
    let active_installed = main.is_some();
    let vision = active_installed && projector.is_some() && find_spec(active_model).supports_vision;

    EngineStatus {
        backend: backend.to_string(),
        engine_installed: find_llama_server_exe().is_some(),
        server_running: is_server_running_for(active_model),
        active_model: active_model.to_string(),
        active_model_installed: active_installed,
        active_model_supports_vision: vision,
        installed_models: installed,
        models_dir: models_root_dir().to_string_lossy().to_string(),
        error: None,
    }
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct HfTreeItem {
    path: String,
    size: Option<u64>,
}

async fn download_file_with_progress(
    app: &AppHandle,
    url: &str,
    dest: &Path,
    model_label: &str,
    stage_label: &str,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("Rom-Desktop/1.0")
        .timeout(Duration::from_secs(3600))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Download failed ({}): {}", stage_label, e))?;

    if !resp.status().is_success() {
        return Err(format!("Download failed ({}) HTTP {}", stage_label, resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let tmp_path = dest.with_extension("part");
    let mut file = File::create(&tmp_path).map_err(|e| e.to_string())?;
    let mut downloaded: u64 = 0;
    let mut last_pct: u32 = 0;
    let mut last_mb: u64 = 0;
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = match item {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&tmp_path);
                return Err(e.to_string());
            }
        };
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&tmp_path);
            return Err(e.to_string());
        }
        downloaded += chunk.len() as u64;
        let mb = downloaded / (1024 * 1024);

        if total > 0 {
            let pct = ((downloaded * 100) / total).min(99) as u32;
            if pct >= last_pct + 2 || pct == 99 || mb >= last_mb + 25 {
                last_pct = pct;
                last_mb = mb;
                emit_progress(
                    app,
                    ModelProgressEvent {
                        model: model_label.to_string(),
                        status: stage_label.to_string(),
                        percent: pct,
                        completed_mb: mb,
                        total_mb: total / (1024 * 1024),
                        done: false,
                        error: None,
                    },
                );
            }
        } else if mb >= last_mb + 2 {
            last_mb = mb;
            emit_progress(
                app,
                ModelProgressEvent {
                    model: model_label.to_string(),
                    status: stage_label.to_string(),
                    percent: 50,
                    completed_mb: mb,
                    total_mb: 0,
                    done: false,
                    error: None,
                },
            );
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    let _ = fs::remove_file(dest);
    fs::rename(&tmp_path, dest).map_err(|e| e.to_string())?;
    Ok(())
}

/// Resolves the newest official Windows x64 CPU zip URL from `ggml-org/llama.cpp/releases`.
/// Falls back to a verified direct release URL if GitHub's anonymous API is rate-limited.
async fn resolve_llama_win_cpu_url() -> String {
    let Ok(client) = reqwest::Client::builder()
        .user_agent("Rom-Desktop/1.0")
        .timeout(Duration::from_secs(15))
        .build()
    else {
        return LLAMA_CPP_FALLBACK_URL.to_string();
    };

    if let Ok(resp) = client
        .get(LLAMA_CPP_RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(releases) = resp.json::<Vec<GithubRelease>>().await {
                for rel in &releases {
                    if let Some(asset) = rel
                        .assets
                        .iter()
                        .find(|a| {
                            let n = a.name.to_lowercase();
                            n.contains("bin-win-cpu-x64") && n.ends_with(".zip")
                        })
                        .or_else(|| {
                            rel.assets.iter().find(|a| {
                                let n = a.name.to_lowercase();
                                n.contains("bin-win-avx2-x64") && n.ends_with(".zip")
                            })
                        })
                    {
                        if security::validate_llama_release_url(&asset.browser_download_url).is_ok() {
                            return asset.browser_download_url.clone();
                        }
                    }
                }
            }
        }
    }

    LLAMA_CPP_FALLBACK_URL.to_string()
}

/// Downloads the official `ggml-org/llama.cpp` Windows x64 CPU engine ZIP (~25 MB) into `%APPDATA%\Rom\engine\`.
pub async fn ensure_llama_engine_installed(app: &AppHandle, model_label: &str) -> Result<PathBuf, String> {
    if let Some(exe) = find_llama_server_exe() {
        return Ok(exe);
    }

    emit_progress(
        app,
        ModelProgressEvent {
            model: model_label.to_string(),
            status: "Downloading built-in AI runtime (llama.cpp ~25 MB)...".to_string(),
            percent: 2,
            completed_mb: 0,
            total_mb: 0,
            done: false,
            error: None,
        },
    );

    let download_url = resolve_llama_win_cpu_url().await;
    security::validate_llama_release_url(&download_url)?;

    let zip_path = security::private_updates_dir().join("rom-llama-win-x64.zip");
    download_file_with_progress(
        app,
        &download_url,
        &zip_path,
        model_label,
        "Downloading built-in AI runtime...",
    )
    .await?;

    emit_progress(
        app,
        ModelProgressEvent {
            model: model_label.to_string(),
            status: "Extracting built-in AI runtime...".to_string(),
            percent: 98,
            completed_mb: 0,
            total_mb: 0,
            done: false,
            error: None,
        },
    );

    let dst = engine_dir();
    #[cfg(target_os = "windows")]
    {
        let zip_clone = zip_path.clone();
        let dst_clone = dst.clone();
        // Zip-Slip-safe extraction: validates every archive entry resolves strictly inside $env:ROM_DST
        let extract_ps = r#"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dstFull = [System.IO.Path]::GetFullPath($env:ROM_DST)
if (-not $dstFull.EndsWith([System.IO.Path]::DirectorySeparatorChar)) { $dstFull += [System.IO.Path]::DirectorySeparatorChar }
$zip = [System.IO.Compression.ZipFile]::OpenRead($env:ROM_ZIP)
try {
    foreach ($entry in $zip.Entries) {
        if ([string]::IsNullOrEmpty($entry.Name)) { continue }
        $outPath = [System.IO.Path]::GetFullPath((Join-Path $dstFull $entry.FullName))
        if (-not $outPath.StartsWith($dstFull, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Blocked unsafe archive path traversal: $($entry.FullName)"
        }
        $parent = Split-Path -Parent $outPath
        if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $outPath, $true)
    }
} finally {
    $zip.Dispose()
}
"#;
        let status = tokio::task::spawn_blocking(move || {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", extract_ps])
                .env("ROM_ZIP", zip_clone.to_string_lossy().to_string())
                .env("ROM_DST", dst_clone.to_string_lossy().to_string())
                .creation_flags(CREATE_NO_WINDOW)
                .status()
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Failed to extract llama.cpp: {}", e))?;
        if !status.success() {
            let _ = fs::remove_file(&zip_path);
            return Err("Archive safety check or extraction failed for llama.cpp.".to_string());
        }
    }
    let _ = fs::remove_file(&zip_path);

    find_llama_server_exe().ok_or_else(|| "llama-server.exe not found after extraction.".to_string())
}

/// Downloads the exact `Q4_K_M.gguf` (+ `mmproj` for vision models) straight from Hugging Face!
pub async fn ensure_model_downloaded(app: &AppHandle, model_id: &str) -> Result<(PathBuf, Option<PathBuf>), String> {
    let existing = find_model_files(model_id);
    if let Some(main_path) = existing.0 {
        return Ok((main_path, existing.1));
    }

    if download_lock().swap(true, Ordering::SeqCst) {
        return Err("A model download is already in progress.".to_string());
    }

    let result = download_model_inner(app, model_id).await;
    download_lock().store(false, Ordering::SeqCst);

    match result {
        Ok(paths) => {
            emit_progress(
                app,
                ModelProgressEvent {
                    model: model_id.to_string(),
                    status: format!("{} downloaded & ready (100% local, zero Ollama)!", model_id),
                    percent: 100,
                    completed_mb: 0,
                    total_mb: 0,
                    done: true,
                    error: None,
                },
            );
            Ok(paths)
        }
        Err(e) => {
            emit_progress(
                app,
                ModelProgressEvent {
                    model: model_id.to_string(),
                    status: "Download failed".to_string(),
                    percent: 0,
                    completed_mb: 0,
                    total_mb: 0,
                    done: true,
                    error: Some(e.clone()),
                },
            );
            Err(e)
        }
    }
}

async fn download_model_inner(app: &AppHandle, model_id: &str) -> Result<(PathBuf, Option<PathBuf>), String> {
    // 1. Make sure private llama-server.exe exists first
    ensure_llama_engine_installed(app, model_id).await?;

    let spec = find_spec(model_id);
    emit_progress(
        app,
        ModelProgressEvent {
            model: spec.id.clone(),
            status: format!("Querying Hugging Face ({})...", spec.hf_repo),
            percent: 2,
            completed_mb: 0,
            total_mb: 0,
            done: false,
            error: None,
        },
    );

    let client = reqwest::Client::builder()
        .user_agent("Rom-Desktop/1.0")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let tree_url = format!("https://huggingface.co/api/models/{}/tree/main", spec.hf_repo);
    let files: Vec<HfTreeItem> = client
        .get(&tree_url)
        .send()
        .await
        .map_err(|e| format!("Could not reach Hugging Face ({}): {}", spec.hf_repo, e))?
        .json()
        .await
        .map_err(|e| format!("Unexpected Hugging Face response: {}", e))?;

    let quant_low = spec.quant_hint.to_lowercase();
    let main_file = files
        .iter()
        .find(|f| {
            let p = f.path.to_lowercase();
            p.ends_with(".gguf") && !p.contains("mmproj") && p.contains(&quant_low)
        })
        .or_else(|| {
            files.iter().find(|f| {
                let p = f.path.to_lowercase();
                p.ends_with(".gguf") && !p.contains("mmproj") && (p.contains("q4_k") || p.contains("q4_0"))
            })
        })
        .ok_or_else(|| format!("No Q4 GGUF file found in Hugging Face repo {}", spec.hf_repo))?;

    let mmproj_file = if spec.supports_vision {
        files
            .iter()
            .find(|f| {
                let p = f.path.to_lowercase();
                p.ends_with(".gguf") && p.contains("mmproj") && (p.contains("f16") || p.contains("bf16"))
            })
            .or_else(|| {
                files.iter().find(|f| {
                    let p = f.path.to_lowercase();
                    p.ends_with(".gguf") && p.contains("mmproj")
                })
            })
    } else {
        None
    };

    let target_dir = model_dir_for(&spec.id);
    fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;

    if !security::is_safe_hf_rel_path(&main_file.path) {
        return Err("Refused unsafe Hugging Face model path.".to_string());
    }
    let main_filename = Path::new(&main_file.path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("model.gguf");
    let main_dest = target_dir.join(main_filename);
    let main_url = format!(
        "https://huggingface.co/{}/resolve/main/{}?download=true",
        spec.hf_repo, main_file.path
    );

    download_file_with_progress(
        app,
        &main_url,
        &main_dest,
        &spec.id,
        &format!("Downloading {} from Hugging Face...", main_filename),
    )
    .await?;

    let mut mmproj_dest_opt = None;
    if let Some(mm) = mmproj_file {
        if security::is_safe_hf_rel_path(&mm.path) {
            let mm_name = Path::new(&mm.path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("mmproj.gguf");
            let mm_dest = target_dir.join(mm_name);
            let mm_url = format!(
                "https://huggingface.co/{}/resolve/main/{}?download=true",
                spec.hf_repo, mm.path
            );
            if download_file_with_progress(
                app,
                &mm_url,
                &mm_dest,
                &spec.id,
                "Downloading Vision encoder (mmproj)...",
            )
            .await
            .is_ok()
            {
                mmproj_dest_opt = Some(mm_dest);
            }
        }
    }

    let _ = main_file.size;
    Ok((main_dest, mmproj_dest_opt))
}

fn builtin_chat_body(
    model_id: &str,
    system_prompt: &str,
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
    request_id: &str,
) -> serde_json::Value {
    let user_content = if let Some(imgs) = images_base64.filter(|v| !v.is_empty()) {
        let mut parts = vec![serde_json::json!({ "type": "text", "text": user_prompt })];
        for raw_b64 in imgs {
            let b64 = raw_b64
                .trim()
                .strip_prefix("data:image/jpeg;base64,")
                .or_else(|| raw_b64.trim().strip_prefix("data:image/png;base64,"))
                .unwrap_or(raw_b64.trim());
            let mime = if b64.starts_with("/9j/") { "image/jpeg" } else { "image/png" };
            parts.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": format!("data:{};base64,{}", mime, b64) }
            }));
        }
        serde_json::Value::Array(parts)
    } else {
        serde_json::Value::String(user_prompt.to_string())
    };

    let mut body = serde_json::json!({
        "model": model_id,
        "stream": true,
        "temperature": 0.35,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_content }
        ]
    });

    // A planning step can include a complete draft. Leave long-form chat and
    // other requests on the model's normal context budget.
    if let Some(limit) = local_token_limit(request_id) {
        body["max_tokens"] = limit.into();
    }
    body
}

/// Streams a chat (text + optional JPEG/PNG screenshots) through the private built-in `llama-server.exe`!
pub async fn stream_chat_builtin(
    app: &AppHandle,
    model_id: &str,
    system_prompt: &str,
    user_prompt: &str,
    images_base64: Option<Vec<String>>,
    num_ctx: u32,
    request_id: &str,
) -> Result<String, String> {
    let started = Instant::now();
    diag::log_line("LOCAL_AI", &format!("stream_chat_builtin start req={} model={}", request_id, model_id));
    let session = runtime::acquire(app, model_id, num_ctx).await?;
    if !session.vision && images_base64.as_ref().is_some_and(|imgs| !imgs.is_empty()) {
        return Err("This local model has no vision encoder. Try screen text or a vision model.".into());
    }
    let body = builtin_chat_body(model_id, system_prompt, user_prompt, images_base64, request_id);
    let client = shared_lan_client()?;
    let url = format!("http://127.0.0.1:{}/v1/chat/completions", LLAMA_PORT);
    let first_token = tokio::time::Instant::now() + Duration::from_secs(45);
    let resp = tokio::time::timeout_at(
        first_token,
        client.post(&url).json(&body).send(),
    )
    .await
    .map_err(|_| "Built-in AI server timed out before responding.".to_string())?
    .map_err(|e| format!("Built-in AI server request failed: {}", e))?;

    if !resp.status().is_success() {
        let st = resp.status();
        let txt = tokio::time::timeout_at(first_token, resp.text())
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
        return Err(format!("Built-in AI error ({}): {}", st, txt));
    }

    Ok(stream::receive(
        app, resp, Format::OpenAi, false, request_id, started, first_token,
    ).await?.text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;

    async fn read_builtin_reply<S, B, E>(
        stream: S,
        deadline: tokio::time::Instant,
        idle: Duration,
        emit: impl FnMut(&str),
    ) -> Result<String, String>
    where
        S: futures_util::Stream<Item = Result<B, E>> + Unpin,
        B: AsRef<[u8]>,
        E: std::fmt::Display,
    {
        Ok(crate::ai_requests::stream::read(stream, Format::OpenAi, false, deadline, idle, emit).await?.text)
    }

    use tokio::time::Instant as Deadline;

    #[test]
    fn local_limits_preserve_drafts_and_long_chat() {
        let body = |id| builtin_chat_body("local", "Reply", "Find it", None, id);
        let voice = body("orb-voice-42");
        let plan = body("agent-42-1");
        let locate = builtin_chat_body(
            "local", "Locate", "Button", Some(vec!["/9j/AA==".into()]), "locate-42",
        );
        let speech_limit = voice["max_tokens"].as_u64().unwrap();
        assert!((1..=420).contains(&speech_limit));
        assert!(locate["max_tokens"].as_u64().unwrap() < speech_limit);
        assert!(plan["max_tokens"].as_u64().unwrap() > speech_limit);
        assert_eq!(body("agent-summary-42")["max_tokens"], speech_limit);
        assert_eq!(voice["messages"][1]["content"], "Find it");
        assert_eq!(
            locate["messages"][1]["content"][1]["image_url"]["url"],
            "data:image/jpeg;base64,/9j/AA=="
        );
        assert!(body("chat-42").get("max_tokens").is_none());
        assert!(body("mail-brief-42").get("max_tokens").is_none());
    }

    #[tokio::test]
    async fn streams_split_utf8_once_and_stops_at_completion() {
        let data = concat!(
            ": ping\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"Café\"}}]}\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\" ready.\"}}]}\n\n",
            "data: [DONE]\n\n"
        );
        let input = stream::iter(data.as_bytes().chunks(1).map(Ok::<_, &str>));
        let mut spoken = Vec::new();
        let answer = read_builtin_reply(
            input,
            Deadline::now() + Duration::from_secs(1),
            Duration::from_secs(1),
            |token| spoken.push(token.to_owned()),
        )
        .await
        .unwrap();
        assert_eq!(answer, "Café ready.");
        assert_eq!(spoken, ["Café", " ready."]);
    }

    #[tokio::test]
    async fn rejects_disconnected_or_truncated_plans() {
        let plan = "data: {\"choices\":[{\"delta\":{\"content\":\"[RUN_TASK: example]\"}}]}\n";
        for end in ["", "data: {\"choices\":[{\"finish_reason\":\"length\"}]}\ndata: [DONE]\n"] {
            let reply = read_builtin_reply(
                stream::iter([Ok::<_, &str>(plan), Ok(end)]),
                Deadline::now() + Duration::from_secs(1),
                Duration::from_secs(1),
                |_| {},
            ).await;
            assert!(reply.is_err(), "a partial plan must never be returned");
        }
    }

    #[tokio::test]
    async fn stops_waiting_if_the_local_model_goes_silent() {
        let tokens = "data: {\"choices\":[{\"delta\":{\"content\":\"Here\"}}]}\n";
        let input = stream::iter([Ok::<_, &str>(tokens), Ok(": ping\n")]).chain(stream::pending());
        let result = read_builtin_reply(
            input,
            Deadline::now() + Duration::from_secs(1),
            Duration::from_millis(5),
            |_| {},
        ).await;
        assert!(result.unwrap_err().contains("timed out"));
    }
}

/// Automatically downloads the built-in `llama.cpp` runtime (~25 MB) + default Hugging Face GGUF model
/// on first launch / reinstall (ZERO Ollama needed!) AND runs the idle RAM-reclaim watchdog!
pub fn spawn_builtin_bootstrap_and_idle_watchdog(app: AppHandle) {
    // 1. Auto-download runtime + model on first run/reinstall
    let app_boot = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let (local_model, speech_model) = {
            let state = app_boot.state::<AppState>();
            let Ok(settings) = state.settings.lock() else { return };
            (
                (settings.ai_backend == "builtin_llama" && settings.cloud_provider == "local")
                    .then(|| settings.ollama_model.clone()),
                (settings.stt_backend == "whisper_builtin")
                    .then(|| settings.stt_whisper_model.clone()),
            )
        };

        // Speech setup must not wait for the multi-gigabyte language model download.
        tokio::join!(
            async {
                if let Some(model) = local_model {
                    let _ = ensure_model_downloaded(&app_boot, &model).await;
                }
            },
            async {
                if let Some(model) = speech_model {
                    if crate::audio::ensure_whisper_installed(app_boot.clone(), &model).await.is_ok() {
                        let app = app_boot.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            crate::audio::prewarm_whisper_server(&app);
                        }).await;
                    }
                }
            },
        );
    });

    // 2. Idle RAM Watchdog: cleanly terminates llama-server.exe after keep_alive (default 3m) -> <100 MB idle!
    // Never kills llama-server while an active generation request is in flight!
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let keep_alive_str = {
                let st = app.state::<AppState>();
                let res = st
                    .settings
                    .lock()
                    .map(|s| s.ollama_keep_alive.clone())
                    .unwrap_or_else(|_| "3m".to_string());
                res
            };
            let max_idle_secs: u64 = match keep_alive_str.as_str() {
                "0" => 10,
                "1m" => 60,
                "5m" => 300,
                _ => 180,
            };
            runtime::stop_if_idle(Duration::from_secs(max_idle_secs));
        }
    });
}
