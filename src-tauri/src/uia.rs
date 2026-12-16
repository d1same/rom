//! Hybrid Windows UI Automation (`IUIAutomation`) + Set-of-Mark (`[1..N]`) Grounding.
//!
//! Inspired by Microsoft UFO 2 & OmniParser V2:
//! - For web browsers (Chrome, Edge, Brave, Firefox, Opera, Arc, Vivaldi), locates the active
//!   web page `UIA_DocumentControlTypeId` content root FIRST so browser tabs, address bar,
//!   extensions, and Bookmarks/Favorites bars NEVER pollute Set-of-Mark badges!
//! - Runs a direct `FindAll` pass for `Edit`/`ComboBox` inputs inside the page document (reaching
//!   search bars at any DOM depth, e.g. Amazon/YouTube/HaloPSA) followed by a budgeted BFS for
//!   visible buttons & links (~30-160ms, max 36 controls, search boxes always prioritized at `[1]`).
//! - Draws crisp 1px amber outlines on text inputs + numbered `[1]`..`[36]` Set-of-Mark pills
//!   directly onto the captured RGBA buffer so Vision models click exact element IDs.

use serde::Serialize;

#[cfg(any(target_os = "windows", test))]
mod rows;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiElementMark {
    pub id: usize,
    pub role: String,
    pub name: String,
    pub abs_x: i32,
    pub abs_y: i32,
    pub width: i32,
    pub height: i32,
    pub norm_x: f64,
    pub norm_y: f64,
    pub focused: bool,
}

/// Returns true if the process name belongs to a Chromium/Gecko web browser.
pub fn is_browser_process(app_name: &str) -> bool {
    let low = app_name.trim().to_lowercase();
    let stem = low.strip_suffix(".exe").unwrap_or(&low);
    matches!(
        stem,
        "chrome"
            | "msedge"
            | "brave"
            | "firefox"
            | "opera"
            | "vivaldi"
            | "arc"
            | "waterfox"
            | "floorp"
            | "zen"
            | "chromium"
    )
}

/// Filters out browser-chrome controls (bookmarks/favorites bar, tab controls, window buttons,
/// address bar, extensions) so the agent NEVER clicks a favorite icon instead of webpage content.
pub fn is_browser_chrome_control(role: &str, name: &str, inside_document: bool) -> bool {
    let low = name.trim().to_lowercase();
    if !inside_document {
        if role == "Tab" {
            return true;
        }
        const CHROME_EXACT: &[&str] = &[
            "back",
            "forward",
            "reload",
            "refresh",
            "home",
            "new tab",
            "close",
            "minimize",
            "maximize",
            "restore",
            "extensions",
            "downloads",
            "favorites",
            "bookmarks",
            "all bookmarks",
            "other bookmarks",
            "reading list",
            "side panel",
            "sidebar",
            "tab search",
            "search tabs",
            "profile",
            "you",
            "chrome",
            "edge",
            "menu",
        ];
        if CHROME_EXACT.iter().any(|k| low == *k) {
            return true;
        }
        const CHROME_SUBSTRINGS: &[&str] = &[
            "address and search bar",
            "bookmark",
            "favorite",
            "favourite",
            "customize and control",
            "settings and more",
            "view site information",
            "add this tab to",
            "show side panel",
            "tab actions",
            "google chrome",
            "microsoft edge",
        ];
        if CHROME_SUBSTRINGS.iter().any(|k| low.contains(k)) {
            return true;
        }
    }
    false
}

/// Computes sort priority (lower = more important, shown as `[1]`, `[2]`, ...):
/// 0 = search/filter Edit or prominent upper-page Edit box
/// 1 = other Edit / ComboBox input
/// 2 = Button
/// 3 = Link
/// 4 = CheckBox / Radio / MenuItem / Tab
pub fn score_element_priority(
    role: &str,
    name: &str,
    width: i32,
    rel_y_in_viewport: f64,
) -> u8 {
    let low = name.trim().to_lowercase();
    match role {
        "Edit" | "ComboBox" => {
            let is_search_named = low.contains("search")
                || low.contains("find")
                || low.contains("query")
                || low.contains("filter")
                || low.contains("look up");
            if is_search_named || (role == "Edit" && width >= 160 && rel_y_in_viewport <= 0.35) {
                0
            } else {
                1
            }
        }
        "Button" => 2,
        "Link" => 3,
        _ => 4,
    }
}

#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
fn role_label(ctrl_id: i32) -> Option<&'static str> {
    use windows::Win32::UI::Accessibility::*;
    match UIA_CONTROLTYPE_ID(ctrl_id) {
        UIA_EditControlTypeId => Some("Edit"),
        UIA_ComboBoxControlTypeId => Some("ComboBox"),
        UIA_ButtonControlTypeId => Some("Button"),
        UIA_HyperlinkControlTypeId => Some("Link"),
        UIA_TabItemControlTypeId => Some("Tab"),
        UIA_MenuItemControlTypeId => Some("MenuItem"),
        UIA_CheckBoxControlTypeId => Some("CheckBox"),
        UIA_RadioButtonControlTypeId => Some("Radio"),
        _ => None,
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn process_name_for_hwnd(hwnd: windows::Win32::Foundation::HWND) -> String {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return String::new();
        }
        let Ok(proc_h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut path_buf = vec![0u16; 512];
        let mut sz = path_buf.len() as u32;
        let out = if QueryFullProcessImageNameW(
            proc_h,
            PROCESS_NAME_WIN32,
            PWSTR(path_buf.as_mut_ptr()),
            &mut sz,
        )
        .is_ok()
        {
            let full = String::from_utf16_lossy(&path_buf[..sz as usize]);
            std::path::Path::new(&full)
                .file_name()
                .map(|f| f.to_string_lossy().to_string())
                .unwrap_or_default()
        } else {
            String::new()
        };
        let _ = CloseHandle(proc_h);
        out
    }
}

