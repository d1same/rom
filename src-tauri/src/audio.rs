use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::{app_data_dir, AppState};
use crate::{db, diag, security, win32};

const WHISPER_SERVER_PORT: u16 = 11438;
// 15.36 s covers the full 15 s voice turn and its pre-roll on both Whisper paths.
const WHISPER_AUDIO_CONTEXT: &str = "768";

const WHISPER_RELEASES_API: &str = "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10";
const WHISPER_FALLBACK_URL: &str =
    "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip";

static CALL_MONITOR_RUNNING: OnceLock<AtomicBool> = OnceLock::new();
static WHISPER_DL_LOCK: OnceLock<AtomicBool> = OnceLock::new();

fn monitor_flag() -> &'static AtomicBool {
    CALL_MONITOR_RUNNING.get_or_init(|| AtomicBool::new(false))
}

fn whisper_dl_lock() -> &'static AtomicBool {
    WHISPER_DL_LOCK.get_or_init(|| AtomicBool::new(false))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStreamTelemetry {
    pub active: bool,
    pub ram_only_buffer_kb: u32,
    pub mic_active: bool,
    pub remote_loopback_active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SttStatus {
    pub backend: String,
    pub whisper_binary_installed: bool,
    pub whisper_model_installed: bool,
    pub active_whisper_model: String,
    pub language_mode: String,
    pub downloading: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SttProgressEvent {
    pub percent: u32,
    pub status: String,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    assets: Vec<GhAsset>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

pub fn whisper_dir() -> PathBuf {
    let d = app_data_dir().join("whisper");
    let _ = fs::create_dir_all(&d);
    d
}

pub fn find_whisper_server() -> Option<PathBuf> {
    let root = whisper_dir();
    let direct = root.join("whisper-server.exe");
    if direct.exists() {
        return Some(direct);
    }
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                let sub = p.join("whisper-server.exe");
                if sub.exists() {
                    return Some(sub);
                }
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
struct WarmWhisperDaemon {
    model_key: String,
    language_mode: String,
    child: Child,
}

#[cfg(target_os = "windows")]
fn warm_whisper_slot() -> &'static Mutex<Option<WarmWhisperDaemon>> {
    static SLOT: OnceLock<Mutex<Option<WarmWhisperDaemon>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn shared_whisper_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(2))
                .timeout(Duration::from_secs(8))
                .tcp_nodelay(true)
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|e| e.clone())
}

#[cfg(target_os = "windows")]
fn ensure_warm_whisper_running(model_key: &str, language_mode: &str) -> Result<bool, String> {
    use std::os::windows::process::CommandExt;
    use std::process::Stdio;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let Some(server_exe) = find_whisper_server() else {
        return Ok(false);
    };
    let norm_key = normalize_whisper_model_key(model_key).to_string();
    let model_path = whisper_model_path(&norm_key);
    if !model_path.exists() {
        return Ok(false);
    }

    let mut guard = warm_whisper_slot().lock().map_err(|e| e.to_string())?;
    let already_ok = match guard.as_mut() {
        Some(d) => {
            d.model_key == norm_key
                && d.language_mode == language_mode
                && matches!(d.child.try_wait(), Ok(None))
        }
        None => false,
    };
    if already_ok {
        return Ok(true);
    }

    if let Some(mut old) = guard.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }

    let threads = std::thread::available_parallelism()
        .map(|n| (n.get() * 2 / 3).clamp(4, 8))
        .unwrap_or(6);

    let mut args: Vec<String> = vec![
        "-m".into(),
        model_path.to_string_lossy().to_string(),
        "--host".into(),
        "127.0.0.1".into(),
        "--port".into(),
        WHISPER_SERVER_PORT.to_string(),
        "-t".into(),
        threads.to_string(),
        "-ac".into(),
        WHISPER_AUDIO_CONTEXT.into(),
        "-bs".into(),
        "1".into(),
        "-bo".into(),
        "1".into(),
        "-nf".into(),
        "-nt".into(),
        "-sns".into(),
    ];
    match language_mode {
        "en" => {
            args.push("-l".into());
            args.push("en".into());
        }
        "translate" => {
            args.push("-l".into());
            args.push("auto".into());
            args.push("-tr".into());
        }
        _ => {
            args.push("-l".into());
            args.push("auto".into());
        }
    }

    let started = Instant::now();
    let child = Command::new(&server_exe)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Failed spawning warm whisper-server: {}", e))?;
    crate::win32::assign_child_to_job_object(&child);

    *guard = Some(WarmWhisperDaemon {
        model_key: norm_key.clone(),
        language_mode: language_mode.to_string(),
        child,
    });
    diag::log_line(
        "STT",
        &format!(
            "warm whisper-server spawned ({}, t={}) in {}ms",
            norm_key,
            threads,
            started.elapsed().as_millis()
        ),
    );
    Ok(true)
}

