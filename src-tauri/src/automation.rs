//! Safe Windows Desktop UI Automation (`click`, `type_text`, `press_key`, `scroll`).
//!
//! Triple-Lock Safety Architecture:
//! 1. `allow_actions` MUST be explicitly enabled by the user (OFF by default).
//! 2. Privacy Blackout & Tier-0 OS Window Protection: strictly refuses to click or type into
//!    password managers, Incognito/banking browsers, Registry Editor, UAC, or admin shells.
//! 3. Strict Key-Combo Allowlist: only safe daily productivity keys/shortcuts are permitted.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::policy;
use crate::state::AppState;
use crate::win32;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopActionRequest {
    pub kind: String, // "click" | "double_click" | "right_click" | "type_text" | "press_key" | "scroll"
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub text: Option<String>,
    pub key_combo: Option<String>,
    pub scroll_delta: Option<i32>,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopActionResult {
    pub ok: bool,
    pub message: String,
}

const BLOCKED_TARGET_APPS: &[&str] = &[
    "regedit",
    "mmc.exe",
    "taskmgr",
    "consent.exe",
    "cmd.exe",
    "powershell",
    "pwsh",
    "windowsterminal",
    "wt.exe",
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
];

const SAFE_KEY_COMBOS: &[&str] = &[
    "enter",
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
    if app_low != "rom.exe" && policy::is_private_window(app_name, window_title) {
        return true;
    }
    let combined = format!(
        "{} {}",
        app_low,
        window_title.to_ascii_lowercase()
    );
    BLOCKED_TARGET_APPS.iter().any(|b| combined.contains(b))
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
            if req.x.is_none() || req.y.is_none() {
                return Err("Click action requires both x and y coordinates.".to_string());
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

    let (active_app, active_title) = app
        .state::<AppState>()
        .active_context
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|c| (c.app_name, c.window_title))
        .unwrap_or_default();

    validate_action_policy(allow_actions, &req, &active_app, &active_title)?;

    #[cfg(target_os = "windows")]
    {
        execute_windows_input(app, &req)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Desktop automation is supported on Windows 11.".to_string())
    }
}

#[cfg(target_os = "windows")]
fn resolve_screen_xy(app: &AppHandle, raw_x: f64, raw_y: f64) -> (i32, i32) {
    if (0.0..=1.0).contains(&raw_x) && (0.0..=1.0).contains(&raw_y) {
        if let Some(mascot) = app.get_webview_window("mascot") {
            if let Ok(Some(mon)) = mascot.current_monitor() {
                let pos = mon.position();
                let size = mon.size();
                let px = pos.x + (raw_x * size.width as f64).round() as i32;
                let py = pos.y + (raw_y * size.height as f64).round() as i32;
                return (px, py);
            }
        }
    }
    (raw_x.round() as i32, raw_y.round() as i32)
}

#[cfg(target_os = "windows")]
fn execute_windows_input(
    app: &AppHandle,
    req: &DesktopActionRequest,
) -> Result<DesktopActionResult, String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTDOWN,
        MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, VK_BACK, VK_CONTROL,
        VK_DOWN, VK_END, VK_ESCAPE, VK_HOME, VK_LEFT, VK_MENU, VK_NEXT, VK_PRIOR, VK_RETURN,
        VK_RIGHT, VK_SPACE, VK_TAB, VK_UP,
    };
    use windows::Win32::UI::WindowsAndMessaging::SetCursorPos;

    let send_inputs = |inputs: &[INPUT]| unsafe {
        SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    };

    match req.kind.as_str() {
        "click" | "double_click" | "right_click" => {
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

            // Flash a brief glowing JARVIS target ring before clicking so the user always sees it!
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
                        radius: Some(34.0),
                        label: req.label.clone().or_else(|| Some("Rom Click".to_string())),
                        color: Some("#7ca396".to_string()),
                    }],
                    duration_ms: Some(1600),
                },
            );

            unsafe {
                let _ = SetCursorPos(px, py);
            }
            std::thread::sleep(std::time::Duration::from_millis(90));

            let (down_flag, up_flag) = if req.kind == "right_click" {
                (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)
            } else {
                (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
            };

            let click_once = || {
                let pair = [
                    INPUT {
                        r#type: INPUT_MOUSE,
                        Anonymous: INPUT_0 {
                            mi: MOUSEINPUT {
                                dwFlags: down_flag,
                                ..Default::default()
                            },
                        },
                    },
                    INPUT {
                        r#type: INPUT_MOUSE,
                        Anonymous: INPUT_0 {
                            mi: MOUSEINPUT {
                                dwFlags: up_flag,
                                ..Default::default()
                            },
                        },
                    },
                ];
                send_inputs(&pair);
            };

            click_once();
            if req.kind == "double_click" {
                std::thread::sleep(std::time::Duration::from_millis(60));
                click_once();
            }

            Ok(DesktopActionResult {
                ok: true,
                message: format!("Performed {} at ({}, {}).", req.kind.replace('_', " "), px, py),
            })
        }
        "type_text" => {
            let text = req.text.as_deref().unwrap_or("");
            let mut inputs: Vec<INPUT> = Vec::with_capacity(text.len() * 2);
            for unit in text.encode_utf16() {
                inputs.push(INPUT {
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
                inputs.push(INPUT {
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
            send_inputs(&inputs);
            Ok(DesktopActionResult {
                ok: true,
                message: format!("Typed {} characters into the active field.", text.chars().count()),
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
            if let (Some(rx), Some(ry)) = (req.x, req.y) {
                let (px, py) = resolve_screen_xy(app, rx, ry);
                unsafe {
                    let _ = SetCursorPos(px, py);
                }
                std::thread::sleep(std::time::Duration::from_millis(45));
            }
            let total_delta = req.scroll_delta.unwrap_or(-480).clamp(-1800, 1800);
            let step_sign = if total_delta < 0 { -120 } else { 120 };
            let ticks = (total_delta.abs() / 120).clamp(1, 12);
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
                    std::thread::sleep(std::time::Duration::from_millis(22));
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
        };
        assert!(validate_action_policy(true, &req, "1Password.exe", "1Password Vault").is_err());
        assert!(validate_action_policy(true, &req, "regedit.exe", "Registry Editor").is_err());
        assert!(validate_action_policy(true, &req, "notepad.exe", "Scratchpad").is_ok());
    }

    #[test]
    fn blocks_dangerous_system_key_combos() {
        assert!(!is_safe_key_combo("Win+R"));
        assert!(!is_safe_key_combo("Alt+F4"));
        assert!(!is_safe_key_combo("Ctrl+Alt+Del"));
        assert!(is_safe_key_combo("Ctrl+C"));
        assert!(is_safe_key_combo("Enter"));
        assert!(is_safe_key_combo("Alt+Tab"));
    }
}
