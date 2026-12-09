use base64::Engine;
use serde::{Deserialize, Serialize};
use std::thread;
use std::time::{Duration, Instant};
use sysinfo::System;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::state::{save_settings_to_disk, AppState, MonitorAnchor};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub total_ram_gb: f64,
    pub available_ram_gb: f64,
    pub cpu_cores: usize,
    pub recommended_model: String,
    pub recommended_reason: String,
    pub ram_guardrail_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureResult {
    pub image_base64: String,
    pub black_frame_detected: bool,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DoubleCopyEvent {
    pub text: String,
    pub mode: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardPreviewEvent {
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorGazeEvent {
    pub x: f64, // -1.0 (far left) .. +1.0 (far right)
    pub y: f64, // -1.0 (far up)   .. +1.0 (far down)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveWindowCapture {
    pub window_title: String,
    pub image_base64: String,
    pub black_frame_detected: bool,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: usize, // 1-based physical left-to-right index (Monitor 1, Monitor 2...)
    pub name: String,
    pub label: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
    pub has_rom: bool,
    pub top_window: Option<String>,
}

/// Inspects workstation RAM & CPU without slow full-system process/disk enumeration.
pub fn get_hardware_profile(min_free_gb: f64) -> HardwareProfile {
    use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind};
    let sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_memory(MemoryRefreshKind::everything())
            .with_cpu(CpuRefreshKind::nothing()),
    );

    let total_gb = (sys.total_memory() as f64) / (1024.0 * 1024.0 * 1024.0);
    let avail_gb = (sys.available_memory() as f64) / (1024.0 * 1024.0 * 1024.0);
    let cpu_cores = sys.cpus().len().max(1);

    let (recommended_model, recommended_reason) = if total_gb >= 30.0 {
        (
            "gemma4:26b-a4b".to_string(),
            format!(
                "{:.0} GB RAM detected — Gemma 4 26B-A4B MoE (~4B active params) delivers server-grade reasoning locally.",
                total_gb
            ),
        )
    } else if total_gb >= 20.0 {
        (
            "gemma4:e4b".to_string(),
            format!(
                "{:.0} GB RAM detected — Gemma 4 E4B (~8 GB) or Qwen 3.5 9B is the sweet spot for deep reasoning & vision.",
                total_gb
            ),
        )
    } else {
        (
            "qwen3.5:4b".to_string(),
            format!(
                "{:.0} GB RAM workstation — Qwen 3.5 4B (~2.7 GB Q4, native vision & top OCR) leaves ~2 GB more RAM free than Gemma 4 E2B (~4.6 GB) alongside Cordon & Teams.",
                total_gb
            ),
        )
    };

    let ram_guardrail_warning = if min_free_gb > 0.0 && avail_gb < min_free_gb {
        Some(format!(
            "RAM Guardrail: Only {:.1} GB free (threshold {:.1} GB). Close a few tabs, switch to phi4-mini, or adjust RAM Guardrail in Settings.",
            avail_gb, min_free_gb
        ))
    } else {
        None
    };

    HardwareProfile {
        total_ram_gb: (total_gb * 10.0).round() / 10.0,
        available_ram_gb: (avail_gb * 10.0).round() / 10.0,
        cpu_cores,
        recommended_model,
        recommended_reason,
        ram_guardrail_warning,
    }
}

/// Applies or removes WDA_EXCLUDEFROMCAPTURE so Rom & HUD stay invisible on Teams/Take Control screen shares.
pub fn apply_stealth_affinity(window: &WebviewWindow, enabled: bool) {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
        };

        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0);
            let affinity = if enabled {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            unsafe {
                let _ = SetWindowDisplayAffinity(hwnd, affinity);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, enabled);
    }
}

/// Sets WS_EX_NOACTIVATE + WS_EX_TOOLWINDOW on the floating mascot so it never steals keyboard focus
/// from RDP, Take Control, or PowerShell.
pub fn apply_mascot_window_styles(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW,
        };

        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0);
            unsafe {
                let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let new_style =
                    ex_style | (WS_EX_NOACTIVATE.0 as isize) | (WS_EX_TOOLWINDOW.0 as isize);
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
    }
}

/// Mitigates the Windows 11 mixed-DPI WebView2 transparent window black-box glitch by forcing a DWM frame sync.
pub fn force_dwm_repaint(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        };

        if let Ok(raw_hwnd) = window.hwnd() {
            unsafe {
                let _ = SetWindowPos(
                    HWND(raw_hwnd.0),
                    None,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
    }
}

/// Saves the mascot's position as a normalized (x_ratio, y_ratio) anchored to its current monitor name,
/// so docking/undocking or changing DPI across 3-5 monitors never loses Rom off-screen.
pub fn save_mascot_anchor(app: &AppHandle) -> Result<(), String> {
    mark_manual_mascot_drag();
    let mascot = app
        .get_webview_window("mascot")
        .ok_or_else(|| "Mascot window missing".to_string())?;
    let pos = mascot.outer_position().map_err(|e| e.to_string())?;
    let monitor = mascot
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "No monitor found".to_string())?;

    let m_pos = monitor.position();
    let m_size = monitor.size();
    let m_name = monitor
        .name()
        .cloned()
        .unwrap_or_else(|| "primary".to_string());

    let mascot_sz = mascot.outer_size().unwrap_or(PhysicalSize::new(184, 184));
    let avail_w = m_size.width.saturating_sub(mascot_sz.width).max(1) as f64;
    let avail_h = m_size.height.saturating_sub(mascot_sz.height).max(1) as f64;
    let x_ratio = ((pos.x - m_pos.x) as f64 / avail_w).clamp(0.0, 1.0);
    let y_ratio = ((pos.y - m_pos.y) as f64 / avail_h).clamp(0.0, 1.0);

    let prev_monitor = {
        let state = app.state::<AppState>();
        let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
        let prev = settings
            .monitor_anchor
            .as_ref()
            .map(|a| a.monitor_name.clone());
        settings.monitor_anchor = Some(MonitorAnchor {
            monitor_name: m_name.clone(),
            x_ratio,
            y_ratio,
        });
        save_settings_to_disk(&settings)?;
        prev
    };

    // Emit live multi-monitor awareness update whenever Rom is dragged across monitors!
    let monitors = list_monitors_with_context(app);
    let _ = app.emit("rom://monitors-updated", monitors.clone());
    // Keep HUD snug beside Rom if the user drags Rom while HUD is open
    if let Some(hud) = app.get_webview_window("hud") {
        if hud.is_visible().unwrap_or(false) {
            anchor_hud_near_mascot(app, &mascot, &hud);
        }
    }
    if prev_monitor.as_deref() != Some(m_name.as_str()) {
        if let Some(curr) = monitors.into_iter().find(|m| m.has_rom) {
            let preview = curr
                .top_window
                .clone()
                .unwrap_or_else(|| format!("{}×{} display", curr.width, curr.height));
            let _ = show_thought_cloud_anchored(
                app,
                ThoughtCloudPayload {
                    kind: "monitor".to_string(),
                    title: format!("Now watching {}", curr.label),
                    preview,
                    full_text: String::new(),
                    radar_id: None,
                    reminder_id: None,
                    app_hint: None,
                    source: None,
                },
            );
        }
    }
    Ok(())
}

/// Restores Rom to its remembered monitor + normalized position (or bottom-right of primary monitor).
pub fn restore_mascot_anchor(app: &AppHandle) {
    let Some(mascot) = app.get_webview_window("mascot") else {
        return;
    };
    let anchor = app
        .state::<AppState>()
        .settings
        .lock()
        .ok()
        .and_then(|s| s.monitor_anchor.clone());

    let monitors = mascot.available_monitors().unwrap_or_default();
    let target_monitor = anchor
        .as_ref()
        .and_then(|a| {
            monitors
                .iter()
                .find(|m| m.name().map(|n| n == &a.monitor_name).unwrap_or(false))
                .cloned()
        })
        .or_else(|| mascot.primary_monitor().ok().flatten())
        .or_else(|| monitors.into_iter().next());

    if let Some(mon) = target_monitor {
        let m_pos = mon.position();
        let m_size = mon.size();
        let mascot_sz = mascot.outer_size().unwrap_or(PhysicalSize::new(184, 184));
        let max_x = m_pos.x + (m_size.width.saturating_sub(mascot_sz.width) as i32);
        let max_y = m_pos.y + (m_size.height.saturating_sub(mascot_sz.height) as i32);
        let (rx, ry) = match anchor {
            Some(a) => (a.x_ratio.clamp(0.0, 1.0), a.y_ratio.clamp(0.0, 1.0)),
            None => (0.94, 0.88),
        };
        let x = (m_pos.x + (((max_x - m_pos.x).max(0) as f64) * rx).round() as i32).clamp(m_pos.x, max_x.max(m_pos.x));
        let y = (m_pos.y + (((max_y - m_pos.y).max(0) as f64) * ry).round() as i32).clamp(m_pos.y, max_y.max(m_pos.y));
        let _ = mascot.set_position(PhysicalPosition::new(x, y));
    }
}

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

static HUD_LAST_SHOWN_MS: AtomicU64 = AtomicU64::new(0);
static HUD_LAST_HIDDEN_MS: AtomicU64 = AtomicU64::new(0);
static MENU_LAST_SHOWN_MS: AtomicU64 = AtomicU64::new(0);
static MENU_LAST_HIDDEN_MS: AtomicU64 = AtomicU64::new(0);
static HUD_FULL_VIEW: AtomicBool = AtomicBool::new(false);

pub fn is_hud_full_view() -> bool {
    HUD_FULL_VIEW.load(Ordering::Relaxed)
}

fn hud_target_logical_size() -> &'static Mutex<(f64, f64)> {
    static SZ: OnceLock<Mutex<(f64, f64)>> = OnceLock::new();
    SZ.get_or_init(|| Mutex::new((368.0, 102.0)))
}