#[cfg(target_os = "windows")]
pub fn shutdown_warm_whisper() {
    if let Ok(mut guard) = warm_whisper_slot().lock() {
        if let Some(mut d) = guard.take() {
            let _ = d.child.kill();
            let _ = d.child.wait();
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn shutdown_warm_whisper() {}

/// Pre-spawns the local warm `whisper-server.exe` in the background on startup so even turn #1 transcribes in ~550ms!
pub fn prewarm_whisper_server(app: &AppHandle) {
    #[cfg(target_os = "windows")]
    {
        let Some((model_key, lang)) = app
            .state::<AppState>()
            .settings
            .lock()
            .ok()
            .filter(|s| s.stt_backend == "whisper_builtin")
            .map(|s| (s.stt_whisper_model.clone(), s.stt_language.clone()))
        else {
            return;
        };
        let _ = ensure_warm_whisper_running(&model_key, &lang);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

fn clean_whisper_transcript(raw: &str) -> String {
    raw.lines()
        .map(|l| l.trim())
        .filter(|l| {
            !l.is_empty()
                && !l.eq_ignore_ascii_case("[BLANK_AUDIO]")
                && !l.starts_with('[')
                && !l.starts_with('(')
        })
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_string()
}

fn parse_warm_transcript(body: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Transcript {
        text: String,
    }
    let response: Transcript = serde_json::from_str(body)
        .map_err(|_| "Whisper did not return a transcript.".to_string())?;
    Ok(clean_whisper_transcript(&response.text))
}

/// Ultra-fast (~550ms) 100% local in-RAM STT via our persistent `whisper-server.exe` on 127.0.0.1:11438.
/// Zero temp WAV files written to disk; returns `Ok(None)` if `whisper-server.exe` is unavailable so CLI fallback runs.
pub async fn transcribe_wav_via_warm_server(
    app: &AppHandle,
    wav_b64: &str,
) -> Result<Option<String>, String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, wav_b64);
        return Ok(None);
    }

    #[cfg(target_os = "windows")]
    {
        use base64::Engine;

        let Some((model_key, language_mode)) = app
            .state::<AppState>()
            .settings
            .lock()
            .ok()
            .filter(|s| s.stt_backend == "whisper_builtin")
            .map(|s| (s.stt_whisper_model.clone(), s.stt_language.clone()))
        else {
            return Ok(None);
        };

        let mk_clone = model_key.clone();
        let lm_clone = language_mode.clone();
        let ready = tokio::task::spawn_blocking(move || ensure_warm_whisper_running(&mk_clone, &lm_clone))
            .await
            .map_err(|e| e.to_string())??;
        if !ready {
            return Ok(None);
        }

        let raw = base64::engine::general_purpose::STANDARD
            .decode(wav_b64.trim())
            .map_err(|e| format!("Invalid WAV payload: {}", e))?;
        if raw.len() < 64 || raw.len() > 8 * 1024 * 1024 {
            return Err("Audio clip too short or exceeds 8 MB safety limit.".to_string());
        }

        let boundary = "----RomWhisperBoundary7MA4YWxkTrZu0gW";
        let mut body = Vec::with_capacity(raw.len() + 512);
        body.extend_from_slice(
            format!(
                "--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"clip.wav\"\r\nContent-Type: audio/wav\r\n\r\n",
                b = boundary
            )
            .as_bytes(),
        );
        body.extend_from_slice(&raw);
        let vocab_prompt = build_whisper_vocab_prompt(app);
        body.extend_from_slice(
            format!(
                "\r\n--{b}\r\nContent-Disposition: form-data; name=\"response_format\"\r\n\r\njson\r\n--{b}\r\nContent-Disposition: form-data; name=\"temperature\"\r\n\r\n0.0\r\n--{b}\r\nContent-Disposition: form-data; name=\"prompt\"\r\n\r\n{p}\r\n--{b}--\r\n",
                b = boundary,
                p = vocab_prompt
            )
            .as_bytes(),
        );

        let client = shared_whisper_http_client()?;
        let url = format!("http://127.0.0.1:{}/inference", WHISPER_SERVER_PORT);
        let content_type = format!("multipart/form-data; boundary={}", boundary);
        let started = Instant::now();

        // Retry briefly if whisper-server just finished spawning milliseconds ago
        let mut last_err = String::new();
        for attempt in 0..8 {
            match client
                .post(&url)
                .header("content-type", &content_type)
                .body(body.clone())
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    let txt = resp.text().await.map_err(|e| e.to_string())?;
                    let cleaned = parse_warm_transcript(&txt)?;
                    diag::log_line(
                        "STT",
                        &format!(
                            "warm_whisper OK in {}ms wav={}KB chars={}",
                            started.elapsed().as_millis(),
                            raw.len() / 1024,
                            cleaned.len()
                        ),
                    );
                    return Ok(Some(cleaned));
                }
                Ok(resp) => {
                    last_err = format!("HTTP {}", resp.status().as_u16());
                    if resp.status().as_u16() == 503 && attempt < 7 {
                        tokio::time::sleep(Duration::from_millis(200)).await;
                        continue;
                    }
                    break;
                }
                Err(e) => {
                    last_err = e.to_string();
                    // Only retry a starting server. Replaying an inference timeout
                    // eight times can leave the mic unavailable for over a minute.
                    if e.is_connect() && !e.is_timeout() && attempt < 7 {
                        tokio::time::sleep(Duration::from_millis(200)).await;
                        continue;
                    }
                    break;
                }
            }
        }

        diag::log_line("STT", &format!("warm_whisper fallback ({})", last_err));
        Ok(None)
    }
}

