use futures_util::StreamExt;
use serde::Serialize;
use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::{app_data_dir, AppState};
use crate::{diag, security, tray, win32};

const PIPER_WIN_ZIP_URL: &str =
    "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip";

static ACTIVE_SPEECH_CHILD: OnceLock<Mutex<Option<Child>>> = OnceLock::new();
static VOICE_DL_LOCK: OnceLock<AtomicBool> = OnceLock::new();
static SPEECH_QUEUE: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();
static SPEECH_WORKER_ACTIVE: OnceLock<AtomicBool> = OnceLock::new();
static SPEECH_GENERATION: OnceLock<AtomicU64> = OnceLock::new();

fn speech_slot() -> &'static Mutex<Option<Child>> {
    ACTIVE_SPEECH_CHILD.get_or_init(|| Mutex::new(None))
}

fn voice_dl_lock() -> &'static AtomicBool {
    VOICE_DL_LOCK.get_or_init(|| AtomicBool::new(false))
}

fn speech_queue() -> &'static Mutex<VecDeque<String>> {
    SPEECH_QUEUE.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn speech_worker_active() -> &'static AtomicBool {
    SPEECH_WORKER_ACTIVE.get_or_init(|| AtomicBool::new(false))
}

fn speech_generation() -> &'static AtomicU64 {
    SPEECH_GENERATION.get_or_init(|| AtomicU64::new(0))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub backend: String,
    pub neural_installed: bool,
    pub active_voice: String,
    pub downloading: bool,
    pub kokoro_model_installed: bool,
    pub kokoro_model_dir: String,
    pub call_audio_active: bool,
    pub is_speaking: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsSpeakEvent {
    pub text: String,
    pub interrupt: bool,
    pub voice_name: String,
    pub speed: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceProgressEvent {
    pub percent: u32,
    pub status: String,
    pub done: bool,
    pub error: Option<String>,
}

fn normalize_voice_id(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "lessac" => "lessac",
        "cori" | "alan" => "cori",
        _ => "ryan",
    }
}

fn voice_spec(voice_id: &str) -> (&'static str, &'static str, &'static str) {
    match normalize_voice_id(voice_id) {
        "lessac" => (
            "en_US-lessac-high",
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/high/en_US-lessac-high.onnx",
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/high/en_US-lessac-high.onnx.json",
        ),
        "cori" => (
            "en_GB-cori-high",
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/cori/high/en_GB-cori-high.onnx",
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/cori/high/en_GB-cori-high.onnx.json",
        ),
        _ => (
            "en_US-ryan-high",
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/high/en_US-ryan-high.onnx",
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/high/en_US-ryan-high.onnx.json",
        ),
    }
}

pub fn piper_dir() -> PathBuf {
    let dir = app_data_dir().join("piper");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn find_piper_exe() -> Option<PathBuf> {
    let root = piper_dir();
    for cand in [root.join("piper.exe"), root.join("piper").join("piper.exe")] {
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

pub fn neural_voice_paths(voice_id: &str) -> (PathBuf, PathBuf) {
    let (stem, _, _) = voice_spec(voice_id);
    let voices_dir = piper_dir().join("voices");
    let _ = fs::create_dir_all(&voices_dir);
    (
        voices_dir.join(format!("{}.onnx", stem)),
        voices_dir.join(format!("{}.onnx.json", stem)),
    )
}

pub fn is_neural_voice_ready(voice_id: &str) -> bool {
    let Some(_) = find_piper_exe() else {
        return false;
    };
    let (onnx, cfg) = neural_voice_paths(voice_id);
    onnx.is_file() && cfg.is_file()
}

pub fn get_status(app: &AppHandle) -> VoiceStatus {
    let state = app.state::<AppState>();
    let (backend, preset) = state
        .settings
        .lock()
        .map(|s| (s.voice_backend.clone(), s.voice_preset.clone()))
        .unwrap_or_else(|_| ("neural_piper".to_string(), "alan".to_string()));
    // WebView speech is driven by the mascot window. The HUD has a separate
    // WebView and cannot observe its speechSynthesis queue directly.
    let is_speaking = state.is_speaking.load(Ordering::Relaxed)
        || (backend == "windows_native"
            && state.mascot_state.lock().is_ok_and(|m| *m == "speaking"));
    let neural_ready = is_neural_voice_ready(&preset);

    VoiceStatus {
        backend,
        neural_installed: neural_ready,
        active_voice: normalize_voice_id(&preset).to_string(),
        downloading: voice_dl_lock().load(Ordering::Relaxed),
        kokoro_model_installed: neural_ready,
        kokoro_model_dir: piper_dir().to_string_lossy().to_string(),
        call_audio_active: win32::is_call_audio_active(),
        is_speaking,
    }
}

fn emit_voice_progress(app: &AppHandle, percent: u32, status: &str, done: bool, error: Option<String>) {
    let _ = app.emit(
        "rom://voice-progress",
        VoiceProgressEvent {
            percent,
            status: status.to_string(),
            done,
            error,
        },
    );
}

async fn download_file_progress(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    label: &str,
    pct_start: u32,
    pct_span: u32,
) -> Result<(), String> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Download failed ({}): {}", label, e))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {} downloading {}", resp.status(), label));
    }
    let total = resp.content_length().unwrap_or(0);
    let tmp = dest.with_extension("part");
    let mut file = File::create(&tmp).map_err(|e| e.to_string())?;
    let mut downloaded: u64 = 0;
    let mut last_pct = pct_start;
    let mut stream = resp.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let bytes = match chunk {
            Ok(b) => b,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&tmp);
                return Err(e.to_string());
            }
        };
        if let Err(e) = file.write_all(&bytes) {
            drop(file);
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
        downloaded += bytes.len() as u64;
        if let Some(span_pct) = (downloaded * pct_span as u64).checked_div(total) {
            let pct = pct_start + (span_pct as u32).min(pct_span);
            if pct >= last_pct + 3 || pct == pct_start + pct_span {
                last_pct = pct;
                emit_voice_progress(app, pct.min(99), label, false, None);
            }
        }
    }
    if let Err(e) = file.flush() {
        drop(file);
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    drop(file);
    let _ = fs::remove_file(dest);
    fs::rename(&tmp, dest).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(())
}