/// Per-Monitor-V2 DPI-safe snug window anchoring:
/// Computes exact physical size using Rom's CURRENT monitor scale factor, trims Rom's transparent
/// frame padding so popups hug Rom's visible silhouette tightly (never floating far away across
/// mixed-DPI 100%/125%/150%/175% monitors), and applies position -> size -> position.
fn place_window_snug_near_mascot(
    mascot: &WebviewWindow,
    target: &WebviewWindow,
    logical_w: f64,
    logical_h: f64,
    place_above: bool,
) {
    let Ok(m_pos) = mascot.outer_position() else {
        return;
    };
    let Ok(m_size) = mascot.outer_size() else {
        return;
    };
    let Ok(Some(mon)) = mascot.current_monitor() else {
        return;
    };

    let scale = mon.scale_factor().max(1.0);
    let mon_pos = mon.position();
    let mon_size = mon.size();

    let phys_w = (logical_w * scale).round() as i32;
    let phys_h = (logical_h * scale).round() as i32;

    // Mascot window has ~24 logical px transparent padding on each side; trim 18 logical px
    // so popups sit snugly right beside or right above Rom's visible body.
    let pad_inset = (18.0 * scale).round() as i32;
    let vis_left = m_pos.x + pad_inset;
    let vis_right = m_pos.x + (m_size.width as i32) - pad_inset;
    let vis_top = m_pos.y + pad_inset;
    let vis_bottom = m_pos.y + (m_size.height as i32) - pad_inset;
    let vis_cx = (vis_left + vis_right) / 2;

    let margin = (8.0 * scale).round() as i32;
    let taskbar_pad = (44.0 * scale).round() as i32;
    let min_x = mon_pos.x + margin;
    let max_x = (mon_pos.x + (mon_size.width as i32) - phys_w - margin).max(min_x);
    let min_y = mon_pos.y + margin;
    let max_y = (mon_pos.y + (mon_size.height as i32) - phys_h - taskbar_pad).max(min_y);

    let gap = (6.0 * scale).round() as i32;

    let (target_x, target_y) = if place_above {
        let cx = vis_cx - phys_w / 2;
        let above_y = vis_top - phys_h - (2.0 * scale).round() as i32;
        let y = if above_y >= min_y {
            above_y
        } else {
            vis_bottom + gap
        };
        (cx.clamp(min_x, max_x), y.clamp(min_y, max_y))
    } else {
        // Place on whichever side of Rom has room; prefer left when Rom is on right half
        let space_left = vis_left - min_x;
        let space_right = (mon_pos.x + (mon_size.width as i32) - margin) - vis_right;
        let on_right_half = (vis_cx - mon_pos.x) > (mon_size.width as i32) / 2;

        let x = if (on_right_half && space_left >= phys_w + gap) || space_right < phys_w + gap {
            vis_left - phys_w - gap
        } else {
            vis_right + gap
        };
        // Bottom-align cleanly with Rom's visible bottom so upward expansion stays anchored to Rom
        let y = vis_bottom - phys_h;
        (x.clamp(min_x, max_x), y.clamp(min_y, max_y))
    };

    // Move onto Rom's monitor first -> apply exact physical size -> re-lock final position
    let _ = target.set_position(PhysicalPosition::new(target_x, target_y));
    let _ = target.set_size(PhysicalSize::new(phys_w.max(100) as u32, phys_h.max(60) as u32));
    let _ = target.set_position(PhysicalPosition::new(target_x, target_y));
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn hud_shown_recently_ms(within_ms: u64) -> bool {
    now_epoch_ms().saturating_sub(HUD_LAST_SHOWN_MS.load(Ordering::Relaxed)) < within_ms
}

pub fn hud_hidden_recently_ms(within_ms: u64) -> bool {
    now_epoch_ms().saturating_sub(HUD_LAST_HIDDEN_MS.load(Ordering::Relaxed)) < within_ms
}

pub fn mark_hud_hidden() {
    HUD_LAST_HIDDEN_MS.store(now_epoch_ms(), Ordering::Relaxed);
}

pub fn menu_shown_recently_ms(within_ms: u64) -> bool {
    now_epoch_ms().saturating_sub(MENU_LAST_SHOWN_MS.load(Ordering::Relaxed)) < within_ms
}

pub fn menu_hidden_recently_ms(within_ms: u64) -> bool {
    now_epoch_ms().saturating_sub(MENU_LAST_HIDDEN_MS.load(Ordering::Relaxed)) < within_ms
}

pub fn mark_menu_hidden() {
    MENU_LAST_HIDDEN_MS.store(now_epoch_ms(), Ordering::Relaxed);
}

/// Expands the HUD into a spacious, centered Full-View Focus Reader covering ~88% of Rom's current
/// monitor (so long answers, emails, tickets, and code are effortless to read), or snaps it back
/// snugly beside Rom in compact mode.
pub fn set_hud_full_view(app: &AppHandle, full_view: bool) -> Result<bool, String> {
    HUD_FULL_VIEW.store(full_view, Ordering::SeqCst);
    let hud = app
        .get_webview_window("hud")
        .ok_or_else(|| "HUD window missing".to_string())?;
    let mascot = app.get_webview_window("mascot");

    if full_view {
        let mon_opt = mascot
            .as_ref()
            .and_then(|m| m.current_monitor().ok().flatten())
            .or_else(|| hud.current_monitor().ok().flatten())
            .or_else(|| hud.primary_monitor().ok().flatten());

        if let Some(mon) = mon_opt {
            let scale = mon.scale_factor().max(1.0);
            let mon_pos = mon.position();
            let mon_size = mon.size();
            let taskbar_pad = (48.0 * scale).round() as i32;
            let usable_w = mon_size.width as i32;
            let usable_h = (mon_size.height as i32 - taskbar_pad).max(480);

            let phys_w = ((usable_w as f64) * 0.90).round() as i32;
            let phys_h = ((usable_h as f64) * 0.90).round() as i32;
            let target_x = mon_pos.x + (usable_w - phys_w) / 2;
            let target_y = mon_pos.y + (usable_h - phys_h) / 2;

            let _ = hud.set_position(PhysicalPosition::new(target_x, target_y));
            let _ = hud.set_size(PhysicalSize::new(phys_w.max(640) as u32, phys_h.max(480) as u32));
            let _ = hud.set_position(PhysicalPosition::new(target_x, target_y));
        }
    } else if let Some(ref m) = mascot {
        anchor_hud_near_mascot(app, m, &hud);
    }

    let _ = hud.set_focus();
    Ok(full_view)
}

/// Positions the compact translucent interaction popup snugly anchored to Rom on Rom's current monitor.
/// In "whisper" style, floats centered directly above Rom; in "spotlight"/"card" style, hugs beside Rom.
pub fn anchor_hud_near_mascot(app: &AppHandle, mascot: &WebviewWindow, hud: &WebviewWindow) {
    if HUD_FULL_VIEW.load(Ordering::Relaxed) {
        return;
    }
    let popup_style = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.popup_style.clone())
        .unwrap_or_else(|_| "spotlight".to_string());

    let (lw, lh) = hud_target_logical_size()
        .lock()
        .map(|g| *g)
        .unwrap_or((368.0, 102.0));

    place_window_snug_near_mascot(mascot, hud, lw, lh, popup_style == "whisper");
}

/// Resizes the compact interaction popup cleanly in logical pixels and keeps it hugged snugly to Rom.
pub fn resize_hud_window(app: &AppHandle, width: f64, height: f64) -> Result<(), String> {
    let w = width.clamp(300.0, 440.0);
    let h = height.clamp(84.0, 480.0);
    if let Ok(mut guard) = hud_target_logical_size().lock() {
        *guard = (w, h);
    }
    if HUD_FULL_VIEW.load(Ordering::Relaxed) {
        return Ok(());
    }
    let hud = app
        .get_webview_window("hud")
        .ok_or_else(|| "HUD window missing".to_string())?;
    if let Some(mascot) = app.get_webview_window("mascot") {
        anchor_hud_near_mascot(app, &mascot, &hud);
    } else {
        let _ = hud.set_size(LogicalSize::new(w, h));
    }
    Ok(())
}

/// Opens the separate, spacious native "Rom — Settings & Hub" window centered on Rom's current monitor.
pub fn show_settings_window(app: &AppHandle, section: Option<&str>) -> Result<(), String> {
    let settings_win = app
        .get_webview_window("settings")
        .ok_or_else(|| "Settings window missing".to_string())?;

    // Hide transient popups cleanly so windows never stack awkwardly
    if let Some(hud) = app.get_webview_window("hud") {
        mark_hud_hidden();
        let _ = hud.hide();
    }
    if let Some(menu) = app.get_webview_window("quickmenu") {
        mark_menu_hidden();
        let _ = menu.hide();
    }
    if let Some(cloud) = app.get_webview_window("cloud") {
        let _ = cloud.hide();
    }

    // Center on whichever monitor Rom currently sits on when first opening
    if !settings_win.is_visible().unwrap_or(false) {
        if let Some(mascot) = app.get_webview_window("mascot") {
            if let (Ok(Some(mon)), Ok(s_size)) = (mascot.current_monitor(), settings_win.outer_size()) {
                let mon_pos = mon.position();
                let mon_size = mon.size();
                let x = mon_pos.x + ((mon_size.width as i32 - s_size.width as i32) / 2).max(16);
                let y = mon_pos.y + ((mon_size.height as i32 - s_size.height as i32) / 2).max(16);
                let _ = settings_win.set_position(PhysicalPosition::new(x, y));
            }
        }
    }

    let stealth = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.stealth_on_screen_share)
        .unwrap_or(true);
    apply_stealth_affinity(&settings_win, stealth);

    if let Some(sec) = section {
        let _ = app.emit("rom://settings-section", sec);
    }

    let _ = settings_win.unminimize();
    let _ = settings_win.show();
    let _ = settings_win.set_focus();
    Ok(())
}