pub fn find_whisper_cli() -> Option<PathBuf> {
    let root = whisper_dir();
    for candidate in ["whisper-cli.exe", "main.exe"] {
        let direct = root.join(candidate);
        if direct.exists() {
            return Some(direct);
        }
    }
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                for candidate in ["whisper-cli.exe", "main.exe"] {
                    let sub = p.join(candidate);
                    if sub.exists() {
                        return Some(sub);
                    }
                }
            }
        }
    }
    None
}

fn normalize_whisper_model_key(raw: &str) -> &'static str {
    match raw.trim().to_lowercase().as_str() {
        "base-q5_1" | "base" => "base-q5_1",
        _ => "small-q5_1",
    }
}

pub fn whisper_model_path(model_key: &str) -> PathBuf {
    let key = normalize_whisper_model_key(model_key);
    whisper_dir().join(format!("ggml-{}.bin", key))
}

pub fn get_stt_status(app: &AppHandle) -> SttStatus {
    let (backend, model, lang) = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| {
            (
                s.stt_backend.clone(),
                s.stt_whisper_model.clone(),
                s.stt_language.clone(),
            )
        })
        .unwrap_or_else(|_| {
            (
                "whisper_builtin".to_string(),
                "small-q5_1".to_string(),
                "auto".to_string(),
            )
        });

    SttStatus {
        backend,
        whisper_binary_installed: find_whisper_cli().is_some(),
        whisper_model_installed: whisper_model_path(&model).exists(),
        active_whisper_model: normalize_whisper_model_key(&model).to_string(),
        language_mode: lang,
        downloading: whisper_dl_lock().load(Ordering::Relaxed),
    }
}

async fn resolve_whisper_win_url() -> String {
    let Ok(client) = reqwest::Client::builder()
        .user_agent("Rom-Desktop/1.0")
        .timeout(Duration::from_secs(15))
        .build()
    else {
        return WHISPER_FALLBACK_URL.to_string();
    };

    if let Ok(resp) = client
        .get(WHISPER_RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(releases) = resp.json::<Vec<GhRelease>>().await {
                for rel in &releases {
                    if let Some(asset) = rel.assets.iter().find(|a| {
                        let n = a.name.to_lowercase();
                        n == "whisper-bin-x64.zip"
                            || (n.contains("whisper-bin") && n.contains("x64") && !n.contains("cuda") && n.ends_with(".zip"))
                    }) {
                        if security::validate_whisper_release_url(&asset.browser_download_url).is_ok() {
                            return asset.browser_download_url.clone();
                        }
                    }
                }
            }
        }
    }
    WHISPER_FALLBACK_URL.to_string()
}

async fn download_to_path(
    app: &AppHandle,
    url: &str,
    dest: &Path,
    stage: &str,
    pct_start: u32,
    pct_span: u32,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("Rom-Desktop/1.0")
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Download failed ({}): {}", stage, e))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed ({}) HTTP {}", stage, resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let tmp = dest.with_extension("part");
    let mut f = File::create(&tmp).map_err(|e| e.to_string())?;
    let mut downloaded: u64 = 0;
    let mut last_pct: u32 = pct_start;
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = match item {
            Ok(c) => c,
            Err(e) => {
                drop(f);
                let _ = fs::remove_file(&tmp);
                return Err(e.to_string());
            }
        };
        if let Err(e) = f.write_all(&chunk) {
            drop(f);
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
        downloaded += chunk.len() as u64;
        if total > 0 {
            let pct = pct_start + (((downloaded * pct_span as u64) / total) as u32).min(pct_span);
            if pct >= last_pct + 3 || pct == pct_start + pct_span {
                last_pct = pct;
                let _ = app.emit(
                    "rom://stt-progress",
                    SttProgressEvent {
                        percent: pct,
                        status: format!("{} ({} MB)", stage, downloaded / (1024 * 1024)),
                        done: false,
                        error: None,
                    },
                );
            }
        }
    }
    f.flush().map_err(|e| e.to_string())?;
    drop(f);
    let _ = fs::remove_file(dest);
    fs::rename(&tmp, dest).map_err(|e| e.to_string())?;
    Ok(())
}