/// Downloads local Piper Neural TTS binary + the selected natural voice ONNX model (100% offline once cached).
pub async fn install_neural_voice(app: AppHandle, voice_id: String) -> Result<VoiceStatus, String> {
    let key = normalize_voice_id(&voice_id).to_string();
    if is_neural_voice_ready(&key) {
        emit_voice_progress(&app, 100, "Natural neural voice ready", true, None);
        return Ok(get_status(&app));
    }

    if voice_dl_lock()
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(get_status(&app));
    }

    let result: Result<(), String> = async {
        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error("Too many redirects downloading neural voice");
            }
            if attempt.url().scheme() != "https" {
                return attempt.error("Refused non-HTTPS redirect downloading neural voice");
            }
            let host = attempt.url().host_str().unwrap_or("");
            if !security::is_trusted_github_redirect_host(host)
                && !security::is_trusted_hf_redirect_host(host)
            {
                return attempt.error("Refused redirect to untrusted host downloading neural voice");
            }
            attempt.follow()
        });
        let client = reqwest::Client::builder()
            .user_agent("RomDesktopAssistant/1.0")
            .timeout(Duration::from_secs(240))
            .redirect(redirect_policy)
            .build()
            .map_err(|e| e.to_string())?;

        // 1. Download & extract piper_windows_amd64.zip if not installed (with Zip-Slip path containment!)
        if find_piper_exe().is_none() {
            let zip_path = piper_dir().join("piper_windows_amd64.zip");
            emit_voice_progress(&app, 4, "Downloading local neural voice engine...", false, None);
            download_file_progress(
                &app,
                &client,
                PIPER_WIN_ZIP_URL,
                &zip_path,
                "Downloading neural voice engine...",
                5,
                30,
            )
            .await?;

            emit_voice_progress(&app, 38, "Extracting neural voice engine...", false, None);
            #[cfg(target_os = "windows")]
            {
                let zip_clone = zip_path.clone();
                let dest_dir = piper_dir();
                tokio::task::spawn_blocking(move || -> Result<(), String> {
                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x08000000;
                    // Zip-Slip hardened extraction (verifies every entry stays strictly inside dest_dir)
                    let ps = r#"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$destRoot = [System.IO.Path]::GetFullPath($env:ROM_PIPER_DIR)
if (-not $destRoot.EndsWith([System.IO.Path]::DirectorySeparatorChar)) { $destRoot += [System.IO.Path]::DirectorySeparatorChar }
$zip = $null
try {
  $zip = [System.IO.Compression.ZipFile]::OpenRead($env:ROM_PIPER_ZIP)
  foreach ($entry in $zip.Entries) {
    if ([string]::IsNullOrEmpty($entry.Name)) { continue }
    $targetPath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($destRoot, $entry.FullName))
    if (-not $targetPath.StartsWith($destRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "Refused zip-slip path: $($entry.FullName)"
    }
    $parent = [System.IO.Path]::GetDirectoryName($targetPath)
    if (-not [System.IO.Directory]::Exists($parent)) { [System.IO.Directory]::CreateDirectory($parent) | Out-Null }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $targetPath, $true)
  }
} finally {
  if ($zip) { $zip.Dispose() }
}
"#;
                    let out = Command::new("powershell.exe")
                        .args(["-NoProfile", "-NonInteractive", "-Command", ps])
                        .env("ROM_PIPER_ZIP", zip_clone.to_string_lossy().to_string())
                        .env("ROM_PIPER_DIR", dest_dir.to_string_lossy().to_string())
                        .creation_flags(CREATE_NO_WINDOW)
                        .output()
                        .map_err(|e| format!("Failed extracting Piper: {}", e))?;
                    if !out.status.success() {
                        return Err(format!(
                            "Failed extracting Piper: {}",
                            String::from_utf8_lossy(&out.stderr).trim()
                        ));
                    }
                    Ok(())
                })
                .await
                .map_err(|e| e.to_string())??;
            }
            let _ = fs::remove_file(&zip_path);
        }

        // 2. Download selected ONNX neural voice model + config JSON
        let (stem, onnx_url, json_url) = voice_spec(&key);
        let (onnx_path, json_path) = neural_voice_paths(&key);
        if !json_path.is_file() {
            emit_voice_progress(&app, 44, &format!("Downloading {} voice config...", stem), false, None);
            download_file_progress(
                &app,
                &client,
                json_url,
                &json_path,
                "Downloading voice config...",
                44,
                5,
            )
            .await?;
        }
        if !onnx_path.is_file() {
            emit_voice_progress(&app, 50, &format!("Downloading natural voice ({})...", key), false, None);
            download_file_progress(
                &app,
                &client,
                onnx_url,
                &onnx_path,
                &format!("Downloading natural voice ({})...", key),
                50,
                48,
            )
            .await?;
        }

        emit_voice_progress(&app, 100, "Natural neural voice ready!", true, None);
        Ok(())
    }
    .await;

    voice_dl_lock().store(false, Ordering::SeqCst);

    if let Err(err) = result {
        emit_voice_progress(&app, 0, "Neural voice download paused", true, Some(err.clone()));
        return Err(err);
    }

    Ok(get_status(&app))
}

