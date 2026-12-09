use serde::Serialize;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;
use crate::{db, tray, win32};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrWatchStatus {
    pub active: bool,
    pub last_text_preview: String,
    pub black_frame_detected: bool,
    pub last_alert: Option<String>,
}

/// Runs Windows 11 built-in WinRT OCR (`Windows.Media.Ocr`, <30 MB RAM, ~20 ms CPU) on raw PNG bytes.
/// Ensures COM MTA initialization on worker threads via RAII guard.
pub fn recognize_png_bytes(png_bytes: &[u8]) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Graphics::Imaging::BitmapDecoder;
        use windows::Media::Ocr::OcrEngine;
        use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

        struct ComMtaGuard(bool);
        impl Drop for ComMtaGuard {
            fn drop(&mut self) {
                if self.0 {
                    unsafe { CoUninitialize() };
                }
            }
        }
        let com_ok = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };
        let _com_guard = ComMtaGuard(com_ok);

        let stream = InMemoryRandomAccessStream::new().map_err(|e| e.to_string())?;
        let writer = DataWriter::CreateDataWriter(&stream).map_err(|e| e.to_string())?;
        writer.WriteBytes(png_bytes).map_err(|e| e.to_string())?;
        writer
            .StoreAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;
        writer
            .FlushAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;
        let _ = writer.DetachStream();
        stream.Seek(0).map_err(|e| e.to_string())?;

        let decoder = BitmapDecoder::CreateAsync(&stream)
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;
        let bitmap = decoder
            .GetSoftwareBitmapAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let engine = OcrEngine::TryCreateFromUserProfileLanguages()
            .map_err(|e| format!("WinRT OCR unavailable: {}", e))?;
        let result = engine
            .RecognizeAsync(&bitmap)
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        result
            .Text()
            .map(|h| h.to_string_lossy())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = png_bytes;
        Err("WinRT OCR is Windows-only".to_string())
    }
}

/// Fast byte-level change detection so OCR only runs when pixels in the pinned Halo queue actually change.
fn frame_changed_significantly(prev: &[u8], curr: &[u8]) -> bool {
    if prev.len() != curr.len() || prev.is_empty() {
        return true;
    }
    let step = (prev.len() / 512).max(1);
    let mut diffs = 0usize;
    let mut samples = 0usize;
    let mut i = 0;
    while i < prev.len() {
        samples += 1;
        if prev[i].abs_diff(curr[i]) > 6 {
            diffs += 1;
        }
        i += step;
    }
    samples > 0 && (diffs as f64 / samples as f64) > 0.015
}

fn detect_halo_queue_signal(ocr_text: &str) -> Option<(String, String)> {
    let lower = ocr_text.to_lowercase();
    if lower.contains("sla breach") || lower.contains("sla warning") || lower.contains("breaching") {
        return Some((
            "SLA Warning in Pinned Queue".to_string(),
            "urgent".to_string(),
        ));
    }
    if lower.contains("customer replied") || lower.contains("client replied") {
        return Some((
            "Customer Replied in Halo Queue".to_string(),
            "urgent".to_string(),
        ));
    }
    if lower.contains("waiting on tech") || lower.contains("new ticket") || lower.contains("unassigned") {
        return Some((
            "New / Waiting Ticket in Halo Queue".to_string(),
            "normal".to_string(),
        ));
    }
    None
}