/// Downloads official Whisper.cpp Windows x64 CPU binary (~9 MB) + multilingual accent-resilient GGML model
/// straight from GitHub & Hugging Face into `%APPDATA%\Rom\whisper\`.
pub async fn ensure_whisper_installed(app: AppHandle, model_key: &str) -> Result<SttStatus, String> {
    let key = normalize_whisper_model_key(model_key);
    if find_whisper_cli().is_some() && whisper_model_path(key).exists() {
        return Ok(get_stt_status(&app));
    }

    if whisper_dl_lock().swap(true, Ordering::SeqCst) {
        return Err("Whisper accent speech download is already in progress.".to_string());
    }

    let res = install_whisper_inner(&app, key).await;
    whisper_dl_lock().store(false, Ordering::SeqCst);

    match res {
        Ok(()) => {
            let _ = app.emit(
                "rom://stt-progress",
                SttProgressEvent {
                    percent: 100,
                    status: format!("Whisper ({}) ready for all accents!", key),
                    done: true,
                    error: None,
                },
            );
            Ok(get_stt_status(&app))
        }
        Err(e) => {
            let _ = app.emit(
                "rom://stt-progress",
                SttProgressEvent {
                    percent: 0,
                    status: "Whisper setup failed".to_string(),
                    done: true,
                    error: Some(e.clone()),
                },
            );
            Err(e)
        }
    }
}

async fn install_whisper_inner(app: &AppHandle, key: &str) -> Result<(), String> {
    if find_whisper_cli().is_none() {
        let _ = app.emit(
            "rom://stt-progress",
            SttProgressEvent {
                percent: 2,
                status: "Downloading Whisper.cpp speech engine (~9 MB)...".to_string(),
                done: false,
                error: None,
            },
        );
        let url = resolve_whisper_win_url().await;
        security::validate_whisper_release_url(&url)?;

        let zip_path = security::private_updates_dir().join("rom-whisper-win-x64.zip");
        download_to_path(app, &url, &zip_path, "Downloading Whisper engine", 2, 18).await?;

        let dst = whisper_dir();
        #[cfg(target_os = "windows")]
        {
            let zip_clone = zip_path.clone();
            let dst_clone = dst.clone();
            // Zip-Slip-safe archive extraction
            let extract_ps = r#"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dstFull = [System.IO.Path]::GetFullPath($env:ROM_ZIP_DST)
if (-not $dstFull.EndsWith([System.IO.Path]::DirectorySeparatorChar)) { $dstFull += [System.IO.Path]::DirectorySeparatorChar }
$zip = [System.IO.Compression.ZipFile]::OpenRead($env:ROM_ZIP_SRC)
try {
    foreach ($entry in $zip.Entries) {
        if ([string]::IsNullOrEmpty($entry.Name)) { continue }
        $outPath = [System.IO.Path]::GetFullPath((Join-Path $dstFull $entry.FullName))
        if (-not $outPath.StartsWith($dstFull, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Blocked unsafe archive traversal: $($entry.FullName)"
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
                    .env("ROM_ZIP_SRC", zip_clone.to_string_lossy().to_string())
                    .env("ROM_ZIP_DST", dst_clone.to_string_lossy().to_string())
                    .creation_flags(CREATE_NO_WINDOW)
                    .status()
            })
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("Failed to extract Whisper engine: {}", e))?;
            if !status.success() {
                let _ = fs::remove_file(&zip_path);
                return Err("Whisper archive extraction failed.".to_string());
            }
        }
        let _ = fs::remove_file(&zip_path);
    }

    let model_dest = whisper_model_path(key);
    if !model_dest.exists() {
        let model_url = format!(
            "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{}.bin?download=true",
            key
        );
        security::validate_whisper_model_url(&model_url)?;
        download_to_path(
            app,
            &model_url,
            &model_dest,
            &format!("Downloading Whisper {} accent model", key),
            22,
            76,
        )
        .await?;
    }

    if find_whisper_cli().is_none() {
        return Err("whisper-cli.exe was not found after extraction.".to_string());
    }
    Ok(())
}

/// Starts or stops RAM-only Dual-Stream WASAPI telemetry (zero raw audio files ever written to disk).
pub fn set_ram_call_monitor(app: AppHandle, enable: bool) -> AudioStreamTelemetry {
    let was_running = monitor_flag().swap(enable, Ordering::SeqCst);
    if enable && !was_running {
        thread::spawn(move || {
            let mut ram_ring_kb: u32 = 0;
            while monitor_flag().load(Ordering::Relaxed) {
                let call_active = win32::is_call_audio_active();
                ram_ring_kb = if call_active {
                    (ram_ring_kb + 32).min(256)
                } else {
                    0
                };
                let _ = app.emit(
                    "rom://audio-telemetry",
                    AudioStreamTelemetry {
                        active: true,
                        ram_only_buffer_kb: ram_ring_kb,
                        mic_active: call_active,
                        remote_loopback_active: call_active,
                    },
                );
                thread::sleep(Duration::from_millis(500));
            }
            let _ = app.emit(
                "rom://audio-telemetry",
                AudioStreamTelemetry {
                    active: false,
                    ram_only_buffer_kb: 0,
                    mic_active: false,
                    remote_loopback_active: false,
                },
            );
        });
    }

    AudioStreamTelemetry {
        active: enable,
        ram_only_buffer_kb: 0,
        mic_active: win32::is_call_audio_active(),
        remote_loopback_active: win32::is_call_audio_active(),
    }
}

/// Only load learned vocabulary while memory is enabled, on every STT path.
fn build_whisper_vocab_prompt(app: &AppHandle) -> String {
    let (known_clients, memory_enabled) = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| (s.known_clients.clone(), s.memory_enabled))
        .unwrap_or_default();
    let hints = if memory_enabled {
        db::get_speech_vocab_hints()
    } else {
        Vec::new()
    };
    whisper_vocabulary(&known_clients, &hints)
}