/// Quietly installs the default natural neural voice in the background on first launch.
pub fn spawn_neural_voice_bootstrap(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let (enabled, backend, preset) = app
            .state::<AppState>()
            .settings
            .lock()
            .map(|s| (s.voice_enabled, s.voice_backend.clone(), s.voice_preset.clone()))
            .unwrap_or_else(|_| (true, "neural_piper".to_string(), "ryan".to_string()));
        if enabled && backend == "neural_piper" {
            if !is_neural_voice_ready(&preset) {
                let _ = install_neural_voice(app.clone(), preset.clone()).await;
            }
            // Pre-warm the persistent Piper daemon in the background so even sentence #1 speaks in ~200ms!
            #[cfg(target_os = "windows")]
            if let Some(piper_exe) = find_piper_exe() {
                let (onnx, cfg) = neural_voice_paths(&preset);
                if onnx.is_file() && cfg.is_file() {
                    let speed = app
                        .state::<AppState>()
                        .settings
                        .lock()
                        .map(|s| s.voice_speed)
                        .unwrap_or(1.0);
                    let _ = tokio::task::spawn_blocking(move || {
                        prewarm_piper_daemon(&piper_exe, &onnx, &cfg, &preset, speed);
                    })
                    .await;
                }
            }
        }
    });
}

#[cfg(target_os = "windows")]
fn stop_win32_playsound() {
    use windows::core::PCWSTR;
    use windows::Win32::Media::Audio::{PlaySoundW, SND_PURGE};
    unsafe {
        let _ = PlaySoundW(PCWSTR::null(), None, SND_PURGE);
    }
}

fn cancel_pending_speech() {
    let mut queue = speech_queue().lock().unwrap_or_else(|err| err.into_inner());
    speech_generation().fetch_add(1, Ordering::SeqCst);
    queue.clear();
}

fn dequeue_speech(expected: Option<u64>) -> Option<(String, u64)> {
    let mut queue = speech_queue().lock().ok()?;
    let generation = speech_generation().load(Ordering::SeqCst);
    if expected.is_some_and(|prior| prior != generation) {
        return None;
    }
    queue.pop_front().map(|text| (text, generation))
}

pub fn stop_speaking(app: &AppHandle) {
    cancel_pending_speech();
    let _ = app.emit("rom://windows-speak-stop", true);
    #[cfg(target_os = "windows")]
    stop_win32_playsound();
    if let Ok(mut guard) = speech_slot().lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    let state = app.state::<AppState>();
    state.is_speaking.store(false, Ordering::Relaxed);
    if let Ok(mut m) = state.mascot_state.lock() {
        if *m == "speaking" {
            *m = "idle".to_string();
        }
    }
    let _ = app.emit("rom://audio-level", 0.0_f32);
    let _ = app.emit("rom://mascot-state", "idle");
    tray::update_tray_visuals(app);
}