/// Extracts up to 36 visible, interactive Windows UIA elements inside `target_rect` `(rx, ry, rw, rh)`
/// under a strict ~185ms budget. For browsers, anchors strictly inside the active web `Document`
/// viewport so browser bookmarks/favorites/tabs never crowd out actual webpage controls.
#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
pub fn collect_window_ui_elements(
    rx: i32,
    ry: i32,
    rw: i32,
    rh: i32,
    app_hint: Option<&str>,
    selected_window: Option<usize>,
    bound_controls: bool,
) -> Vec<UiElementMark> {
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{HWND, POINT};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::core::VARIANT;
    use windows::Win32::UI::Accessibility::*;
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};

    if rw < 80 || rh < 60 {
        return Vec::new();
    }

    let started = Instant::now();
    let deadline = Duration::from_millis(185);

    unsafe {
        let co_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let must_uninit = co_hr.is_ok();

        let result = (|| -> Vec<UiElementMark> {
            let root_at = |pt: POINT| {
                let raw = WindowFromPoint(pt);
                if raw.0.is_null() {
                    return HWND::default();
                }
                GetAncestor(raw, GA_ROOT)
            };
            // A floating HUD can cover the center probe. Enumerate the selected
            // window directly and check visibility at each control's actual center.
            let root_hwnd = if let Some(handle) = selected_window {
                HWND(handle as *mut _)
            } else {
                [
                    POINT { x: rx + rw / 2, y: ry + rh / 2 },
                    POINT { x: rx + rw / 2, y: ry + (rh / 3).max(160) },
                    POINT { x: rx + (rw / 4).max(40), y: ry + rh / 2 },
                ]
                .into_iter()
                .map(root_at)
                .find(|hwnd| !hwnd.0.is_null())
                .unwrap_or_default()
            };
            if root_hwnd.0.is_null() {
                return Vec::new();
            }

            let (proc_name, title) = crate::awareness::window_probe::identity(root_hwnd);
            if proc_name.is_empty()
                || crate::policy::is_private_window(&proc_name, &title)
                || app_hint
                    .filter(|s| !s.trim().is_empty())
                    .is_some_and(|expected| !expected.eq_ignore_ascii_case(&proc_name))
            {
                return Vec::new();
            }
            let is_browser = is_browser_process(&proc_name);
            let list_app = crate::awareness::binding::list_app(&proc_name, &title).is_some();

            let Ok(uia): Result<IUIAutomation, _> =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
            else {
                return Vec::new();
            };

            let Ok(root_el) = uia.ElementFromHandle(root_hwnd) else {
                return Vec::new();
            };

            let Ok(walker) = uia.ControlViewWalker() else {
                return Vec::new();
            };

            // For web browsers: locate the active visible webpage Document root FIRST!
            // This jumps straight past the tab strip, address bar, extensions, and Bookmarks/Favorites bar.
            let mut scan_root = root_el.clone();
            let mut inside_document = false;
            let mut clip_left = rx;
            let mut clip_top = ry;
            let mut clip_right = rx + rw;
            let mut clip_bottom = ry + rh;

            if is_browser {
                if let Ok(doc_cond) = uia.CreatePropertyCondition(
                    UIA_ControlTypePropertyId,
                    &VARIANT::from(UIA_DocumentControlTypeId.0),
                ) {
                    if let Ok(docs) = root_el.FindAll(TreeScope_Descendants, &doc_cond) {
                        let count = docs.Length().unwrap_or(0).min(12);
                        let mut best_doc: Option<(IUIAutomationElement, i64, i32, i32, i32, i32)> =
                            None;
                        for idx in 0..count {
                            let Ok(doc) = docs.GetElement(idx) else {
                                continue;
                            };
                            if doc.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(false) {
                                continue;
                            }
                            let Ok(r) = doc.CurrentBoundingRectangle() else {
                                continue;
                            };
                            let dl = r.left.max(rx);
                            let dt = r.top.max(ry);
                            let dr = r.right.min(rx + rw);
                            let db = r.bottom.min(ry + rh);
                            let dw = dr - dl;
                            let dh = db - dt;
                            if dw >= 240 && dh >= 160 {
                                let area = (dw as i64) * (dh as i64);
                                if best_doc.as_ref().map(|b| area > b.1).unwrap_or(true) {
                                    best_doc = Some((doc, area, dl, dt, dr, db));
                                }
                            }
                        }
                        if let Some((doc, _, dl, dt, dr, db)) = best_doc {
                            scan_root = doc;
                            inside_document = true;
                            clip_left = dl;
                            clip_top = dt;
                            clip_right = dr;
                            clip_bottom = db;
                        }
                    }
                }
                // Fallback safety guard if browser did not expose a Document node yet:
                // exclude the top 132px browser chrome band (tabs + address bar + bookmarks/favorites bar)
                if !inside_document && rh > 320 {
                    clip_top = ry + 132;
                }
            }

            if bound_controls && list_app {
                // Without a page document the only accessible names might be
                // browser tabs or bookmarks. Never treat those as list rows.
                if is_browser && !inside_document {
                    return Vec::new();
                }
                return rows::collect(
                    &uia,
                    &scan_root,
                    [rx, ry, rw, rh],
                    [clip_left, clip_top, clip_right, clip_bottom],
                    |x, y| root_at(POINT { x, y }) == root_hwnd,
                )
                .unwrap_or_default();
            }

            let clip_h = (clip_bottom - clip_top).max(1) as f64;
            let mut raw_hits: Vec<(u8, i32, i32, UiElementMark)> = Vec::new();

            let try_record_element = |node: &IUIAutomationElement,
                                      hits: &mut Vec<(u8, i32, i32, UiElementMark)>| {
                if node.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(false) {
                    return;
                }
                if !node.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true) {
                    return;
                }
                let Ok(ctrl) = node.CurrentControlType() else {
                    return;
                };
                let Some(role) = role_label(ctrl.0) else {
                    return;
                };
                if matches!(role, "Edit" | "ComboBox")
                    && node.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(true)
                {
                    return;
                }
                let Ok(rect) = node.CurrentBoundingRectangle() else {
                    return;
                };
                let w = rect.right - rect.left;
                let h = rect.bottom - rect.top;
                let cx = rect.left + w / 2;
                let cy = rect.top + h / 2;
                let inside = cx >= clip_left
                    && cx <= clip_right
                    && cy >= clip_top
                    && cy <= clip_bottom
                    && w >= 16
                    && h >= 14
                    && w <= rw
                    && h <= rh;
                if !inside {
                    return;
                }

                let name = node
                    .CurrentName()
                    .map(|b| b.to_string().trim().to_string())
                    .unwrap_or_default();

                if is_browser && is_browser_chrome_control(role, &name, inside_document) {
                    return;
                }

                // Keep all Edit/ComboBox controls (even unnamed search boxes),
                // and named Buttons/Links/Controls (skip unlabeled icon noise).
                let is_input = role == "Edit" || role == "ComboBox";
                if !is_input && name.chars().count() < 2 {
                    return;
                }

                let dup = hits.iter().any(|(_, _, _, existing)| {
                    (existing.abs_x - cx).abs() < 14 && (existing.abs_y - cy).abs() < 14
                });
                if dup {
                    return;
                }

                let focused = node
                    .CurrentHasKeyboardFocus()
                    .map(|b| b.as_bool())
                    .unwrap_or(false);
                let rel_y = ((cy - clip_top) as f64 / clip_h).clamp(0.0, 1.0);
                let prio = score_element_priority(role, &name, w, rel_y);
                let norm_x = ((cx - rx) as f64 / rw as f64).clamp(0.01, 0.99);
                let norm_y = ((cy - ry) as f64 / rh as f64).clamp(0.01, 0.99);
                // Compare the same label on a vision hit and its token recheck.
                let short_name = rows::label(&name, list_app);
                hits.push((
                    prio,
                    cy,
                    cx,
                    UiElementMark {
                        id: 0,
                        role: role.to_string(),
                        name: short_name,
                        abs_x: cx,
                        abs_y: cy,
                        width: w,
                        height: h,
                        norm_x,
                        norm_y,
                        focused,
                    },
                ));
            };

            // PASS 1: Fast direct FindAll for Edit / ComboBox inside scan_root!
            // Finds search bars (e.g. Amazon #twotabsearchtextbox, YouTube search, HaloPSA filters)
            // at ANY DOM depth in ~15-40ms without BFS ever running out of depth!
            if let (Ok(edit_cond), Ok(combo_cond)) = (
                uia.CreatePropertyCondition(
                    UIA_ControlTypePropertyId,
                    &VARIANT::from(UIA_EditControlTypeId.0),
                ),
                uia.CreatePropertyCondition(
                    UIA_ControlTypePropertyId,
                    &VARIANT::from(UIA_ComboBoxControlTypeId.0),
                ),
            ) {
                if let Ok(input_cond) = uia.CreateOrCondition(&edit_cond, &combo_cond) {
                    if let Ok(inputs) = scan_root.FindAll(TreeScope_Descendants, &input_cond) {
                        let count = inputs.Length().unwrap_or(0).min(24);
                        for idx in 0..count {
                            if started.elapsed() >= deadline {
                                break;
                            }
                            if let Ok(el) = inputs.GetElement(idx) {
                                try_record_element(&el, &mut raw_hits);
                            }
                        }
                    }
                }
            }

            // PASS 2: Budgeted BFS inside scan_root for visible Buttons, Links, CheckBoxes, etc.
            let mut queue: std::collections::VecDeque<(IUIAutomationElement, u8)> =
                std::collections::VecDeque::new();
            queue.push_back((scan_root, 0));

            let mut visited: usize = 0;
            let max_depth: u8 = if inside_document { 18 } else { 11 };

            while let Some((node, depth)) = queue.pop_front() {
                if started.elapsed() >= deadline || visited >= 560 || raw_hits.len() >= 84 {
                    break;
                }
                visited += 1;

                if depth > 0 {
                    // Prune offscreen subtrees early so we don't waste budget on scrolled-away DOM nodes
                    if node.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(false) {
                        continue;
                    }
                    try_record_element(&node, &mut raw_hits);
                }

                if depth < max_depth {
                    if let Ok(mut child) = walker.GetFirstChildElement(&node) {
                        let mut siblings = 0usize;
                        loop {
                            if started.elapsed() >= deadline || siblings >= 48 {
                                break;
                            }
                            siblings += 1;
                            queue.push_back((child.clone(), depth + 1));
                            match walker.GetNextSiblingElement(&child) {
                                Ok(next) => child = next,
                                Err(_) => break,
                            }
                        }
                    }
                }
            }

            raw_hits.retain(|(_, y, x, _)| root_at(POINT { x: *x, y: *y }) == root_hwnd);
            // Prioritize search/text inputs first, then buttons, then links, in top-to-bottom order
            raw_hits.sort_by(|a, b| {
                a.0.cmp(&b.0)
                    .then_with(|| a.1.cmp(&b.1))
                    .then_with(|| a.2.cmp(&b.2))
            });
            raw_hits.truncate(36);

            let marks: Vec<UiElementMark> = raw_hits
                .into_iter()
                .enumerate()
                .map(|(idx, (_, _, _, mut el))| {
                    el.id = idx + 1;
                    el
                })
                .collect();

            crate::diag::log_line(
                "UIA",
                &format!(
                    "app='{}' browser={} doc={} scanned={} marks={} in {}ms",
                    proc_name,
                    is_browser,
                    inside_document,
                    visited,
                    marks.len(),
                    started.elapsed().as_millis()
                ),
            );
            marks
        })();

        if must_uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(not(target_os = "windows"))]