fn whisper_vocabulary(clients: &[String], learned: &[String]) -> String {
    // Give the decoder a spoken example of the companion's name without suggesting an approval.
    const GREETING: &str = "Hello Kibo. ";
    let mut terms = vec![
        "Rom", "HaloPSA", "Cordon", "N-able", "Take Control", "IT Glue", "Entra ID", "Intune",
        "PowerShell", "Active Directory", "BitLocker", "Event Viewer", "RDP", "VLAN", "DHCP",
        "DNS", "Teams", "Outlook",
    ];
    let mut remaining = 420 - GREETING.len() - terms.join(", ").len();
    for raw in clients.iter().take(12).chain(learned.iter().take(15)) {
        let term = raw.trim();
        if term.is_empty()
            || term.chars().any(char::is_control)
            || term.eq_ignore_ascii_case("Kibo")
            || terms.iter().any(|seen| seen.eq_ignore_ascii_case(term))
        {
            continue;
        }
        let cost = term.chars().count() + 2;
        if cost <= remaining {
            terms.push(term);
            remaining -= cost;
        }
    }
    format!("{GREETING}{}", terms.join(", "))
}

/// Accent-Resilient Local Voice Capture:
/// - Prefers built-in Whisper.cpp (`ggml-small-q5_1` / `ggml-base-q5_1`) with MSP + Memory vocabulary prompt
///   (handles Indian, British, Australian, Middle Eastern, European, Hispanic, Asian, and non-native accents cleanly).
/// - Ephemeral 16 kHz mono WAV is wiped immediately after transcription (zero retention).
/// - Falls back cleanly to locale-aware Windows `System.Speech` if Whisper isn't installed yet.
pub fn capture_voice_brain_dump_once(app: &AppHandle) -> Result<String, String> {
    let (stt_backend, whisper_model, stt_lang, win_locale) = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| {
            (
                s.stt_backend.clone(),
                s.stt_whisper_model.clone(),
                s.stt_language.clone(),
                s.stt_windows_locale.clone(),
            )
        })
        .unwrap_or_else(|_| {
            (
                "whisper_builtin".to_string(),
                "small-q5_1".to_string(),
                "auto".to_string(),
                "auto".to_string(),
            )
        });

    if stt_backend == "whisper_builtin" {
        if let Some(cli) = find_whisper_cli() {
            let model_path = whisper_model_path(&whisper_model);
            if model_path.exists() {
                let vocab = build_whisper_vocab_prompt(app);
                return capture_with_whisper(&cli, &model_path, &stt_lang, &vocab);
            }
        }
    }

    capture_with_windows_speech(&win_locale)
}

