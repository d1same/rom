//! Lightweight, privacy-safe rolling diagnostic timeline (`%APPDATA%\Rom\rom-diagnostics.log`).
//!
//! Records millisecond timings and exact status/error codes across STT, Vision, AI streaming,
//! TTS playback, and Desktop Actions while scrubbing secrets via `policy::redact_sensitive_text`.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use crate::policy;
use crate::state::app_data_dir;

const MAX_LOG_BYTES: u64 = 220 * 1024;
const KEEP_TAIL_BYTES: usize = 110 * 1024;

fn log_mutex() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

pub fn log_file_path() -> PathBuf {
    app_data_dir().join("rom-diagnostics.log")
}

/// Appends one timestamped, secret-redacted diagnostic event line to `%APPDATA%\Rom\rom-diagnostics.log`.
pub fn log_line(category: &str, message: &str) {
    let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let safe_cat: String = category
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(24)
        .collect::<String>()
        .to_uppercase();
    let safe_cat = if safe_cat.is_empty() {
        "LOG".to_string()
    } else {
        safe_cat
    };
    let safe_msg = policy::redact_sensitive_text(message).replace(['\r', '\n'], " ");
    let clipped: String = safe_msg.chars().take(420).collect();
    let line = format!("[{}] [{}] {}\n", ts, safe_cat, clipped);

    let Ok(_guard) = log_mutex().lock() else {
        return;
    };
    let path = log_file_path();

    // Rotate if log exceeds 220 KB so disk usage stays tiny
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > MAX_LOG_BYTES {
            if let Ok(bytes) = fs::read(&path) {
                let start = bytes.len().saturating_sub(KEEP_TAIL_BYTES);
                let slice = &bytes[start..];
                let clean_start = slice
                    .iter()
                    .position(|&b| b == b'\n')
                    .map(|idx| idx + 1)
                    .unwrap_or(slice.len());
                let _ = fs::write(&path, &slice[clean_start..]);
            }
        }
    }

    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = f.write_all(line.as_bytes());
    }
}

pub fn read_recent_lines(max_lines: usize) -> String {
    let Ok(_guard) = log_mutex().lock() else {
        return String::new();
    };
    let path = log_file_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return String::new();
    };
    let lines: Vec<&str> = raw.lines().collect();
    let start = lines.len().saturating_sub(max_lines.max(10));
    lines[start..].join("\n")
}

pub fn clear_log() -> Result<(), String> {
    let Ok(_guard) = log_mutex().lock() else {
        return Ok(());
    };
    let path = log_file_path();
    if path.exists() {
        fs::write(&path, "").map_err(|e| e.to_string())?;
    }
    Ok(())
}