pub fn collect_window_ui_elements(
    _rx: i32,
    _ry: i32,
    _rw: i32,
    _rh: i32,
    _app_hint: Option<&str>,
    _selected_window: Option<usize>,
    _bound_controls: bool,
) -> Vec<UiElementMark> {
    Vec::new()
}

/// Finds and clicks/opens a matching email row inside an open New Outlook (`olk.exe`) window
/// via Windows UI Automation (`ListItem` / `DataItem` / `TreeItem` matching subject/sender tokens).
#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
pub fn open_matching_email_in_outlook_window(
    title_hint: &str,
    detail_hint: &str,
) -> Option<String> {
    use std::time::{Duration, Instant};
    use windows::core::VARIANT;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Accessibility::*;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEINPUT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, IsIconic, IsWindowVisible, SetCursorPos, SetForegroundWindow, ShowWindow,
        SW_RESTORE,
    };

    // Build normalized search tokens (>= 3 chars) from subject/sender/detail
    let combined = format!("{} {}", title_hint, detail_hint)
        .replace("OUTLOOK NEW ·", "")
        .replace("OUTLOOK CLASSIC ·", "")
        .replace("OUTLOOK ·", "")
        .replace('…', " ")
        .replace("...", " ");
    let tokens: Vec<String> = combined
        .to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 3 && !matches!(*w, "outlook" | "mail" | "new" | "from" | "the" | "and" | "for" | "you" | "with"))
        .map(|s| s.to_string())
        .take(10)
        .collect();
    if tokens.is_empty() {
        return None;
    }

    // Locate the visible main olk.exe window
    let mut found_hwnd = HWND::default();
    unsafe extern "system" fn find_olk(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let pname = process_name_for_hwnd(hwnd).to_ascii_lowercase();
        if pname == "olk.exe" {
            let slot = &mut *(lparam.0 as *mut HWND);
            *slot = hwnd;
            return BOOL(0);
        }
        BOOL(1)
    }
    unsafe {
        let _ = EnumWindows(Some(find_olk), LPARAM(&mut found_hwnd as *mut HWND as isize));
    }
    if found_hwnd.0.is_null() {
        return None;
    }

    let started = Instant::now();
    let deadline = Duration::from_millis(650);

    unsafe {
        if IsIconic(found_hwnd).as_bool() {
            let _ = ShowWindow(found_hwnd, SW_RESTORE);
        }
        let _ = SetForegroundWindow(found_hwnd);
        std::thread::sleep(Duration::from_millis(90));

        let co_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let must_uninit = co_hr.is_ok();

        let matched = (|| -> Option<String> {
            let uia: IUIAutomation =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
            let root_el = uia.ElementFromHandle(found_hwnd).ok()?;

            let c_list = uia
                .CreatePropertyCondition(
                    UIA_ControlTypePropertyId,
                    &VARIANT::from(UIA_ListItemControlTypeId.0),
                )
                .ok()?;
            let c_data = uia
                .CreatePropertyCondition(
                    UIA_ControlTypePropertyId,
                    &VARIANT::from(UIA_DataItemControlTypeId.0),
                )
                .ok()?;
            let cond = uia.CreateOrCondition(&c_list, &c_data).ok()?;
            let rows = root_el.FindAll(TreeScope_Descendants, &cond).ok()?;
            let count = rows.Length().unwrap_or(0).min(80);

            let mut best: Option<(usize, String, i32, i32, IUIAutomationElement)> = None;
            for i in 0..count {
                if started.elapsed() >= deadline {
                    break;
                }
                let Ok(row) = rows.GetElement(i) else {
                    continue;
                };
                if row.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(false) {
                    continue;
                }
                let Ok(name_b) = row.CurrentName() else {
                    continue;
                };
                let name = name_b.to_string();
                let low = name.to_ascii_lowercase();
                if low.len() < 4 {
                    continue;
                }
                let score: usize = tokens.iter().filter(|t| low.contains(t.as_str())).count();
                if score == 0 {
                    continue;
                }
                let Ok(r) = row.CurrentBoundingRectangle() else {
                    continue;
                };
                let w = r.right - r.left;
                let h = r.bottom - r.top;
                if w < 80 || h < 18 {
                    continue;
                }
                let cx = r.left + w / 2;
                let cy = r.top + h / 2;
                if best.as_ref().map(|b| score > b.0).unwrap_or(true) {
                    best = Some((score, name, cx, cy, row));
                }
            }

            let (best_score, best_name, cx, cy, best_el) = best?;
            // Require at least 2 token matches (or 1 if only 1 token existed)
            if best_score < 2 && tokens.len() >= 2 {
                return None;
            }

            // Try SelectionItem/Invoke first, then double-click the email row so it opens cleanly!
            let _ = best_el.SetFocus();
            let _ = SetCursorPos(cx, cy);
            std::thread::sleep(Duration::from_millis(25));
            let click = || {
                let down = [INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dwFlags: MOUSEEVENTF_LEFTDOWN,
                            ..Default::default()
                        },
                    },
                }];
                let up = [INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dwFlags: MOUSEEVENTF_LEFTUP,
                            ..Default::default()
                        },
                    },
                }];
                SendInput(&down, std::mem::size_of::<INPUT>() as i32);
                std::thread::sleep(Duration::from_millis(18));
                SendInput(&up, std::mem::size_of::<INPUT>() as i32);
            };
            click();
            std::thread::sleep(Duration::from_millis(55));
            click();

            crate::diag::log_line(
                "OUTLOOK",
                &format!(
                    "New Outlook UIA opened row (score={}/{}) '{}' in {}ms",
                    best_score,
                    tokens.len(),
                    best_name.chars().take(60).collect::<String>(),
                    started.elapsed().as_millis()
                ),
            );
            Some(best_name.chars().take(64).collect())
        })();

        if must_uninit {
            CoUninitialize();
        }
        matched
    }
}

