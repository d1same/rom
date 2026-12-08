use serde::Serialize;
use tauri::AppHandle;

use crate::uia::{self, UiElementMark};
use crate::win32::{self, MonitorInfo};
use crate::{diag, ocr, policy};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWindowSummary {
    pub app_name: String,
    pub title: String,
    pub monitor_index: usize,
    pub is_foreground: bool,
    pub is_under_cursor: bool,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAwareness {
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub cursor_monitor_index: usize,
    pub cursor_on_rom: bool,
    pub window_under_cursor: Option<OpenWindowSummary>,
    pub active_window: Option<OpenWindowSummary>,
    pub open_windows: Vec<OpenWindowSummary>,
    pub monitors: Vec<MonitorInfo>,
    pub inspected_label: String,
    pub inspected_rect: Option<[i32; 4]>,
    pub privacy_blocked: bool,
    pub pointer_ocr_text: String,
    pub window_ocr_text: String,
    pub pointer_crop_base64: Option<String>,
    pub screen_image_base64: Option<String>,
    pub ui_elements: Vec<UiElementMark>,
}

fn find_monitor_for_point(monitors: &[MonitorInfo], x: i32, y: i32) -> usize {
    for m in monitors {
        if x >= m.x && x < m.x + (m.width as i32) && y >= m.y && y < m.y + (m.height as i32) {
            return m.index;
        }
    }
    monitors.first().map(|m| m.index).unwrap_or(1)
}

/// Parses natural monitor references ("monitor 2", "second screen", "left screen", "right screen", "main").
pub fn parse_monitor_hint(hint: &str, monitors: &[MonitorInfo]) -> Option<usize> {
    if monitors.is_empty() {
        return None;
    }
    let low = hint.trim().to_lowercase();
    if low.is_empty() {
        return None;
    }

    if low.contains("left screen") || low.contains("left monitor") {
        return monitors.first().map(|m| m.index);
    }
    if low.contains("right screen") || low.contains("right monitor") {
        return monitors.last().map(|m| m.index);
    }
    if low.contains("main screen") || low.contains("main monitor") || low.contains("primary") {
        return monitors
            .iter()
            .find(|m| m.is_primary)
            .or_else(|| monitors.first())
            .map(|m| m.index);
    }

    let ordinal_map = [
        ("first", 1usize),
        ("second", 2),
        ("third", 3),
        ("fourth", 4),
        ("fifth", 5),
        ("1st", 1),
        ("2nd", 2),
        ("3rd", 3),
        ("4th", 4),
    ];
    for (word, idx) in ordinal_map {
        if low.contains(&format!("{} screen", word)) || low.contains(&format!("{} monitor", word)) {
            if monitors.iter().any(|m| m.index == idx) {
                return Some(idx);
            }
        }
    }

    for n in 1..=6usize {
        if low.contains(&format!("monitor {}", n))
            || low.contains(&format!("screen {}", n))
            || low.contains(&format!("display {}", n))
            || low == format!("m{}", n)
        {
            if monitors.iter().any(|m| m.index == n) {
                return Some(n);
            }
        }
    }
    None
}

/// Matches a natural user target hint (e.g. "chrome", "discord", "youtube", "excel") to an open visible window.
pub fn match_window_by_hint<'a>(
    hint: &str,
    windows: &'a [OpenWindowSummary],
) -> Option<&'a OpenWindowSummary> {
    let raw = hint.trim().to_lowercase();
    if raw.len() < 2 {
        return None;
    }

    // Friendly aliases for common apps people speak naturally
    let aliases: &[(&str, &[&str])] = &[
        ("browser", &["chrome", "msedge", "firefox", "brave", "arc", "opera"]),
        ("edge", &["msedge", "edge"]),
        ("vscode", &["code.exe", "visual studio code"]),
        ("vs code", &["code.exe", "visual studio code"]),
        ("terminal", &["windowsterminal", "powershell", "cmd.exe", "wt.exe"]),
        ("files", &["explorer.exe", "file explorer"]),
        ("explorer", &["explorer.exe", "file explorer"]),
        ("mail", &["outlook", "thunderbird", "gmail"]),
        ("email", &["outlook", "thunderbird", "gmail"]),
        ("it glue", &["itglue", "it glue"]),
        ("itglue", &["itglue", "it glue"]),
        ("it clue", &["itglue", "it glue"]),
        ("n-able", &["n-able", "nable", "n-sight", "n-central", "rmm"]),
        ("nable", &["n-able", "nable", "n-sight", "n-central", "rmm"]),
        ("enable rmm", &["n-able", "nable", "n-sight", "n-central", "rmm"]),
        ("rmm", &["n-able", "nable", "n-sight", "n-central", "ninjaone", "datto", "rmm"]),
        ("halo", &["halopsa", "halo"]),
    ];

    let mut needles: Vec<String> = vec![raw.clone()];
    for (k, vals) in aliases {
        if raw.contains(k) {
            for v in *vals {
                needles.push((*v).to_string());
            }
        }
    }

    let mut best: Option<(&OpenWindowSummary, i32)> = None;
    for w in windows {
        if policy::is_private_window(&w.app_name, &w.title) {
            continue;
        }
        let app_low = w.app_name.to_lowercase();
        let app_stem = app_low.strip_suffix(".exe").unwrap_or(&app_low);
        let title_low = w.title.to_lowercase();

        let mut score = 0;
        for n in &needles {
            if app_stem == n || app_low == *n {
                score = score.max(100);
            } else if app_low.contains(n.as_str()) {
                score = score.max(85);
            } else if title_low.contains(n.as_str()) {
                score = score.max(70);
            }
        }
        if score > 0 {
            if w.is_under_cursor {
                score += 8;
            }
            if w.is_foreground {
                score += 5;
            }
            if best.map(|(_, bs)| score > bs).unwrap_or(true) {
                best = Some((w, score));
            }
        }
    }
    best.map(|(w, _)| w)
}