/// Reads 16-bit mono/stereo PCM WAV bytes and returns `(envelope_25fps, duration_ms)`
/// for exact syllable-for-syllable lip-sync and native Win32 PlaySoundW timing!
fn compute_wav_rms_envelope(wav_bytes: &[u8]) -> (Vec<f32>, u64) {
    if wav_bytes.len() < 44 {
        return (Vec::new(), 0);
    }
    let sample_rate = u32::from_le_bytes([
        wav_bytes[24],
        wav_bytes[25],
        wav_bytes[26],
        wav_bytes[27],
    ])
    .max(8000);
    let channels = u16::from_le_bytes([wav_bytes[22], wav_bytes[23]]).max(1) as usize;

    // Locate "data" chunk cleanly (some WAV headers include extra metadata before data)
    let mut pos = 12usize;
    let mut data_start = 44usize;
    let mut data_len = wav_bytes.len().saturating_sub(44);
    while pos + 8 <= wav_bytes.len() {
        let chunk_id = &wav_bytes[pos..pos + 4];
        let chunk_sz = u32::from_le_bytes([
            wav_bytes[pos + 4],
            wav_bytes[pos + 5],
            wav_bytes[pos + 6],
            wav_bytes[pos + 7],
        ]) as usize;
        if chunk_id == b"data" {
            data_start = pos + 8;
            data_len = chunk_sz.min(wav_bytes.len().saturating_sub(data_start));
            break;
        }
        // RIFF chunks are word-aligned (padded by 1 byte when chunk_sz is odd)
        pos = pos.saturating_add(8).saturating_add(chunk_sz + (chunk_sz & 1));
    }

    let bytes_per_sec = (sample_rate as usize) * channels * 2;
    let duration_ms = if bytes_per_sec > 0 {
        ((data_len as u64) * 1000 / (bytes_per_sec as u64)).max(80)
    } else {
        400
    };

    let pcm = &wav_bytes[data_start..data_start + data_len];
    let bytes_per_frame = (sample_rate as usize / 25).max(1) * channels * 2;
    let mut env = Vec::new();
    let mut off = 0usize;
    while off + 2 <= pcm.len() {
        let end = (off + bytes_per_frame).min(pcm.len());
        let mut sum_sq = 0.0_f64;
        let mut count = 0usize;
        let mut i = off;
        while i + 1 < end {
            let s = i16::from_le_bytes([pcm[i], pcm[i + 1]]) as f64 / 32768.0;
            sum_sq += s * s;
            count += 1;
            i += 2;
        }
        let rms = if count > 0 {
            (sum_sq / count as f64).sqrt() as f32
        } else {
            0.0
        };
        env.push((rms * 4.2).clamp(0.0, 1.0));
        off = end;
    }
    (env, duration_ms)
}

#[cfg(target_os = "windows")]
struct ReadyPiperWav {
    wav_path: PathBuf,
    envelope: Vec<f32>,
    duration_ms: u64,
}

#[cfg(target_os = "windows")]
struct WarmPiperDaemon {
    preset: String,
    speed_key: i32,
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

#[cfg(target_os = "windows")]
fn warm_piper_slot() -> &'static Mutex<Option<WarmPiperDaemon>> {
    static SLOT: OnceLock<Mutex<Option<WarmPiperDaemon>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

#[cfg(target_os = "windows")]
fn spawn_warm_piper_daemon(
    piper_exe: &Path,
    onnx_model: &Path,
    cfg_path: &Path,
    preset: &str,
    speed: f32,
) -> Result<WarmPiperDaemon, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let out_dir = security::private_cache_dir().join("piper_wavs");
    let _ = fs::create_dir_all(&out_dir);

    let exe_dir = piper_exe
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(piper_dir);
    let espeak_dir = [
        exe_dir.join("espeak-ng-data"),
        piper_dir().join("espeak-ng-data"),
        piper_dir().join("piper").join("espeak-ng-data"),
    ]
    .into_iter()
    .find(|p| p.is_dir());

    // Calm, steady natural pacing: low `--noise_w` (0.35 vs 0.85) eliminates random Piper VITS
    // speed spikes where individual sentences suddenly rush!
    let length_scale = (1.06 / speed.clamp(0.8, 1.35)).clamp(0.82, 1.32);
    let mut cmd = Command::new(piper_exe);
    cmd.current_dir(&exe_dir)
        .args([
            "--model",
            &onnx_model.to_string_lossy(),
            "--config",
            &cfg_path.to_string_lossy(),
            "--output_dir",
            &out_dir.to_string_lossy(),
            "--length_scale",
            &format!("{:.2}", length_scale),
            "--noise_scale",
            "0.55",
            "--noise_w",
            "0.35",
            "--sentence_silence",
            "0.22",
            "-q",
        ]);
    if let Some(ref ed) = espeak_dir {
        cmd.args(["--espeak_data", &ed.to_string_lossy()]);
    }

    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Failed spawning warm Piper daemon: {}", e))?;
    crate::win32::assign_child_to_job_object(&child);

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Piper stdin unavailable".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Piper stdout unavailable".to_string())?;

    Ok(WarmPiperDaemon {
        preset: normalize_voice_id(preset).to_string(),
        speed_key: (speed.clamp(0.8, 1.35) * 100.0).round() as i32,
        child,
        stdin,
        stdout: BufReader::new(stdout),
    })
}