#[cfg(not(target_os = "windows"))]
pub fn open_matching_email_in_outlook_window(
    _title_hint: &str,
    _detail_hint: &str,
) -> Option<String> {
    None
}

/// Expands a natural app/portal hint (e.g. "halo", "it glue", "n-able", "gmail", "outlook")
/// into clean lowercase matching tokens for both top-level window titles and browser tabs.
pub fn expand_target_aliases(hint: &str) -> Vec<String> {
    let raw = hint.trim().to_ascii_lowercase();
    if raw.len() < 2 {
        return Vec::new();
    }
    let aliases: &[(&str, &[&str])] = &[
        (
            "halo",
            &[
                "halopsa",
                "halo",
                "cordon",
                "tickets >",
                "my open",
                "followed tickets",
            ],
        ),
        (
            "halopsa",
            &["halopsa", "halo", "cordon", "tickets >", "my open"],
        ),
        ("cordon", &["cordon", "halopsa", "halo", "tickets >"]),
        ("tickets", &["cordon", "halopsa", "halo", "tickets >", "ticket"]),
        ("ticket", &["cordon", "halopsa", "halo", "tickets >", "ticket"]),
        ("it glue", &["itglue", "it glue"]),
        ("itglue", &["itglue", "it glue"]),
        ("it clue", &["itglue", "it glue"]),
        ("n-able", &["n-able", "nable", "n-sight", "n-central", "rmm"]),
        ("nable", &["n-able", "nable", "n-sight", "n-central", "rmm"]),
        ("enable rmm", &["n-able", "nable", "n-sight", "n-central", "rmm"]),
        ("rmm", &["n-able", "nable", "n-sight", "n-central", "ninjaone", "datto", "rmm"]),
        ("outlook", &["outlook", "olk.exe", "outlook.exe", "inbox -"]),
        ("mail", &["outlook", "olk.exe", "gmail", "mail"]),
        ("email", &["outlook", "olk.exe", "gmail", "mail"]),
        ("gmail", &["gmail", "mail.google"]),
        ("google calendar", &["google calendar", "calendar.google"]),
        ("calendar", &["google calendar", "calendar"]),
        ("google drive", &["google drive", "drive.google"]),
        ("google docs", &["google docs", "docs.google"]),
        ("google sheets", &["google sheets", "sheets.google"]),
        ("teams", &["microsoft teams", "ms-teams", "teams"]),
        ("browser", &["chrome", "msedge", "edge", "brave", "firefox", "arc"]),
        ("brave", &["brave"]),
        ("chrome", &["chrome"]),
        ("edge", &["msedge", "edge"]),
        ("rdp", &["mstsc", "remote desktop"]),
        ("remote desktop", &["mstsc", "remote desktop"]),
        ("vscode", &["code.exe", "visual studio code"]),
        ("vs code", &["code.exe", "visual studio code"]),
        ("intune", &["intune", "endpoint", "microsoft intune"]),
        ("m365", &["microsoft 365", "admin center", "m365"]),
        ("terminal", &["windowsterminal", "powershell", "cmd.exe", "wt.exe"]),
        ("files", &["explorer.exe", "file explorer"]),
        ("explorer", &["explorer.exe", "file explorer"]),
    ];

    // Whole-word/phrase check prevents substring collisions (e.g. "gmail" MUST NEVER match "mail" -> "outlook"!)
    let contains_whole_phrase = |haystack: &str, needle: &str| -> bool {
        if haystack == needle {
            return true;
        }
        let hb = haystack.as_bytes();
        let nb = needle.as_bytes();
        if nb.is_empty() || nb.len() > hb.len() {
            return false;
        }
        let mut start = 0usize;
        while let Some(rel) = haystack[start..].find(needle) {
            let idx = start + rel;
            let end = idx + nb.len();
            let left_ok = idx == 0 || !hb[idx - 1].is_ascii_alphanumeric();
            let right_ok = end == hb.len() || !hb[end].is_ascii_alphanumeric();
            if left_ok && right_ok {
                return true;
            }
            start = idx + 1;
        }
        false
    };

    let mut out = vec![raw.clone()];
    for (k, vals) in aliases {
        if contains_whole_phrase(&raw, k) {
            for v in *vals {
                let s = (*v).to_string();
                if !out.contains(&s) {
                    out.push(s);
                }
            }
        }
    }
    out
}