/// Computes a clamped pointer spotlight rectangle `(crop_x, crop_y, crop_w, crop_h, rel_cursor_x, rel_cursor_y)`.
pub fn compute_pointer_crop_rect(
    cx: i32,
    cy: i32,
    vx: i32,
    vy: i32,
    vw: i32,
    vh: i32,
    crop_w: i32,
    crop_h: i32,
) -> (i32, i32, i32, i32, i32, i32) {
    let cw = crop_w.min(vw.max(64));
    let ch = crop_h.min(vh.max(64));
    let min_x = vx;
    let max_x = (vx + vw - cw).max(min_x);
    let min_y = vy;
    let max_y = (vy + vh - ch).max(min_y);

    let x = (cx - cw / 2).clamp(min_x, max_x);
    let y = (cy - ch / 2).clamp(min_y, max_y);
    let rel_x = (cx - x).clamp(0, cw - 1);
    let rel_y = (cy - y).clamp(0, ch - 1);
    (x, y, cw, ch, rel_x, rel_y)
}

/// Draws a crisp high-contrast cyan & white pointer ring directly onto an `RgbaImage`
/// so Vision AI can literally see the exact element the user's mouse cursor is pointing at.
fn annotate_pointer_rgba(img: &mut image::RgbaImage, px: i32, py: i32) {
    let (w, h) = img.dimensions();
    let w_i = w as i32;
    let h_i = h as i32;

    let set_px = |buf: &mut image::RgbaImage, x: i32, y: i32, rgba: [u8; 4]| {
        if x >= 0 && y >= 0 && x < w_i && y < h_i {
            buf.put_pixel(x as u32, y as u32, image::Rgba(rgba));
        }
    };

    // Outer dark halo + crisp cyan ring (r=16) + bright center dot (r=3)
    for dy in -20..=20 {
        for dx in -20..=20 {
            let d2 = dx * dx + dy * dy;
            if (289..=361).contains(&d2) {
                set_px(img, px + dx, py + dy, [10, 18, 24, 235]);
            } else if (196..=288).contains(&d2) {
                set_px(img, px + dx, py + dy, [52, 235, 255, 255]);
            } else if d2 <= 10 {
                set_px(img, px + dx, py + dy, [255, 255, 255, 255]);
            }
        }
    }

    // Subtle 4-way crosshair ticks outside the ring for unambiguous pointing
    for offset in 21..=28 {
        for thick in -1..=1 {
            set_px(img, px + offset, py + thick, [52, 235, 255, 240]);
            set_px(img, px - offset, py + thick, [52, 235, 255, 240]);
            set_px(img, px + thick, py + offset, [52, 235, 255, 240]);
            set_px(img, px + thick, py - offset, [52, 235, 255, 240]);
        }
    }
}

