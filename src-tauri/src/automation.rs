//! Safe Windows Desktop UI Automation (`click`, `type_text`, `press_key`, `scroll`).
//!
//! Triple-Lock Safety Architecture:
//! 1. `allow_actions` MUST be explicitly enabled by the user (OFF by default).
//! 2. Privacy Blackout & Tier-0 OS Window Protection: strictly refuses to click or type into
//!    password managers, Incognito/banking browsers, Registry Editor, UAC, or admin shells.
//! 3. Strict Key-Combo Allowlist: only safe daily productivity keys/shortcuts are permitted.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::diag;
use crate::policy;
use crate::state::AppState;
use crate::win32;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopActionRequest {
    pub kind: String, // "click" | "double_click" | "right_click" | "click_and_type" | "type_text" | "press_key" | "scroll"
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub text: Option<String>,
    pub key_combo: Option<String>,
    pub scroll_delta: Option<i32>,
    pub label: Option<String>,
    #[serde(default)]
    pub clear_first: Option<bool>,
    #[serde(default)]
    pub press_enter: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopActionResult {
    pub ok: bool,
    pub message: String,
}

const BLOCKED_TARGET_APPS: &[&str] = &[
    "rom.exe",
    "regedit",
    "mmc.exe",
    "taskmgr",
    "consent.exe",
    "cmd.exe",
    "conhost.exe",
    "openconsole.exe",
    "powershell",
    "pwsh",
    "windowsterminal",
    "wt.exe",
    "wsl.exe",
    "mintty.exe",
    "git-bash.exe",
    "alacritty.exe",
    "searchhost.exe",
    "diskpart",
    "gpedit",
    "secpol",
    "compmgmt",
    "services.msc",
    "1password",
    "bitwarden",
    "keepass",
    "dashlane",
    "lastpass",
    "protonpass",
];

const BLOCKED_TITLE_SUBSTRINGS: &[&str] = &[
    "registry editor",
    "task manager",
    "administrator:",
    "windows powershell",
    "command prompt",
    "user account control",
    "1password",
    "bitwarden",
    "keepass",
    "dashlane",
    "lastpass",
    "proton pass",
];

const SAFE_KEY_COMBOS: &[&str] = &[
    "enter",
    "shift+enter",
    "tab",
    "escape",
    "esc",
    "space",
    "backspace",
    "up",
    "down",
    "left",
    "right",
    "pageup",
    "pagedown",
    "home",
    "end",
    "ctrl+c",
    "ctrl+v",
    "ctrl+a",
    "ctrl+z",
    "ctrl+s",
    "ctrl+f",
    "ctrl+l",
    "ctrl+t",
    "ctrl+w",
    "alt+tab",
];

pub fn is_blocked_target_window(app_name: &str, window_title: &str) -> bool {
    let app_low = app_name.trim().to_ascii_lowercase();
    let title_low = window_title.trim().to_ascii_lowercase();

    // Never automate Rom's own UI windows (blocks self-clicking Settings toggles)
    if app_low == "rom.exe" || title_low.starts_with("rom —") {
        return true;
    }
    // Fail closed if elevated/PPL process prevented reading app_name while a title is present
    if app_low.is_empty() && !title_low.is_empty() {
        return true;
    }
    if policy::is_private_window(app_name, window_title) {
        return true;
    }
    if BLOCKED_TARGET_APPS.iter().any(|b| app_low.contains(b)) {
        return true;
    }
    if app_low == "explorer.exe" && title_low == "run" {
        return true;
    }
    BLOCKED_TITLE_SUBSTRINGS.iter().any(|b| title_low.contains(b))
}

pub fn is_safe_key_combo(combo: &str) -> bool {
    let norm = combo.trim().to_ascii_lowercase().replace(' ', "");
    SAFE_KEY_COMBOS.contains(&norm.as_str())
}

pub fn validate_action_policy(
    allow_actions: bool,
    req: &DesktopActionRequest,
    active_app: &str,
    active_title: &str,
) -> Result<(), String> {
    if !allow_actions {
        return Err(
            "Desktop actions are OFF by default. Enable 'Allow Click, Type & Scroll' in Settings → Brain & Safety first."
                .to_string(),
        );
    }

    if is_blocked_target_window(active_app, active_title) {
        return Err(format!(
            "Blocked by Rom safety policy: automated input is never allowed inside sensitive/system window '{}'.",
            active_title
        ));
    }

    match req.kind.as_str() {
        "click" | "double_click" | "right_click" => {
            match (req.x, req.y) {
                (Some(x), Some(y)) if x.is_finite() && y.is_finite() => {}
                _ => return Err("Click action requires finite x and y coordinates.".to_string()),
            }
        }
        "click_and_type" => {
            match (req.x, req.y) {
                (Some(x), Some(y)) if x.is_finite() && y.is_finite() => {}
                _ => return Err("click_and_type requires finite x and y coordinates.".to_string()),
            }
            let txt = req.text.as_deref().unwrap_or("").trim();
            if txt.is_empty() {
                return Err("Nothing to type.".to_string());
            }
            if txt.chars().count() > 500 {
                return Err("Text length capped at 500 characters per safe action.".to_string());
            }
            if policy::is_forbidden_system_command(txt) {
                return Err(
                    "Blocked by Tier-0 safety policy: refusing to type restricted system/registry commands."
                        .to_string(),
                );
            }
        }
        "type_text" => {
            let txt = req.text.as_deref().unwrap_or("").trim();
            if txt.is_empty() {
                return Err("Nothing to type.".to_string());
            }
            if txt.chars().count() > 500 {
                return Err("Text length capped at 500 characters per safe action.".to_string());
            }
            if policy::is_forbidden_system_command(txt) {
                return Err(
                    "Blocked by Tier-0 safety policy: refusing to type restricted system/registry commands."
                        .to_string(),
                );
            }
        }
        "press_key" => {
            let combo = req.key_combo.as_deref().unwrap_or("");
            if !is_safe_key_combo(combo) {
                return Err(format!(
                    "Blocked key combo '{}'. Only safe productivity keys/shortcuts are allowed.",
                    combo
                ));
            }
        }
        "scroll" => {}
        other => {
            return Err(format!("Unknown desktop action kind '{}'.", other));
        }
    }

    Ok(())
}

#[cfg(target_os = "windows")]
fn read_root_window_identity(hwnd: windows::Win32::Foundation::HWND) -> Option<(String, String)> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    };

    if hwnd.0.is_null() {
        return None;
    }
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        let title = if len > 0 {
            let mut buf = vec![0u16; (len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            String::from_utf16_lossy(&buf[..copied as usize]).trim().to_string()
        } else {
            String::new()
        };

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
        Some((app_name, title))
    }
}