#[cfg(target_os = "windows")]
fn read_hwnd_title(hwnd: windows::Win32::Foundation::HWND) -> String {
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowTextLengthW, GetWindowTextW};
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut buf);
        String::from_utf16_lossy(&buf[..copied as usize]).trim().to_string()
    }
}

/// Reliably restores (if minimized) and brings a Windows HWND to the foreground across monitors,
/// bypassing Windows foreground-lock restrictions via `AttachThreadInput` + Z-order nudge fallback.
#[cfg(target_os = "windows")]
pub fn bring_hwnd_to_front(hwnd: windows::Win32::Foundation::HWND) -> bool {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, IsIconic,
        SetForegroundWindow, SetWindowPos, ShowWindow, HWND_NOTOPMOST, HWND_TOPMOST,
        SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_RESTORE, SW_SHOW,
    };
    if hwnd.0.is_null() {
        return false;
    }
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        let fg = GetForegroundWindow();
        if fg == hwnd {
            return true;
        }
        let cur_tid = GetCurrentThreadId();
        let fg_tid = if !fg.0.is_null() {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let target_tid = GetWindowThreadProcessId(hwnd, None);

        let attached_fg =
            fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
        let attached_target = target_tid != 0
            && target_tid != cur_tid
            && target_tid != fg_tid
            && AttachThreadInput(cur_tid, target_tid, true).as_bool();

        let _ = BringWindowToTop(hwnd);
        let mut ok = SetForegroundWindow(hwnd).as_bool();

        // Multi-monitor / RDP foreground-lock fallback: momentary topmost Z-order lift
        if !ok && GetForegroundWindow() != hwnd {
            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW;
            let _ = SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
            let _ = SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
            let _ = BringWindowToTop(hwnd);
            ok = SetForegroundWindow(hwnd).as_bool();
        }

        if attached_target {
            let _ = AttachThreadInput(cur_tid, target_tid, false);
        }
        if attached_fg {
            let _ = AttachThreadInput(cur_tid, fg_tid, false);
        }
        ok || GetForegroundWindow() == hwnd
    }
}

