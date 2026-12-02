use base64::Engine;
use serde::Serialize;
use std::io::Cursor;
use std::thread;
use std::time::{Duration, Instant};
use sysinfo::System;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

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

/// Inspects workstation RAM & CPU and computes the optimal Gemma 4 tier + 16GB RAM guardrail.
pub fn get_hardware_profile(min_free_gb: f64) -> HardwareProfile {
    let mut sys = System::new_all();
    sys.refresh_memory();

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

    let ram_guardrail_warning = if avail_gb < min_free_gb {
        Some(format!(
            "RAM Guardrail: Only {:.1} GB free (threshold {:.1} GB). Close a few tabs or use gemma4:e2b to prevent lag.",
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

    let x_ratio = ((pos.x - m_pos.x) as f64 / (m_size.width.max(1) as f64)).clamp(0.0, 0.96);
    let y_ratio = ((pos.y - m_pos.y) as f64 / (m_size.height.max(1) as f64)).clamp(0.0, 0.94);

    let state = app.state::<AppState>();
    let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
    settings.monitor_anchor = Some(MonitorAnchor {
        monitor_name: m_name,
        x_ratio,
        y_ratio,
    });
    save_settings_to_disk(&settings)?;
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
        let (rx, ry) = match anchor {
            Some(a) => (a.x_ratio, a.y_ratio),
            None => (0.88, 0.78),
        };
        let x = m_pos.x + ((m_size.width as f64) * rx) as i32;
        let y = m_pos.y + ((m_size.height as f64) * ry) as i32;
        let _ = mascot.set_position(PhysicalPosition::new(x, y));
    }
}

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static HUD_LAST_SHOWN_MS: AtomicU64 = AtomicU64::new(0);
static HUD_LAST_HIDDEN_MS: AtomicU64 = AtomicU64::new(0);
static MENU_LAST_SHOWN_MS: AtomicU64 = AtomicU64::new(0);
static MENU_LAST_HIDDEN_MS: AtomicU64 = AtomicU64::new(0);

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

/// Opens the separate Command HUD anchored neatly beside Rom on whichever monitor Rom currently sits on.
pub fn show_hud_anchored(app: &AppHandle, tab: Option<&str>) -> Result<(), String> {
    let mascot = app
        .get_webview_window("mascot")
        .ok_or_else(|| "Mascot window missing".to_string())?;
    let hud = app
        .get_webview_window("hud")
        .ok_or_else(|| "HUD window missing".to_string())?;

    let m_pos = mascot.outer_position().map_err(|e| e.to_string())?;
    let m_size = mascot.outer_size().map_err(|e| e.to_string())?;
    let hud_size = hud.outer_size().map_err(|e| e.to_string())?;

    if let Ok(Some(mon)) = mascot.current_monitor() {
        let mon_pos = mon.position();
        let mon_size = mon.size();
        let gap = 14i32;

        // Prefer opening to the left of Rom if Rom is on the right half; otherwise open to the right
        let mut target_x = if m_pos.x - mon_pos.x > (mon_size.width as i32) / 2 {
            m_pos.x - (hud_size.width as i32) - gap
        } else {
            m_pos.x + (m_size.width as i32) + gap
        };

        // Clamp strictly inside the active monitor's bounds
        let min_x = mon_pos.x + 12;
        let max_x = mon_pos.x + (mon_size.width as i32) - (hud_size.width as i32) - 12;
        target_x = target_x.clamp(min_x, max_x.max(min_x));

        let mut target_y = m_pos.y + (m_size.height as i32) - (hud_size.height as i32);
        let min_y = mon_pos.y + 12;
        let max_y = mon_pos.y + (mon_size.height as i32) - (hud_size.height as i32) - 48;
        target_y = target_y.clamp(min_y, max_y.max(min_y));

        let _ = hud.set_position(PhysicalPosition::new(target_x, target_y));
    }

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

    // Hide any floating thought cloud when opening the full HUD
    if let Some(cloud) = app.get_webview_window("cloud") {
        let _ = cloud.hide();
    }

    HUD_LAST_SHOWN_MS.store(now_epoch_ms(), Ordering::Relaxed);
    let _ = hud.show();
    let _ = hud.set_focus();
    Ok(())
}

/// Anchors the compact right-click Quick Command Menu neatly beside Rom on whichever monitor Rom sits on.
pub fn show_quick_menu_anchored(app: &AppHandle) -> Result<(), String> {
    let mascot = app
        .get_webview_window("mascot")
        .ok_or_else(|| "Mascot window missing".to_string())?;
    let menu = app
        .get_webview_window("quickmenu")
        .ok_or_else(|| "Quick menu window missing".to_string())?;

    let m_pos = mascot.outer_position().map_err(|e| e.to_string())?;
    let m_size = mascot.outer_size().map_err(|e| e.to_string())?;
    let menu_size = menu.outer_size().map_err(|e| e.to_string())?;

    if let Ok(Some(mon)) = mascot.current_monitor() {
        let mon_pos = mon.position();
        let mon_size = mon.size();
        let gap = 10i32;

        let mut target_x = if m_pos.x - mon_pos.x > (mon_size.width as i32) / 2 {
            m_pos.x - (menu_size.width as i32) - gap
        } else {
            m_pos.x + (m_size.width as i32) + gap
        };

        let min_x = mon_pos.x + 10;
        let max_x = mon_pos.x + (mon_size.width as i32) - (menu_size.width as i32) - 10;
        target_x = target_x.clamp(min_x, max_x.max(min_x));

        let mut target_y = m_pos.y + (m_size.height as i32) - (menu_size.height as i32);
        let min_y = mon_pos.y + 10;
        let max_y = mon_pos.y + (mon_size.height as i32) - (menu_size.height as i32) - 48;
        target_y = target_y.clamp(min_y, max_y.max(min_y));

        let _ = menu.set_position(PhysicalPosition::new(target_x, target_y));
    }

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
            let w = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1920);
            let h = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1080);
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
pub fn capture_screen_region(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<CaptureResult, String> {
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
            let hbm = CreateCompatibleBitmap(hdc_screen, w, h);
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
            if blt_ok {
                GetDIBits(
                    hdc_mem,
                    hbm,
                    0,
                    h as u32,
                    Some(bgra.as_mut_ptr() as *mut _),
                    &mut bmi,
                    DIB_RGB_COLORS,
                );
            }

            SelectObject(hdc_mem, old_obj);
            let _ = DeleteObject(hbm);
            let _ = DeleteDC(hdc_mem);
            ReleaseDC(None, hdc_screen);

            if !blt_ok {
                return Err("Screen capture failed".to_string());
            }

            // Convert BGRA -> RGBA and check if the frame is solid black (Cordon capture protection!)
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
            let mut png_bytes = Vec::new();
            img.write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
                .map_err(|e| e.to_string())?;

            let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
            Ok(CaptureResult {
                image_base64: b64,
                black_frame_detected,
                width: w as u32,
                height: h as u32,
            })
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (x, y);
        Err(format!("Screen capture is Windows-only ({}x{})", w, h))
    }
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

/// Global Multi-Monitor Cursor Gaze Tracker (~0% CPU):
/// Watches your mouse pointer across ALL 3-5 monitors (up/down/left/right) and emits smooth
/// normalized gaze vectors (-1..+1) relative to Rom's current position so Rom's eyes follow you!
pub fn spawn_global_cursor_gaze(app: AppHandle) {
    thread::spawn(move || {
        let mut last_cursor = (0i32, 0i32);
        let mut last_emitted = (0.0f64, 0.0f64);

        loop {
            thread::sleep(Duration::from_millis(55)); // ~18fps smooth low-CPU eye tracking

            let Some(mascot) = app.get_webview_window("mascot") else {
                continue;
            };
            if !mascot.is_visible().unwrap_or(false) {
                thread::sleep(Duration::from_millis(250));
                continue;
            }

            #[cfg(target_os = "windows")]
            let cursor = {
                use windows::Win32::Foundation::POINT;
                use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
                let mut pt = POINT::default();
                unsafe {
                    if GetCursorPos(&mut pt).is_ok() {
                        Some((pt.x, pt.y))
                    } else {
                        None
                    }
                }
            };
            #[cfg(not(target_os = "windows"))]
            let cursor: Option<(i32, i32)> = None;

            let Some((cx, cy)) = cursor else {
                continue;
            };

            if (cx - last_cursor.0).abs() < 4 && (cy - last_cursor.1).abs() < 4 {
                continue;
            }
            last_cursor = (cx, cy);

            if let (Ok(m_pos), Ok(m_size)) = (mascot.outer_position(), mascot.outer_size()) {
                let center_x = m_pos.x as f64 + (m_size.width as f64) * 0.5;
                let center_y = m_pos.y as f64 + (m_size.height as f64) * 0.5;
                let dx = (cx as f64) - center_x;
                let dy = (cy as f64) - center_y;

                // Soft tanh falloff so eyes track smoothly both near Rom and across 3-5 monitors
                let gx = (dx / 520.0).tanh().clamp(-1.0, 1.0);
                let gy = (dy / 360.0).tanh().clamp(-1.0, 1.0);

                if (gx - last_emitted.0).abs() > 0.03 || (gy - last_emitted.1).abs() > 0.03 {
                    last_emitted = (gx, gy);
                    let _ = app.emit("rom://cursor-gaze", CursorGazeEvent { x: gx, y: gy });
                }
            }
        }
    });
}

/// Captures the most recent non-Rom application window you were working on across any monitor,
/// so clicking "See My Screen" lets Rom immediately see & help with what you're looking at!
pub fn capture_last_work_window(app: &AppHandle) -> Result<ActiveWindowCapture, String> {
    let title_hint = app
        .state::<AppState>()
        .active_context
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|c| c.window_title.clone()))
        .unwrap_or_default();

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowRect, GetWindowTextLengthW, GetWindowTextW, IsIconic,
            IsWindowVisible,
        };

        struct Target {
            needle: String,
            rect: Option<RECT>,
            matched_title: String,
        }

        unsafe extern "system" fn find_rect(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return BOOL(1);
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return BOOL(1);
            }
            let mut buf = vec![0u16; (len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            let title = String::from_utf16_lossy(&buf[..copied as usize]);
            let t_low = title.to_lowercase();
            if t_low.starts_with("rom") {
                return BOOL(1);
            }
            let ctx = &mut *(lparam.0 as *mut Target);
            if !ctx.needle.is_empty() && t_low.contains(&ctx.needle) {
                let mut r = RECT::default();
                if GetWindowRect(hwnd, &mut r).is_ok()
                    && (r.right - r.left) > 120
                    && (r.bottom - r.top) > 120
                {
                    ctx.rect = Some(r);
                    ctx.matched_title = title;
                    return BOOL(0);
                }
            }
            BOOL(1)
        }

        let mut target = Target {
            needle: title_hint.to_lowercase(),
            rect: None,
            matched_title: title_hint.clone(),
        };

        unsafe {
            let _ = EnumWindows(Some(find_rect), LPARAM(&mut target as *mut _ as isize));
        }

        let (x, y, w, h, label) = if let Some(r) = target.rect {
            (
                r.left,
                r.top,
                (r.right - r.left).clamp(160, 2560),
                (r.bottom - r.top).clamp(160, 1440),
                target.matched_title,
            )
        } else {
            // Fallback: capture the monitor where the mouse cursor currently sits
            let (vx, vy, vw, vh) = get_virtual_screen_bounds();
            (vx, vy, vw.min(1920), vh.min(1080), "Active Screen".to_string())
        };

        let cap = capture_screen_region(x, y, w, h)?;
        Ok(ActiveWindowCapture {
            window_title: label,
            image_base64: cap.image_base64,
            black_frame_detected: cap.black_frame_detected,
            width: cap.width,
            height: cap.height,
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = title_hint;
        Err("Active window capture is Windows-only.".to_string())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThoughtCloudPayload {
    pub kind: String,     // "clipboard" | "hint" | "update"
    pub title: String,
    pub preview: String,
    pub full_text: String,
}

/// Shows the small translucent Thought-Cloud bubble right above Rom WITHOUT stealing keyboard focus.
/// If the user ignores it, it fades away quietly — never popping open the big HUD window!
pub fn show_thought_cloud_anchored(app: &AppHandle, payload: ThoughtCloudPayload) -> Result<(), String> {
    // Never interrupt if the full HUD is already visible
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

    let m_pos = mascot.outer_position().map_err(|e| e.to_string())?;
    let m_size = mascot.outer_size().map_err(|e| e.to_string())?;
    let c_size = cloud.outer_size().map_err(|e| e.to_string())?;

    if let Ok(Some(mon)) = mascot.current_monitor() {
        let mon_pos = mon.position();
        let mon_size = mon.size();

        // Center horizontally over Rom, clamped neatly inside monitor bounds
        let raw_x = m_pos.x + (m_size.width as i32) / 2 - (c_size.width as i32) / 2;
        let min_x = mon_pos.x + 10;
        let max_x = mon_pos.x + (mon_size.width as i32) - (c_size.width as i32) - 10;
        let target_x = raw_x.clamp(min_x, max_x.max(min_x));

        // Prefer floating right ABOVE Rom; if near top edge, float just below
        let above_y = m_pos.y - (c_size.height as i32) + 4;
        let below_y = m_pos.y + (m_size.height as i32) - 4;
        let target_y = if above_y >= mon_pos.y + 8 {
            above_y
        } else {
            below_y.min(mon_pos.y + (mon_size.height as i32) - (c_size.height as i32) - 48)
        };

        let _ = cloud.set_position(PhysicalPosition::new(target_x, target_y));
    }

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

                if let Ok(mut cb) = arboard::Clipboard::new() {
                    if let Ok(text) = cb.get_text() {
                        let trimmed = text.trim().to_string();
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
                                elapsed_ms >= 100 && elapsed_ms <= 650 && trimmed == last_text;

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
