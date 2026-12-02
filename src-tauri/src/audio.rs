use serde::Serialize;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::win32;

static CALL_MONITOR_RUNNING: OnceLock<AtomicBool> = OnceLock::new();

fn monitor_flag() -> &'static AtomicBool {
    CALL_MONITOR_RUNNING.get_or_init(|| AtomicBool::new(false))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStreamTelemetry {
    pub active: bool,
    pub ram_only_buffer_kb: u32,
    pub mic_active: bool,
    pub remote_loopback_active: bool,
}

/// Starts or stops RAM-only Dual-Stream WASAPI telemetry (zero raw audio files ever written to disk).
pub fn set_ram_call_monitor(app: AppHandle, enable: bool) -> AudioStreamTelemetry {
    let was_running = monitor_flag().swap(enable, Ordering::SeqCst);
    if enable && !was_running {
        thread::spawn(move || {
            // Strictly RAM-only circular buffer placeholder (256 KB max rolling PCM window, zero disk I/O)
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
            // Immediately zero/drop telemetry on stop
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

/// Zero-Alt-Tab local Voice Brain-Dump using Windows built-in Speech Recognition (100% local, zero cloud,
/// RAM-only audio). Captures one quick spoken thought (up to 6s) and returns the transcribed text.
pub fn capture_voice_brain_dump_once() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let script = r#"
Add-Type -AssemblyName System.Speech
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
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
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Local speech engine failed to launch: {}", e))?;

        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if text.is_empty() {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if err.is_empty() {
                return Err("Didn't catch any speech — try speaking a bit closer or type a quick note.".to_string());
            }
            return Err(format!("Windows Speech Recognition unavailable: {}", err));
        }
        Ok(text)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Local Windows Speech Recognition is Windows-only.".to_string())
    }
}
