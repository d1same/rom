pub(crate) mod binding;
mod displays;
#[cfg(target_os = "windows")]
pub(crate) mod window_probe;

use serde::Serialize;
use tauri::AppHandle;

use crate::uia::{self, UiElementMark};
use crate::win32::{self, MonitorInfo};
use crate::{diag, ocr, policy};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWindowSummary {
    #[serde(skip)]
    binding: Option<binding::WindowBinding>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_token: Option<String>,
    pub privacy_blocked: bool,
    pub pointer_ocr_text: String,
    pub window_ocr_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screen_texts: Option<Vec<displays::ScreenText>>,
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

/// Associate straddling windows with the display containing the largest visible area.
/// A center point can land in the empty gap between offset displays.
fn monitor_for_rect(monitors: &[MonitorInfo], x: i32, y: i32, w: i32, h: i32) -> Option<usize> {
    monitors
        .iter()
        .filter_map(|m| {
            let width = (x + w).min(m.x + m.width as i32) - x.max(m.x);
            let height = (y + h).min(m.y + m.height as i32) - y.max(m.y);
            (width > 0 && height > 0).then_some((i64::from(width) * i64::from(height), m.index))
        })
        .max_by_key(|(area, _)| *area)
        .map(|(_, index)| index)
}

/// Matches a natural user target hint (e.g. "chrome", "discord", "youtube", "halo") to an open visible window.
pub fn match_window_by_hint<'a>(
    hint: &str,
    windows: &'a [OpenWindowSummary],
) -> Option<&'a OpenWindowSummary> {
    let needles = uia::expand_target_aliases(hint);
    if needles.is_empty() {
        return None;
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
    let cw = crop_w.clamp(1, vw.max(1));
    let ch = crop_h.clamp(1, vh.max(1));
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

fn update_monitor_titles(monitors: &mut [MonitorInfo], windows: &[OpenWindowSummary]) {
    for m in monitors {
        let top = windows
            .iter()
            .find(|w| w.monitor_index == m.index && w.width > 180 && w.height > 120);
        m.top_window = top
            .filter(|w| !policy::is_private_window(&w.app_name, &w.title))
            .map(|w| policy::redact_notification_text(&w.title));
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn populate_monitor_titles(monitors: &mut [MonitorInfo]) {
    let (windows, _, _, _) = enumerate_desktop_windows(monitors, 0, 0, None);
    update_monitor_titles(monitors, &windows);
}

#[cfg(target_os = "windows")]
fn enumerate_desktop_windows(
    monitors: &[MonitorInfo],
    cursor_x: i32,
    cursor_y: i32,
    requested: Option<binding::ControlTarget<'_>>,
) -> (
    Vec<OpenWindowSummary>,
    Option<OpenWindowSummary>,
    Option<OpenWindowSummary>,
    bool,
) {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetAncestor, GetForegroundWindow, IsIconic, IsWindowVisible, WindowFromPoint,
        GA_ROOT,
    };

    let fg_hwnd = unsafe { GetForegroundWindow() };
    let cursor_root_hwnd = unsafe {
        let raw = WindowFromPoint(POINT {
            x: cursor_x,
            y: cursor_y,
        });
        if raw.0.is_null() {
            HWND::default()
        } else {
            let root = GetAncestor(raw, GA_ROOT);
            if root.0.is_null() {
                raw
            } else {
                root
            }
        }
    };

    let cursor_on_rom = if cursor_root_hwnd.0.is_null() {
        false
    } else {
        let (app, title) = window_probe::identity(cursor_root_hwnd);
        let low = title.to_ascii_lowercase();
        app.eq_ignore_ascii_case("rom.exe") || low.starts_with("rom —") || low == "rom"
    };

    struct CollectState<'a> {
        monitors: &'a [MonitorInfo],
        requested: Option<binding::ControlTarget<'a>>,
        fg_raw: isize,
        cursor_raw: isize,
        items: Vec<OpenWindowSummary>,
    }

    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let Some(r) = window_probe::bounds(hwnd) else {
            return BOOL(1);
        };
        let (x, y, width, height) = (r.left, r.top, r.right - r.left, r.bottom - r.top);
        if width < 120 || height < 80 {
            return BOOL(1);
        }
        let (app_name, title) = window_probe::identity(hwnd);
        if app_name.is_empty() || title.is_empty() {
            return BOOL(1);
        }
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
        let raw_id = hwnd.0 as isize;
        let is_important = raw_id == state.fg_raw || raw_id == state.cursor_raw;
        if state.requested.is_none()
            && state.items.len() >= 64
            && !is_important
            && state
                .monitors
                .iter()
                .all(|m| state.items.iter().any(|w| w.monitor_index == m.index))
        {
            return BOOL(1);
        }
        let Some(mon_idx) = monitor_for_rect(state.monitors, x, y, width, height) else {
            return BOOL(1);
        };
        let window = OpenWindowSummary {
            binding: binding::WindowBinding::read(hwnd, &app_name, &title),
            app_name,
            title,
            monitor_index: mon_idx,
            is_foreground: raw_id == state.fg_raw,
            is_under_cursor: raw_id == state.cursor_raw,
            x,
            y,
            width,
            height,
        };
        // A named app on another display may be below the normal overview cap.
        // Keep only exact candidates. Two are sufficient to reject ambiguity.
        if let Some(request) = state.requested {
            if !request.matches(&window) || state.items.len() >= 2 {
                return BOOL(1);
            }
        }
        state.items.push(window);
        BOOL(1)
    }

    let mut st = CollectState {
        monitors,
        requested,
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
    let mut monitors = win32::monitor_layout(app);
    if monitors.is_empty() {
        return Err("No connected display found.".into());
    }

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
    let requested = binding::requested_target(trimmed_hint, include_vision)?;
    let controls_only = trimmed_hint == "__controls__" || requested.is_some();
    let foreground_only = trimmed_hint == "__foreground__";
    if foreground_only && include_vision {
        return Err("Live window context is text only.".into());
    }
    let (agent_fast_mode, hint_str) = if let Some(rest) = trimmed_hint.strip_prefix("__agent__:") {
        (true, rest.trim().to_string())
    } else if trimmed_hint == "__agent__" || controls_only {
        (true, String::new())
    } else if foreground_only {
        (false, String::new())
    } else {
        (false, raw_hint.clone())
    };

    let all_screens = hint_str.trim().eq_ignore_ascii_case("all screens");
    if all_screens && agent_fast_mode {
        return Err("Choose one window before acting on the desktop.".into());
    }
    if all_screens {
        // Keep cross-display questions and watches text-only. No background titles, UI
        // elements or unrelated pointer images are needed for this read-only path.
        let overview = displays::inspect_all(&monitors)?;
        return Ok(DesktopAwareness {
            cursor_x,
            cursor_y,
            cursor_monitor_index,
            cursor_on_rom: false,
            window_under_cursor: None,
            active_window: None,
            open_windows: Vec::new(),
            inspected_label: format!("All {} connected displays (local OCR)", monitors.len()),
            monitors,
            inspected_rect: None,
            window_token: None,
            privacy_blocked: overview.privacy_blocked,
            pointer_ocr_text: String::new(),
            window_ocr_text: overview.summary,
            screen_texts: Some(overview.screens),
            pointer_crop_base64: None,
            screen_image_base64: None,
            ui_elements: Vec::new(),
        });
    }
    let target_monitor = displays::parse_monitor_hint(&hint_str, &monitors)?;
    // A monitor overview is always read-only. Named apps keep their existing tab focus behavior.
    if include_vision && !hint_str.trim().is_empty() && target_monitor.is_none() {
        let _ = uia::focus_window_or_browser_tab(&hint_str);
    }

    #[cfg(target_os = "windows")]
    let work_window = if foreground_only {
        Some(window_probe::work_window(app, &monitors).ok_or("No visible work window.")?)
    } else {
        None
    };
    #[cfg(target_os = "windows")]
    let (mut open_windows, mut window_under_cursor, mut active_window, cursor_on_rom) =
        if let Some((_, win)) = &work_window {
            (Vec::new(), None, Some(win.clone()), false)
        } else {
            enumerate_desktop_windows(&monitors, cursor_x, cursor_y, requested)
        };
    #[cfg(not(target_os = "windows"))]
    if foreground_only {
        return Err("No visible work window.".into());
    }
    #[cfg(not(target_os = "windows"))]
    let (mut open_windows, mut window_under_cursor, mut active_window, cursor_on_rom) = (
        Vec::<OpenWindowSummary>::new(),
        None::<OpenWindowSummary>,
        None::<OpenWindowSummary>,
        false,
    );

    if let Some(request) = requested {
        let verified = binding::resolve(&open_windows, request)?;
        open_windows.clear();
        window_under_cursor = None;
        active_window = Some(verified);
    }
    update_monitor_titles(&mut monitors, &open_windows);
    for win in open_windows
        .iter_mut()
        .chain(&mut window_under_cursor)
        .chain(&mut active_window)
    {
        if !policy::is_private_window(&win.app_name, &win.title) {
            win.title = policy::redact_notification_text(&win.title);
        }
    }
    let mut privacy_blocked = false;
    let mut inspected_label = String::new();
    let mut target_rect: Option<(i32, i32, i32, i32)> = None;
    let mut target_app_name: Option<String> = None;
    let mut selected = None;

    // 1. Check explicit monitor target ("monitor 2", "left screen", etc.)
    if let Some(m) = monitors.iter().find(|m| Some(m.index) == target_monitor) {
        inspected_label = m.label.clone();
        target_rect = Some((m.x, m.y, m.width as i32, m.height as i32));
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
            selected = win.binding.clone();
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
                inspected_label = "Protected window".to_string();
            } else {
                inspected_label =
                    format!("{} — {} (M{})", win.app_name, win.title, win.monitor_index);
                target_rect = Some((win.x, win.y, win.width, win.height));
                target_app_name = Some(win.app_name.clone());
                selected = win.binding.clone();
            }
        } else if let Some(m) = monitors.iter().find(|m| m.index == cursor_monitor_index) {
            inspected_label = m.label.clone();
            target_rect = Some((m.x, m.y, m.width as i32, m.height as i32));
        }
    }

    let mut pointer_ocr_text = String::new();
    let mut pointer_crop_base64 = None;
    let mut window_ocr_text = String::new();
    let mut screen_image_base64 = None;
    let mut final_inspected_rect = None;
    let mut ui_elements = Vec::new();

    #[cfg(target_os = "windows")]
    if agent_fast_mode
        && target_app_name.is_some()
        && !selected
            .as_ref()
            .is_some_and(binding::WindowBinding::still_matches)
    {
        return Err("The selected window changed before inspection.".into());
    }

    if let (Some(_), Some((rx, ry, rw, rh))) = (requested, target_rect) {
        #[cfg(target_os = "windows")]
        {
            let binding = selected.as_ref().ok_or("The selected window changed.")?;
            let area = [rx, ry, rw, rh];
            match window_probe::inspect_controls(area, binding, target_app_name.as_deref())? {
                Some(controls) => {
                    final_inspected_rect = Some(area);
                    ui_elements = controls;
                }
                None => {
                    privacy_blocked = true;
                    active_window = None;
                    inspected_label = "Protected area".into();
                }
            }
        }
    } else if let Some((rx, ry, rw, rh)) = target_rect {
        match win32::capture_region_rgba(rx, ry, rw, rh) {
            Err(win32::CaptureError::Privacy) | Ok((_, true)) => {
                privacy_blocked = true;
                inspected_label = "Protected area".to_string();
            }
            Err(win32::CaptureError::Unavailable(reason)) => return Err(reason),
            Ok((mut rgba, false)) => {
                #[cfg(target_os = "windows")]
                if foreground_only && work_window != window_probe::work_window(app, &monitors) {
                    return Err("The work window changed during capture.".into());
                }
                final_inspected_rect = Some([rx, ry, rw, rh]);
                if include_vision {
                    if agent_fast_mode {
                        ui_elements = uia::collect_window_ui_elements(
                            rx,
                            ry,
                            rw,
                            rh,
                            target_app_name.as_deref(),
                            selected.as_ref().map(|window| window.handle),
                            false,
                        );
                        #[cfg(target_os = "windows")]
                        if selected
                            .as_ref()
                            .is_some_and(|window| !window.still_matches())
                        {
                            return Err("The selected window changed during inspection.".into());
                        }
                        if !controls_only && !ui_elements.is_empty() {
                            uia::annotate_set_of_mark_rgba(&mut rgba, &ui_elements, rx, ry);
                        }
                    }
                    if !controls_only {
                        let max_w = if agent_fast_mode { 960 } else { 1024 };
                        screen_image_base64 =
                            Some(win32::encode_rgba_fast_vision_base64(&rgba, max_w)?);
                    }
                } else {
                    let raw = ocr::recognize_screen(&rgba)?;
                    window_ocr_text = policy::redact_notification_text(raw.trim())
                        .chars()
                        .take(2400)
                        .collect();
                }
            }
        }
    }

    // Scope the pointer spotlight to the pointer's own display. A request for another
    // monitor or a named app never attaches pixels from an unrelated window.
    if !privacy_blocked
        && !foreground_only
        && !agent_fast_mode
        && !cursor_on_rom
        && hint_str.trim().is_empty()
    {
        if let Some(m) = monitors.iter().find(|m| m.index == cursor_monitor_index) {
            let (x, y, w, h, rel_x, rel_y) = compute_pointer_crop_rect(
                cursor_x,
                cursor_y,
                m.x,
                m.y,
                m.width as i32,
                m.height as i32,
                560,
                360,
            );
            if let Ok((mut rgba, false)) = win32::capture_region_rgba(x, y, w, h) {
                if include_vision {
                    annotate_pointer_rgba(&mut rgba, rel_x, rel_y);
                    pointer_crop_base64 = win32::encode_rgba_fast_vision_base64(&rgba, 560).ok();
                } else if let Ok(raw) = ocr::recognize_screen(&rgba) {
                    pointer_ocr_text = policy::redact_notification_text(raw.trim())
                        .chars()
                        .take(1200)
                        .collect();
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
            "inspect done in {}ms agent={} vision={} privacy_blocked={} img={}KB",
            started.elapsed().as_millis(),
            agent_fast_mode,
            include_vision,
            privacy_blocked,
            screen_image_base64
                .as_ref()
                .map(|s| s.len() / 1024)
                .unwrap_or(0),
        ),
    );

    Ok(DesktopAwareness {
        cursor_x,
        cursor_y,
        cursor_monitor_index,
        cursor_on_rom,
        window_under_cursor: window_under_cursor
            .filter(|w| !policy::is_private_window(&w.app_name, &w.title)),
        active_window: active_window.filter(|w| !policy::is_private_window(&w.app_name, &w.title)),
        open_windows: safe_open_windows,
        monitors,
        inspected_label,
        inspected_rect: final_inspected_rect,
        window_token: selected
            .filter(|_| !privacy_blocked)
            .map(|window| window.token),
        privacy_blocked,
        pointer_ocr_text,
        window_ocr_text,
        screen_texts: None,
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
    fn window_in_gap_belongs_to_display_with_most_visible_area() {
        let mut mons = sample_monitors();
        mons[1].y = 900;
        assert_eq!(monitor_for_rect(&mons, -10, 600, 500, 500), Some(2));
        assert_eq!(monitor_for_rect(&mons, 0, -100, 30, 30), None);
    }

    #[test]
    fn matches_named_window_and_skips_private() {
        let wins = vec![
            OpenWindowSummary {
                binding: None,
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
                binding: None,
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
        let mut mons = sample_monitors();
        update_monitor_titles(&mut mons, &wins);
        assert!(mons[0].top_window.is_none());
        assert_eq!(
            mons[1].top_window.as_deref(),
            Some("YouTube — Guitar Tutorial")
        );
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