#[cfg(target_os = "windows")]
fn live_target_window_at(
    app: &AppHandle,
    req: &DesktopActionRequest,
) -> (Option<windows::Win32::Foundation::HWND>, String, String) {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetForegroundWindow, WindowFromPoint, GA_ROOT,
    };

    let mut target_hwnd: Option<windows::Win32::Foundation::HWND> = None;

    if let (Some(rx), Some(ry)) = (req.x, req.y) {
        let (px, py) = resolve_screen_xy(app, rx, ry);
        unsafe {
            let raw = WindowFromPoint(POINT { x: px, y: py });
            if !raw.0.is_null() {
                let root = GetAncestor(raw, GA_ROOT);
                let cand = if root.0.is_null() { raw } else { root };
                if let Some((a, t)) = read_root_window_identity(cand) {
                    // Do NOT skip rom.exe here — return it so validate_action_policy blocks self-clicking!
                    return (Some(cand), a, t);
                }
            }
        }
    }

    let fg = unsafe { GetForegroundWindow() };
    if let Some((a, t)) = read_root_window_identity(fg) {
        if !a.eq_ignore_ascii_case("rom.exe") {
            target_hwnd = Some(fg);
            return (target_hwnd, a, t);
        }
    }

    // Fallback to last tracked work window from observer
    let (active_app, active_title) = app
        .state::<AppState>()
        .active_context
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|c| (c.app_name, c.window_title))
        .unwrap_or_default();
    (target_hwnd, active_app, active_title)
}

