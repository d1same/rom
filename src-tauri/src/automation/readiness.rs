//! One-shot, read-only change detection. A stamp is never authorization to act.
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hash, Hasher};
use std::sync::OnceLock;

use super::{is_blocked_target_window, AppHandle};

#[derive(PartialEq, Hash)]
struct Surface {
    handle: usize,
    focus: usize,
    app: String,
    title: String,
    area: [i32; 4],
}

impl Surface {
    fn readable(&self) -> bool {
        self.handle != 0
            && !self.title.trim().is_empty()
            && self.area[2] > 0
            && self.area[3] > 0
            && !is_blocked_target_window(&self.app, &self.title)
    }
}

/// Keep just the per-process random hash key. Titles, handles and samples stay in this call.
fn stamp(before: &Surface, after: &Surface, frame: &image::RgbaImage) -> Option<String> {
    if before != after || !before.readable() {
        return None;
    }
    static KEY: OnceLock<RandomState> = OnceLock::new();
    let mut hash = KEY.get_or_init(RandomState::new).build_hasher();
    before.hash(&mut hash);

    // Discard alpha and low-order color noise. Group neighboring samples to suppress
    // minor subpixel animation while retaining page, layout and color changes.
    let mut visible = 0;
    for row in frame.as_raw().chunks(16 * 4) {
        let mut totals = [0u32; 3];
        for rgba in row.chunks_exact(4) {
            if rgba[..3].iter().any(|v| *v > 4) {
                visible += 1;
            }
            for i in 0..3 {
                totals[i] += u32::from(rgba[i]);
            }
        }
        for total in totals {
            hash.write_u8((total / (row.len() as u32 / 4) / 8) as u8);
        }
    }
    if visible < (frame.width() * frame.height() / 200).max(1) {
        return None;
    }
    Some(format!("{:016x}", hash.finish()))
}

#[cfg(target_os = "windows")]
fn foreground(app: &AppHandle) -> Option<Surface> {
    use crate::awareness::window_probe;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetGUIThreadInfo, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GUITHREADINFO,
    };

    let hwnd = super::target::foreground_target(app)?;
    let mut pid = 0;
    let thread = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if thread == 0
        || pid == 0
        || pid == std::process::id()
        || unsafe { IsIconic(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() }
    {
        return None;
    }
    let (app, title) = window_probe::identity(hwnd);
    let rect = window_probe::bounds(hwnd)?;
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    let focus = unsafe { GetGUIThreadInfo(thread, &mut info) }
        .map(|_| info.hwndFocus.0 as usize)
        .unwrap_or(0);
    Some(Surface {
        handle: hwnd.0 as usize,
        focus,
        app,
        title,
        area: [
            rect.left,
            rect.top,
            rect.right - rect.left,
            rect.bottom - rect.top,
        ],
    })
}

pub fn sample(app: &AppHandle) -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        // A timed-out webview request may still be waiting on Windows. Never queue
        // more screen work behind it when another poll arrives.
        static IN_FLIGHT: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = IN_FLIGHT.try_lock().ok()?;
        let before = foreground(app)?;
        if !before.readable() {
            return None;
        }
        let (frame, black) = crate::win32::capture_readiness_sample(before.area).ok()?;
        if black {
            return None;
        }
        stamp(&before, &foreground(app)?, &frame)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn editor() -> Surface {
        Surface {
            handle: 12,
            focus: 17,
            app: "notepad.exe".into(),
            title: "Plan".into(),
            area: [-1920, 20, 1600, 900],
        }
    }

    fn frame(value: u8) -> image::RgbaImage {
        image::RgbaImage::from_pixel(96, 64, image::Rgba([value, value, value, 255]))
    }

    #[test]
    fn stable_pixels_ignore_small_noise_and_detect_visual_changes() {
        let win = editor();
        let initial = stamp(&win, &win, &frame(240)).unwrap();
        assert_eq!(initial.len(), 16);
        assert!(initial.bytes().all(|v| v.is_ascii_hexdigit()));
        assert_eq!(stamp(&win, &win, &frame(242)).unwrap(), initial);
        let mut next = frame(240);
        for x in 30..45 {
            next.put_pixel(x, 26, image::Rgba([240, 25, 20, 255]));
        }
        assert_ne!(stamp(&win, &win, &next).unwrap(), initial);
    }

    #[test]
    fn changed_focus_tab_or_window_produces_a_new_stamp_only_after_settling() {
        let win = editor();
        let pixels = frame(200);
        let initial = stamp(&win, &win, &pixels).unwrap();
        for changed in [
            Surface {
                focus: 24,
                ..editor()
            },
            Surface {
                handle: 34,
                ..editor()
            },
            Surface {
                title: "Another page".into(),
                ..editor()
            },
            Surface {
                area: [0, 0, 1600, 900],
                ..editor()
            },
        ] {
            assert!(stamp(&win, &changed, &pixels).is_none());
            assert_ne!(stamp(&changed, &changed, &pixels).unwrap(), initial);
        }
    }

    #[test]
    fn blocked_empty_and_capture_protected_surfaces_never_produce_a_stamp() {
        for (app, title) in [
            ("rom.exe", "Rom"),
            ("chrome.exe", "Incognito"),
            ("Bitwarden.exe", "Vault"),
            ("cmd.exe", "Console"),
            ("", "Unknown"),
            ("notepad.exe", ""),
        ] {
            let win = Surface {
                app: app.into(),
                title: title.into(),
                ..editor()
            };
            assert!(stamp(&win, &win, &frame(200)).is_none());
        }
        let win = editor();
        assert!(stamp(&win, &win, &frame(0)).is_none());
    }
}
