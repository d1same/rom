mod ollama;
mod state;
mod tray;
mod voice;
mod win32;

use state::{save_settings_to_disk, AppState, RomSettings};
use tauri::{AppHandle, Emitter, Manager, PhysicalSize, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub fn toggle_mascot_and_hud(app: &AppHandle) {
    let Some(mascot) = app.get_webview_window("mascot") else {
        return;
    };
    let visible = mascot.is_visible().unwrap_or(false);
    if visible {
        let _ = mascot.hide();
        if let Some(hud) = app.get_webview_window("hud") {
            let _ = hud.hide();
        }
    } else {
        let _ = mascot.show();
        win32::force_dwm_repaint(&mascot);
        let _ = win32::show_hud_anchored(app, None);
    }
}

#[tauri::command]
fn get_settings(state: tauri::State<'_, AppState>) -> Result<RomSettings, String> {
    state
        .settings
        .lock()
        .map(|s| s.clone())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn update_settings(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    new_settings: RomSettings,
) -> Result<RomSettings, String> {
    let clamped_size = new_settings.mascot_size.clamp(64, 200);
    let mut updated = new_settings;
    updated.mascot_size = clamped_size;

    {
        let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
        *guard = updated.clone();
    }
    save_settings_to_disk(&updated)?;

    // Apply mascot size (window includes room for floating badges & soundwaves)
    if let Some(mascot) = app.get_webview_window("mascot") {
        let pad_size = clamped_size + 32;
        let _ = mascot.set_size(PhysicalSize::new(pad_size, pad_size));
        win32::apply_stealth_affinity(&mascot, updated.stealth_on_screen_share);
        if updated.visibility_mode == "hidden" {
            let _ = mascot.hide();
        } else if updated.visibility_mode == "always" {
            let _ = mascot.show();
        }
        win32::force_dwm_repaint(&mascot);
    }
    if let Some(hud) = app.get_webview_window("hud") {
        win32::apply_stealth_affinity(&hud, updated.stealth_on_screen_share);
    }

    tray::update_tray_visuals(&app);
    let _ = app.emit("rom://settings-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn set_mascot_state(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    mascot_state: String,
    alert_count: Option<u32>,
) -> Result<(), String> {
    {
        let mut guard = state.mascot_state.lock().map_err(|e| e.to_string())?;
        *guard = mascot_state.clone();
    }
    if let Some(cnt) = alert_count {
        if let Ok(mut c) = state.alert_count.lock() {
            *c = cnt;
        }
        let _ = app.emit("rom://alert-count", cnt);
    }
    let _ = app.emit("rom://mascot-state", mascot_state.clone());

    // Auto-Peek: if Rom is in auto_peek mode and an alert or call arrives, peek out!
    let vis_mode = state
        .settings
        .lock()
        .map(|s| s.visibility_mode.clone())
        .unwrap_or_else(|_| "always".to_string());
    if vis_mode == "auto_peek"
        && matches!(mascot_state.as_str(), "alert" | "on_call" | "on_hold")
    {
        if let Some(mascot) = app.get_webview_window("mascot") {
            let _ = mascot.show();
            win32::force_dwm_repaint(&mascot);
        }
    }

    tray::update_tray_visuals(&app);
    Ok(())
}

#[tauri::command]
fn toggle_hud(app: AppHandle, tab: Option<String>) -> Result<bool, String> {
    let Some(hud) = app.get_webview_window("hud") else {
        return Err("HUD window missing".to_string());
    };
    let is_vis = hud.is_visible().unwrap_or(false);
    if is_vis && tab.is_none() {
        let _ = hud.hide();
        Ok(false)
    } else {
        win32::show_hud_anchored(&app, tab.as_deref())?;
        Ok(true)
    }
}

#[tauri::command]
fn hide_hud(app: AppHandle) -> Result<(), String> {
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
    }
    // If in Auto-Peek mode, gently tuck mascot back into tray once HUD closes
    let vis = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.visibility_mode.clone())
        .unwrap_or_else(|_| "always".to_string());
    if vis == "auto_peek" {
        if let Some(mascot) = app.get_webview_window("mascot") {
            let _ = mascot.hide();
        }
    }
    Ok(())
}

#[tauri::command]
fn save_mascot_position(app: AppHandle) -> Result<(), String> {
    win32::save_mascot_anchor(&app)
}

#[tauri::command]
fn get_hardware_profile(state: tauri::State<'_, AppState>) -> win32::HardwareProfile {
    let min_free = state
        .settings
        .lock()
        .map(|s| s.ram_guardrail_min_free_gb)
        .unwrap_or(3.5);
    win32::get_hardware_profile(min_free)
}

#[tauri::command]
async fn check_ollama_status(
    state: tauri::State<'_, AppState>,
) -> Result<ollama::OllamaStatus, String> {
    let (url, model) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (s.ollama_url.clone(), s.ollama_model.clone())
    };
    Ok(ollama::check_status(&url, &model).await)
}