/// Opens the compact translucent interaction popup anchored neatly beside/above Rom on whichever monitor Rom sits on.
/// Requests for Settings, Updates, Today, Memory, or Vault automatically route to the separate Settings & Hub window.
pub fn show_hud_anchored(app: &AppHandle, tab: Option<&str>) -> Result<(), String> {
    if let Some(t) = tab {
        match t {
            "settings" | "appearance" => return show_settings_window(app, Some("appearance")),
            "ai_voice" => return show_settings_window(app, Some("ai_voice")),
            "shortcuts" => return show_settings_window(app, Some("shortcuts")),
            "updates" | "privacy" => return show_settings_window(app, Some("updates")),
            "memory" | "vault" | "fixes" => return show_settings_window(app, Some("memory")),
            "today" | "radar" | "calls" | "recap" => return show_settings_window(app, Some("today")),
            _ => {}
        }
    }

    let mascot = app
        .get_webview_window("mascot")
        .ok_or_else(|| "Mascot window missing".to_string())?;
    let hud = app
        .get_webview_window("hud")
        .ok_or_else(|| "HUD window missing".to_string())?;

    anchor_hud_near_mascot(app, &mascot, &hud);

    if let Some(t) = tab {
        let _ = app.emit("rom://switch-tab", t);
    }

    let stealth = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.stealth_on_screen_share)
        .unwrap_or(true);
    apply_stealth_affinity(&hud, stealth);

    // Hide any floating thought cloud when opening the interaction popup
    if let Some(cloud) = app.get_webview_window("cloud") {
        let _ = cloud.hide();
    }

    HUD_LAST_SHOWN_MS.store(now_epoch_ms(), Ordering::Relaxed);
    let _ = hud.show();
    let _ = hud.set_focus();
    let _ = app.emit("rom://focus-command-bar", true);
    Ok(())
}

/// Anchors the compact right-click Quick Command Menu snugly beside Rom on whichever monitor Rom sits on.
pub fn show_quick_menu_anchored(app: &AppHandle) -> Result<(), String> {
    let mascot = app
        .get_webview_window("mascot")
        .ok_or_else(|| "Mascot window missing".to_string())?;
    let menu = app
        .get_webview_window("quickmenu")
        .ok_or_else(|| "Quick menu window missing".to_string())?;

    place_window_snug_near_mascot(&mascot, &menu, 224.0, 286.0, false);

    let stealth = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.stealth_on_screen_share)
        .unwrap_or(true);
    apply_stealth_affinity(&menu, stealth);

    MENU_LAST_SHOWN_MS.store(now_epoch_ms(), Ordering::Relaxed);
    let _ = menu.show();
    let _ = menu.set_focus();
    Ok(())
}

/// Sizes the transparent Region Snip overlay across the entire multi-monitor virtual desktop and displays it.
pub fn open_snip_overlay(app: &AppHandle) -> Result<(), String> {
    let snip = app
        .get_webview_window("snip")
        .ok_or_else(|| "Snip window missing".to_string())?;

    let (vx, vy, vw, vh) = get_virtual_screen_bounds();
    let _ = snip.set_position(PhysicalPosition::new(vx, vy));
    let _ = snip.set_size(PhysicalSize::new(vw as u32, vh as u32));
    apply_stealth_affinity(&snip, true);
    let _ = snip.show();
    let _ = snip.set_focus();
    let _ = app.emit("rom://snip-started", (vx, vy, vw, vh));
    Ok(())
}

pub fn get_virtual_screen_bounds() -> (i32, i32, i32, i32) {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
            SM_YVIRTUALSCREEN,
        };
        unsafe {
            let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let w = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(320);
            let h = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(240);
            (x, y, w, h)
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        (0, 0, 1920, 1080)
    }
}

/// Captures a rectangular region across the multi-monitor Windows virtual desktop as a PNG base64 string,
/// and detects all-black frames (e.g., when Cordon Screen-Capture Protection is enabled).
/// Fast in-memory screen region capture returning raw `RgbaImage` directly (zero PNG/base64 round-trip!).
pub fn capture_region_rgba(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(image::RgbaImage, bool), String> {
    let w = width.clamp(16, 3840);
    let h = height.clamp(16, 2160);

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Graphics::Gdi::{
            BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
            GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
            DIB_RGB_COLORS, SRCCOPY,
        };

        unsafe {
            let hdc_screen = GetDC(None);
            if hdc_screen.is_invalid() {
                return Err("Failed to acquire screen DC".to_string());
            }
            let hdc_mem = CreateCompatibleDC(hdc_screen);
            if hdc_mem.is_invalid() {
                ReleaseDC(None, hdc_screen);
                return Err("Failed to create memory DC".to_string());
            }
            let hbm = CreateCompatibleBitmap(hdc_screen, w, h);
            if hbm.is_invalid() {
                let _ = DeleteDC(hdc_mem);
                ReleaseDC(None, hdc_screen);
                return Err("Failed to create compatible bitmap".to_string());
            }
            let old_obj = SelectObject(hdc_mem, hbm);

            let blt_ok = BitBlt(hdc_mem, 0, 0, w, h, hdc_screen, x, y, SRCCOPY).is_ok();

            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h, // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut bgra = vec![0u8; (w as usize) * (h as usize) * 4];
            let dib_lines = if blt_ok {
                GetDIBits(
                    hdc_mem,
                    hbm,
                    0,
                    h as u32,
                    Some(bgra.as_mut_ptr() as *mut _),
                    &mut bmi,
                    DIB_RGB_COLORS,
                )
            } else {
                0
            };

            SelectObject(hdc_mem, old_obj);
            let _ = DeleteObject(hbm);
            let _ = DeleteDC(hdc_mem);
            ReleaseDC(None, hdc_screen);

            if !blt_ok || dib_lines == 0 {
                return Err("Screen capture failed".to_string());
            }

            // Convert BGRA -> RGBA and sample for solid black (capture protection detection)
            let mut non_black_pixels = 0usize;
            for chunk in bgra.chunks_exact_mut(4) {
                let b = chunk[0];
                let g = chunk[1];
                let r = chunk[2];
                chunk[0] = r;
                chunk[1] = g;
                chunk[2] = b;
                chunk[3] = 255;
                if r > 4 || g > 4 || b > 4 {
                    non_black_pixels += 1;
                }
            }

            let black_frame_detected = non_black_pixels < ((w as usize * h as usize) / 200);
            let img = image::RgbaImage::from_raw(w as u32, h as u32, bgra)
                .ok_or_else(|| "Failed to construct RGBA image".to_string())?;
            Ok((img, black_frame_detected))
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (x, y);
        Err(format!("Screen capture is Windows-only ({}x{})", w, h))
    }
}

/// Encodes an `RgbaImage` directly to compact JPEG (~50-90 KB, ~5ms) using Windows 11 native WIC,
/// falling back to fast-compression PNG if WIC is unavailable.
pub fn encode_rgba_fast_vision_base64(img: &image::RgbaImage, max_width: u32) -> Result<String, String> {
    let resized = if img.width() > max_width {
        let scale = (max_width as f64) / (img.width() as f64);
        let new_h = ((img.height() as f64) * scale).round().max(16.0) as u32;
        image::imageops::resize(img, max_width, new_h, image::imageops::FilterType::Triangle)
    } else {
        img.clone()
    };

    #[cfg(target_os = "windows")]
    {
        if let Ok(jpeg_bytes) = encode_rgba_wic_jpeg(&resized) {
            return Ok(base64::engine::general_purpose::STANDARD.encode(&jpeg_bytes));
        }
    }

    let mut png_bytes = Vec::new();
    let enc = image::codecs::png::PngEncoder::new_with_quality(
        &mut png_bytes,
        image::codecs::png::CompressionType::Fast,
        image::codecs::png::FilterType::NoFilter,
    );
    image::ImageEncoder::write_image(
        enc,
        resized.as_raw(),
        resized.width(),
        resized.height(),
        image::ExtendedColorType::Rgba8,
    )
    .map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&png_bytes))
}

