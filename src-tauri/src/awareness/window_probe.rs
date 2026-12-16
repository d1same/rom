//! Use the same window geometry and privacy rules for foreground, monitor and region captures.

use crate::{policy, uia, win32::CaptureError};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowDisplayAffinity, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, WDA_EXCLUDEFROMCAPTURE,
};

pub(crate) fn identity(hwnd: HWND) -> (String, String) {
    let title = unsafe {
        let len = GetWindowTextLengthW(hwnd).max(0) as usize;
        let mut buf = vec![0u16; len + 1];
        let n = GetWindowTextW(hwnd, &mut buf);
        String::from_utf16_lossy(&buf[..n as usize])
            .trim()
            .to_string()
    };
    (uia::process_name_for_hwnd(hwnd), title)
}

/// GetWindowRect includes invisible resize handles. A maximized window must not
/// extend the capture into the private window on the neighboring display.
pub(crate) fn bounds(hwnd: HWND) -> Option<RECT> {
    unsafe {
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).ok()?;
        if IsZoomed(hwnd).as_bool() {
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if GetMonitorInfoW(mon, &mut info).as_bool() {
                rect.left = rect.left.max(info.rcMonitor.left);
                rect.top = rect.top.max(info.rcMonitor.top);
                rect.right = rect.right.min(info.rcMonitor.right);
                rect.bottom = rect.bottom.min(info.rcMonitor.bottom);
            }
        }
        (rect.left < rect.right && rect.top < rect.bottom).then_some(rect)
    }
}

/// Resolve the current work surface without activating a window. While typing in
/// the HUD only the last observed, still visible work window qualifies.
pub(super) fn work_window(
    app: &tauri::AppHandle,
    monitors: &[crate::win32::MonitorInfo],
) -> Option<(usize, super::OpenWindowSummary)> {
    let hwnd = crate::automation::foreground_target(app)?;
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0
            || pid == std::process::id()
            || IsIconic(hwnd).as_bool()
            || !IsWindowVisible(hwnd).as_bool()
        {
            return None;
        }
    }
    let (app_name, title) = identity(hwnd);
    if app_name.is_empty() || title.is_empty() || app_name.eq_ignore_ascii_case("rom.exe") {
        return None;
    }
    let rect = bounds(hwnd)?;
    let (x, y) = (rect.left, rect.top);
    let (width, height) = (rect.right - x, rect.bottom - y);
    Some((
        hwnd.0 as usize,
        super::OpenWindowSummary {
            binding: super::binding::WindowBinding::read(hwnd, &app_name, &title),
            app_name,
            title,
            monitor_index: super::monitor_for_rect(monitors, x, y, width, height)?,
            is_foreground: true,
            is_under_cursor: false,
            x,
            y,
            width,
            height,
        },
    ))
}