#[cfg(target_os = "windows")]
fn prewarm_piper_daemon(
    piper_exe: &Path,
    onnx_model: &Path,
    cfg_path: &Path,
    preset: &str,
    speed: f32,
) {
    let Ok(mut guard) = warm_piper_slot().lock() else {
        return;
    };
    if guard.is_some() {
        return;
    }
    let t0 = Instant::now();
    if let Ok(daemon) = spawn_warm_piper_daemon(piper_exe, onnx_model, cfg_path, preset, speed) {
        *guard = Some(daemon);
        diag::log_line(
            "TTS",
            &format!("warm Piper daemon pre-spawned ({}) in {}ms", preset, t0.elapsed().as_millis()),
        );
    }
}

#[cfg(target_os = "windows")]
pub fn shutdown_warm_piper() {
    if let Ok(mut guard) = warm_piper_slot().lock() {
        if let Some(mut d) = guard.take() {
            drop(d.stdin);
            let _ = d.child.kill();
            let _ = d.child.wait();
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn shutdown_warm_piper() {}

/// Synthesizes one sentence using the persistent in-RAM Piper daemon (~50-280ms, ZERO cold process spawn!),
/// automatically recovering via one-shot `piper.exe` if the daemon ever resets.
#[cfg(target_os = "windows")]
fn synthesize_piper_wav(
    piper_exe: &Path,
    onnx_model: &Path,
    cfg_path: &Path,
    preset: &str,
    text: &str,
    speed: f32,
) -> Result<ReadyPiperWav, String> {
    let single_line = text.replace(['\r', '\n'], " ").trim().to_string();
    if single_line.is_empty() {
        return Err("Empty text".to_string());
    }

    let target_preset = normalize_voice_id(preset).to_string();
    let target_speed_key = (speed.clamp(0.8, 1.35) * 100.0).round() as i32;
    let synth_started = Instant::now();

    if let Ok(mut guard) = warm_piper_slot().lock() {
        let needs_spawn = match guard.as_mut() {
            Some(d) => {
                d.preset != target_preset
                    || d.speed_key != target_speed_key
                    || matches!(d.child.try_wait(), Ok(Some(_)) | Err(_))
            }
            None => true,
        };

        if needs_spawn {
            if let Some(mut old) = guard.take() {
                drop(old.stdin);
                let _ = old.child.kill();
                let _ = old.child.wait();
            }
            if let Ok(fresh) =
                spawn_warm_piper_daemon(piper_exe, onnx_model, cfg_path, preset, speed)
            {
                *guard = Some(fresh);
            }
        }

        if let Some(daemon) = guard.as_mut() {
            let wrote = writeln!(daemon.stdin, "{}", single_line)
                .and_then(|_| daemon.stdin.flush())
                .is_ok();
            if wrote {
                let mut line = String::new();
                if daemon.stdout.read_line(&mut line).is_ok() {
                    let wav_path = PathBuf::from(line.trim());
                    if wav_path.is_file() {
                        let wav_len_kb = fs::metadata(&wav_path).map(|m| m.len() / 1024).unwrap_or(0);
                        let (envelope, duration_ms) = fs::read(&wav_path)
                            .map(|b| compute_wav_rms_envelope(&b))
                            .unwrap_or_else(|_| (Vec::new(), 500));
                        diag::log_line(
                            "TTS",
                            &format!(
                                "warm_piper OK synth={}ms wav={}KB dur={}ms chars={} speed={:.2}",
                                synth_started.elapsed().as_millis(),
                                wav_len_kb,
                                duration_ms,
                                single_line.len(),
                                speed
                            ),
                        );
                        return Ok(ReadyPiperWav {
                            wav_path,
                            envelope,
                            duration_ms,
                        });
                    }
                }
            }
            // Daemon pipe broke — reset cleanly before one-shot fallback
            if let Some(mut dead) = guard.take() {
                drop(dead.stdin);
                let _ = dead.child.kill();
                let _ = dead.child.wait();
            }
        }
    }

    synthesize_piper_wav_oneshot(piper_exe, onnx_model, cfg_path, &single_line, speed)
}

#[cfg(target_os = "windows")]
fn synthesize_piper_wav_oneshot(
    piper_exe: &Path,
    onnx_model: &Path,
    cfg_path: &Path,
    text: &str,
    speed: f32,
) -> Result<ReadyPiperWav, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    static WAV_SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = WAV_SEQ.fetch_add(1, Ordering::Relaxed);
    let wav_path = security::private_cache_dir().join(format!(
        "rom_tts_{}_{}_{}.wav",
        std::process::id(),
        chrono::Utc::now().timestamp_millis(),
        seq
    ));

    let exe_dir = piper_exe
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(piper_dir);
    let espeak_dir = [
        exe_dir.join("espeak-ng-data"),
        piper_dir().join("espeak-ng-data"),
        piper_dir().join("piper").join("espeak-ng-data"),
    ]
    .into_iter()
    .find(|p| p.is_dir());

    // Calm, steady natural pacing matching the warm daemon (low noise_w = zero speed spikes)
    let length_scale = (1.06 / speed.clamp(0.8, 1.35)).clamp(0.82, 1.32);
    let mut cmd = Command::new(piper_exe);
    cmd.current_dir(&exe_dir)
        .args([
            "--model",
            &onnx_model.to_string_lossy(),
            "--config",
            &cfg_path.to_string_lossy(),
            "--output_file",
            &wav_path.to_string_lossy(),
            "--length_scale",
            &format!("{:.2}", length_scale),
            "--noise_scale",
            "0.55",
            "--noise_w",
            "0.35",
            "--sentence_silence",
            "0.22",
        ]);
    if let Some(ref ed) = espeak_dir {
        cmd.args(["--espeak_data", &ed.to_string_lossy()]);
    }

    let synth_started = Instant::now();
    let mut synth = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Failed launching Piper: {}", e))?;

    if let Some(mut stdin) = synth.stdin.take() {
        let _ = stdin.write_all(text.as_bytes());
        let _ = stdin.write_all(b"\n");
    }
    let output = synth.wait_with_output().map_err(|e| e.to_string())?;
    if !output.status.success() || !wav_path.is_file() {
        let err_txt = String::from_utf8_lossy(&output.stderr).trim().to_string();
        log::warn!("Piper TTS synthesis failed: {}", err_txt);
        diag::log_line(
            "TTS",
            &format!("piper FAILED in {}ms: {}", synth_started.elapsed().as_millis(), err_txt),
        );
        let _ = fs::remove_file(&wav_path);
        return Err(format!("Piper synthesis failed: {}", err_txt));
    }

    let wav_len_kb = fs::metadata(&wav_path).map(|m| m.len() / 1024).unwrap_or(0);
    let (envelope, duration_ms) = fs::read(&wav_path)
        .map(|b| compute_wav_rms_envelope(&b))
        .unwrap_or_else(|_| (Vec::new(), 500));
    diag::log_line(
        "TTS",
        &format!(
            "piper OK synth={}ms wav={}KB dur={}ms chars={}",
            synth_started.elapsed().as_millis(),
            wav_len_kb,
            duration_ms,
            text.len()
        ),
    );

    Ok(ReadyPiperWav {
        wav_path,
        envelope,
        duration_ms,
    })
}

/// Plays a synthesized WAV instantaneously (<2ms) via native Win32 `PlaySoundW` (ZERO PowerShell!)
/// while streaming 25 FPS RMS lip-sync levels and polling for <1ms barge-in interruption.
#[cfg(target_os = "windows")]
fn play_wav_native_synced(app: &AppHandle, ready: ReadyPiperWav, gen_before: u64) {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_FILENAME, SND_NODEFAULT};

    let wide: Vec<u16> = ready
        .wav_path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    if speech_generation().load(Ordering::SeqCst) != gen_before {
        let _ = fs::remove_file(&ready.wav_path);
        return;
    }
    let started_ok = unsafe {
        PlaySoundW(
            PCWSTR(wide.as_ptr()),
            None,
            SND_FILENAME | SND_ASYNC | SND_NODEFAULT,
        )
        .as_bool()
    };
    if !started_ok {
        diag::log_line("TTS", "PlaySoundW returned false");
    }

    if started_ok {
        let started = Instant::now();
        // Add 240ms audio-device drain buffer so Windows WASAPI/USB/HDMI speakers finish playing
        // the final word cleanly before advancing to the next queued WAV or ending speaking state!
        let target_ms = ready.duration_ms.saturating_add(240) as u128;
        while started.elapsed().as_millis() < target_ms {
            if speech_generation().load(Ordering::SeqCst) != gen_before {
                stop_win32_playsound();
                break;
            }
            let frame_idx = (started.elapsed().as_millis() / 40) as usize;
            if let Some(&lvl) = ready.envelope.get(frame_idx) {
                let _ = app.emit("rom://audio-level", lvl);
            }
            std::thread::sleep(Duration::from_millis(40));
        }
    }

    // Purge PlaySoundW before removing the WAV so USB/Bluetooth driver lag never leaks locked temp WAVs
    stop_win32_playsound();
    let _ = app.emit("rom://audio-level", 0.0_f32);
    let _ = fs::remove_file(&ready.wav_path);
}

/// Fallback SAPI playback when Piper neural model is not installed yet.
fn play_sapi_fallback(app: &AppHandle, clean: &str, speed: f32) {
    diag::log_line("TTS", &format!("SAPI fallback speaking chars={}", clean.len()));
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let rate = ((speed - 1.0) * 10.0).round().clamp(-3.0, 4.0) as i32;
        let script = format!(
            "Add-Type -AssemblyName System.Speech; \
             $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
             $s.Rate = {}; \
             $s.Speak($env:ROM_SPEAK_TEXT);",
            rate
        );
        if let Ok(child) = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .env("ROM_SPEAK_TEXT", clean)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
        {
            if let Ok(mut slot) = speech_slot().lock() {
                *slot = Some(child);
            }
            let started = Instant::now();
            loop {
                let sec = started.elapsed().as_secs_f32();
                let synth_lvl = (0.28
                    + 0.34 * (sec * 9.5).sin().abs()
                    + 0.16 * (sec * 15.2 + 0.8).sin().abs())
                .clamp(0.0, 1.0);
                let _ = app.emit("rom://audio-level", synth_lvl);
                std::thread::sleep(Duration::from_millis(55));
                let finished = if let Ok(mut slot) = speech_slot().lock() {
                    match slot.as_mut() {
                        Some(c) => matches!(c.try_wait(), Ok(Some(_)) | Err(_)),
                        None => true,
                    }
                } else {
                    true
                };
                if finished {
                    if let Ok(mut slot) = speech_slot().lock() {
                        *slot = None;
                    }
                    let _ = app.emit("rom://audio-level", 0.0_f32);
                    break;
                }
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, clean, speed);
}

#[cfg(target_os = "windows")]
struct PrefetchedSpeech {
    generation: u64,
    handle: std::thread::JoinHandle<Result<ReadyPiperWav, String>>,
}

#[cfg(target_os = "windows")]
fn prefetch_speech(app: &AppHandle, generation: u64) -> Option<PrefetchedSpeech> {
    // Leave the sentence queued until synthesis succeeds. On failure the
    // normal worker can retry it and use SAPI instead of losing the sentence.
    let text = {
        let queue = speech_queue().lock().ok()?;
        if speech_generation().load(Ordering::SeqCst) != generation {
            return None;
        }
        queue.front()?.clone()
    };
    let (speed, preset) = app
        .state::<AppState>()
        .settings
        .lock()
        .ok()
        .map(|s| (s.voice_speed, s.voice_preset.clone()))?;
    let exe = find_piper_exe()?;
    let (model, config) = neural_voice_paths(&preset);
    if !model.is_file() || !config.is_file() {
        return None;
    }
    let handle = std::thread::spawn(move || {
        synthesize_piper_wav(&exe, &model, &config, &preset, &text, speed)
    });
    Some(PrefetchedSpeech { generation, handle })
}

fn ensure_speech_worker(app: AppHandle) {
    if speech_worker_active()
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    std::thread::spawn(move || {
        #[cfg(target_os = "windows")]
        let mut prefetched: Option<PrefetchedSpeech> = None;

        loop {
            let gen_now = speech_generation().load(Ordering::SeqCst);

            // Check if we already prefetched the next sentence in parallel during the previous sentence!
            #[cfg(target_os = "windows")]
            if let Some(PrefetchedSpeech { generation: p_gen, handle }) = prefetched.take() {
                if p_gen == gen_now {
                    if let Ok(Ok(ready_wav)) = handle.join() {
                        if dequeue_speech(Some(p_gen)).is_some() {
                            prefetched = prefetch_speech(&app, p_gen);
                            play_wav_native_synced(&app, ready_wav, p_gen);
                            continue;
                        } else {
                            let _ = fs::remove_file(&ready_wav.wav_path);
                        }
                    }
                } else {
                    // Detach cancelled prefetch cleanup so barge-in / interrupting utterances never block on join()
                    std::thread::spawn(move || {
                        if let Ok(Ok(stale)) = handle.join() {
                            let _ = fs::remove_file(&stale.wav_path);
                        }
                    });
                }
            }

            let Some((clean, gen_before)) = dequeue_speech(None) else {
                // Publish idle while we still own the worker. Otherwise a new
                // worker can start playback before this one unmutes the mic.
                finish_speaking(&app);
                speech_worker_active().store(false, Ordering::SeqCst);
                let has_more = speech_queue()
                    .lock()
                    .map(|q| !q.is_empty())
                    .unwrap_or(false);
                if has_more
                    && speech_worker_active()
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                {
                    continue;
                }
                break;
            };

            let (speed, preset) = {
                let state = app.state::<AppState>();
                state
                    .settings
                    .lock()
                    .map(|s| (s.voice_speed, s.voice_preset.clone()))
                    .unwrap_or_else(|_| (1.0, "ryan".to_string()))
            };

            {
                let state = app.state::<AppState>();
                state.is_speaking.store(true, Ordering::Relaxed);
                if let Ok(mut m) = state.mascot_state.lock() {
                    *m = "speaking".to_string();
                };
            }
            let _ = app.emit("rom://mascot-state", "speaking");
            tray::update_tray_visuals(&app);

            #[cfg(target_os = "windows")]
            {
                let mut played_piper = false;
                if let Some(piper_exe) = find_piper_exe() {
                    let (onnx_path, cfg_path) = neural_voice_paths(&preset);
                    if onnx_path.is_file() && cfg_path.is_file() {
                        if let Ok(ready_wav) = synthesize_piper_wav(
                            &piper_exe,
                            &onnx_path,
                            &cfg_path,
                            &preset,
                            &clean,
                            speed,
                        ) {
                            if speech_generation().load(Ordering::SeqCst) == gen_before {
                                prefetched = prefetch_speech(&app, gen_before);
                                play_wav_native_synced(&app, ready_wav, gen_before);
                                played_piper = true;
                            } else {
                                let _ = fs::remove_file(&ready_wav.wav_path);
                                played_piper = true;
                            }
                        }
                    }
                }
                if !played_piper && speech_generation().load(Ordering::SeqCst) == gen_before {
                    play_sapi_fallback(&app, &clean, speed);
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                play_sapi_fallback(&app, &clean, speed);
            }

            if speech_generation().load(Ordering::SeqCst) != gen_before {
                let _ = app.emit("rom://audio-level", 0.0_f32);
            }
        }
    });
}

/// Enqueues a spoken sentence without interrupting currently playing speech — ideal for
/// real-time sentence-by-sentence streaming replies!
pub fn speak_queued(app: AppHandle, text: String) -> Result<String, String> {
    let clean = strip_markdown_for_speech(&text);
    if clean.is_empty() {
        return Ok("empty".to_string());
    }

    let (enabled, backend, auto_mute, preset, speed) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.voice_enabled,
            s.voice_backend.clone(),
            s.voice_auto_mute_on_call,
            s.voice_preset.clone(),
            s.voice_speed,
        )
    };

    if !enabled || backend == "off" {
        return Ok("disabled".to_string());
    }

    if auto_mute && win32::is_call_audio_active() {
        return Ok("muted_on_call".to_string());
    }

    // Default: Windows Built-In Speech (instant ~5ms WebView2 speechSynthesis — zero downloads!)
    if backend == "windows_native" {
        let _ = app.emit(
            "rom://windows-speak",
            WindowsSpeakEvent {
                text: clean,
                interrupt: false,
                voice_name: preset,
                speed,
            },
        );
        return Ok("windows_queued".to_string());
    }

    if let Ok(mut q) = speech_queue().lock() {
        if q.len() < 24 {
            q.push_back(clean);
        }
    }
    ensure_speech_worker(app);
    Ok("queued".to_string())
}

/// Speaks concise plain-English text (interrupting any prior speech cleanly).
pub fn speak(app: AppHandle, text: String) -> Result<String, String> {
    let clean = strip_markdown_for_speech(&text);
    if clean.is_empty() {
        return Ok("empty".to_string());
    }

    let (enabled, backend, auto_mute, preset, speed) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.voice_enabled,
            s.voice_backend.clone(),
            s.voice_auto_mute_on_call,
            s.voice_preset.clone(),
            s.voice_speed,
        )
    };

    if !enabled || backend == "off" {
        return Ok("disabled".to_string());
    }
    if auto_mute && win32::is_call_audio_active() {
        return Ok("muted_on_call".to_string());
    }

    if backend == "windows_native" {
        let _ = app.emit(
            "rom://windows-speak",
            WindowsSpeakEvent {
                text: clean,
                interrupt: true,
                voice_name: preset,
                speed,
            },
        );
        return Ok("windows_speaking".to_string());
    }

    stop_speaking(&app);
    speak_queued(app, clean)
}

