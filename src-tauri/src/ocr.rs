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

pub fn recognize_png_bytes(png_bytes: &[u8]) -> Result<String, String> {
    let image = image::load_from_memory_with_format(png_bytes, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    recognize_screen(&image.into_rgba8())
}

/// Use a one-byte grayscale buffer directly in WinRT, avoiding a PNG encode/decode
/// and a full-color stream for each display in a desktop overview.
pub fn recognize_screen(image: &image::RgbaImage) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
        use windows::Media::Ocr::OcrEngine;
        use windows::Storage::Streams::DataWriter;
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

        let max_dim = OcrEngine::MaxImageDimension().map_err(|e| e.to_string())?;
        let mut gray: image::GrayImage = image::buffer::ConvertBuffer::convert(image);
        if gray.width().max(gray.height()) > max_dim {
            gray = image::DynamicImage::ImageLuma8(gray)
                .thumbnail(max_dim, max_dim)
                .into_luma8();
        }
        let writer = DataWriter::new().map_err(|e| e.to_string())?;
        writer
            .WriteBytes(gray.as_raw())
            .map_err(|e| e.to_string())?;
        let buffer = writer.DetachBuffer().map_err(|e| e.to_string())?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &buffer,
            BitmapPixelFormat::Gray8,
            gray.width() as i32,
            gray.height() as i32,
        )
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
        let _ = image;
        Err("WinRT OCR is Windows-only".to_string())
    }
}

/// Fast byte-level change detection so OCR only runs when pixels in the pinned Halo queue actually change.
fn frame_changed_significantly(prev: &[u8], curr: &[u8]) -> bool {
    if prev.len() != curr.len() || prev.is_empty() {
        return true;
    }
    // Detect small text changes regardless of the row or color channel. Sampling
    // every Nth byte only ever visited one channel on common screen sizes.
    if prev == curr {
        return false;
    }
    let threshold = (curr.len() / 4 / 1000).clamp(1, 48);
    prev.chunks_exact(4)
        .zip(curr.chunks_exact(4))
        .filter(|(a, b)| (0..3).any(|channel| a[channel].abs_diff(b[channel]) > 6))
        .take(threshold)
        .count()
        == threshold
}

fn detect_halo_queue_signal(ocr_text: &str) -> Option<(String, String)> {
    let lower = ocr_text.to_lowercase();
    if lower.contains("sla breach") || lower.contains("sla warning") || lower.contains("breaching")
    {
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
    if lower.contains("waiting on tech")
        || lower.contains("new ticket")
        || lower.contains("unassigned")
    {
        return Some((
            "New / Waiting Ticket in Halo Queue".to_string(),
            "normal".to_string(),
        ));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_queue_detects_small_changes_outside_old_sample_grid() {
        let previous = vec![255u8; 512 * 400 * 4];
        let mut next = previous.clone();
        assert!(!frame_changed_significantly(&previous, &next));
        for pixel in next.chunks_exact_mut(4).skip(210).take(64) {
            pixel[1] = 250;
        }
        assert!(!frame_changed_significantly(&previous, &next));
        for pixel in next.chunks_exact_mut(4).skip(210).take(64) {
            pixel[1] = 0;
        }
        assert!(frame_changed_significantly(&previous, &next));
    }
}

/// Spawns the Layer-2 Pinned-Zone Frame-Diff + WinRT OCR background watcher.
/// Diffs raw RGBA pixels directly (instead of DEFLATE-compressed PNG bytes) and uses a FIFO ring for dedup.
pub fn spawn_pinned_ocr_watcher(app: AppHandle) {
    thread::spawn(move || {
        let mut last_rgba_raw: Vec<u8> = Vec::new();
        let mut seen_signals: std::collections::VecDeque<String> =
            std::collections::VecDeque::new();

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
                last_rgba_raw.clear();
                thread::sleep(Duration::from_secs(sleep_sec));
                continue;
            }

            match win32::capture_region_rgba(zone.x, zone.y, zone.width, zone.height) {
                Err(win32::CaptureError::Privacy) | Ok((_, true)) => {
                    last_rgba_raw.clear();
                    let _ = app.emit(
                        "rom://ocr-status",
                        OcrWatchStatus {
                            active: true,
                            last_text_preview: String::new(),
                            black_frame_detected: true,
                            last_alert: Some(
                                "OCR paused for protected content in the pinned area.".to_string(),
                            ),
                        },
                    );
                }
                Err(win32::CaptureError::Unavailable(_)) => last_rgba_raw.clear(),
                Ok((rgba, false)) => {
                    let raw_pixels = rgba.as_raw();
                    if frame_changed_significantly(&last_rgba_raw, raw_pixels) {
                        if let Ok(raw_text) = recognize_screen(&rgba) {
                            last_rgba_raw = raw_pixels.to_vec();
                            let text = crate::policy::redact_notification_text(&raw_text);
                            let preview: String = text.chars().take(160).collect();
                            let mut alert_msg = None;

                            if let Some((title, urgency)) = detect_halo_queue_signal(&text) {
                                let sig = format!(
                                    "{}:{}",
                                    title,
                                    preview.chars().take(48).collect::<String>()
                                );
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
                                        if let Ok(mut ms) =
                                            app.state::<AppState>().mascot_state.lock()
                                        {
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

            thread::sleep(Duration::from_secs(sleep_sec));
        }
    });
}