#[cfg(target_os = "windows")]
fn ensure_window_focused(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, IsIconic, SetForegroundWindow, ShowWindow,
        SW_RESTORE,
    };
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        if GetForegroundWindow() == hwnd {
            return;
        }
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
    }
    std::thread::sleep(std::time::Duration::from_millis(25));
}

pub fn execute_desktop_action(
    app: &AppHandle,
    req: DesktopActionRequest,
) -> Result<DesktopActionResult, String> {
    let allow_actions = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.allow_actions)
        .unwrap_or(false);

    #[cfg(target_os = "windows")]
    let (target_hwnd, active_app, active_title) = live_target_window_at(app, &req);

    #[cfg(not(target_os = "windows"))]
    let (active_app, active_title) = app
        .state::<AppState>()
        .active_context
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|c| (c.app_name, c.window_title))
        .unwrap_or_default();

    if let Err(err) = validate_action_policy(allow_actions, &req, &active_app, &active_title) {
        diag::log_line(
            "ACTION",
            &format!(
                "BLOCKED kind={} app='{}' title='{}' reason='{}'",
                req.kind,
                active_app,
                active_title.chars().take(50).collect::<String>(),
                err
            ),
        );
        return Err(err);
    }

    #[cfg(target_os = "windows")]
    {
        let res = execute_windows_input(app, &req, target_hwnd);
        match &res {
            Ok(r) => diag::log_line(
                "ACTION",
                &format!("OK kind={} app='{}' msg='{}'", req.kind, active_app, r.message),
            ),
            Err(e) => diag::log_line(
                "ACTION",
                &format!("ERR kind={} app='{}' err='{}'", req.kind, active_app, e),
            ),
        }
        res
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Desktop automation is supported on Windows 11.".to_string())
    }
}

#[cfg(target_os = "windows")]
fn resolve_screen_xy(_app: &AppHandle, raw_x: f64, raw_y: f64) -> (i32, i32) {
    if (0.0..=1.0).contains(&raw_x) && (0.0..=1.0).contains(&raw_y) {
        // Resolve normalized desktop coordinates against full multi-monitor virtual bounds
        let (vx, vy, vw, vh) = crate::win32::get_virtual_screen_bounds();
        let px = vx + (raw_x * vw as f64).round() as i32;
        let py = vy + (raw_y * vh as f64).round() as i32;
        return (px, py);
    }
    (raw_x.round() as i32, raw_y.round() as i32)
}