/// Smart Window & Browser Tab Switcher:
/// 1. Scans ALL top-level windows (even minimized or buried behind other windows!) for a process/title match
///    and brings it cleanly to the foreground.
/// 2. If not matched as a top-level window, walks ONLY the browser chrome UIA tree (explicitly skipping
///    `UIA_DocumentControlTypeId` web page DOMs!) across EVERY open browser window (Chrome, Edge, Brave,
///    Firefox, Opera, Vivaldi, Arc) in ~15-40ms per browser, brings that browser to front, and activates the
///    exact matching background tab via `SelectionItemPattern` -> `InvokePattern` -> `LegacyIAccessible` -> click!
/// Strictly skips private/incognito/password-manager windows.
#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
pub fn focus_window_or_browser_tab(target_hint: &str) -> Option<String> {
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Accessibility::*;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEINPUT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowTextW, IsWindowVisible, SetCursorPos,
    };

    let needles = expand_target_aliases(target_hint);
    if needles.is_empty() {
        return None;
    }

    let started = Instant::now();

    struct WinItem {
        hwnd: HWND,
        app: String,
        title: String,
    }
    struct Collect {
        windows: Vec<WinItem>,
    }

    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return BOOL(1);
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut buf);
        let title = String::from_utf16_lossy(&buf[..copied as usize]).trim().to_string();
        if title.is_empty() {
            return BOOL(1);
        }
        let app = process_name_for_hwnd(hwnd);
        let app_low = app.to_ascii_lowercase();
        let title_low = title.to_ascii_lowercase();
        if app_low == "rom.exe"
            || title_low.starts_with("rom —")
            || title_low == "rom"
            || title_low == "program manager"
            || title_low == "windows input experience"
            || crate::policy::is_private_window(&app, &title)
        {
            return BOOL(1);
        }
        let st = &mut *(lparam.0 as *mut Collect);
        st.windows.push(WinItem { hwnd, app, title });
        BOOL(1)
    }

    let mut col = Collect { windows: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(cb), LPARAM(&mut col as *mut Collect as isize));
    }

    // PASS 1: Direct top-level window match (process name or window title, even if buried or minimized!)
    let mut best_win: Option<(&WinItem, i32)> = None;
    for w in &col.windows {
        let app_low = w.app.to_ascii_lowercase();
        let app_stem = app_low.strip_suffix(".exe").unwrap_or(&app_low);
        let title_low = w.title.to_ascii_lowercase();
        let mut score = 0;
        for n in &needles {
            if app_stem == n || app_low == *n {
                score = score.max(100);
            } else if app_low.contains(n.as_str()) {
                score = score.max(85);
            } else if title_low.contains(n.as_str()) {
                score = score.max(75);
            }
        }
        if score > 0 && best_win.map(|(_, bs)| score > bs).unwrap_or(true) {
            best_win = Some((w, score));
        }
    }

    if let Some((w, _)) = best_win {
        let fg_ok = bring_hwnd_to_front(w.hwnd);
        std::thread::sleep(Duration::from_millis(150));
        crate::diag::log_line(
            "WINDOW_SWITCH",
            &format!(
                "hit target='{}' -> '{} — {}' fg_ok={} in {}ms",
                target_hint,
                w.app,
                w.title.chars().take(55).collect::<String>(),
                fg_ok,
                started.elapsed().as_millis()
            ),
        );
        return Some(format!("{} — {}", w.app, w.title));
    }

    // PASS 2: Fast browser-chrome-only BFS for background tabs across EVERY open browser window!
    // Explicitly SKIPS `UIA_DocumentControlTypeId` so webpage DOMs never slow down or block tab discovery.
    let browsers: Vec<&WinItem> = col
        .windows
        .iter()
        .filter(|w| is_browser_process(&w.app))
        .take(10)
        .collect();
    if browsers.is_empty() {
        crate::diag::log_line(
            "WINDOW_SWITCH",
            &format!(
                "miss target='{}' needles={:?} wins={} browsers=0 in {}ms",
                target_hint,
                needles,
                col.windows.len(),
                started.elapsed().as_millis()
            ),
        );
        return None;
    }

    let deadline = Duration::from_millis(750);
    let mut tabs_seen_preview: Vec<String> = Vec::new();
    unsafe {
        let co_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let must_uninit = co_hr.is_ok();

        let tab_res = (|| -> Option<String> {
            let uia: IUIAutomation =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
            let walker = uia.ControlViewWalker().ok()?;

            for b in &browsers {
                if started.elapsed() >= deadline {
                    break;
                }
                let Ok(root) = uia.ElementFromHandle(b.hwnd) else {
                    continue;
                };

                // Bounded shallow BFS through browser chrome only (skips Document/Menu subtrees!)
                // Depth 16 safely covers Chrome, Edge, Brave (including Vertical Tabs & Tab Groups), and Firefox.
                let mut queue: std::collections::VecDeque<(IUIAutomationElement, u8, bool)> =
                    std::collections::VecDeque::new();
                queue.push_back((root, 0, false));
                let mut visited = 0usize;

                while let Some((node, depth, inside_tab_strip)) = queue.pop_front() {
                    if started.elapsed() >= deadline || visited >= 700 {
                        break;
                    }
                    visited += 1;

                    let ctype = node.CurrentControlType().unwrap_or(UIA_CONTROLTYPE_ID(0));
                    // Never descend into webpage HTML Document trees — tabs are ALWAYS in browser chrome!
                    if ctype == UIA_DocumentControlTypeId
                        || ctype == UIA_MenuBarControlTypeId
                        || ctype == UIA_MenuControlTypeId
                    {
                        continue;
                    }

                    let is_tab_strip = inside_tab_strip || ctype == UIA_TabControlTypeId;
                    let is_tab_candidate = ctype == UIA_TabItemControlTypeId
                        || (inside_tab_strip
                            && matches!(ctype, UIA_ButtonControlTypeId | UIA_TreeItemControlTypeId));

                    if is_tab_candidate {
                        let name = node
                            .CurrentName()
                            .map(|s| s.to_string().trim().to_string())
                            .unwrap_or_default();
                        let help = node
                            .CurrentHelpText()
                            .map(|s| s.to_string().trim().to_string())
                            .unwrap_or_default();
                        let combined = if help.is_empty() {
                            name.clone()
                        } else {
                            format!("{} {}", name, help)
                        };
                        if !name.is_empty() && !crate::policy::is_private_window(&b.app, &combined) {
                            if tabs_seen_preview.len() < 12 {
                                tabs_seen_preview.push(name.chars().take(28).collect());
                            }
                            let low_comb = combined.to_ascii_lowercase();
                            if needles.iter().any(|n| low_comb.contains(n.as_str())) {
                                let before_title = read_hwnd_title(b.hwnd);
                                let fg_ok = bring_hwnd_to_front(b.hwnd);
                                std::thread::sleep(Duration::from_millis(85));

                                let mut method = "none";
                                let mut title_changed = false;

                                if let Ok(sel) =
                                    node.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                                        UIA_SelectionItemPatternId,
                                    )
                                {
                                    if sel.Select().is_ok() {
                                        method = "Select";
                                        std::thread::sleep(Duration::from_millis(90));
                                        title_changed = read_hwnd_title(b.hwnd) != before_title;
                                    }
                                }
                                if !title_changed {
                                    if let Ok(inv) = node
                                        .GetCurrentPatternAs::<IUIAutomationInvokePattern>(
                                            UIA_InvokePatternId,
                                        )
                                    {
                                        if inv.Invoke().is_ok() {
                                            method = "Invoke";
                                            std::thread::sleep(Duration::from_millis(90));
                                            title_changed = read_hwnd_title(b.hwnd) != before_title;
                                        }
                                    }
                                }
                                if !title_changed {
                                    if let Ok(leg) = node
                                        .GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(
                                            UIA_LegacyIAccessiblePatternId,
                                        )
                                    {
                                        if leg.DoDefaultAction().is_ok() {
                                            method = "Legacy";
                                            std::thread::sleep(Duration::from_millis(90));
                                            title_changed = read_hwnd_title(b.hwnd) != before_title;
                                        }
                                    }
                                }
                                if !title_changed {
                                    if let Ok(r) = node.CurrentBoundingRectangle() {
                                        let w = r.right - r.left;
                                        let h = r.bottom - r.top;
                                        if w >= 12 && h >= 12 {
                                            let cx = r.left + w / 2;
                                            let cy = r.top + h / 2;
                                            let _ = SetCursorPos(cx, cy);
                                            std::thread::sleep(Duration::from_millis(25));
                                            let down = [INPUT {
                                                r#type: INPUT_MOUSE,
                                                Anonymous: INPUT_0 {
                                                    mi: MOUSEINPUT {
                                                        dwFlags: MOUSEEVENTF_LEFTDOWN,
                                                        ..Default::default()
                                                    },
                                                },
                                            }];
                                            let up = [INPUT {
                                                r#type: INPUT_MOUSE,
                                                Anonymous: INPUT_0 {
                                                    mi: MOUSEINPUT {
                                                        dwFlags: MOUSEEVENTF_LEFTUP,
                                                        ..Default::default()
                                                    },
                                                },
                                            }];
                                            SendInput(&down, std::mem::size_of::<INPUT>() as i32);
                                            std::thread::sleep(Duration::from_millis(20));
                                            SendInput(&up, std::mem::size_of::<INPUT>() as i32);
                                            method = "Click";
                                            std::thread::sleep(Duration::from_millis(120));
                                            title_changed = read_hwnd_title(b.hwnd) != before_title;
                                        }
                                    }
                                }

                                std::thread::sleep(Duration::from_millis(150));
                                crate::diag::log_line(
                                    "TAB_SWITCH",
                                    &format!(
                                        "hit target='{}' browser='{}' tab='{}' method={} fg_ok={} title_changed={} in {}ms",
                                        target_hint,
                                        b.app,
                                        name.chars().take(55).collect::<String>(),
                                        method,
                                        fg_ok,
                                        title_changed,
                                        started.elapsed().as_millis()
                                    ),
                                );
                                return Some(format!("{} — {}", b.app, name));
                            }
                        }
                    }

                    if depth < 16 {
                        if let Ok(mut child) = walker.GetFirstChildElement(&node) {
                            let mut siblings = 0usize;
                            loop {
                                if started.elapsed() >= deadline || siblings >= 64 {
                                    break;
                                }
                                siblings += 1;
                                queue.push_back((child.clone(), depth + 1, is_tab_strip));
                                match walker.GetNextSiblingElement(&child) {
                                    Ok(next) => child = next,
                                    Err(_) => break,
                                }
                            }
                        }
                    }
                }
            }
            None
        })();

        if must_uninit {
            CoUninitialize();
        }
        if tab_res.is_none() {
            let win_preview: Vec<String> = col
                .windows
                .iter()
                .take(8)
                .map(|w| format!("{}:{}", w.app, w.title.chars().take(24).collect::<String>()))
                .collect();
            crate::diag::log_line(
                "WINDOW_SWITCH",
                &format!(
                    "miss target='{}' wins={} browsers={} sample_wins=[{}] tabs_seen=[{}] in {}ms",
                    target_hint,
                    col.windows.len(),
                    browsers.len(),
                    win_preview.join(" | "),
                    tabs_seen_preview.join(" | "),
                    started.elapsed().as_millis()
                ),
            );
        }
        tab_res
    }
}