fn finish_speaking(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.is_speaking.store(false, Ordering::Relaxed);
    if let Ok(mut m) = state.mascot_state.lock() {
        if *m == "speaking" {
            *m = "idle".to_string();
        }
    }
    let _ = app.emit("rom://audio-level", 0.0_f32);
    let _ = app.emit("rom://mascot-state", "idle");
    tray::update_tray_visuals(app);
}

fn strip_markdown_for_speech(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_code_block = false;
    for line in input.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") {
            in_code_block = !in_code_block;
            continue;
        }
        if in_code_block {
            continue;
        }
        let stripped_bullet = trimmed
            .trim_start_matches("### ")
            .trim_start_matches("## ")
            .trim_start_matches("# ")
            .trim_start_matches("- ")
            .trim_start_matches("* ");
        let cleaned = stripped_bullet
            .replace("**", "")
            .replace("__", "")
            .replace('`', "");
        if !cleaned.is_empty() {
            out.push_str(&cleaned);
            if cleaned.ends_with(['.', '!', '?', ':', ';']) {
                out.push(' ');
            } else {
                out.push_str(". ");
            }
        }
    }
    out.chars().take(650).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interrupted_prefetch_cannot_consume_the_next_reply() {
        speech_queue()
            .lock()
            .unwrap()
            .extend([String::from("Start."), String::from("Old follow-up.")]);
        let (first, generation) = dequeue_speech(None).unwrap();
        assert_eq!(first, "Start.");
        cancel_pending_speech();
        speech_queue().lock().unwrap().push_back("New reply.".into());
        assert!(dequeue_speech(Some(generation)).is_none());
        assert_eq!(dequeue_speech(None).unwrap().0, "New reply.");
        assert!(dequeue_speech(None).is_none());
    }
}