#[tauri::command]
async fn ask_ollama_stream(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    request_id: String,
    system_prompt: String,
    user_prompt: String,
    images_base64: Option<Vec<String>>,
    force_bypass_ram_guard: Option<bool>,
) -> Result<String, String> {
    let (url, model, keep_alive, num_ctx, min_free) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.ollama_url.clone(),
            s.ollama_model.clone(),
            s.ollama_keep_alive.clone(),
            s.ollama_num_ctx,
            s.ram_guardrail_min_free_gb,
        )
    };

    // 16 GB RAM Guardrail check
    if !force_bypass_ram_guard.unwrap_or(false) {
        let hw = win32::get_hardware_profile(min_free);
        if let Some(warn) = hw.ram_guardrail_warning {
            return Err(warn);
        }
    }

    let active_anim = if images_base64
        .as_ref()
        .map(|v| !v.is_empty())
        .unwrap_or(false)
    {
        "scanning"
    } else {
        "thinking"
    };
    let _ = set_mascot_state(app.clone(), state.clone(), active_anim.to_string(), None);

    let result = ollama::stream_chat(
        &app,
        &url,
        &model,
        &system_prompt,
        &user_prompt,
        images_base64,
        &keep_alive,
        num_ctx,
        &request_id,
    )
    .await;

    let _ = set_mascot_state(app.clone(), state, "idle".to_string(), None);
    result
}

#[tauri::command]
async fn unload_ollama_model(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let (url, model) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (s.ollama_url.clone(), s.ollama_model.clone())
    };
    ollama::unload_model(&url, &model).await
}

#[tauri::command]
fn start_region_snip(app: AppHandle) -> Result<(), String> {
    win32::open_snip_overlay(&app)
}

#[tauri::command]
fn complete_region_snip(
    app: AppHandle,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<win32::CaptureResult, String> {
    if let Some(snip) = app.get_webview_window("snip") {
        let _ = snip.hide();
    }
    // Brief pause so the translucent snip overlay fully clears from DWM before BitBlt
    std::thread::sleep(std::time::Duration::from_millis(65));

    let capture = win32::capture_screen_region(x, y, width, height)?;

    if let Some(mascot) = app.get_webview_window("mascot") {
        let _ = mascot.show();
    }
    let _ = win32::show_hud_anchored(&app, Some("shrink"));
    let _ = app.emit("rom://snip-captured", capture.clone());
    Ok(capture)
}

#[tauri::command]
fn cancel_region_snip(app: AppHandle) -> Result<(), String> {
    if let Some(snip) = app.get_webview_window("snip") {
        let _ = snip.hide();
    }
    Ok(())
}

#[tauri::command]
fn get_voice_status(app: AppHandle) -> voice::VoiceStatus {
    voice::get_status(&app)
}

#[tauri::command]
fn speak_text(app: AppHandle, text: String) -> Result<String, String> {
    voice::speak(app, text)
}

#[tauri::command]
fn stop_speaking(app: AppHandle) -> Result<(), String> {
    voice::stop_speaking(&app);
    Ok(())
}

#[tauri::command]
fn clear_clipboard_now() -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.set_text("").map_err(|e| e.to_string())
}

fn register_global_hotkeys(app: &AppHandle) {
    let (toggle_hk, snip_hk) = {
        let st = app.state::<AppState>();
        let s = st.settings.lock().ok();
        (
            s.as_ref()
                .map(|x| x.toggle_hotkey.clone())
                .unwrap_or_else(|| "Ctrl+Shift+Space".to_string()),
            s.as_ref()
                .map(|x| x.snip_hotkey.clone())
                .unwrap_or_else(|| "Ctrl+Shift+X".to_string()),
        )
    };

    let gs = app.global_shortcut();
    let _ = gs.on_shortcut(toggle_hk.as_str(), |app_handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            toggle_mascot_and_hud(app_handle);
        }
    });
    let _ = gs.on_shortcut(snip_hk.as_str(), |app_handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            let _ = win32::open_snip_overlay(app_handle);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env_logger::init();
    let app_state = AppState::load();

    tauri::Builder::default()
        .manage(app_state)
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let handle = app.handle().clone();

            // Apply stealth affinity & no-activate styles to mascot and HUD
            let (stealth, vis_mode, mascot_size) = {
                let st = handle.state::<AppState>();
                let s = st.settings.lock().unwrap();
                (
                    s.stealth_on_screen_share,
                    s.visibility_mode.clone(),
                    s.mascot_size.clamp(64, 200),
                )
            };

            if let Some(mascot) = handle.get_webview_window("mascot") {
                let pad_size = mascot_size + 32;
                let _ = mascot.set_size(PhysicalSize::new(pad_size, pad_size));
                win32::apply_mascot_window_styles(&mascot);
                win32::apply_stealth_affinity(&mascot, stealth);
                win32::restore_mascot_anchor(&handle);

                if vis_mode == "hidden" || vis_mode == "auto_peek" {
                    let _ = mascot.hide();
                }

                // Mitigate mixed-DPI black background glitch on monitor changes
                let m_clone = mascot.clone();
                mascot.on_window_event(move |event| {
                    if let WindowEvent::ScaleFactorChanged { .. } = event {
                        win32::force_dwm_repaint(&m_clone);
                    }
                });
            }

            if let Some(hud) = handle.get_webview_window("hud") {
                win32::apply_stealth_affinity(&hud, stealth);
            }

            let _ = tray::setup_tray(&handle);
            register_global_hotkeys(&handle);
            win32::spawn_double_copy_watcher(handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            update_settings,
            set_mascot_state,
            toggle_hud,
            hide_hud,
            save_mascot_position,
            get_hardware_profile,
            check_ollama_status,
            ask_ollama_stream,
            unload_ollama_model,
            start_region_snip,
            complete_region_snip,
            cancel_region_snip,
            get_voice_status,
            speak_text,
            stop_speaking,
            clear_clipboard_now,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Rom");
}