#[cfg(not(target_os = "windows"))]
pub fn focus_window_or_browser_tab(_target_hint: &str) -> Option<String> {
    None
}

/// Crisp 3x5 bitmap glyphs for digits 0-9 (zero font crate dependencies!).
fn digit_bitmap(d: u8) -> [u8; 5] {
    match d {
        0 => [0b111, 0b101, 0b101, 0b101, 0b111],
        1 => [0b010, 0b110, 0b010, 0b010, 0b111],
        2 => [0b111, 0b001, 0b111, 0b100, 0b111],
        3 => [0b111, 0b001, 0b111, 0b001, 0b111],
        4 => [0b101, 0b101, 0b111, 0b001, 0b001],
        5 => [0b111, 0b100, 0b111, 0b001, 0b111],
        6 => [0b111, 0b100, 0b111, 0b101, 0b111],
        7 => [0b111, 0b001, 0b010, 0b010, 0b010],
        8 => [0b111, 0b101, 0b111, 0b101, 0b111],
        9 => [0b111, 0b101, 0b111, 0b001, 0b111],
        _ => [0; 5],
    }
}

/// Draws crisp bounding outlines on text inputs + numbered Set-of-Mark `[1]`, `[2]`... badges
/// directly onto the captured window `RgbaImage` so multimodal vision models read exact element IDs.
pub fn annotate_set_of_mark_rgba(
    img: &mut image::RgbaImage,
    marks: &[UiElementMark],
    rx: i32,
    ry: i32,
) {
    let (img_w, img_h) = img.dimensions();
    let iw = img_w as i32;
    let ih = img_h as i32;
    let scale: i32 = 2; // 2x pixel scale -> crisp 6x10 digits readable even after 960px resize

    let set_px = |buf: &mut image::RgbaImage, x: i32, y: i32, rgba: [u8; 4]| {
        if x >= 0 && y >= 0 && x < iw && y < ih {
            buf.put_pixel(x as u32, y as u32, image::Rgba(rgba));
        }
    };

    for m in marks {
        let digits: Vec<u8> = m
            .id
            .to_string()
            .bytes()
            .filter_map(|b| b.checked_sub(b'0'))
            .collect();
        if digits.is_empty() {
            continue;
        }

        let is_input = m.role == "Edit" || m.role == "ComboBox";
        let border_col = if is_input {
            [240, 198, 116, 255] // Warm amber highlight on text/search inputs
        } else {
            [134, 181, 165, 255] // Sage highlight on buttons/links
        };

        let el_left = (m.abs_x - m.width / 2) - rx;
        let el_top = (m.abs_y - m.height / 2) - ry;
        let el_right = el_left + m.width;
        let el_bottom = el_top + m.height;

        // Draw crisp 2px outline around Edit/ComboBox inputs so Vision clearly sees search boxes
        if is_input && m.width >= 40 && m.height >= 16 {
            let x0 = el_left.clamp(0, iw - 1);
            let x1 = el_right.clamp(0, iw - 1);
            let y0 = el_top.clamp(0, ih - 1);
            let y1 = el_bottom.clamp(0, ih - 1);
            for x in x0..=x1 {
                set_px(img, x, y0, border_col);
                set_px(img, x, y0 + 1, border_col);
                set_px(img, x, y1, border_col);
                set_px(img, x, y1 - 1, border_col);
            }
            for y in y0..=y1 {
                set_px(img, x0, y, border_col);
                set_px(img, x0 + 1, y, border_col);
                set_px(img, x1, y, border_col);
                set_px(img, x1 - 1, y, border_col);
            }
        }

        let text_w = (digits.len() as i32) * (3 * scale) + ((digits.len() as i32 - 1) * scale);
        let pad_x = 4;
        let pad_y = 3;
        let box_w = text_w + pad_x * 2;
        let box_h = 5 * scale + pad_y * 2;

        // Place badge at top-left of element bounding box (clamped inside image)
        let bx = el_left.clamp(2, (iw - box_w - 2).max(2));
        let by = el_top.clamp(2, (ih - box_h - 2).max(2));

        // Dark pill background + 1px crisp border
        for dy in 0..box_h {
            for dx in 0..box_w {
                let is_border = dx == 0 || dy == 0 || dx == box_w - 1 || dy == box_h - 1;
                let col = if is_border {
                    border_col
                } else {
                    [18, 22, 26, 245]
                };
                set_px(img, bx + dx, by + dy, col);
            }
        }

        // Draw crisp white digits
        let mut cursor_x = bx + pad_x;
        let cursor_y = by + pad_y;
        for d in digits {
            let rows = digit_bitmap(d);
            for (r_idx, row_bits) in rows.iter().enumerate() {
                for c_idx in 0..3 {
                    if (row_bits >> (2 - c_idx)) & 1 == 1 {
                        for sy in 0..scale {
                            for sx in 0..scale {
                                set_px(
                                    img,
                                    cursor_x + (c_idx as i32) * scale + sx,
                                    cursor_y + (r_idx as i32) * scale + sy,
                                    [255, 252, 245, 255],
                                );
                            }
                        }
                    }
                }
            }
            cursor_x += 3 * scale + scale;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifies_browser_processes_and_filters_chrome_controls() {
        assert!(is_browser_process("chrome.exe"));
        assert!(is_browser_process("msedge.exe"));
        assert!(is_browser_process("Brave.exe"));
        assert!(!is_browser_process("OUTLOOK.EXE"));
        assert!(!is_browser_process("Code.exe"));

        // Outside Document: browser chrome & favorites must be excluded
        assert!(is_browser_chrome_control("Button", "All Bookmarks", false));
        assert!(is_browser_chrome_control("Button", "Add this tab to favorites", false));
        assert!(is_browser_chrome_control("Edit", "Address and search bar", false));
        assert!(is_browser_chrome_control("Tab", "Amazon.com", false));
        assert!(is_browser_chrome_control("Button", "Reload", false));

        // Inside Document: real webpage search boxes & buttons are always kept
        assert!(!is_browser_chrome_control("Edit", "Search Amazon", true));
        assert!(!is_browser_chrome_control("Button", "Go", true));
        assert!(!is_browser_chrome_control("Link", "Apple Mac Mini M4", true));
    }

    #[test]
    fn prioritizes_search_inputs_first() {
        assert_eq!(score_element_priority("Edit", "Search Amazon", 420, 0.05), 0);
        assert_eq!(score_element_priority("Edit", "", 300, 0.12), 0);
        assert_eq!(score_element_priority("Edit", "ZIP Code", 110, 0.72), 1);
        assert_eq!(score_element_priority("Button", "Go", 44, 0.05), 2);
        assert_eq!(score_element_priority("Link", "Mac Mini", 180, 0.40), 3);
    }

    #[test]
    fn expands_portal_and_app_target_aliases() {
        let halo = expand_target_aliases("halo");
        assert!(halo.contains(&"halopsa".to_string()));
        assert!(halo.contains(&"cordon".to_string()));
        assert!(halo.contains(&"tickets >".to_string()));
        let nable = expand_target_aliases("enable rmm");
        assert!(nable.contains(&"n-able".to_string()));
        let gmail = expand_target_aliases("gmail");
        assert!(gmail.contains(&"mail.google".to_string()));
        assert!(!gmail.contains(&"outlook".to_string()), "gmail must never alias to outlook");
        assert!(!gmail.contains(&"olk.exe".to_string()), "gmail must never alias to olk.exe");
        let outlook = expand_target_aliases("outlook");
        assert!(outlook.contains(&"olk.exe".to_string()));
    }

    #[test]
    fn draws_set_of_mark_badges_without_panicking_at_edges() {
        let mut img = image::RgbaImage::from_pixel(320, 200, image::Rgba([255, 255, 255, 255]));
        let marks = vec![
            UiElementMark {
                id: 1,
                role: "Edit".to_string(),
                name: "Search".to_string(),
                abs_x: 120,
                abs_y: 30,
                width: 180,
                height: 28,
                norm_x: 0.375,
                norm_y: 0.15,
                focused: false,
            },
            UiElementMark {
                id: 14,
                role: "Button".to_string(),
                name: "Go".to_string(),
                abs_x: 315,
                abs_y: 195,
                width: 40,
                height: 24,
                norm_x: 0.98,
                norm_y: 0.97,
                focused: false,
            },
        ];
        annotate_set_of_mark_rgba(&mut img, &marks, 0, 0);
        // Verify top-left of badge #1 painted dark pill / amber border instead of white background
        let px = img.get_pixel(30, 16);
        assert_ne!(px.0, [255, 255, 255, 255]);
        // Verify bottom-right amber input outline was drawn on Edit box #1
        let outline_px = img.get_pixel(209, 43);
        assert_eq!(outline_px.0, [240, 198, 116, 255]);
    }
}