#[cfg(target_os = "windows")]
fn encode_rgba_wic_jpeg(img: &image::RgbaImage) -> Result<Vec<u8>, String> {
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapEncoder, BitmapPixelFormat,
    };
    use windows::Storage::Streams::{DataReader, InMemoryRandomAccessStream};

    let stream = InMemoryRandomAccessStream::new().map_err(|e| e.to_string())?;
    let encoder = BitmapEncoder::CreateAsync(BitmapEncoder::JpegEncoderId().map_err(|e| e.to_string())?, &stream)
        .map_err(|e| e.to_string())?
        .get()
        .map_err(|e| e.to_string())?;

    encoder
        .SetPixelData(
            BitmapPixelFormat::Rgba8,
            BitmapAlphaMode::Ignore,
            img.width(),
            img.height(),
            96.0,
            96.0,
            img.as_raw(),
        )
        .map_err(|e| e.to_string())?;

    encoder
        .FlushAsync()
        .map_err(|e| e.to_string())?
        .get()
        .map_err(|e| e.to_string())?;

    let size = stream.Size().map_err(|e| e.to_string())? as u32;
    if size == 0 {
        return Err("Empty JPEG stream".to_string());
    }
    stream.Seek(0).map_err(|e| e.to_string())?;
    let reader = DataReader::CreateDataReader(&stream).map_err(|e| e.to_string())?;
    reader
        .LoadAsync(size)
        .map_err(|e| e.to_string())?
        .get()
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![0u8; size as usize];
    reader.ReadBytes(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

pub fn capture_screen_region(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<CaptureResult, String> {
    let (img, black_frame_detected) = capture_region_rgba(x, y, width, height)?;
    let final_img = if img.width() > 1600 {
        let scale = 1600.0 / (img.width() as f64);
        let new_h = ((img.height() as f64) * scale).round().max(16.0) as u32;
        image::imageops::resize(&img, 1600, new_h, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    let out_w = final_img.width();
    let out_h = final_img.height();
    let mut png_bytes = Vec::new();
    let enc = image::codecs::png::PngEncoder::new_with_quality(
        &mut png_bytes,
        image::codecs::png::CompressionType::Fast,
        image::codecs::png::FilterType::NoFilter,
    );
    image::ImageEncoder::write_image(
        enc,
        final_img.as_raw(),
        out_w,
        out_h,
        image::ExtendedColorType::Rgba8,
    )
    .map_err(|e| e.to_string())?;

    let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    Ok(CaptureResult {
        image_base64: b64,
        black_frame_detected,
        width: out_w,
        height: out_h,
    })
}

/// Checks if a Windows communications / microphone capture audio session is currently active (e.g., Teams call),
/// so Rom automatically silences TTS and never talks over a client.
pub fn is_call_audio_active() -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Media::Audio::{
            eCapture, eCommunications, IAudioSessionManager2, IMMDeviceEnumerator,
            MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let mut active = false;

            if let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
            {
                if let Ok(device) = enumerator.GetDefaultAudioEndpoint(eCapture, eCommunications) {
                    if let Ok(mgr) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) {
                        if let Ok(sessions) = mgr.GetSessionEnumerator() {
                            active = has_active_session(&sessions);
                        }
                    }
                }
            }

            if hr.is_ok() {
                CoUninitialize();
            }
            active
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

#[cfg(target_os = "windows")]
unsafe fn has_active_session(
    sessions: &windows::Win32::Media::Audio::IAudioSessionEnumerator,
) -> bool {
    use windows::core::Interface;
    use windows::Win32::Media::Audio::{AudioSessionStateActive, IAudioSessionControl2};

    let count = sessions.GetCount().unwrap_or(0);
    for i in 0..count {
        if let Ok(ctrl) = sessions.GetSession(i) {
            if let Ok(state) = ctrl.GetState() {
                if state == AudioSessionStateActive {
                    if let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() {
                        if ctrl2.IsSystemSoundsSession().is_err() {
                            return true;
                        }
                    } else {
                        return true;
                    }
                }
            }
        }
    }
    false
}

/// Enumerates visible top-level windows across all 3-5 monitors returning (process_name, window_title).
pub fn enumerate_visible_windows() -> Vec<(String, String)> {
    #[cfg(target_os = "windows")]
    {
        use windows::core::PWSTR;
        use windows::Win32::Foundation::{BOOL, CloseHandle, HWND, LPARAM};
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
            IsWindowVisible,
        };

        unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool() {
                return BOOL(1);
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return BOOL(1);
            }
            let mut buf = vec![0u16; (len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            let title = String::from_utf16_lossy(&buf[..copied as usize]);
            if title.trim().is_empty() {
                return BOOL(1);
            }

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let mut app_name = "unknown".to_string();
            if pid != 0 {
                if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                    let mut pbuf = vec![0u16; 512];
                    let mut size = pbuf.len() as u32;
                    if QueryFullProcessImageNameW(
                        handle,
                        PROCESS_NAME_WIN32,
                        PWSTR(pbuf.as_mut_ptr()),
                        &mut size,
                    )
                    .is_ok()
                    {
                        let full = String::from_utf16_lossy(&pbuf[..size as usize]);
                        if let Some(name) = full.rsplit(['\\', '/']).next() {
                            app_name = name.to_string();
                        }
                    }
                    let _ = CloseHandle(handle);
                }
            }

            let vec_ptr = lparam.0 as *mut Vec<(String, String)>;
            if !vec_ptr.is_null() {
                (*vec_ptr).push((app_name, title));
            }
            BOOL(1)
        }

        let mut list: Vec<(String, String)> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(enum_proc), LPARAM(&mut list as *mut _ as isize));
        }
        list
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

/// Multi-Monitor Window Beacon: finds a matching window across 3-5 monitors, restores it,
/// brings it to the foreground, and flashes its frame so your eyes immediately lock onto it.
pub fn focus_window_beacon(query: &str) -> bool {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return false;
    }

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, FlashWindowEx, GetWindowTextLengthW, GetWindowTextW, IsIconic,
            IsWindowVisible, SetForegroundWindow, ShowWindow, FLASHWINFO, FLASHW_ALL, SW_RESTORE,
        };

        struct SearchCtx {
            needle: String,
            found: Option<HWND>,
        }

        unsafe extern "system" fn find_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool() {
                return BOOL(1);
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return BOOL(1);
            }
            let mut buf = vec![0u16; (len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            let title = String::from_utf16_lossy(&buf[..copied as usize]).to_lowercase();
            let ctx = &mut *(lparam.0 as *mut SearchCtx);
            if title.contains(&ctx.needle) {
                ctx.found = Some(hwnd);
                return BOOL(0);
            }
            BOOL(1)
        }

        let mut ctx = SearchCtx {
            needle,
            found: None,
        };
        unsafe {
            let _ = EnumWindows(Some(find_proc), LPARAM(&mut ctx as *mut _ as isize));
            if let Some(hwnd) = ctx.found {
                if IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetForegroundWindow(hwnd);
                let mut fwi = FLASHWINFO {
                    cbSize: std::mem::size_of::<FLASHWINFO>() as u32,
                    hwnd,
                    dwFlags: FLASHW_ALL,
                    uCount: 3,
                    dwTimeout: 120,
                };
                let _ = FlashWindowEx(&mut fwi);
                return true;
            }
        }
        false
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = needle;
        false
    }
}

/// Checks whether a visible desktop window belonging to a given executable (e.g. "outlook.exe" or "olk.exe") is open.
pub fn is_process_window_open(exe_name: &str) -> bool {
    let target = exe_name.trim().to_lowercase();
    if target.is_empty() {
        return false;
    }
    enumerate_visible_windows()
        .into_iter()
        .any(|(app, _)| app.to_lowercase() == target)
}

/// Focuses a window belonging to an EXACT process executable (e.g. "outlook.exe" vs "olk.exe"),
/// preferring a window whose title matches `title_hint` if provided, and otherwise bringing
/// the app's main window to the foreground. Prevents confusing Classic Outlook, New Outlook, and browser tabs!
pub fn focus_window_by_process(exe_name: &str, title_hint: Option<&str>) -> bool {
    let target_exe = exe_name.trim().to_lowercase();
    if target_exe.is_empty() {
        return false;
    }
    let hint_low = title_hint
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s.len() >= 3);

    #[cfg(target_os = "windows")]
    {
        use windows::core::PWSTR;
        use windows::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, FlashWindowEx, GetWindowTextLengthW, GetWindowTextW,
            GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow,
            FLASHWINFO, FLASHW_ALL, SW_RESTORE,
        };

        struct ProcSearch {
            target_exe: String,
            hint: Option<String>,
            exact_title_hwnd: Option<HWND>,
            fallback_hwnd: Option<HWND>,
        }

        unsafe extern "system" fn find_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool() {
                return BOOL(1);
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return BOOL(1);
            }

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 {
                return BOOL(1);
            }

            let mut app_name = String::new();
            if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut pbuf = vec![0u16; 512];
                let mut size = pbuf.len() as u32;
                if QueryFullProcessImageNameW(
                    handle,
                    PROCESS_NAME_WIN32,
                    PWSTR(pbuf.as_mut_ptr()),
                    &mut size,
                )
                .is_ok()
                {
                    let full = String::from_utf16_lossy(&pbuf[..size as usize]);
                    if let Some(name) = full.rsplit(['\\', '/']).next() {
                        app_name = name.to_lowercase();
                    }
                }
                let _ = CloseHandle(handle);
            }

            let ctx = &mut *(lparam.0 as *mut ProcSearch);
            if app_name != ctx.target_exe {
                return BOOL(1);
            }

            let mut buf = vec![0u16; (len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            let title = String::from_utf16_lossy(&buf[..copied as usize]).to_lowercase();

            if let Some(ref h) = ctx.hint {
                if title.contains(h.as_str()) {
                    ctx.exact_title_hwnd = Some(hwnd);
                    return BOOL(0);
                }
            }
            if ctx.fallback_hwnd.is_none() {
                ctx.fallback_hwnd = Some(hwnd);
            }
            BOOL(1)
        }

        let mut ctx = ProcSearch {
            target_exe,
            hint: hint_low,
            exact_title_hwnd: None,
            fallback_hwnd: None,
        };
        unsafe {
            let _ = EnumWindows(Some(find_proc), LPARAM(&mut ctx as *mut _ as isize));
            if let Some(hwnd) = ctx.exact_title_hwnd.or(ctx.fallback_hwnd) {
                if IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetForegroundWindow(hwnd);
                let mut fwi = FLASHWINFO {
                    cbSize: std::mem::size_of::<FLASHWINFO>() as u32,
                    hwnd,
                    dwFlags: FLASHW_ALL,
                    uCount: 2,
                    dwTimeout: 100,
                };
                let _ = FlashWindowEx(&mut fwi);
                return true;
            }
        }
        false
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (target_exe, hint_low);
        false
    }
}

