use serde::Serialize;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::atomic::Ordering;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::{app_data_dir, AppState};
use crate::{tray, win32};

static ACTIVE_SPEECH_CHILD: OnceLock<Mutex<Option<Child>>> = OnceLock::new();

fn speech_slot() -> &'static Mutex<Option<Child>> {
    ACTIVE_SPEECH_CHILD.get_or_init(|| Mutex::new(None))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub backend: String,
    pub kokoro_model_installed: bool,
    pub kokoro_model_dir: String,
    pub call_audio_active: bool,
    pub is_speaking: bool,
}

pub fn kokoro_model_dir() -> PathBuf {
    app_data_dir().join("models").join("kokoro-en-v0_19")
}

pub fn is_kokoro_installed() -> bool {
    let dir = kokoro_model_dir();
    dir.join("model.onnx").exists()
        && dir.join("voices.bin").exists()
        && dir.join("tokens.txt").exists()
}

pub fn get_status(app: &AppHandle) -> VoiceStatus {
    let state = app.state::<AppState>();
    let backend = state
        .settings
        .lock()
        .map(|s| s.voice_backend.clone())
        .unwrap_or_else(|_| "windows_native".to_string());
    let is_speaking = state.is_speaking.load(Ordering::Relaxed);

    VoiceStatus {
        backend,
        kokoro_model_installed: is_kokoro_installed(),
        kokoro_model_dir: kokoro_model_dir().to_string_lossy().to_string(),
        call_audio_active: win32::is_call_audio_active(),
        is_speaking,
    }
}

pub fn stop_speaking(app: &AppHandle) {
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
    let _ = app.emit("rom://mascot-state", "idle");
    tray::update_tray_visuals(app);
}

/// Speaks concise plain-English text locally on CPU.
/// Automatically respects WASAPI call-active auto-mute so Rom never talks over a client call.
pub fn speak(app: AppHandle, text: String) -> Result<String, String> {
    let clean = strip_markdown_for_speech(&text);
    if clean.is_empty() {
        return Ok("empty".to_string());
    }

    let (enabled, backend, auto_mute, speed) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.voice_enabled,
            s.voice_backend.clone(),
            s.voice_auto_mute_on_call,
            s.voice_speed,
        )
    };

    if !enabled || backend == "off" {
        return Ok("disabled".to_string());
    }

    if auto_mute && win32::is_call_audio_active() {
        return Ok("muted_on_call".to_string());
    }

    stop_speaking(&app);

    {
        let state = app.state::<AppState>();
        state.is_speaking.store(true, Ordering::Relaxed);
        if let Ok(mut m) = state.mascot_state.lock() {
            *m = "speaking".to_string();
        };
    }
    let _ = app.emit("rom://mascot-state", "speaking");
    tray::update_tray_visuals(&app);

    let app_clone = app.clone();
    std::thread::spawn(move || {
        // Optional native Kokoro-82M via sherpa-onnx when feature + model weights are present
        #[cfg(feature = "sherpa-tts")]
        if backend == "kokoro_sherpa" && is_kokoro_installed() {
            if speak_kokoro_sherpa(&clean, speed).is_ok() {
                finish_speaking(&app_clone);
                return;
            }
        }

        // Instant zero-download local Windows TTS (passes text via env var — zero injection risk)
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            // System.Speech Rate is -10..10 (map 0.8..1.3 -> -2..3)
            let rate = ((speed - 1.0) * 10.0).round().clamp(-3.0, 4.0) as i32;
            let script = format!(
                "Add-Type -AssemblyName System.Speech; \
                 $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
                 $s.Rate = {}; \
                 $s.Speak($env:ROM_SPEAK_TEXT);",
                rate
            );

            let child_res = Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .env("ROM_SPEAK_TEXT", &clean)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();

            if let Ok(child) = child_res {
                if let Ok(mut slot) = speech_slot().lock() {
                    *slot = Some(child);
                }
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(80));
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
                        break;
                    }
                }
            }
        }

        let _ = speed;
        finish_speaking(&app_clone);
    });

    Ok("speaking".to_string())
}

fn finish_speaking(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.is_speaking.store(false, Ordering::Relaxed);
    if let Ok(mut m) = state.mascot_state.lock() {
        if *m == "speaking" {
            *m = "idle".to_string();
        }
    }
    let _ = app.emit("rom://mascot-state", "idle");
    tray::update_tray_visuals(app);
}

#[cfg(feature = "sherpa-tts")]
fn speak_kokoro_sherpa(_text: &str, _speed: f32) -> Result<(), String> {
    // Hook ready for sherpa-onnx OfflineTtsKokoroModelConfig once kokoro-en-v0_19 ONNX weights
    // are downloaded into %APPDATA%\Rom\models\kokoro-en-v0_19.
    Err("Kokoro runtime playback delegated".to_string())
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
        let cleaned = trimmed
            .replace("**", "")
            .replace("__", "")
            .replace('`', "")
            .replace("### ", "")
            .replace("## ", "")
            .replace("# ", "")
            .replace("- ", "");
        if !cleaned.is_empty() {
            out.push_str(&cleaned);
            out.push_str(". ");
        }
    }
    out.chars().take(650).collect()
}