#[cfg(target_os = "windows")]
fn execute_windows_input(
    app: &AppHandle,
    req: &DesktopActionRequest,
    target_hwnd: Option<windows::Win32::Foundation::HWND>,
) -> Result<DesktopActionResult, String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTDOWN,
        MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, VK_BACK, VK_CONTROL,
        VK_DOWN, VK_END, VK_ESCAPE, VK_HOME, VK_LEFT, VK_MENU, VK_NEXT, VK_PRIOR, VK_RETURN,
        VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
    };
    use windows::Win32::UI::WindowsAndMessaging::SetCursorPos;

    let send_inputs = |inputs: &[INPUT]| unsafe {
        SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    };

    let send_vk_combo = |vks: &[VIRTUAL_KEY]| {
        let mut seq: Vec<INPUT> = Vec::with_capacity(vks.len() * 2);
        for &vk in vks {
            seq.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        ..Default::default()
                    },
                },
            });
        }
        for &vk in vks.iter().rev() {
            seq.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        dwFlags: KEYEVENTF_KEYUP,
                        ..Default::default()
                    },
                },
            });
        }
        send_inputs(&seq);
    };

    // Atomic instant typing: uses clipboard Ctrl+V + restore for >= 16 chars or multiline text
    // so full messages appear in ONE single flash (~50ms) instead of stuttering character-by-character.
    let send_text_fast = |raw_text: &str| {
        let normalized = raw_text.replace("\r\n", "\n");
        let use_clipboard_paste = normalized.chars().count() >= 16 || normalized.contains('\n');
        if use_clipboard_paste {
            if let Ok(mut cb) = arboard::Clipboard::new() {
                let prev = cb.get_text().ok();
                if cb.set_text(normalized.clone()).is_ok() {
                    std::thread::sleep(std::time::Duration::from_millis(12));
                    send_vk_combo(&[VK_CONTROL, VIRTUAL_KEY(b'V' as u16)]);
                    std::thread::sleep(std::time::Duration::from_millis(55));
                    if let Some(old) = prev {
                        let _ = cb.set_text(old);
                    }
                    return;
                }
            }
        }

        // Fast single-batch Unicode SendInput for short strings (zero chunk sleeps!)
        let mut batch: Vec<INPUT> = Vec::with_capacity(normalized.len() * 2 + 8);
        let flush_batch = |buf: &mut Vec<INPUT>| {
            if !buf.is_empty() {
                send_inputs(buf);
                buf.clear();
            }
        };

        for ch in normalized.chars() {
            if ch == '\n' {
                flush_batch(&mut batch);
                send_vk_combo(&[VK_SHIFT, VK_RETURN]);
                std::thread::sleep(std::time::Duration::from_millis(8));
                continue;
            }
            let mut utf16 = [0u16; 2];
            for unit in ch.encode_utf16(&mut utf16).iter().copied() {
                batch.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0),
                            wScan: unit,
                            dwFlags: KEYEVENTF_UNICODE,
                            ..Default::default()
                        },
                    },
                });
                batch.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0),
                            wScan: unit,
                            dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                            ..Default::default()
                        },
                    },
                });
            }
        }
        flush_batch(&mut batch);
    };

    match req.kind.as_str() {
        "click" | "double_click" | "right_click" | "click_and_type" => {
            let rx = req.x.unwrap_or(0.5);
            let ry = req.y.unwrap_or(0.5);

            let (px, py) = resolve_screen_xy(app, rx, ry);
            let (vx, vy, vw, vh) = win32::get_virtual_screen_bounds();
            let norm_x = if vw > 0 {
                ((px - vx) as f64 / vw as f64).clamp(0.01, 0.99)
            } else {
                0.5
            };
            let norm_y = if vh > 0 {
                ((py - vy) as f64 / vh as f64).clamp(0.01, 0.99)
            } else {
                0.5
            };

            // Flash a non-activating glowing target ring so the user always sees where Rom clicks
            let _ = win32::show_screen_overlay(
                app,
                win32::OverlayPayload {
                    items: vec![win32::OverlayAnnotation {
                        kind: "ring".to_string(),
                        x: norm_x,
                        y: norm_y,
                        x2: None,
                        y2: None,
                        width: None,
                        height: None,
                        radius: Some(32.0),
                        label: req.label.clone().or_else(|| Some("Rom Click".to_string())),
                        color: Some("#7ca396".to_string()),
                    }],
                    duration_ms: Some(1200),
                },
            );

            if let Some(hwnd) = target_hwnd {
                ensure_window_focused(hwnd);
            }

            unsafe {
                let _ = SetCursorPos(px, py);
            }
            std::thread::sleep(std::time::Duration::from_millis(22));

            let (down_flag, up_flag) = if req.kind == "right_click" {
                (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)
            } else {
                (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
            };

            // Separate down + 18ms hold + up so Electron/Chromium/HaloPSA/Teams register every click cleanly
            let click_once = || {
                let down = [INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dwFlags: down_flag,
                            ..Default::default()
                        },
                    },
                }];
                let up = [INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dwFlags: up_flag,
                            ..Default::default()
                        },
                    },
                }];
                send_inputs(&down);
                std::thread::sleep(std::time::Duration::from_millis(18));
                send_inputs(&up);
            };

            click_once();
            if req.kind == "double_click" {
                std::thread::sleep(std::time::Duration::from_millis(45));
                click_once();
            }

            if req.kind == "click_and_type" {
                std::thread::sleep(std::time::Duration::from_millis(45));
                if req.clear_first.unwrap_or(false) {
                    send_vk_combo(&[VK_CONTROL, VIRTUAL_KEY(b'A' as u16)]);
                    std::thread::sleep(std::time::Duration::from_millis(15));
                    send_vk_combo(&[VK_BACK]);
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                let raw_text = req.text.as_deref().unwrap_or("");
                if !raw_text.is_empty() {
                    send_text_fast(raw_text);
                }
                if req.press_enter.unwrap_or(false) {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                    send_vk_combo(&[VK_RETURN]);
                }
                return Ok(DesktopActionResult {
                    ok: true,
                    message: format!(
                        "Clicked and typed {} characters at ({}, {}).",
                        raw_text.chars().count(),
                        px,
                        py
                    ),
                });
            }

            Ok(DesktopActionResult {
                ok: true,
                message: format!("Performed {} at ({}, {}).", req.kind.replace('_', " "), px, py),
            })
        }
        "type_text" => {
            if let Some(hwnd) = target_hwnd {
                ensure_window_focused(hwnd);
            }
            let raw_text = req.text.as_deref().unwrap_or("");
            send_text_fast(raw_text);

            Ok(DesktopActionResult {
                ok: true,
                message: format!("Typed {} characters into the active field.", raw_text.chars().count()),
            })
        }
        "press_key" => {
            if let Some(hwnd) = target_hwnd {
                ensure_window_focused(hwnd);
            }
            let combo = req
                .key_combo
                .as_deref()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
                .replace(' ', "");
            let parts: Vec<&str> = combo.split('+').collect();
            let mut vks: Vec<VIRTUAL_KEY> = Vec::new();
            for p in parts {
                let vk = match p {
                    "ctrl" => VK_CONTROL,
                    "alt" => VK_MENU,
                    "shift" => VK_SHIFT,
                    "enter" => VK_RETURN,
                    "tab" => VK_TAB,
                    "escape" | "esc" => VK_ESCAPE,
                    "space" => VK_SPACE,
                    "backspace" => VK_BACK,
                    "up" => VK_UP,
                    "down" => VK_DOWN,
                    "left" => VK_LEFT,
                    "right" => VK_RIGHT,
                    "pageup" => VK_PRIOR,
                    "pagedown" => VK_NEXT,
                    "home" => VK_HOME,
                    "end" => VK_END,
                    s if s.len() == 1 => {
                        let ch = s.as_bytes()[0].to_ascii_uppercase();
                        VIRTUAL_KEY(ch as u16)
                    }
                    _ => return Err(format!("Unsupported key '{}'", p)),
                };
                vks.push(vk);
            }
            let mut seq: Vec<INPUT> = Vec::new();
            for &vk in &vks {
                seq.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: vk,
                            ..Default::default()
                        },
                    },
                });
            }
            for &vk in vks.iter().rev() {
                seq.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: vk,
                            dwFlags: KEYEVENTF_KEYUP,
                            ..Default::default()
                        },
                    },
                });
            }
            send_inputs(&seq);
            Ok(DesktopActionResult {
                ok: true,
                message: format!("Pressed {}.", combo.to_uppercase()),
            })
        }
        "scroll" => {
            if let Some(hwnd) = target_hwnd {
                ensure_window_focused(hwnd);
            }
            if let (Some(rx), Some(ry)) = (req.x, req.y) {
                let (px, py) = resolve_screen_xy(app, rx, ry);
                unsafe {
                    let _ = SetCursorPos(px, py);
                }
                std::thread::sleep(std::time::Duration::from_millis(45));
            }
            let total_delta = req.scroll_delta.unwrap_or(-600).clamp(-1800, 1800);
            let step_sign: i32 = if total_delta < 0 { -120 } else { 120 };
            let ticks = (total_delta.abs() / 120).clamp(1, 14);
            for i in 0..ticks {
                let inp = [INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            mouseData: step_sign as u32,
                            dwFlags: MOUSEEVENTF_WHEEL,
                            ..Default::default()
                        },
                    },
                }];
                send_inputs(&inp);
                if i + 1 < ticks {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
            }
            Ok(DesktopActionResult {
                ok: true,
                message: if total_delta < 0 {
                    "Scrolled down.".to_string()
                } else {
                    "Scrolled up.".to_string()
                },
            })
        }
        _ => Err("Unsupported action.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_when_allow_actions_disabled() {
        let req = DesktopActionRequest {
            kind: "click".to_string(),
            x: Some(0.5),
            y: Some(0.5),
            text: None,
            key_combo: None,
            scroll_delta: None,
            label: None,
            clear_first: None,
            press_enter: None,
        };
        let res = validate_action_policy(false, &req, "notepad.exe", "Notes.txt");
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("OFF by default"));
    }

    #[test]
    fn blocks_password_manager_and_os_admin_windows() {
        let req = DesktopActionRequest {
            kind: "type_text".to_string(),
            x: None,
            y: None,
            text: Some("hello".to_string()),
            key_combo: None,
            scroll_delta: None,
            label: None,
            clear_first: None,
            press_enter: None,
        };
        assert!(validate_action_policy(true, &req, "1Password.exe", "1Password Vault").is_err());
        assert!(validate_action_policy(true, &req, "regedit.exe", "Registry Editor").is_err());
        assert!(validate_action_policy(true, &req, "rom.exe", "Rom — Command HUD").is_err());
        assert!(validate_action_policy(true, &req, "", "Elevated Admin Console").is_err());
        assert!(validate_action_policy(true, &req, "conhost.exe", "Windows Console").is_err());
        assert!(validate_action_policy(true, &req, "notepad.exe", "Scratchpad").is_ok());

        let nan_click = DesktopActionRequest {
            kind: "click".to_string(),
            x: Some(f64::NAN),
            y: Some(0.5),
            text: None,
            key_combo: None,
            scroll_delta: None,
            label: None,
            clear_first: None,
            press_enter: None,
        };
        assert!(validate_action_policy(true, &nan_click, "notepad.exe", "Scratchpad").is_err());

        let cat = DesktopActionRequest {
            kind: "click_and_type".to_string(),
            x: Some(300.0),
            y: Some(200.0),
            text: Some("Hi John, checking this now.".to_string()),
            key_combo: None,
            scroll_delta: None,
            label: Some("Reply".to_string()),
            clear_first: Some(false),
            press_enter: Some(false),
        };
        assert!(validate_action_policy(true, &cat, "OUTLOOK.EXE", "RE: VPN").is_ok());
    }

    #[test]
    fn blocks_dangerous_system_key_combos() {
        assert!(!is_safe_key_combo("Win+R"));
        assert!(!is_safe_key_combo("Alt+F4"));
        assert!(!is_safe_key_combo("Ctrl+Alt+Del"));
        assert!(is_safe_key_combo("Ctrl+C"));
        assert!(is_safe_key_combo("Enter"));
        assert!(is_safe_key_combo("Shift+Enter"));
        assert!(is_safe_key_combo("Alt+Tab"));
    }
}