fn overlaps(a: &RECT, b: &RECT) -> bool {
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

fn blocked(app: &str, title: &str) -> bool {
    app.is_empty() || policy::is_private_window(app, title)
}

/// Inspect all overlapping non-minimized windows, even untitled and tiny prompts.
/// The first public title is never sufficient proof that an area is safe.
pub(crate) fn capture_masks(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<Vec<RECT>, CaptureError> {
    struct Probe {
        area: RECT,
        masks: Vec<RECT>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let Some(r) = bounds(hwnd) else {
            return BOOL(1);
        };
        let probe = &mut *(data.0 as *mut Probe);
        if !overlaps(&probe.area, &r) {
            return BOOL(1);
        }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == std::process::id() {
            // With screen-share stealth turned off, Rom's HUD could otherwise detect
            // its own watch instructions or pass the chat history to screen OCR.
            let mut affinity = 0;
            if GetWindowDisplayAffinity(hwnd, &mut affinity).is_err()
                || affinity != WDA_EXCLUDEFROMCAPTURE.0
            {
                probe.masks.push(r);
            }
            return BOOL(1);
        }
        let (app, title) = identity(hwnd);
        BOOL::from(!blocked(&app, &title))
    }

    let area = RECT {
        left: x,
        top: y,
        right: x.saturating_add(width),
        bottom: y.saturating_add(height),
    };
    let mut probe = Probe {
        area,
        masks: Vec::new(),
    };
    // EnumWindows also returns failure when the callback stops at a protected window.
    unsafe { EnumWindows(Some(visit), LPARAM(&mut probe as *mut _ as isize)) }
        .map_err(|_| CaptureError::Privacy)?;
    Ok(probe.masks)
}

/// Retain the same private-window and black-frame gates as vision. The tiny
/// readiness sample stays local and is dropped before collecting any labels.
pub(super) fn inspect_controls(
    area: [i32; 4],
    binding: &super::binding::WindowBinding,
    app: Option<&str>,
) -> Result<Option<Vec<uia::UiElementMark>>, String> {
    match crate::win32::capture_readiness_sample(area) {
        Err(CaptureError::Privacy) | Ok((_, true)) => return Ok(None),
        Err(CaptureError::Unavailable(reason)) => return Err(reason),
        Ok((_, false)) => {}
    }
    let [x, y, w, h] = area;
    let controls = uia::collect_window_ui_elements(x, y, w, h, app, Some(binding.handle), true);
    if !binding.still_matches() {
        return Err("The selected window changed during inspection.".into());
    }
    if capture_masks(x, y, w, h).is_err() {
        return Ok(None);
    }
    Ok(Some(controls))
}

pub(crate) fn mask_window(image: &mut image::RgbaImage, area: [i32; 4], window: RECT) {
    // Round outwards so even a one-pixel intersection is masked in a downscaled sample.
    let span = |start: i32, end: i32, origin: i32, source: i32, dest: u32| {
        let scaled = |v: i32| v.saturating_sub(origin).clamp(0, source) as u32 * dest;
        (
            scaled(start) / source as u32,
            scaled(end).div_ceil(source as u32),
        )
    };
    let [x, y, w, h] = area;
    let (left, right) = span(window.left, window.right, x, w, image.width());
    let (top, bottom) = span(window.top, window.bottom, y, h, image.height());
    for row in top..bottom {
        for col in left..right {
            image.put_pixel(col, row, image::Rgba([0, 0, 0, 255]));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adjacent_displays_do_not_overlap_but_a_straddling_crop_does() {
        let private = RECT {
            left: -1920,
            top: -180,
            right: 0,
            bottom: 900,
        };
        let public = RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        assert!(!overlaps(&public, &private));
        assert!(overlaps(&RECT { left: -1, ..public }, &private));
        assert!(!overlaps(
            &RECT {
                left: -1,
                top: 900,
                ..public
            },
            &private
        ));
    }

    #[test]
    fn untitled_private_and_unreadable_processes_block_captures() {
        assert!(blocked("Bitwarden.exe", ""));
        assert!(blocked("chrome.exe", "Incognito"));
        assert!(blocked("", "Unknown"));
        assert!(!blocked("notepad.exe", "Schedule"));
    }

    #[test]
    fn mask_only_hides_the_overlapping_part_of_rom_on_the_second_screen() {
        let mut image = image::RgbaImage::from_pixel(10, 10, image::Rgba([255; 4]));
        let hud = RECT {
            left: -4,
            top: -4,
            right: 20,
            bottom: 20,
        };
        mask_window(&mut image, [-10, -10, 10, 10], hud);
        assert_eq!(image.get_pixel(6, 6).0, [0, 0, 0, 255]);
        assert_eq!(image.get_pixel(9, 9).0, [0, 0, 0, 255]);
        assert_eq!(image.get_pixel(5, 6).0, [255; 4]);
        assert_eq!(image.get_pixel(6, 5).0, [255; 4]);
    }

    #[test]
    fn fractional_hud_edges_are_included_in_the_sample_mask() {
        let mut image = image::RgbaImage::from_pixel(10, 10, image::Rgba([255; 4]));
        let hud = RECT {
            left: -41,
            top: 59,
            right: -39,
            bottom: 61,
        };
        mask_window(&mut image, [-100, 0, 100, 100], hud);
        assert_eq!(image.get_pixel(5, 5).0, [0, 0, 0, 255]);
        assert_eq!(image.get_pixel(6, 6).0, [0, 0, 0, 255]);
        assert_eq!(image.get_pixel(7, 5).0, [255; 4]);
    }
}