fn encode_rgba_for_ocr_png(img: &image::RgbaImage) -> Option<Vec<u8>> {
    let mut png_bytes = Vec::new();
    let enc = image::codecs::png::PngEncoder::new_with_quality(
        &mut png_bytes,
        image::codecs::png::CompressionType::Fast,
        image::codecs::png::FilterType::NoFilter,
    );
    image::ImageEncoder::write_image(
        enc,
        img.as_raw(),
        img.width(),
        img.height(),
        image::ExtendedColorType::Rgba8,
    )
    .ok()?;
    Some(png_bytes)
}

#[cfg(target_os = "windows")]
fn read_hwnd_info(hwnd: windows::Win32::Foundation::HWND) -> Option<(String, String, i32, i32, i32, i32)> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, RECT};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    };

    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return None;
        }
        let mut title_buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut title_buf);
        let title = String::from_utf16_lossy(&title_buf[..copied as usize]).trim().to_string();
        if title.is_empty() {
            return None;
        }

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let mut app_name = String::new();
        if pid != 0 {
            if let Ok(proc_h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut path_buf = vec![0u16; 512];
                let mut sz = path_buf.len() as u32;
                if QueryFullProcessImageNameW(
                    proc_h,
                    PROCESS_NAME_WIN32,
                    PWSTR(path_buf.as_mut_ptr()),
                    &mut sz,
                )
                .is_ok()
                {
                    let full = String::from_utf16_lossy(&path_buf[..sz as usize]);
                    app_name = std::path::Path::new(&full)
                        .file_name()
                        .map(|f| f.to_string_lossy().to_string())
                        .unwrap_or_default();
                }
                let _ = CloseHandle(proc_h);
            }
        }

        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return None;
        }
        let w = r.right - r.left;
        let h = r.bottom - r.top;
        if w < 120 || h < 80 {
            return None;
        }
        Some((app_name, title, r.left, r.top, w, h))
    }
}

