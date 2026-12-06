//! Hybrid Windows UI Automation (`IUIAutomation`) + Set-of-Mark (`[1..N]`) Grounding.
//!
//! Inspired by Microsoft UFO 2 & OmniParser V2:
//! - Queries visible, enabled interactive controls (`Edit`, `Button`, `Hyperlink`, `TabItem`,
//!   `MenuItem`, `ComboBox`, `CheckBox`) inside the target window via native Windows COM UIA
//!   under a strict latency budget (~25-120ms, max 36 controls, Edit/Search boxes prioritized).
//! - Stamps crisp numbered `[1]`..`[36]` Set-of-Mark pills directly onto the screenshot RGBA
//!   buffer so Vision AI picks exact element IDs (`elementId: 1`) instead of guessing pixels.

use serde::Serialize;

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

#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
fn role_label_and_priority(ctrl_id: i32) -> Option<(&'static str, u8)> {
    use windows::Win32::UI::Accessibility::*;
    match UIA_CONTROLTYPE_ID(ctrl_id) {
        UIA_EditControlTypeId => Some(("Edit", 0)),
        UIA_ComboBoxControlTypeId => Some(("ComboBox", 1)),
        UIA_ButtonControlTypeId => Some(("Button", 2)),
        UIA_HyperlinkControlTypeId => Some(("Link", 3)),
        UIA_TabItemControlTypeId => Some(("Tab", 4)),
        UIA_MenuItemControlTypeId => Some(("MenuItem", 5)),
        UIA_CheckBoxControlTypeId => Some(("CheckBox", 6)),
        UIA_RadioButtonControlTypeId => Some(("Radio", 7)),
        _ => None,
    }
}

