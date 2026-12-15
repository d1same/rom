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
    if app_low.is_empty() {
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
            let txt = req.text.as_deref().unwrap_or("");
            if txt.trim().is_empty() {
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
            let txt = req.text.as_deref().unwrap_or("");
            if txt.trim().is_empty() {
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

mod readiness;
mod target;
pub use readiness::sample as desktop_readiness;
#[cfg(target_os = "windows")]
pub(crate) use target::foreground_target;

fn check_control(
    initial: u64,
    current: u64,
    expected: (i32, i32),
    actual: (i32, i32),
) -> Result<(), String> {
    if initial != current {
        return Err("Stopped.".into());
    }
    if expected != actual {
        return Err("Pointer moved. I stopped so you can take over.".into());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn pointer_position() -> Result<(i32, i32), String> {
    let mut point = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut point) }
        .map_err(|_| "Can't verify pointer position. Stopped.".to_string())?;
    Ok((point.x, point.y))
}
pub use target::{preview as preview_desktop_action, TargetPreview};

pub fn execute_desktop_action(
    app: &AppHandle,
    req: DesktopActionRequest,
    expected_target: &str,
) -> Result<DesktopActionResult, String> {
    #[cfg(target_os = "windows")]
    {
        static INPUT: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = INPUT.try_lock().map_err(|_| "Another action is still running.")?;
        let epoch = crate::session::revision();
        let origin = pointer_position()?;
        let (hwnd, preview) = target::checked_target(app, &req)?;
        if expected_target != preview.token {
            return Err("The target window changed. Ask again to confirm the new target.".into());
        }
        check_control(epoch, crate::session::revision(), origin, pointer_position()?)?;
        target::ensure_window_focused(hwnd);
        let expected_point = std::cell::Cell::new(origin);
        let verify_focus = || {
            check_control(epoch, crate::session::revision(), expected_point.get(), pointer_position()?)?;
            if !app.state::<AppState>().settings.lock().is_ok_and(|s| s.allow_actions) {
                return Err("Desktop actions are off.".into());
            }
            if unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } == hwnd {
                Ok(())
            } else {
                Err("The target lost focus. Stopped desktop input.".to_string())
            }
        };
        verify_focus()?;
        let result = execute_windows_input(app, &req, verify_focus, &expected_point);
        diag::log_line("ACTION", &format!("kind={} ok={}", req.kind, result.is_ok()));
        result
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, req, expected_target);
        Err("Desktop automation is supported on Windows 11.".to_string())
    }
}

#[cfg(target_os = "windows")]
fn normalized_pixel(position: f64, span: i32) -> i32 {
    ((position * span as f64).round() as i32).min((span - 1).max(0))
}

#[cfg(target_os = "windows")]
fn resolve_screen_xy(_app: &AppHandle, raw_x: f64, raw_y: f64) -> (i32, i32) {
    if (0.0..=1.0).contains(&raw_x) && (0.0..=1.0).contains(&raw_y) {
        // Resolve normalized desktop coordinates against full multi-monitor virtual bounds
        let (vx, vy, vw, vh) = crate::win32::get_virtual_screen_bounds();
        let px = vx + normalized_pixel(raw_x, vw);
        let py = vy + normalized_pixel(raw_y, vh);
        return (px, py);
    }
    (raw_x.round() as i32, raw_y.round() as i32)
}

#[cfg(target_os = "windows")]
fn execute_windows_input(
    app: &AppHandle,
    req: &DesktopActionRequest,
    verify_focus: impl Fn() -> Result<(), String>,
    expected_point: &std::cell::Cell<(i32, i32)>,
) -> Result<DesktopActionResult, String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTDOWN,
        MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, VK_BACK, VK_CONTROL,
        VK_DOWN, VK_END, VK_ESCAPE, VK_HOME, VK_LEFT, VK_MENU, VK_NEXT, VK_PRIOR, VK_RETURN,
        VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
    };
    use windows::Win32::UI::WindowsAndMessaging::SetCursorPos;

    let move_pointer = |x: i32, y: i32| -> Result<(), String> {
        verify_focus()?;
        unsafe { SetCursorPos(x, y) }.map_err(|_| "Could not move the pointer.")?;
        expected_point.set((x, y));
        Ok(())
    };
    let input_failed = std::cell::Cell::new(false);
    let send_inputs = |inputs: &[INPUT]| unsafe {
        if SendInput(inputs, std::mem::size_of::<INPUT>() as i32) as usize != inputs.len() {
            input_failed.set(true);
        }
    };

    let check_input = || {
        if input_failed.get() {
            Err("Windows did not accept all of the requested input.".to_string())
        } else {
            Ok(())
        }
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

    // Send Unicode directly. Replacing the clipboard would lose non-text formats
    // and could overwrite a copy the user makes while typing is in flight.
    let send_text_fast = |raw_text: &str| -> Result<(), String> {
        let normalized = raw_text.replace("\r\n", "\n");
        let mut batch: Vec<INPUT> = Vec::with_capacity(normalized.len() * 2 + 8);
        let flush_batch = |buf: &mut Vec<INPUT>| {
            if !buf.is_empty() {
                send_inputs(buf);
                buf.clear();
            }
        };

        for ch in normalized.chars() {
            if ch == '\n' {
                verify_focus()?;
                flush_batch(&mut batch);
                check_input()?;
                verify_focus()?;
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
        verify_focus()?;
        flush_batch(&mut batch);
        check_input()
    };

    match req.kind.as_str() {
        "click" | "double_click" | "right_click" | "click_and_type" => {
            let rx = req.x.unwrap_or(0.5);
            let ry = req.y.unwrap_or(0.5);

            let (px, py) = resolve_screen_xy(app, rx, ry);
            let (vx, vy, vw, vh) = win32::get_virtual_screen_bounds();
            let norm_x = if vw > 0 {
                ((px - vx) as f64 / vw as f64).clamp(0.0, 1.0)
            } else {
                0.5
            };
            let norm_y = if vh > 0 {
                ((py - vy) as f64 / vh as f64).clamp(0.0, 1.0)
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

            move_pointer(px, py)?;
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

            verify_focus()?;
            click_once();
            check_input()?;
            if req.kind == "double_click" {
                std::thread::sleep(std::time::Duration::from_millis(45));
                verify_focus()?;
                click_once();
                check_input()?;
            }

            if req.kind == "click_and_type" {
                std::thread::sleep(std::time::Duration::from_millis(45));
                verify_focus()?;
                if req.clear_first.unwrap_or(false) {
                    send_vk_combo(&[VK_CONTROL, VIRTUAL_KEY(b'A' as u16)]);
                    std::thread::sleep(std::time::Duration::from_millis(15));
                    check_input()?;
                    verify_focus()?;
                    send_vk_combo(&[VK_BACK]);
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                let raw_text = req.text.as_deref().unwrap_or("");
                if !raw_text.is_empty() {
                    check_input()?;
                    verify_focus()?;
                    send_text_fast(raw_text)?;
                }
                if req.press_enter.unwrap_or(false) {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                    verify_focus()?;
                    send_vk_combo(&[VK_RETURN]);
                    check_input()?;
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
            let raw_text = req.text.as_deref().unwrap_or("");
            send_text_fast(raw_text)?;

            Ok(DesktopActionResult {
                ok: true,
                message: format!("Typed {} characters into the active field.", raw_text.chars().count()),
            })
        }
        "press_key" => {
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
            verify_focus()?;
            send_inputs(&seq);
            check_input()?;
            Ok(DesktopActionResult {
                ok: true,
                message: format!("Pressed {}.", combo.to_uppercase()),
            })
        }
        "scroll" => {
            if let (Some(rx), Some(ry)) = (req.x, req.y) {
                let (px, py) = resolve_screen_xy(app, rx, ry);
                move_pointer(px, py)?;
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
                verify_focus()?;
                send_inputs(&inp);
                check_input()?;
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
    fn normalized_coordinates_fit_the_last_pixel() {
        assert_eq!(normalized_pixel(1.0, 1920), 1919);
        assert_eq!(normalized_pixel(0.99999, 1080), 1079);
        assert_eq!(normalized_pixel(0.5, 1920), 960);
        assert_eq!(normalized_pixel(0.0, 1920), 0);
    }

    #[test]
    fn manual_takeover_and_global_stop_preempt_input() {
        let expected = (-1140, 516);
        assert!(check_control(7, 7, expected, expected).is_ok());
        assert!(check_control(7, 7, expected, (-1139, 516)).is_err());
        assert!(check_control(7, 8, expected, expected).is_err());
    }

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