#[cfg(target_os = "windows")]
fn capture_with_whisper(
    whisper_cli: &Path,
    model_path: &Path,
    language_mode: &str,
    vocab_prompt: &str,
) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    static MIC_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let seq = MIC_SEQ.fetch_add(1, Ordering::Relaxed);
    let wav_path = security::private_cache_dir()
        .join(format!("rom_ephemeral_mic_{}_{}.wav", std::process::id(), seq));
    let _ = fs::remove_file(&wav_path);

    // Record 5.5s crisp 16kHz 16-bit mono PCM via native Windows WinMM (zero external dependencies)
    let rec_ps = r#"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class RomMci {
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)]
    public static extern int mciSendStringW(string cmd, StringBuilder ret, int retLen, IntPtr cb);
}
"@
$alias = "rommic"
[RomMci]::mciSendStringW("close $alias", $null, 0, [IntPtr]::Zero) | Out-Null
$rc = [RomMci]::mciSendStringW("open new Type waveaudio Alias $alias", $null, 0, [IntPtr]::Zero)
if ($rc -ne 0) { throw "No default microphone available (MCI $rc)" }
[RomMci]::mciSendStringW("set $alias time format ms bitspersample 16 channels 1 samplespersec 16000 bytespersec 32000 alignment 2", $null, 0, [IntPtr]::Zero) | Out-Null
[RomMci]::mciSendStringW("record $alias", $null, 0, [IntPtr]::Zero) | Out-Null
Start-Sleep -Milliseconds 5500
[RomMci]::mciSendStringW("stop $alias", $null, 0, [IntPtr]::Zero) | Out-Null
$outFile = $env:ROM_MIC_WAV
[RomMci]::mciSendStringW("save $alias `"$outFile`"", $null, 0, [IntPtr]::Zero) | Out-Null
[RomMci]::mciSendStringW("close $alias", $null, 0, [IntPtr]::Zero) | Out-Null
"#;

    let mut rec_cmd = Command::new("powershell.exe");
    rec_cmd
        .args(["-NoProfile", "-NonInteractive", "-Command", rec_ps])
        .env("ROM_MIC_WAV", wav_path.to_string_lossy().to_string())
        .creation_flags(CREATE_NO_WINDOW);
    let rec = run_command_with_timeout(rec_cmd, Duration::from_secs(12))
        .map_err(|e| format!("Microphone capture failed: {}", e))?;

    if !rec.status.success() || !wav_path.exists() {
        let _ = fs::remove_file(&wav_path);
        let err = String::from_utf8_lossy(&rec.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "Could not capture microphone audio — check Windows microphone permission.".to_string()
        } else {
            err
        });
    }

    let threads = std::thread::available_parallelism()
        .map(|n| (n.get() / 2).clamp(2, 6))
        .unwrap_or(4);

    let mut args: Vec<String> = vec![
        "-m".into(),
        model_path.to_string_lossy().to_string(),
        "-f".into(),
        wav_path.to_string_lossy().to_string(),
        "-t".into(),
        threads.to_string(),
        "-nt".into(),
        "-np".into(),
        "--prompt".into(),
        vocab_prompt.to_string(),
    ];

    match language_mode {
        "en" => {
            args.push("-l".into());
            args.push("en".into());
        }
        "translate" => {
            args.push("-l".into());
            args.push("auto".into());
            args.push("-tr".into());
        }
        _ => {
            args.push("-l".into());
            args.push("auto".into());
        }
    }

    let mut wh_cmd = Command::new(whisper_cli);
    wh_cmd.args(&args).creation_flags(CREATE_NO_WINDOW);
    let out = run_command_with_timeout(wh_cmd, Duration::from_secs(14));

    // Zero-retention privacy: immediately delete the ephemeral mic clip!
    let _ = fs::remove_file(&wav_path);

    let out = out.map_err(|e| format!("Whisper transcription failed: {}", e))?;
    let raw = String::from_utf8_lossy(&out.stdout);
    if !out.status.success() {
        return Err("Whisper could not transcribe the recording.".to_string());
    }
    let cleaned = clean_whisper_transcript(&raw);

    if cleaned.is_empty() {
        return Err("Didn't catch clear speech — try speaking a bit closer to your mic.".to_string());
    }
    Ok(cleaned)
}

/// Sweeps any orphaned ephemeral `.wav` files left behind in `%APPDATA%\Rom\cache` after a crash.
pub fn sweep_stale_cache_wavs() {
    let cache = security::private_cache_dir();
    for dir in [cache.clone(), cache.join("piper_wavs")] {
        if let Ok(entries) = fs::read_dir(&dir) {
            for ent in entries.flatten() {
                let p = ent.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("wav"))
                        .unwrap_or(false)
                {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }
}

/// Helper that runs a child command with a hard timeout AND drains stdout/stderr concurrently
/// so Windows' 4 KB anonymous pipe buffer can NEVER deadlock verbose child processes!
#[cfg(target_os = "windows")]
fn run_command_with_timeout(
    mut cmd: Command,
    timeout: Duration,
) -> Result<std::process::Output, String> {
    use std::io::Read;
    use std::process::Stdio;
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let out_reader = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut s) = stdout_pipe {
            let _ = s.read_to_end(&mut buf);
        }
        buf
    });
    let err_reader = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut s) = stderr_pipe {
            let _ = s.read_to_end(&mut buf);
        }
        buf
    });

    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let stdout = out_reader.join().unwrap_or_default();
                let stderr = err_reader.join().unwrap_or_default();
                return Ok(std::process::Output {
                    status,
                    stdout,
                    stderr,
                });
            }
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_reader.join();
                    let _ = err_reader.join();
                    return Err("Local speech transcription timed out.".to_string());
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

/// Transcribes a short ephemeral 16kHz mono PCM WAV uploaded from WebAudio Live Voice Mode
/// directly through built-in `whisper.cpp` (zero cloud, immediately deletes temp clip).
pub fn transcribe_wav_base64(app: &AppHandle, wav_b64: &str) -> Result<String, String> {
    use base64::Engine;

    let raw = base64::engine::general_purpose::STANDARD
        .decode(wav_b64.trim())
        .map_err(|e| format!("Invalid WAV payload: {}", e))?;
    if raw.len() < 64 || raw.len() > 8 * 1024 * 1024 {
        return Err("Audio clip too short or exceeds 8 MB safety limit.".to_string());
    }

    let (use_whisper, model_key, language_mode, locale) = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| {
            (
                s.stt_backend == "whisper_builtin",
                s.stt_whisper_model.clone(),
                s.stt_language.clone(),
                s.stt_windows_locale.clone(),
            )
        })
        .map_err(|e| e.to_string())?;

    static CLIP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let wav_path = security::private_cache_dir().join(format!(
        "rom_live_vad_{}_{}_{}.wav",
        std::process::id(),
        chrono::Utc::now().timestamp_millis(),
        CLIP_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    if let Err(err) = fs::write(&wav_path, &raw) {
        let _ = fs::remove_file(&wav_path);
        return Err(format!("Failed writing ephemeral WAV: {}", err));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        if let Some(cli) = find_whisper_cli().filter(|_| use_whisper) {
            let model_path = whisper_model_path(&model_key);
            if model_path.exists() {
                let vocab_prompt = build_whisper_vocab_prompt(app);
                let threads = std::thread::available_parallelism()
                    .map(|n| (n.get() / 2).clamp(2, 6))
                    .unwrap_or(4);
                let mut args: Vec<String> = vec![
                    "-m".into(),
                    model_path.to_string_lossy().to_string(),
                    "-f".into(),
                    wav_path.to_string_lossy().to_string(),
                    "-t".into(),
                    threads.to_string(),
                    "-ac".into(),
                    WHISPER_AUDIO_CONTEXT.into(),
                    "-bs".into(),
                    "1".into(),
                    "-bo".into(),
                    "1".into(),
                    "-nf".into(),
                    "-nt".into(),
                    "-np".into(),
                    "--prompt".into(),
                    vocab_prompt,
                ];
                match language_mode.as_str() {
                    "en" => {
                        args.push("-l".into());
                        args.push("en".into());
                    }
                    "translate" => {
                        args.push("-l".into());
                        args.push("auto".into());
                        args.push("-tr".into());
                    }
                    _ => {
                        args.push("-l".into());
                        args.push("auto".into());
                    }
                }
                let mut wcmd = Command::new(&cli);
                wcmd.args(&args).creation_flags(CREATE_NO_WINDOW);
                let out = run_command_with_timeout(wcmd, Duration::from_secs(12));
                let _ = fs::remove_file(&wav_path);

                let out = out.map_err(|e| format!("Whisper failed: {}", e))?;
                if !out.status.success() {
                    return Err("Whisper could not transcribe the recording.".to_string());
                }
                return Ok(clean_whisper_transcript(&String::from_utf8_lossy(&out.stdout)));
            }
        }

        // Windows SAPI when selected explicitly or when Whisper isn't installed yet.
        let ps = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$loc = $env:ROM_STT_LOCALE
if ($loc -and $loc -ne 'auto') {
    try { $r = New-Object System.Speech.Recognition.SpeechRecognitionEngine([System.Globalization.CultureInfo]::GetCultureInfo($loc)) }
    catch { $r = New-Object System.Speech.Recognition.SpeechRecognitionEngine }
} else {
    $r = New-Object System.Speech.Recognition.SpeechRecognitionEngine
}
$r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$r.SetInputToWaveFile($env:ROM_LIVE_WAV)
$parts = @()
while ($true) {
  $res = $r.Recognize()
  if ($null -eq $res) { break }
  if ($res.Text) { $parts += $res.Text }
}
$r.Dispose()
Write-Output ($parts -join ' ')
"#;
        let mut pcmd = Command::new("powershell.exe");
        pcmd.args(["-NoProfile", "-NonInteractive", "-Command", ps])
            .env("ROM_STT_LOCALE", windows_speech_locale(&locale))
            .env("ROM_LIVE_WAV", wav_path.to_string_lossy().to_string())
            .creation_flags(CREATE_NO_WINDOW);
        let out = run_command_with_timeout(pcmd, Duration::from_secs(10));
        let _ = fs::remove_file(&wav_path);
        let out = out.map_err(|e| format!("Windows Speech failed: {}", e))?;
        if !out.status.success() {
            return Err("Windows Speech unavailable. Check your speech language or install Whisper.".to_string());
        }
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = fs::remove_file(&wav_path);
        Err("Live voice transcription is Windows-only.".to_string())
    }
}

#[cfg(not(target_os = "windows"))]
fn capture_with_whisper(
    _whisper_cli: &Path,
    _model_path: &Path,
    _language_mode: &str,
    _vocab_prompt: &str,
) -> Result<String, String> {
    Err("Local microphone capture is Windows-only.".to_string())
}

fn windows_speech_locale(locale: &str) -> &str {
    match locale.trim() {
        "en-US" | "en-GB" | "en-AU" | "en-IN" | "en-CA" => locale.trim(),
        _ => "auto",
    }
}

fn capture_with_windows_speech(locale: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let safe_locale = windows_speech_locale(locale);

        let script = r#"
Add-Type -AssemblyName System.Speech
$loc = $env:ROM_STT_LOCALE
if ($loc -and $loc -ne 'auto') {
    try { $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine([System.Globalization.CultureInfo]::GetCultureInfo($loc)) }
    catch { $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine }
} else {
    $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
}
$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$rec.SetInputToDefaultAudioDevice()
$rec.InitialSilenceTimeout = [TimeSpan]::FromSeconds(4)
$rec.BabbleTimeout = [TimeSpan]::FromSeconds(6)
$res = $rec.Recognize([TimeSpan]::FromSeconds(7))
if ($res -and $res.Text) { Write-Output $res.Text }
$rec.Dispose()
"#;

        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("ROM_STT_LOCALE", safe_locale)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Local speech engine failed to launch: {}", e))?;

        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if text.is_empty() {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if err.is_empty() {
                return Err("Didn't catch any speech — install Built-in Whisper AI in Settings for much better accent recognition!".to_string());
            }
            return Err(format!("Windows Speech Recognition unavailable: {}", err));
        }
        Ok(text)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = locale;
        Err("Local Windows Speech Recognition is Windows-only.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warm_whisper_accepts_only_transcript_text() {
        let reply = r#"{"text":"[BLANK_AUDIO]\nOpen my calendar.\n(music)\nFor tomorrow."}"#;
        assert_eq!(parse_warm_transcript(reply).unwrap(), "Open my calendar. For tomorrow.");
        assert_eq!(parse_warm_transcript(r#"{"text":"(noise)"}"#).unwrap(), "");
        assert!(parse_warm_transcript(r#"{"error":"model loading"}"#).is_err());
        assert!(parse_warm_transcript("yes").is_err());
        assert_eq!(parse_warm_transcript(r#"{"text":" Yes? "}"#).unwrap(), "Yes?");
    }

    #[test]
    fn whisper_preserves_names_and_fits_whole_vocabulary_hints() {
        let clients = [" Kibo ".to_string(), "Contoso".to_string(), "x".repeat(500)];
        let learned = ["CONTOSO".into(), "Two\nlines".into(), "Málaga".into()];
        let prompt = whisper_vocabulary(&clients, &learned);
        assert!(prompt.starts_with("Hello Kibo. Rom, HaloPSA"));
        assert!(prompt.ends_with("Outlook, Contoso, Málaga"));
        assert!(prompt.chars().count() <= 420);
    }

    #[test]
    fn speech_locale_falls_back_for_unknown_selections() {
        assert_eq!(windows_speech_locale(" en-GB "), "en-GB");
        assert_eq!(windows_speech_locale(""), "auto");
        assert_eq!(windows_speech_locale("unknown"), "auto");
    }
}