/// Spawns the Layer-2 Pinned-Zone Frame-Diff + WinRT OCR background watcher.
/// Diffs raw RGBA pixels directly (instead of DEFLATE-compressed PNG bytes) and uses a FIFO ring for dedup.
pub fn spawn_pinned_ocr_watcher(app: AppHandle) {
    thread::spawn(move || {
        let mut last_rgba_raw: Vec<u8> = Vec::new();
        let mut seen_signals: std::collections::VecDeque<String> = std::collections::VecDeque::new();

        loop {
            let zone_opt = app
                .state::<AppState>()
                .settings
                .lock()
                .ok()
                .and_then(|s| s.pinned_ocr_zone.clone());

            let Some(zone) = zone_opt else {
                thread::sleep(Duration::from_secs(4));
                continue;
            };

            if !zone.enabled {
                thread::sleep(Duration::from_secs(4));
                continue;
            }

            let sleep_sec = zone.poll_interval_sec.clamp(4, 60);

            // Privacy blackout: pause pinned-zone capture if foreground window is private
            let fg_private = crate::observer::get_foreground_window_info()
                .map(|(a, t)| crate::policy::is_private_window(&a, &t))
                .unwrap_or(false);
            if fg_private {
                thread::sleep(Duration::from_secs(sleep_sec));
                continue;
            }

            if let Ok((rgba, black_frame_detected)) =
                win32::capture_region_rgba(zone.x, zone.y, zone.width, zone.height)
            {
                if black_frame_detected {
                    let _ = app.emit(
                        "rom://ocr-status",
                        OcrWatchStatus {
                            active: true,
                            last_text_preview: String::new(),
                            black_frame_detected: true,
                            last_alert: Some(
                                "Cordon Capture Protection blocked pinned zone pixels — turn off capture protection for queue OCR or use Double-Copy (Ctrl+C×2)."
                                    .to_string(),
                            ),
                        },
                    );
                } else {
                    let raw_pixels = rgba.as_raw();
                    if frame_changed_significantly(&last_rgba_raw, raw_pixels) {
                        last_rgba_raw = raw_pixels.to_vec();
                        let mut png_bytes = Vec::new();
                        let dyn_img = image::DynamicImage::ImageRgba8(rgba);
                        if dyn_img
                            .write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
                            .is_ok()
                        {
                            if let Ok(raw_text) = recognize_png_bytes(&png_bytes) {
                                let text = crate::policy::redact_sensitive_text(&raw_text);
                                let preview: String = text.chars().take(160).collect();
                                let mut alert_msg = None;

                                if let Some((title, urgency)) = detect_halo_queue_signal(&text) {
                                    let sig = format!("{}:{}", title, preview.chars().take(48).collect::<String>());
                                    if !seen_signals.iter().any(|s| s == &sig) {
                                        if seen_signals.len() >= 64 {
                                            seen_signals.pop_front();
                                        }
                                        seen_signals.push_back(sig);
                                        let saved_item = db::add_radar_item(
                                            &title,
                                            &preview,
                                            &urgency,
                                            "ocr",
                                            None,
                                            None,
                                            Some(&zone.label),
                                        );
                                        let _ = win32::show_thought_cloud_anchored(
                                            &app,
                                            win32::ThoughtCloudPayload {
                                                kind: "notification".to_string(),
                                                title: format!("HALO · {}", title),
                                                preview: preview.chars().take(72).collect(),
                                                full_text: format!("{}: {}", title, preview),
                                                radar_id: saved_item.ok().map(|i| i.id),
                                                reminder_id: None,
                                                app_hint: Some("halo".to_string()),
                                                source: Some("halo".to_string()),
                                            },
                                        );
                                        alert_msg = Some(title);
                                        let count = db::count_active_radar();
                                        let in_sprint = app
                                            .state::<AppState>()
                                            .focus_sprint_active
                                            .load(std::sync::atomic::Ordering::Relaxed);
                                        if !in_sprint || urgency == "urgent" {
                                            if let Ok(mut ms) = app.state::<AppState>().mascot_state.lock() {
                                                *ms = "alert".to_string();
                                            }
                                            let _ = app.emit("rom://mascot-state", "alert");
                                        }
                                        let _ = app.emit("rom://alert-count", count);
                                        let _ = app.emit("rom://radar-updated", count);
                                        tray::update_tray_visuals(&app);
                                    }
                                }

                                let _ = app.emit(
                                    "rom://ocr-status",
                                    OcrWatchStatus {
                                        active: true,
                                        last_text_preview: preview,
                                        black_frame_detected: false,
                                        last_alert: alert_msg,
                                    },
                                );
                            }
                        }
                    }
                }
            }

            thread::sleep(Duration::from_secs(sleep_sec));
        }
    });
}