/// Extracts up to 36 visible, interactive Windows UIA elements inside `target_rect` `(rx, ry, rw, rh)`
/// from the window at `(rx + rw/2, ry + rh/2)` (or `hwnd_raw` if provided), under a hard 130ms budget.
#[cfg(target_os = "windows")]
pub fn collect_window_ui_elements(
    rx: i32,
    ry: i32,
    rw: i32,
    rh: i32,
) -> Vec<UiElementMark> {
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{HWND, POINT};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Accessibility::*;
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};

    if rw < 80 || rh < 60 {
        return Vec::new();
    }

    let started = Instant::now();
    let deadline = Duration::from_millis(135);

    unsafe {
        let co_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let must_uninit = co_hr.is_ok();

        let result = (|| -> Vec<UiElementMark> {
            let probe_pts = [
                POINT { x: rx + rw / 2, y: ry + rh / 2 },
                POINT { x: rx + rw / 2, y: ry + (rh / 5).max(32) },
                POINT { x: rx + (rw / 4).max(40), y: ry + rh / 2 },
            ];
            let mut root_hwnd = HWND::default();
            for pt in probe_pts {
                let raw = WindowFromPoint(pt);
                if !raw.0.is_null() {
                    let anc = GetAncestor(raw, GA_ROOT);
                    root_hwnd = if anc.0.is_null() { raw } else { anc };
                    break;
                }
            }
            if root_hwnd.0.is_null() {
                return Vec::new();
            }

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

            // Iterative BFS traversal (shallow-first!) finds search bars, headers, and visible buttons
            // in ~25-80ms without ever getting trapped in deep DOM subtrees on giant pages like Amazon!
            let mut queue: std::collections::VecDeque<(IUIAutomationElement, u8)> =
                std::collections::VecDeque::new();
            queue.push_back((root_el, 0));

            let mut raw_hits: Vec<(u8, i32, i32, UiElementMark)> = Vec::new();
            let mut visited: usize = 0;

            while let Some((node, depth)) = queue.pop_front() {
                if started.elapsed() >= deadline || visited >= 420 || raw_hits.len() >= 72 {
                    break;
                }
                visited += 1;

                if depth > 0 {
                    let is_offscreen = node
                        .CurrentIsOffscreen()
                        .map(|b| b.as_bool())
                        .unwrap_or(false);
                    let is_enabled = node
                        .CurrentIsEnabled()
                        .map(|b| b.as_bool())
                        .unwrap_or(true);
                    if is_offscreen || !is_enabled {
                        continue;
                    }

                    if let Ok(ctrl) = node.CurrentControlType() {
                        if let Some((role, prio)) = role_label_and_priority(ctrl.0) {
                            if let Ok(rect) = node.CurrentBoundingRectangle() {
                                let w = rect.right - rect.left;
                                let h = rect.bottom - rect.top;
                                let cx = rect.left + w / 2;
                                let cy = rect.top + h / 2;
                                let inside = cx >= rx
                                    && cx <= rx + rw
                                    && cy >= ry
                                    && cy <= ry + rh
                                    && w >= 14
                                    && h >= 12
                                    && w <= rw
                                    && h <= rh;
                                if inside {
                                    let name = node
                                        .CurrentName()
                                        .map(|b| b.to_string().trim().to_string())
                                        .unwrap_or_default();
                                    let focused = node
                                        .CurrentHasKeyboardFocus()
                                        .map(|b| b.as_bool())
                                        .unwrap_or(false);

                                    // Keep all Edit/ComboBox controls (even unnamed search inputs!)
                                    // and all named buttons/links/tabs
                                    if prio <= 1 || !name.is_empty() {
                                        let dup = raw_hits.iter().any(|(_, _, _, existing)| {
                                            (existing.abs_x - cx).abs() < 12
                                                && (existing.abs_y - cy).abs() < 12
                                        });
                                        if !dup {
                                            let norm_x = ((cx - rx) as f64 / rw as f64).clamp(0.01, 0.99);
                                            let norm_y = ((cy - ry) as f64 / rh as f64).clamp(0.01, 0.99);
                                            let short_name: String = name.chars().take(48).collect();
                                            raw_hits.push((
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
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Expand children up to depth 11 (covers Chromium toolbars + top search/forms cleanly)
                if depth < 11 {
                    if let Ok(mut child) = walker.GetFirstChildElement(&node) {
                        let mut siblings = 0usize;
                        loop {
                            if started.elapsed() >= deadline || siblings >= 40 {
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

            // Prioritize inputs/search boxes first, then top-to-bottom reading order
            raw_hits.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)).then_with(|| a.2.cmp(&b.2)));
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
                    "scanned {} nodes -> {} marks in {}ms",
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
pub fn collect_window_ui_elements(_rx: i32, _ry: i32, _rw: i32, _rh: i32) -> Vec<UiElementMark> {
    Vec::new()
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

/// Draws clean numbered Set-of-Mark `[1]`, `[2]`... badges directly onto the captured window `RgbaImage`
/// so multimodal vision models can read exact element IDs with zero coordinate drift.
pub fn annotate_set_of_mark_rgba(
    img: &mut image::RgbaImage,
    marks: &[UiElementMark],
    rx: i32,
    ry: i32,
) {
    let (img_w, img_h) = img.dimensions();
    let iw = img_w as i32;
    let ih = img_h as i32;
    let scale: i32 = 2; // 2x pixel scale -> crisp 6x10 digits readable even after 800px resize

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
        let text_w = (digits.len() as i32) * (3 * scale) + ((digits.len() as i32 - 1) * scale);
        let pad_x = 4;
        let pad_y = 3;
        let box_w = text_w + pad_x * 2;
        let box_h = 5 * scale + pad_y * 2;

        // Place badge slightly inside top-left of element bounding box (clamped inside image)
        let el_left = (m.abs_x - m.width / 2) - rx;
        let el_top = (m.abs_y - m.height / 2) - ry;
        let bx = el_left.clamp(2, (iw - box_w - 2).max(2));
        let by = el_top.clamp(2, (ih - box_h - 2).max(2));

        let border_col = if m.role == "Edit" || m.role == "ComboBox" {
            [240, 198, 116, 255] // Warm amber highlight on text/search inputs
        } else {
            [134, 181, 165, 255] // Sage highlight on buttons/links
        };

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
    }
}