#[cfg(target_os = "windows")]
fn enumerate_desktop_windows(
    monitors: &[MonitorInfo],
    cursor_x: i32,
    cursor_y: i32,
) -> (Vec<OpenWindowSummary>, Option<OpenWindowSummary>, Option<OpenWindowSummary>, bool) {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetAncestor, GetForegroundWindow, IsIconic, IsWindowVisible, WindowFromPoint,
        GA_ROOT,
    };

    let fg_hwnd = unsafe { GetForegroundWindow() };
    let cursor_root_hwnd = unsafe {
        let raw = WindowFromPoint(POINT { x: cursor_x, y: cursor_y });
        if raw.0.is_null() {
            HWND::default()
        } else {
            let root = GetAncestor(raw, GA_ROOT);
            if root.0.is_null() { raw } else { root }
        }
    };

    let mut cursor_on_rom = false;
    if !cursor_root_hwnd.0.is_null() {
        if let Some((app, title, _, _, _, _)) = read_hwnd_info(cursor_root_hwnd) {
            let al = app.to_lowercase();
            let tl = title.to_lowercase();
            if al == "rom.exe" || tl.starts_with("rom —") || tl == "rom" {
                cursor_on_rom = true;
            }
        }
    }

    struct CollectState<'a> {
        monitors: &'a [MonitorInfo],
        fg_raw: isize,
        cursor_raw: isize,
        items: Vec<OpenWindowSummary>,
    }

    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let Some((app_name, title, x, y, width, height)) = read_hwnd_info(hwnd) else {
            return BOOL(1);
        };
        let app_low = app_name.to_lowercase();
        let title_low = title.to_lowercase();
        if app_low == "rom.exe"
            || title_low.starts_with("rom —")
            || title_low == "rom"
            || title_low == "program manager"
            || title_low == "windows input experience"
            || title_low == "settings" && width < 200
        {
            return BOOL(1);
        }

        let state = &mut *(lparam.0 as *mut CollectState);
        if state.items.len() >= 18 {
            return BOOL(0);
        }
        let cx = x + width / 2;
        let cy = y + height / 2;
        let mon_idx = find_monitor_for_point(state.monitors, cx, cy);
        let raw_id = hwnd.0 as isize;
        state.items.push(OpenWindowSummary {
            app_name,
            title,
            monitor_index: mon_idx,
            is_foreground: raw_id == state.fg_raw,
            is_under_cursor: raw_id == state.cursor_raw,
            x,
            y,
            width,
            height,
        });
        BOOL(1)
    }

    let mut st = CollectState {
        monitors,
        fg_raw: fg_hwnd.0 as isize,
        cursor_raw: cursor_root_hwnd.0 as isize,
        items: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(cb), LPARAM(&mut st as *mut _ as isize));
    }

    let under_cursor = st.items.iter().find(|w| w.is_under_cursor).cloned();
    let active = st.items.iter().find(|w| w.is_foreground).cloned();
    (st.items, under_cursor, active, cursor_on_rom)
}