/// Global Multi-Monitor Cursor Gaze Tracker + Pixel-Tight Click-Through Hit-Testing:
/// Uses direct, non-blocking Win32 HWND APIs (`IsWindowVisible`, `GetWindowRect`,
/// `SetWindowLongPtrW(WS_EX_TRANSPARENT)`) so it NEVER dispatches onto or blocks Tauri's
/// main UI thread while keeping transparent areas around Kibo 100% click-through!
pub fn spawn_global_cursor_gaze(app: AppHandle) {
    thread::spawn(move || {
        let mut last_cursor = (0i32, 0i32);
        let mut last_mascot_pos = (i32::MIN, i32::MIN);
        let mut last_emitted = (0.0f64, 0.0f64);
        let mut ignoring_cursor: Option<bool> = None;
        let mut cached_hwnd_raw: isize = 0;

        loop {
            thread::sleep(Duration::from_millis(45));

            #[cfg(target_os = "windows")]
            {
                use windows::Win32::Foundation::{HWND, POINT, RECT};
                use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetCursorPos, GetWindowLongPtrW, GetWindowRect, IsWindowVisible,
                    SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_TRANSPARENT,
                };

                if cached_hwnd_raw == 0 {
                    if let Some(mascot) = app.get_webview_window("mascot") {
                        if let Ok(h) = mascot.hwnd() {
                            cached_hwnd_raw = h.0 as isize;
                        }
                    }
                    if cached_hwnd_raw == 0 {
                        thread::sleep(Duration::from_millis(250));
                        continue;
                    }
                }

                let hwnd = HWND(cached_hwnd_raw as *mut std::ffi::c_void);
                if unsafe { !IsWindowVisible(hwnd).as_bool() } {
                    thread::sleep(Duration::from_millis(220));
                    continue;
                }

                let mut pt = POINT::default();
                if unsafe { GetCursorPos(&mut pt).is_err() } {
                    continue;
                }
                let (cx, cy) = (pt.x, pt.y);

                let mouse_down = unsafe {
                    (GetAsyncKeyState(0x01) as u16 & 0x8000) != 0
                        || (GetAsyncKeyState(0x02) as u16 & 0x8000) != 0
                };

                let mut rect = RECT::default();
                if unsafe { GetWindowRect(hwnd, &mut rect).is_err() } {
                    continue;
                }
                let mw = (rect.right - rect.left) as f64;
                let mh = (rect.bottom - rect.top) as f64;
                if mw < 16.0 || mh < 16.0 {
                    continue;
                }

                let center_x = (rect.left as f64) + mw * 0.5;
                let center_y = (rect.top as f64) + mh * 0.5;
                let dx = (cx as f64) - center_x;
                let dy = (cy as f64) - center_y;

                // Tight elliptical hit-test matching Kibo's matte ceramic pebble body only
                let rx = mw * 0.32;
                let ry = mh * 0.27;
                let inside_pebble = ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry)) <= 1.0;

                // Keep capture active while dragging; click-through everywhere outside pebble body
                let want_ignore = if mouse_down && ignoring_cursor == Some(false) {
                    false
                } else {
                    !inside_pebble
                };
                if ignoring_cursor != Some(want_ignore) {
                    ignoring_cursor = Some(want_ignore);
                    unsafe {
                        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                        let next_ex = if want_ignore {
                            ex | (WS_EX_TRANSPARENT.0 as isize)
                        } else {
                            ex & !(WS_EX_TRANSPARENT.0 as isize)
                        };
                        if next_ex != ex {
                            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
                        }
                    }
                }

                let cursor_moved = (cx - last_cursor.0).abs() >= 6 || (cy - last_cursor.1).abs() >= 6;
                let mascot_moved =
                    (rect.left - last_mascot_pos.0).abs() >= 6 || (rect.top - last_mascot_pos.1).abs() >= 6;
                if !cursor_moved && !mascot_moved {
                    continue;
                }
                last_cursor = (cx, cy);
                last_mascot_pos = (rect.left, rect.top);

                let gx = (dx / 520.0).tanh().clamp(-1.0, 1.0);
                let gy = (dy / 360.0).tanh().clamp(-1.0, 1.0);

                if mascot_moved || (gx - last_emitted.0).abs() > 0.04 || (gy - last_emitted.1).abs() > 0.04 {
                    last_emitted = (gx, gy);
                    let _ = app.emit("rom://cursor-gaze", CursorGazeEvent { x: gx, y: gy });
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = (
                    &app,
                    &mut last_cursor,
                    &mut last_mascot_pos,
                    &mut last_emitted,
                    &mut ignoring_cursor,
                    &mut cached_hwnd_raw,
                );
                thread::sleep(Duration::from_millis(500));
            }
        }
    });
}

static LAST_MANUAL_DRAG_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub fn mark_manual_mascot_drag() {
    LAST_MANUAL_DRAG_MS.store(now_epoch_ms(), std::sync::atomic::Ordering::Relaxed);
}

/// Computes a calm, non-intrusive companion perch beside the active work window inside its monitor,
/// avoiding the taskbar and dodging the user's current cursor position.
pub fn compute_companion_perch(
    win_rect: (i32, i32, i32, i32), // (left, top, right, bottom)
    mon_rect: (i32, i32, i32, i32), // (mx, my, mr, mb)
    mascot_w: i32,
    mascot_h: i32,
    cursor_xy: (i32, i32),
) -> (i32, i32) {
    let (wl, wt, wr, wb) = win_rect;
    let (mx, my, mr, mb) = mon_rect;

    let min_x = mx + 16;
    let max_x = (mr - mascot_w - 18).max(min_x);
    let min_y = my + 16;
    let max_y = (mb - mascot_h - 68).max(min_y);

    // Primary perch: tucked cleanly at the bottom-right corner of the active window
    let pref_x = (wr - mascot_w - 14).clamp(min_x, max_x);
    let pref_y = (wb - mascot_h - 18).clamp(min_y, max_y);

    // If the user's mouse cursor is sitting right on that corner, politely perch on bottom-left instead
    let dist_sq = |x: i32, y: i32| -> i64 {
        let dx = (x + mascot_w / 2 - cursor_xy.0) as i64;
        let dy = (y + mascot_h / 2 - cursor_xy.1) as i64;
        dx * dx + dy * dy
    };

    if dist_sq(pref_x, pref_y) < 150 * 150 {
        let alt_x = (wl + 14).clamp(min_x, max_x);
        if dist_sq(alt_x, pref_y) >= 150 * 150 {
            return (alt_x, pref_y);
        }
        let top_y = (wt + 44).clamp(min_y, max_y);
        return (pref_x, top_y);
    }

    (pref_x, pref_y)
}

/// Smoothly glides Kibo next to whichever window/monitor you're actively working in using
/// 100% non-blocking Win32 `SWP_ASYNCWINDOWPOS` (never blocks Tauri's main UI thread!).
/// Pauses while speaking/thinking, while HUD/Quick Menu are open, and for 25s after manual drags.
pub fn spawn_workspace_auto_follower(app: AppHandle) {
    thread::spawn(move || {
        let mut last_hwnd_id: isize = 0;
        let mut hwnd_stable_since = Instant::now();
        let mut last_glided_hwnd: isize = 0;
        let mut mascot_hwnd_raw: isize = 0;
        let mut hud_hwnd_raw: isize = 0;
        let mut menu_hwnd_raw: isize = 0;

        loop {
            thread::sleep(Duration::from_millis(750));

            let (enabled, busy_talking) = {
                let st = app.state::<AppState>();
                let en = st
                    .settings
                    .lock()
                    .map(|s| s.auto_follow_workspace)
                    .unwrap_or(true);
                let busy = st.is_speaking.load(std::sync::atomic::Ordering::Relaxed)
                    || st
                        .mascot_state
                        .lock()
                        .map(|m| *m != "idle")
                        .unwrap_or(false);
                (en, busy)
            };
            if !enabled || busy_talking {
                continue;
            }

            let since_drag = now_epoch_ms().saturating_sub(
                LAST_MANUAL_DRAG_MS.load(std::sync::atomic::Ordering::Relaxed),
            );
            if since_drag < 25_000 {
                continue;
            }

            #[cfg(target_os = "windows")]
            {
                use windows::Win32::Foundation::{HWND, POINT, RECT};
                use windows::Win32::Graphics::Gdi::{
                    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
                };
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetCursorPos, GetForegroundWindow, GetWindowRect, GetWindowTextLengthW,
                    GetWindowTextW, IsIconic, IsWindowVisible, SetWindowPos, SWP_ASYNCWINDOWPOS,
                    SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
                };

                if mascot_hwnd_raw == 0 {
                    mascot_hwnd_raw = app
                        .get_webview_window("mascot")
                        .and_then(|w| w.hwnd().ok())
                        .map(|h| h.0 as isize)
                        .unwrap_or(0);
                    hud_hwnd_raw = app
                        .get_webview_window("hud")
                        .and_then(|w| w.hwnd().ok())
                        .map(|h| h.0 as isize)
                        .unwrap_or(0);
                    menu_hwnd_raw = app
                        .get_webview_window("quickmenu")
                        .and_then(|w| w.hwnd().ok())
                        .map(|h| h.0 as isize)
                        .unwrap_or(0);
                    if mascot_hwnd_raw == 0 {
                        continue;
                    }
                }

                let mascot_hwnd = HWND(mascot_hwnd_raw as *mut std::ffi::c_void);
                if unsafe { !IsWindowVisible(mascot_hwnd).as_bool() } {
                    continue;
                }
                if hud_hwnd_raw != 0
                    && unsafe {
                        IsWindowVisible(HWND(hud_hwnd_raw as *mut std::ffi::c_void)).as_bool()
                    }
                {
                    continue;
                }
                if menu_hwnd_raw != 0
                    && unsafe {
                        IsWindowVisible(HWND(menu_hwnd_raw as *mut std::ffi::c_void)).as_bool()
                    }
                {
                    continue;
                }

                let fg = unsafe { GetForegroundWindow() };
                if fg.0.is_null() {
                    continue;
                }
                let raw_id = fg.0 as isize;
                if unsafe { !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() } {
                    continue;
                }

                let title = unsafe {
                    let len = GetWindowTextLengthW(fg);
                    if len <= 0 {
                        String::new()
                    } else {
                        let mut buf = vec![0u16; (len + 1) as usize];
                        let n = GetWindowTextW(fg, &mut buf);
                        String::from_utf16_lossy(&buf[..n as usize]).trim().to_string()
                    }
                };
                let t_low = title.to_lowercase();
                if title.is_empty()
                    || t_low == "rom"
                    || t_low.starts_with("rom —")
                    || t_low == "program manager"
                    || t_low == "task switching"
                    || t_low == "windows input experience"
                {
                    continue;
                }

                if raw_id != last_hwnd_id {
                    last_hwnd_id = raw_id;
                    hwnd_stable_since = Instant::now();
                    continue;
                }

                if raw_id == last_glided_hwnd
                    || hwnd_stable_since.elapsed() < Duration::from_millis(1400)
                {
                    continue;
                }

                let mut wr = RECT::default();
                if unsafe { GetWindowRect(fg, &mut wr).is_err() } {
                    continue;
                }
                if (wr.right - wr.left) < 260 || (wr.bottom - wr.top) < 180 {
                    continue;
                }

                let hmon = unsafe { MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST) };
                let mut mi = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                if unsafe { !GetMonitorInfoW(hmon, &mut mi).as_bool() } {
                    continue;
                }

                let mut cur_r = RECT::default();
                if unsafe { GetWindowRect(mascot_hwnd, &mut cur_r).is_err() } {
                    continue;
                }
                let mw = (cur_r.right - cur_r.left).max(96);
                let mh = (cur_r.bottom - cur_r.top).max(96);

                let mut pt = POINT::default();
                unsafe {
                    let _ = GetCursorPos(&mut pt);
                }

                let (tx, ty) = compute_companion_perch(
                    (wr.left, wr.top, wr.right, wr.bottom),
                    (mi.rcWork.left, mi.rcWork.top, mi.rcWork.right, mi.rcWork.bottom),
                    mw,
                    mh,
                    (pt.x, pt.y),
                );

                last_glided_hwnd = raw_id;

                let dx = tx - cur_r.left;
                let dy = ty - cur_r.top;
                if (dx * dx + dy * dy) < (95 * 95) {
                    continue;
                }

                // Non-blocking 14-step cubic ease-out glide (~220ms) — zero main-thread stalls!
                let steps = 14;
                for step in 1..=steps {
                    let p = step as f64 / steps as f64;
                    let ease = 1.0 - (1.0 - p).powi(3);
                    let nx = cur_r.left + (dx as f64 * ease).round() as i32;
                    let ny = cur_r.top + (dy as f64 * ease).round() as i32;
                    unsafe {
                        let _ = SetWindowPos(
                            mascot_hwnd,
                            None,
                            nx,
                            ny,
                            0,
                            0,
                            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                        );
                    }
                    thread::sleep(Duration::from_millis(16));
                }

                // Let the 45ms gaze thread record Kibo's settled window position, then immediately turn
                // Kibo's head & eyes toward the active work window (or cursor on that monitor) without
                // waiting for any mouse movement!
                thread::sleep(Duration::from_millis(65));
                let perch_cx = (tx as f64) + (mw as f64) * 0.5;
                let perch_cy = (ty as f64) + (mh as f64) * 0.5;
                let cursor_on_target_mon = pt.x >= mi.rcMonitor.left
                    && pt.x < mi.rcMonitor.right
                    && pt.y >= mi.rcMonitor.top
                    && pt.y < mi.rcMonitor.bottom;
                let (look_tx, look_ty) = if cursor_on_target_mon {
                    (pt.x as f64, pt.y as f64)
                } else {
                    (
                        ((wr.left + wr.right) as f64) * 0.5,
                        ((wr.top + wr.bottom) as f64) * 0.5,
                    )
                };
                let gx = ((look_tx - perch_cx) / 520.0).tanh().clamp(-1.0, 1.0);
                let gy = ((look_ty - perch_cy) / 360.0).tanh().clamp(-1.0, 1.0);
                let _ = app.emit("rom://cursor-gaze", CursorGazeEvent { x: gx, y: gy });
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = (
                    &mut last_hwnd_id,
                    &mut hwnd_stable_since,
                    &mut last_glided_hwnd,
                    &mut mascot_hwnd_raw,
                    &mut hud_hwnd_raw,
                    &mut menu_hwnd_raw,
                );
            }
        }
    });
}

/// Finds the topmost visible non-Rom, non-private application window sitting inside a given monitor rectangle.
fn find_top_window_on_rect(mx: i32, my: i32, mw: i32, mh: i32) -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{BOOL, CloseHandle, HWND, LPARAM, RECT};
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
            GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        };

        struct Probe {
            mx: i32,
            my: i32,
            mr: i32,
            mb: i32,
            found: Option<String>,
        }

        unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return BOOL(1);
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return BOOL(1);
            }
            let mut buf = vec![0u16; (len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            let title = String::from_utf16_lossy(&buf[..copied as usize]).trim().to_string();
            let low = title.to_lowercase();
            if title.is_empty()
                || low == "rom"
                || low.starts_with("rom —")
                || low == "program manager"
                || low == "windows input experience"
            {
                return BOOL(1);
            }
            let mut pid = 0u32;
            let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let mut proc_name = String::new();
            if pid != 0 {
                if let Ok(hproc) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                    let mut pbuf = vec![0u16; 512];
                    let mut plen = pbuf.len() as u32;
                    if QueryFullProcessImageNameW(
                        hproc,
                        PROCESS_NAME_WIN32,
                        windows::core::PWSTR(pbuf.as_mut_ptr()),
                        &mut plen,
                    )
                    .is_ok()
                    {
                        let full = String::from_utf16_lossy(&pbuf[..plen as usize]);
                        proc_name = full.rsplit(['\\', '/']).next().unwrap_or("").to_string();
                    }
                    let _ = CloseHandle(hproc);
                }
            }
            if crate::policy::is_private_window(&proc_name, &title) {
                return BOOL(1);
            }
            let mut r = RECT::default();
            if GetWindowRect(hwnd, &mut r).is_ok() {
                let w = r.right - r.left;
                let h = r.bottom - r.top;
                if w > 180 && h > 120 {
                    let cx = (r.left + r.right) / 2;
                    let cy = (r.top + r.bottom) / 2;
                    let p = &mut *(lparam.0 as *mut Probe);
                    if cx >= p.mx && cx < p.mr && cy >= p.my && cy < p.mb {
                        p.found = Some(title);
                        return BOOL(0);
                    }
                }
            }
            BOOL(1)
        }

        let mut probe = Probe {
            mx,
            my,
            mr: mx + mw,
            mb: my + mh,
            found: None,
        };
        unsafe {
            let _ = EnumWindows(Some(cb), LPARAM(&mut probe as *mut _ as isize));
        }
        probe.found
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (mx, my, mw, mh);
        None
    }
}

/// Lists all connected monitors left-to-right, marking which monitor Rom sits on and the top visible window on each!
pub fn list_monitors_with_context(app: &AppHandle) -> Vec<MonitorInfo> {
    let Some(mascot) = app.get_webview_window("mascot") else {
        return vec![];
    };
    let mut raw_mons = mascot.available_monitors().unwrap_or_default();
    raw_mons.sort_by_key(|m| (m.position().x, m.position().y));

    let primary_name = mascot
        .primary_monitor()
        .ok()
        .flatten()
        .and_then(|m| m.name().cloned());
    let rom_mon_pos = mascot
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));

    raw_mons
        .into_iter()
        .enumerate()
        .map(|(i, m)| {
            let pos = m.position();
            let size = m.size();
            let name = m
                .name()
                .cloned()
                .unwrap_or_else(|| format!("Display {}", i + 1));
            let is_primary = primary_name.as_deref() == Some(name.as_str())
                || (pos.x == 0 && pos.y == 0);
            let has_rom = rom_mon_pos == Some((pos.x, pos.y));
            let top_window = find_top_window_on_rect(
                pos.x,
                pos.y,
                size.width as i32,
                size.height as i32,
            );
            let label = if is_primary {
                format!("Monitor {} (Main)", i + 1)
            } else {
                format!("Monitor {}", i + 1)
            };
            MonitorInfo {
                index: i + 1,
                name,
                label,
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                is_primary,
                has_rom,
                top_window,
            }
        })
        .collect()
}

/// Moves Rom smoothly onto the specified 1-based monitor (bottom-right comfortable corner).
pub fn move_rom_to_monitor(app: &AppHandle, monitor_index: usize) -> Result<MonitorInfo, String> {
    let mascot = app
        .get_webview_window("mascot")
        .ok_or_else(|| "Mascot window missing".to_string())?;
    let monitors = list_monitors_with_context(app);
    let target = monitors
        .into_iter()
        .find(|m| m.index == monitor_index)
        .ok_or_else(|| format!("Monitor {} not found.", monitor_index))?;

    let m_size = mascot.outer_size().unwrap_or(PhysicalSize::new(184, 184));
    let x = target.x + (target.width as i32) - (m_size.width as i32) - 28;
    let y = target.y + (target.height as i32) - (m_size.height as i32) - 68;
    let _ = mascot.set_position(PhysicalPosition::new(x.max(target.x + 12), y.max(target.y + 12)));
    force_dwm_repaint(&mascot);
    let _ = save_mascot_anchor(app);

    let updated = list_monitors_with_context(app);
    let info = updated
        .into_iter()
        .find(|m| m.index == monitor_index)
        .unwrap_or(target);
    Ok(info)
}