/// Inspects the live Windows desktop from all angles: global mouse pointer position,
/// window under pointer, foreground window, all open windows across monitors, zoomed
/// pointer spotlight (with a visual pointer ring drawn at the exact cursor tip for Vision AI),
/// targeted window/monitor capture, and fast WinRT OCR — honoring privacy blackout windows.
pub fn inspect_desktop_awareness(
    app: &AppHandle,
    target_hint: Option<String>,
    include_vision: bool,
) -> Result<DesktopAwareness, String> {
    let started = std::time::Instant::now();
    let monitors = win32::list_monitors_with_context(app);
    let (vx, vy, vw, vh) = win32::get_virtual_screen_bounds();

    #[cfg(target_os = "windows")]
    let (cursor_x, cursor_y) = {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let mut pt = POINT::default();
        unsafe {
            let _ = GetCursorPos(&mut pt);
        }
        (pt.x, pt.y)
    };
    #[cfg(not(target_os = "windows"))]
    let (cursor_x, cursor_y) = (0, 0);

    let cursor_monitor_index = find_monitor_for_point(&monitors, cursor_x, cursor_y);

    let raw_hint = target_hint.unwrap_or_default();
    let trimmed_hint = raw_hint.trim();
    let (agent_fast_mode, hint_str) = if let Some(rest) = trimmed_hint.strip_prefix("__agent__:") {
        (true, rest.trim().to_string())
    } else if trimmed_hint == "__agent__" {
        (true, String::new())
    } else {
        (false, raw_hint)
    };

    // Smart window & browser-tab auto-switch: if the user asked to check a specific app or web portal
    // (e.g. "halo", "it glue", "n-able", "outlook", "gmail") and it's buried behind other windows
    // or sitting in a background browser tab, bring that exact window/tab to front BEFORE capturing!
    if include_vision
        && !hint_str.trim().is_empty()
        && parse_monitor_hint(&hint_str, &monitors).is_none()
    {
        let _ = uia::focus_window_or_browser_tab(&hint_str);
    }

    #[cfg(target_os = "windows")]
    let (open_windows, window_under_cursor, active_window, cursor_on_rom) =
        enumerate_desktop_windows(&monitors, cursor_x, cursor_y);
    #[cfg(not(target_os = "windows"))]
    let (open_windows, window_under_cursor, active_window, cursor_on_rom) =
        (Vec::new(), None, None, false);

    let mut privacy_blocked = false;
    let mut inspected_label = String::new();
    let mut target_rect: Option<(i32, i32, i32, i32)> = None;
    let mut target_app_name: Option<String> = None;

    // 1. Check explicit monitor target ("monitor 2", "left screen", etc.)
    if let Some(mon_idx) = parse_monitor_hint(&hint_str, &monitors) {
        if let Some(m) = monitors.iter().find(|m| m.index == mon_idx) {
            inspected_label = format!(
                "{}{}",
                m.label,
                m.top_window
                    .as_deref()
                    .map(|t| format!(" ({})", t))
                    .unwrap_or_default()
            );
            target_rect = Some((m.x, m.y, m.width as i32, m.height as i32));
        }
    }

    // 2. Check explicit named app / window ("check chrome", "check discord", "amazon", "halo", etc.)
    if target_rect.is_none() && !hint_str.trim().is_empty() {
        let mut matched_win = match_window_by_hint(&hint_str, &open_windows);
        let mut fallback_to_browser = false;
        // If user named a website not open as the active tab title yet (e.g. "amazon", "halo"), target their browser window
        // AND note the mismatch clearly in `inspected_label` so the AI knows immediately if another tab is currently active!
        if matched_win.is_none() {
            let low_hint = hint_str.trim().to_lowercase();
            let looks_like_web = matches!(
                low_hint.as_str(),
                "amazon"
                    | "youtube"
                    | "google"
                    | "ebay"
                    | "walmart"
                    | "bestbuy"
                    | "best buy"
                    | "target"
                    | "costco"
                    | "newegg"
                    | "reddit"
                    | "github"
                    | "wikipedia"
                    | "netflix"
                    | "spotify"
                    | "gmail"
                    | "linkedin"
                    | "halopsa"
                    | "halo"
                    | "jira"
                    | "itglue"
                    | "it glue"
                    | "it clue"
                    | "hudu"
                    | "n-able"
                    | "nable"
                    | "enable rmm"
                    | "n-sight"
                    | "n-central"
                    | "rmm"
                    | "ninjaone"
                    | "connectwise"
                    | "autotask"
                    | "datto"
                    | "screenconnect"
                    | "intune"
                    | "entra"
                    | "azure"
                    | "m365"
                    | "confluence"
                    | "notion"
                    | "sharepoint"
                    | "servicenow"
                    | "freshdesk"
                    | "zendesk"
            );
            if looks_like_web {
                matched_win = match_window_by_hint("browser", &open_windows);
                fallback_to_browser = matched_win.is_some();
            }
        }
        if let Some(win) = matched_win {
            inspected_label = if fallback_to_browser {
                format!(
                    "{} — {} (M{}) [requested '{}' — not the active tab title; switch tab or inform user if not visible]",
                    win.app_name, win.title, win.monitor_index, hint_str.trim()
                )
            } else {
                format!("{} — {} (M{})", win.app_name, win.title, win.monitor_index)
            };
            target_rect = Some((win.x, win.y, win.width, win.height));
            target_app_name = Some(win.app_name.clone());
        }
    }

    // 3. Default: Window under mouse cursor -> Active window -> Top visible window -> Cursor's monitor
    if target_rect.is_none() {
        let chosen_win = if !cursor_on_rom {
            window_under_cursor
                .as_ref()
                .or(active_window.as_ref())
                .or_else(|| open_windows.first())
        } else {
            active_window.as_ref().or_else(|| open_windows.first())
        };

        if let Some(win) = chosen_win {
            if policy::is_private_window(&win.app_name, &win.title) {
                privacy_blocked = true;
                inspected_label = format!("Private window paused ({})", win.app_name);
            } else {
                inspected_label =
                    format!("{} — {} (M{})", win.app_name, win.title, win.monitor_index);
                target_rect = Some((win.x, win.y, win.width, win.height));
                target_app_name = Some(win.app_name.clone());
            }
        } else if let Some(m) = monitors.iter().find(|m| m.index == cursor_monitor_index) {
            inspected_label = m.label.clone();
            target_rect = Some((m.x, m.y, m.width as i32, m.height as i32));
        }
    }

    // 4. Capture Pointer Spotlight Crop (560x360 centered on mouse tip) — skipped during fast desktop agent steps!
    let mut pointer_ocr_text = String::new();
    let mut pointer_crop_base64: Option<String> = None;

    let pointer_private = window_under_cursor
        .as_ref()
        .map(|w| policy::is_private_window(&w.app_name, &w.title))
        .unwrap_or(false);

    if !agent_fast_mode && !cursor_on_rom && !pointer_private && vw > 0 && vh > 0 {
        let (cx0, cy0, cw, ch, rel_x, rel_y) =
            compute_pointer_crop_rect(cursor_x, cursor_y, vx, vy, vw, vh, 560, 360);
        if let Ok((mut rgba, black_frame)) = win32::capture_region_rgba(cx0, cy0, cw, ch) {
            if !black_frame {
                if include_vision {
                    // Direct in-memory ring annotation + ~4ms JPEG encode (skip slow redundant OCR when Vision sees pixels!)
                    annotate_pointer_rgba(&mut rgba, rel_x, rel_y);
                    pointer_crop_base64 = win32::encode_rgba_fast_vision_base64(&rgba, 560).ok();
                } else if let Some(png_bytes) = encode_rgba_for_ocr_png(&rgba) {
                    if let Ok(txt) = ocr::recognize_png_bytes(&png_bytes) {
                        pointer_ocr_text = policy::redact_sensitive_text(txt.trim())
                            .chars()
                            .take(1200)
                            .collect();
                    }
                }
            }
        }
    }

    // 5. Capture Targeted Window / Monitor (fast direct JPEG for Vision + Windows UIA Set-of-Mark in agent mode!)
    let mut window_ocr_text = String::new();
    let mut screen_image_base64: Option<String> = None;
    let mut final_inspected_rect = target_rect.map(|(x, y, w, h)| [x, y, w, h]);
    let mut ui_elements: Vec<UiElementMark> = Vec::new();

    if !privacy_blocked {
        if let Some((rx, ry, rw, rh)) = target_rect {
            let clamped_w = rw.clamp(160, 2560);
            let clamped_h = rh.clamp(120, 1440);
            final_inspected_rect = Some([rx, ry, clamped_w, clamped_h]);
            if let Ok((mut rgba, black_frame)) = win32::capture_region_rgba(rx, ry, clamped_w, clamped_h) {
                if !black_frame {
                    if include_vision {
                        if agent_fast_mode {
                            ui_elements = uia::collect_window_ui_elements(
                                rx,
                                ry,
                                clamped_w,
                                clamped_h,
                                target_app_name.as_deref(),
                            );
                            if !ui_elements.is_empty() {
                                uia::annotate_set_of_mark_rgba(&mut rgba, &ui_elements, rx, ry);
                            }
                        }
                        // Direct ~10ms WIC JPEG (~40KB in agent mode vs ~1.5MB PNG) — minimal vision tokens!
                        let max_w = if agent_fast_mode { 960 } else { 1024 };
                        screen_image_base64 = win32::encode_rgba_fast_vision_base64(&rgba, max_w).ok();
                    } else if let Some(png_bytes) = encode_rgba_for_ocr_png(&rgba) {
                        if let Ok(txt) = ocr::recognize_png_bytes(&png_bytes) {
                            window_ocr_text = policy::redact_sensitive_text(txt.trim())
                                .chars()
                                .take(2400)
                                .collect();
                        }
                    }
                }
            }
        }
    }

    // Strip private window titles from the open-windows list before sending to AI
    let safe_open_windows: Vec<OpenWindowSummary> = open_windows
        .into_iter()
        .filter(|w| !policy::is_private_window(&w.app_name, &w.title))
        .take(12)
        .collect();

    diag::log_line(
        "VISION",
        &format!(
            "inspect done in {}ms agent={} vision={} privacy_blocked={} img={}KB target='{}'",
            started.elapsed().as_millis(),
            agent_fast_mode,
            include_vision,
            privacy_blocked,
            screen_image_base64.as_ref().map(|s| s.len() / 1024).unwrap_or(0),
            inspected_label.chars().take(60).collect::<String>()
        ),
    );

    Ok(DesktopAwareness {
        cursor_x,
        cursor_y,
        cursor_monitor_index,
        cursor_on_rom,
        window_under_cursor: window_under_cursor
            .filter(|w| !policy::is_private_window(&w.app_name, &w.title)),
        active_window: active_window
            .filter(|w| !policy::is_private_window(&w.app_name, &w.title)),
        open_windows: safe_open_windows,
        monitors,
        inspected_label,
        inspected_rect: final_inspected_rect,
        privacy_blocked,
        pointer_ocr_text,
        window_ocr_text,
        pointer_crop_base64,
        screen_image_base64,
        ui_elements,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_monitors() -> Vec<MonitorInfo> {
        vec![
            MonitorInfo {
                index: 1,
                name: "DISPLAY1".to_string(),
                label: "Monitor 1 (Main)".to_string(),
                x: -1920,
                y: 0,
                width: 1920,
                height: 1080,
                is_primary: false,
                has_rom: false,
                top_window: Some("Discord".to_string()),
            },
            MonitorInfo {
                index: 2,
                name: "DISPLAY2".to_string(),
                label: "Monitor 2".to_string(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                is_primary: true,
                has_rom: true,
                top_window: Some("Chrome".to_string()),
            },
        ]
    }

    #[test]
    fn parses_monitor_hints() {
        let mons = sample_monitors();
        assert_eq!(parse_monitor_hint("check monitor 2", &mons), Some(2));
        assert_eq!(parse_monitor_hint("look at my left screen", &mons), Some(1));
        assert_eq!(parse_monitor_hint("check the second screen", &mons), Some(2));
        assert_eq!(parse_monitor_hint("check main screen", &mons), Some(2));
        assert_eq!(parse_monitor_hint("check chrome", &mons), None);
    }

    #[test]
    fn matches_named_window_and_skips_private() {
        let wins = vec![
            OpenWindowSummary {
                app_name: "bitwarden.exe".to_string(),
                title: "Bitwarden Password Manager".to_string(),
                monitor_index: 1,
                is_foreground: true,
                is_under_cursor: false,
                x: 0,
                y: 0,
                width: 800,
                height: 600,
            },
            OpenWindowSummary {
                app_name: "chrome.exe".to_string(),
                title: "YouTube — Guitar Tutorial".to_string(),
                monitor_index: 2,
                is_foreground: false,
                is_under_cursor: true,
                x: 100,
                y: 100,
                width: 1200,
                height: 800,
            },
        ];
        assert!(match_window_by_hint("bitwarden", &wins).is_none());
        let matched = match_window_by_hint("youtube", &wins).unwrap();
        assert_eq!(matched.app_name, "chrome.exe");
        let browser = match_window_by_hint("browser", &wins).unwrap();
        assert_eq!(browser.app_name, "chrome.exe");
    }

    #[test]
    fn computes_pointer_crop_across_negative_monitors() {
        let (x, y, w, h, rx, ry) =
            compute_pointer_crop_rect(-1900, 40, -1920, 0, 3840, 1080, 560, 360);
        assert_eq!(x, -1920);
        assert_eq!(y, 0);
        assert_eq!(w, 560);
        assert_eq!(h, 360);
        assert_eq!(rx, 20);
        assert_eq!(ry, 40);
    }
}