/// Captures the active foreground window rectangle as raw PNG bytes for fast local WinRT OCR Screen Recall.
/// Enforces Privacy Blackout atomically on the live foreground HWND right before capturing.
pub fn capture_foreground_window_png() -> Option<Vec<u8>> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{CloseHandle, RECT};
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
            GetWindowThreadProcessId, IsIconic,
        };
        let mut rect = RECT::default();
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.0.is_null() || IsIconic(hwnd).as_bool() {
                return None;
            }
            let len = GetWindowTextLengthW(hwnd);
            let title = if len > 0 {
                let mut tbuf = vec![0u16; (len + 1) as usize];
                let n = GetWindowTextW(hwnd, &mut tbuf);
                String::from_utf16_lossy(&tbuf[..n as usize]).trim().to_string()
            } else {
                String::new()
            };
            let mut pid = 0u32;
            let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let mut proc_name = String::new();
            if pid != 0 {
                if let Ok(hproc) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                    let mut pbuf = vec![0u16; 512];
                    let mut plen = pbuf.len() as u32;
                    if QueryFullProcessImageNameW(
                        hproc,
                        PROCESS_NAME_WIN32,
                        windows::core::PWSTR(pbuf.as_mut_ptr()),
                        &mut plen,
                    )
                    .is_ok()
                    {
                        let full = String::from_utf16_lossy(&pbuf[..plen as usize]);
                        proc_name = full.rsplit(['\\', '/']).next().unwrap_or("").to_string();
                    }
                    let _ = CloseHandle(hproc);
                }
            }
            if crate::policy::is_private_window(&proc_name, &title) {
                return None;
            }
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return None;
            }
        }
        let w = (rect.right - rect.left).clamp(160, 3840);
        let h = (rect.bottom - rect.top).clamp(120, 2160);
        let (rgba, black) = capture_region_rgba(rect.left, rect.top, w, h).ok()?;
        if black {
            return None;
        }
        let mut png_bytes = Vec::new();
        let dyn_img = image::DynamicImage::ImageRgba8(rgba);
        dyn_img
            .write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .ok()?;
        Some(png_bytes)
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Arranges two open desktop apps cleanly side-by-side (50% left / 50% right) on Rom's current monitor!
pub fn arrange_windows_side_by_side(
    app: &AppHandle,
    left_query: &str,
    right_query: &str,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextLengthW, GetWindowTextW, IsIconic, IsWindowVisible,
            IsZoomed, SetForegroundWindow, SetWindowPos, ShowWindow, SWP_NOZORDER, SW_RESTORE,
        };

        let find_hwnd = |needle: &str| -> Option<(HWND, String)> {
            struct Ctx {
                needle: String,
                found: Option<(HWND, String)>,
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
                let title = String::from_utf16_lossy(&buf[..copied as usize]);
                let low = title.to_lowercase();
                if low == "rom" || low.starts_with("rom —") {
                    return BOOL(1);
                }
                let ctx = &mut *(lparam.0 as *mut Ctx);
                if low.contains(&ctx.needle) {
                    ctx.found = Some((hwnd, title));
                    return BOOL(0);
                }
                BOOL(1)
            }
            let mut ctx = Ctx {
                needle: needle.trim().to_lowercase(),
                found: None,
            };
            unsafe {
                let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut _ as isize));
            }
            ctx.found
        };

        let mon = app
            .get_webview_window("mascot")
            .and_then(|m| m.current_monitor().ok().flatten())
            .ok_or_else(|| "Could not determine active monitor.".to_string())?;
        let scale = mon.scale_factor().max(1.0);
        let mon_pos = mon.position();
        let mon_size = mon.size();
        let taskbar = (44.0 * scale).round() as i32;
        let half_w = (mon_size.width as i32) / 2;
        let full_h = (mon_size.height as i32 - taskbar).max(400);

        let left_hit = find_hwnd(left_query);
        let right_hit = find_hwnd(right_query);

        let mut moved = Vec::new();
        if let Some((hwnd, title)) = left_hit {
            unsafe {
                if IsIconic(hwnd).as_bool() || IsZoomed(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetWindowPos(hwnd, None, mon_pos.x, mon_pos.y, half_w, full_h, SWP_NOZORDER);
                let _ = SetForegroundWindow(hwnd);
            }
            moved.push(format!("Left: {}", title.chars().take(36).collect::<String>()));
        }
        if let Some((hwnd, title)) = right_hit {
            unsafe {
                if IsIconic(hwnd).as_bool() || IsZoomed(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    mon_pos.x + half_w,
                    mon_pos.y,
                    mon_size.width as i32 - half_w,
                    full_h,
                    SWP_NOZORDER,
                );
                let _ = SetForegroundWindow(hwnd);
            }
            moved.push(format!("Right: {}", title.chars().take(36).collect::<String>()));
        }

        if moved.is_empty() {
            return Err(format!(
                "Couldn't find open windows matching \"{}\" or \"{}\".",
                left_query, right_query
            ));
        }
        Ok(format!("Arranged side-by-side — {}", moved.join(" | ")))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, left_query, right_query);
        Err("Window arrangement is Windows-only.".to_string())
    }
}

/// Smart Multi-Monitor Screen Capture:
/// - If `monitor_index` (1-based) is provided, captures that exact monitor.
/// - Otherwise automatically captures WHICHEVER monitor Rom is currently sitting on — so moving Rom
///   to any of your 3-5 monitors immediately lets Rom see that exact screen!
pub fn capture_last_work_window(
    app: &AppHandle,
    monitor_index: Option<usize>,
) -> Result<ActiveWindowCapture, String> {
    let monitors = list_monitors_with_context(app);
    let chosen = if let Some(idx) = monitor_index {
        monitors.iter().find(|m| m.index == idx).cloned()
    } else {
        monitors
            .iter()
            .find(|m| m.has_rom)
            .cloned()
            .or_else(|| monitors.first().cloned())
    };

    if let Some(mon) = chosen {
        let cap = capture_screen_region(mon.x, mon.y, mon.width as i32, mon.height as i32)?;
        let label = match mon.top_window {
            Some(ref w) => format!("{} — {}", mon.label, w),
            None => mon.label.clone(),
        };
        return Ok(ActiveWindowCapture {
            window_title: label,
            image_base64: cap.image_base64,
            black_frame_detected: cap.black_frame_detected,
            width: cap.width,
            height: cap.height,
        });
    }

    let (vx, vy, vw, vh) = get_virtual_screen_bounds();
    let cap = capture_screen_region(vx, vy, vw.min(1920), vh.min(1080))?;
    Ok(ActiveWindowCapture {
        window_title: "Active Screen".to_string(),
        image_base64: cap.image_base64,
        black_frame_detected: cap.black_frame_detected,
        width: cap.width,
        height: cap.height,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThoughtCloudPayload {
    pub kind: String,     // "clipboard" | "notification" | "reminder" | "download" | "monitor" | "hint" | "update"
    pub title: String,
    pub preview: String,
    pub full_text: String,
    pub radar_id: Option<i64>,
    pub reminder_id: Option<i64>,
    pub app_hint: Option<String>,
    pub source: Option<String>,
}

/// Shows the small translucent Thought-Cloud bubble snugly right above Rom WITHOUT stealing keyboard focus.
/// If the user ignores it, it fades away quietly — never popping open the big HUD window!
pub fn show_thought_cloud_anchored(app: &AppHandle, payload: ThoughtCloudPayload) -> Result<(), String> {
    // Never interrupt if the HUD is already visible
    if let Some(hud) = app.get_webview_window("hud") {
        if hud.is_visible().unwrap_or(false) {
            return Ok(());
        }
    }

    let mascot = app
        .get_webview_window("mascot")
        .ok_or_else(|| "Mascot window missing".to_string())?;
    let cloud = app
        .get_webview_window("cloud")
        .ok_or_else(|| "Cloud window missing".to_string())?;

    if !mascot.is_visible().unwrap_or(false) {
        return Ok(());
    }

    let cloud_h = if payload.kind == "notification" || payload.kind == "reminder" {
        134.0
    } else {
        114.0
    };
    place_window_snug_near_mascot(&mascot, &cloud, 324.0, cloud_h, true);

    let stealth = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.stealth_on_screen_share)
        .unwrap_or(true);
    apply_stealth_affinity(&cloud, stealth);
    apply_mascot_window_styles(&cloud);

    let _ = app.emit("rom://thought-cloud", payload);
    let _ = cloud.show();
    // Intentionally DO NOT call set_focus() so the user's cursor stays in their active app!
    Ok(())
}

/// Ultra-lightweight clipboard & quiet Thought-Cloud watcher using Win32 GetClipboardSequenceNumber().
/// NEVER pops open the big HUD automatically — instead floats a tiny translucent Thought-Cloud
/// only on intentional double-copy or error/long-text copies (auto-fades in 7s if ignored).
fn looks_like_error_or_long_text(s: &str) -> bool {
    if s.len() >= 220 {
        return true;
    }
    let low = s.to_lowercase();
    low.contains("0x")
        || low.contains("event id")
        || low.contains("aadsts")
        || low.contains("exception")
        || low.contains("bsod")
        || low.contains("stop code")
        || low.contains("error code")
        || low.contains("access denied")
        || low.contains("hresult")
}

pub fn spawn_double_copy_watcher(app: AppHandle) {
    thread::spawn(move || {
        #[cfg(target_os = "windows")]
        let mut last_seq = unsafe {
            windows::Win32::System::DataExchange::GetClipboardSequenceNumber()
        };
        #[cfg(not(target_os = "windows"))]
        let mut last_seq: u32 = 0;

        let mut last_copy_time: Option<Instant> = None;
        let mut last_cloud_time: Option<Instant> = None;
        let mut last_text = String::new();

        loop {
            thread::sleep(Duration::from_millis(140));

            let enabled = app
                .state::<AppState>()
                .settings
                .lock()
                .map(|s| s.double_copy_enabled)
                .unwrap_or(true);

            #[cfg(target_os = "windows")]
            let seq = unsafe {
                windows::Win32::System::DataExchange::GetClipboardSequenceNumber()
            };
            #[cfg(not(target_os = "windows"))]
            let seq = last_seq;

            if seq != last_seq {
                last_seq = seq;
                let now = Instant::now();

                // Privacy Blackout: skip clipboard entries flagged by password managers
                // (`ExcludeClipboardContentFromMonitorProcessing`) or copied from a private window!
                #[cfg(target_os = "windows")]
                let clipboard_is_private = {
                    use windows::Win32::System::DataExchange::{
                        IsClipboardFormatAvailable, RegisterClipboardFormatW,
                    };
                    let mut exclude = false;
                    let fmt_name: Vec<u16> = "ExcludeClipboardContentFromMonitorProcessing\0"
                        .encode_utf16()
                        .collect();
                    unsafe {
                        let fmt_id = RegisterClipboardFormatW(windows::core::PCWSTR(fmt_name.as_ptr()));
                        if fmt_id != 0 && IsClipboardFormatAvailable(fmt_id).is_ok() {
                            exclude = true;
                        }
                    }
                    if !exclude {
                        if let Some((fg_app, fg_title)) = crate::observer::get_foreground_window_info() {
                            if crate::policy::is_private_window(&fg_app, &fg_title) {
                                exclude = true;
                            }
                        }
                    }
                    exclude
                };
                #[cfg(not(target_os = "windows"))]
                let clipboard_is_private = false;

                if clipboard_is_private {
                    continue;
                }

                if let Ok(mut cb) = arboard::Clipboard::new() {
                    if let Ok(text) = cb.get_text() {
                        let trimmed = crate::policy::redact_sensitive_text(text.trim());
                        if !trimmed.is_empty() {
                            // Always share latest clipboard snippet quietly with HUD (only visible when HUD is open)
                            let _ = app.emit(
                                "rom://clipboard-preview",
                                ClipboardPreviewEvent {
                                    text: trimmed.clone(),
                                },
                            );

                            // Ignore Windows' dual-format duplicate sequence bumps (<100ms apart)
                            let elapsed_ms = last_copy_time
                                .map(|t| now.duration_since(t).as_millis())
                                .unwrap_or(9999);
                            let is_intentional_double =
                                (100..=650).contains(&elapsed_ms) && trimmed == last_text;

                            let cooldown_ok = last_cloud_time
                                .map(|t| now.duration_since(t) >= Duration::from_secs(4))
                                .unwrap_or(true);

                            if enabled
                                && cooldown_ok
                                && (is_intentional_double
                                    || (trimmed != last_text && looks_like_error_or_long_text(&trimmed)))
                            {
                                last_cloud_time = Some(now);
                                let is_err = looks_like_error_or_long_text(&trimmed) && trimmed.len() < 220;
                                let preview: String = trimmed
                                    .replace(['\r', '\n'], " ")
                                    .chars()
                                    .take(58)
                                    .collect();
                                let title = if is_err {
                                    "Spotted an error — want a quick decode?"
                                } else if is_intentional_double {
                                    "Need help with what you copied?"
                                } else {
                                    "Long text copied — want a 3-bullet TL;DR?"
                                };
                                let _ = show_thought_cloud_anchored(
                                    &app,
                                    ThoughtCloudPayload {
                                        kind: "clipboard".to_string(),
                                        title: title.to_string(),
                                        preview,
                                        full_text: trimmed.clone(),
                                        radar_id: None,
                                        reminder_id: None,
                                        app_hint: None,
                                        source: None,
                                    },
                                );
                            }

                            if elapsed_ms >= 100 || trimmed != last_text {
                                last_copy_time = Some(now);
                                last_text = trimmed;
                            }
                        }
                    }
                }
            }
        }
    });
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayAnnotation {
    pub kind: String, // "ring" | "arrow" | "box" | "callout"
    pub x: f64,
    pub y: f64,
    pub x2: Option<f64>,
    pub y2: Option<f64>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub radius: Option<f64>,
    pub label: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayPayload {
    pub items: Vec<OverlayAnnotation>,
    pub duration_ms: Option<u64>,
}

static OVERLAY_NONCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Displays a transparent, click-through full-monitor HUD overlay with animated rings, arrows,
/// boxes, or callouts, then auto-hides cleanly after `duration_ms`.
pub fn show_screen_overlay(app: &AppHandle, payload: OverlayPayload) -> Result<(), String> {
    let Some(overlay) = app.get_webview_window("overlay") else {
        return Err("Overlay window not initialized".to_string());
    };

    // Span the entire multi-monitor virtual desktop so normalized coords (0..1 across vx..vx+vw)
    // draw rings on the exact right monitor and pixel without single-monitor offset!
    let (vx, vy, vw, vh) = get_virtual_screen_bounds();
    let _ = overlay.set_position(tauri::Position::Physical(PhysicalPosition::new(vx, vy)));
    let _ = overlay.set_size(tauri::Size::Physical(PhysicalSize::new(vw as u32, vh as u32)));

    // Click-through + NOACTIVATE so showing the highlight ring NEVER steals focus from the app underneath!
    let _ = overlay.set_ignore_cursor_events(true);

    let stealth = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.stealth_on_screen_share)
        .unwrap_or(true);
    apply_stealth_affinity(&overlay, stealth);

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, ShowWindow, GWL_EXSTYLE, SW_SHOWNOACTIVATE,
            WS_EX_NOACTIVATE, WS_EX_TRANSPARENT,
        };
        if let Ok(raw_hwnd) = overlay.hwnd() {
            let hwnd = HWND(raw_hwnd.0);
            unsafe {
                let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let _ = SetWindowLongPtrW(
                    hwnd,
                    GWL_EXSTYLE,
                    ex | (WS_EX_NOACTIVATE.0 as isize) | (WS_EX_TRANSPARENT.0 as isize),
                );
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
        } else {
            let _ = overlay.show();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = overlay.show();
    }
    force_dwm_repaint(&overlay);

    let dur = payload.duration_ms.unwrap_or(7500).clamp(1800, 30000);
    let _ = app.emit("rom://overlay-annotations", &payload);

    let nonce = OVERLAY_NONCE.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(dur + 250)).await;
        if OVERLAY_NONCE.load(std::sync::atomic::Ordering::SeqCst) == nonce {
            if let Some(win) = app_clone.get_webview_window("overlay") {
                let _ = win.hide();
            }
        }
    });

    Ok(())
}

/// Assigns a spawned child process (`llama-server.exe`, `whisper-server.exe`, `piper.exe`)
/// to a process-wide Windows Job Object configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`
/// so the OS kernel immediately cleans up all child daemons even if Rom crashes or is force-killed.
pub fn assign_child_to_job_object(child: &std::process::Child) {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        use std::os::windows::io::AsRawHandle;

        #[repr(C)]
        struct JobObjectBasicLimitInformation {
            per_process_user_time_limit: i64,
            per_job_user_time_limit: i64,
            limit_flags: u32,
            minimum_working_set_size: usize,
            maximum_working_set_size: usize,
            active_process_limit: u32,
            affinity: usize,
            priority_class: u32,
            scheduling_class: u32,
        }
        #[repr(C)]
        struct IoCounters {
            read_operation_count: u64,
            write_operation_count: u64,
            other_operation_count: u64,
            read_transfer_count: u64,
            write_transfer_count: u64,
            other_transfer_count: u64,
        }
        #[repr(C)]
        struct JobObjectExtendedLimitInformation {
            basic_limit_information: JobObjectBasicLimitInformation,
            io_info: IoCounters,
            process_memory_limit: usize,
            job_memory_limit: usize,
            peak_process_memory_used: usize,
            peak_job_memory_used: usize,
        }

        const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
        const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

        #[link(name = "kernel32")]
        extern "system" {
            fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> *mut c_void;
            fn SetInformationJobObject(
                h_job: *mut c_void,
                job_object_info_class: u32,
                lp_job_object_info: *const c_void,
                cb_job_object_info_length: u32,
            ) -> i32;
            fn AssignProcessToJobObject(h_job: *mut c_void, h_process: *mut c_void) -> i32;
        }

        static JOB_HANDLE: OnceLock<usize> = OnceLock::new();
        let job_raw = *JOB_HANDLE.get_or_init(|| unsafe {
            let h = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
            if !h.is_null() {
                let mut info: JobObjectExtendedLimitInformation = std::mem::zeroed();
                info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let _ = SetInformationJobObject(
                    h,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    &info as *const _ as *const c_void,
                    std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
                );
            }
            h as usize
        });

        if job_raw != 0 {
            unsafe {
                let _ = AssignProcessToJobObject(job_raw as *mut c_void, child.as_raw_handle());
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = child;
    }
}

pub fn clear_screen_overlay(app: &AppHandle) -> Result<(), String> {
    OVERLAY_NONCE.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let _ = app.emit(
        "rom://overlay-annotations",
        OverlayPayload {
            items: Vec::new(),
            duration_ms: Some(0),
        },
    );
    if let Some(overlay) = app.get_webview_window("overlay") {
        let _ = overlay.hide();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn companion_perch_stays_in_monitor_and_dodges_cursor() {
        let mon = (0, 0, 1920, 1080);
        let win = (100, 80, 1600, 980);
        // Cursor far away -> docks cleanly at bottom-right of window
        let (x1, y1) = compute_companion_perch(win, mon, 156, 156, (400, 400));
        assert_eq!(x1, 1600 - 156 - 14);
        assert!(y1 <= 1080 - 156 - 68);

        // Cursor right on bottom-right corner -> politely perches at bottom-left instead
        let (x2, _y2) = compute_companion_perch(win, mon, 156, 156, (x1 + 78, y1 + 78));
        assert_eq!(x2, 100 + 14);
    }

    #[test]
    fn fast_vision_encoder_produces_compact_jpeg_on_worker_thread() {
        let img = image::RgbaImage::from_fn(1280, 720, |x, y| {
            image::Rgba([(x % 255) as u8, (y % 255) as u8, ((x + y) % 255) as u8, 255])
        });
        let (b64, ms) = std::thread::spawn(move || {
            let t0 = std::time::Instant::now();
            let res = encode_rgba_fast_vision_base64(&img, 960).unwrap();
            (res, t0.elapsed().as_millis())
        })
        .join()
        .unwrap();
        let is_jpeg = b64.starts_with("/9j/");
        println!("VISION_BENCH ms={} kb={} is_jpeg={}", ms, b64.len() / 1024, is_jpeg);
        assert!(b64.len() > 1000);
        #[cfg(target_os = "windows")]
        assert!(is_jpeg, "Expected WIC JPEG (/9j/) on Windows worker thread!");
    }
}
