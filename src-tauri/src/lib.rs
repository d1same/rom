mod actions;
mod ai_requests;
mod audio;
mod automation;
mod awareness;
mod brain;
mod cloud_ai;
mod db;
mod diag;
mod engine;
mod jarvis_tools;
mod observer;
mod ocr;
mod ollama;
mod policy;
mod scheduler;
mod security;
mod session;
mod skills;
mod state;
mod tray;
mod uia;
mod updater;
mod voice;
mod win32;

use state::{
    save_settings_to_disk, ActiveWindowContext, AppState, ContextAnchor, PinnedOcrZone,
    RecentActivityItem, RomSettings,
};
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub fn toggle_mascot_and_hud(app: &AppHandle) {
    let Some(mascot) = app.get_webview_window("mascot") else {
        return;
    };
    let visible = mascot.is_visible().unwrap_or(false);
    if visible {
        session::hide(&mascot);
        if let Some(hud) = app.get_webview_window("hud") {
            session::hide(&hud);
        }
    } else {
        let _ = mascot.show();
        win32::force_dwm_repaint(&mascot);
        let _ = win32::show_hud_anchored(app, None);
    }
}

// =========================================================================
// SETTINGS, WINDOW & MASCOT COMMANDS
// =========================================================================

#[tauri::command]
fn get_settings(state: tauri::State<'_, AppState>) -> Result<RomSettings, String> {
    state
        .settings
        .lock()
        .map(|s| s.redacted_for_frontend())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn update_settings(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    new_settings: RomSettings,
) -> Result<RomSettings, String> {
    let clamped_size = new_settings.mascot_size.clamp(64, 200);
    let validated_ollama_url = security::validate_loopback_url(&new_settings.ollama_url)?;
    let validated_lan_url = if new_settings.lan_server_url.trim().is_empty() {
        String::new()
    } else {
        security::validate_private_lan_url(&new_settings.lan_server_url)?
    };
    let validated_brain_path = if new_settings.second_brain_path.trim().is_empty() {
        state::default_second_brain_path()
    } else {
        policy::validate_safe_user_file_path(std::path::Path::new(&new_settings.second_brain_path))?;
        new_settings.second_brain_path.trim().to_string()
    };
    let mut updated = new_settings;
    updated.mascot_size = clamped_size;
    updated.ollama_url = validated_ollama_url;
    updated.lan_server_url = validated_lan_url;
    updated.second_brain_path = validated_brain_path;

    let hotkeys_changed = {
        let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
        // If frontend echoes the masked sentinel, preserve the real decrypted tokens in Rust state
        if updated.github_update_token == security::TOKEN_MASK_SENTINEL {
            updated.github_update_token = guard.github_update_token.clone();
        }
        if updated.gemini_api_key == security::TOKEN_MASK_SENTINEL {
            updated.gemini_api_key = guard.gemini_api_key.clone();
        }
        if updated.lan_server_api_key == security::TOKEN_MASK_SENTINEL {
            updated.lan_server_api_key = guard.lan_server_api_key.clone();
        }
        let changed = guard.toggle_hotkey != updated.toggle_hotkey
            || guard.ask_hotkey != updated.ask_hotkey
            || guard.snip_hotkey != updated.snip_hotkey
            || guard.brain_dump_hotkey != updated.brain_dump_hotkey;
        *guard = updated.clone();
        changed
    };
    save_settings_to_disk(&updated)?;
    // If user switched to Google Gemini or Home GPU Server, cleanly unload local llama-server to free RAM
    if (updated.cloud_provider == "gemini" && !updated.gemini_api_key.trim().is_empty())
        || (updated.cloud_provider == "lan_server" && !updated.lan_server_url.trim().is_empty())
    {
        engine::stop_llama_server();
    }
    if hotkeys_changed {
        register_global_hotkeys(&app);
    }

    if let Some(mascot) = app.get_webview_window("mascot") {
        // Use LogicalSize so 125%/150%/175% Windows DPI scaling never clips the mascot frame!
        let pad_size = (clamped_size + 20) as f64;
        let _ = mascot.set_size(LogicalSize::new(pad_size, pad_size));
        win32::apply_stealth_affinity(&mascot, updated.stealth_on_screen_share);
        if updated.visibility_mode == "hidden" {
            session::hide(&mascot);
        } else if updated.visibility_mode == "always" {
            let _ = mascot.show();
        }
        win32::force_dwm_repaint(&mascot);
    }
    if let Some(hud) = app.get_webview_window("hud") {
        win32::apply_stealth_affinity(&hud, updated.stealth_on_screen_share);
    }
    if let Some(settings_win) = app.get_webview_window("settings") {
        win32::apply_stealth_affinity(&settings_win, updated.stealth_on_screen_share);
    }
    if let Some(menu) = app.get_webview_window("quickmenu") {
        win32::apply_stealth_affinity(&menu, updated.stealth_on_screen_share);
    }
    if let Some(cloud) = app.get_webview_window("cloud") {
        win32::apply_stealth_affinity(&cloud, updated.stealth_on_screen_share);
    }
    if let Some(overlay) = app.get_webview_window("overlay") {
        win32::apply_stealth_affinity(&overlay, updated.stealth_on_screen_share);
    }

    tray::update_tray_visuals(&app);
    let safe_for_ui = updated.redacted_for_frontend();
    let _ = app.emit("rom://settings-updated", safe_for_ui.clone());
    Ok(safe_for_ui)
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

    let vis_mode = state
        .settings
        .lock()
        .map(|s| s.visibility_mode.clone())
        .unwrap_or_else(|_| "always".to_string());
    if vis_mode == "auto_peek" && matches!(mascot_state.as_str(), "alert" | "on_call" | "on_hold") {
        if let Some(mascot) = app.get_webview_window("mascot") {
            let _ = mascot.show();
            win32::force_dwm_repaint(&mascot);
        }
    }

    tray::update_tray_visuals(&app);
    Ok(())
}

#[tauri::command]
fn set_focus_sprint_active(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    active: bool,
) -> Result<(), String> {
    state.focus_sprint_active.store(active, Ordering::SeqCst);
    let anim = if active { "focus_sprint" } else { "idle" };
    set_mascot_state(app, state, anim.to_string(), None)
}

#[tauri::command]
fn trigger_mascot_trick(app: AppHandle, trick: String) -> Result<(), String> {
    let valid = match trick.as_str() {
        "spin360" | "flip360" | "stretch" | "peek" | "dance" => trick,
        _ => "spin360".to_string(),
    };
    let _ = app.emit("rom://mascot-trick", valid);
    Ok(())
}

#[tauri::command]
fn toggle_hud(app: AppHandle, tab: Option<String>) -> Result<bool, String> {
    let Some(hud) = app.get_webview_window("hud") else {
        return Err("HUD window missing".to_string());
    };
    let is_vis = hud.is_visible().unwrap_or(false);
    if is_vis && tab.is_none() {
        session::hide(&hud);
        Ok(false)
    } else if !is_vis && tab.is_none() && win32::hud_hidden_recently_ms(260) {
        // Clicking mascot immediately after focus-blur hid the HUD should stay closed (no bounce)
        Ok(false)
    } else {
        win32::show_hud_anchored(&app, tab.as_deref())?;
        Ok(true)
    }
}

#[tauri::command]
fn set_hud_pinned(state: tauri::State<'_, AppState>, pinned: bool) -> bool {
    state.hud_pinned.store(pinned, Ordering::SeqCst);
    pinned
}

#[tauri::command]
fn hide_hud(app: AppHandle) -> Result<(), String> {
    if let Some(hud) = app.get_webview_window("hud") {
        session::hide(&hud);
    }
    let vis = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.visibility_mode.clone())
        .unwrap_or_else(|_| "always".to_string());
    if vis == "auto_peek" {
        if let Some(mascot) = app.get_webview_window("mascot") {
            session::hide(&mascot);
        }
    }
    Ok(())
}

#[tauri::command]
fn toggle_quick_menu(app: AppHandle) -> Result<bool, String> {
    let Some(menu) = app.get_webview_window("quickmenu") else {
        return Err("Quick menu window missing".to_string());
    };
    if menu.is_visible().unwrap_or(false) {
        win32::mark_menu_hidden();
        let _ = menu.hide();
        Ok(false)
    } else if win32::menu_hidden_recently_ms(260) {
        Ok(false)
    } else {
        win32::show_quick_menu_anchored(&app)?;
        Ok(true)
    }
}

#[tauri::command]
fn hide_quick_menu(app: AppHandle) -> Result<(), String> {
    if let Some(menu) = app.get_webview_window("quickmenu") {
        win32::mark_menu_hidden();
        let _ = menu.hide();
    }
    Ok(())
}

#[tauri::command]
fn resize_hud_window(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    win32::resize_hud_window(&app, width, height)
}

#[tauri::command]
fn set_hud_full_view(app: AppHandle, full_view: bool) -> Result<bool, String> {
    win32::set_hud_full_view(&app, full_view)
}

#[tauri::command]
fn open_settings_window(app: AppHandle, section: Option<String>) -> Result<(), String> {
    win32::show_settings_window(&app, section.as_deref())
}

#[tauri::command]
fn hide_settings_window(app: AppHandle) -> Result<(), String> {
    if let Some(settings_win) = app.get_webview_window("settings") {
        let _ = settings_win.hide();
    }
    Ok(())
}

#[tauri::command]
fn minimize_settings_window(app: AppHandle) -> Result<(), String> {
    if let Some(settings_win) = app.get_webview_window("settings") {
        let _ = settings_win.minimize();
    }
    Ok(())
}

#[tauri::command]
fn hide_all_to_tray(app: AppHandle) -> Result<(), String> {
    for label in ["cloud", "quickmenu", "hud", "settings", "mascot"] {
        if let Some(w) = app.get_webview_window(label) {
            session::hide(&w);
        }
    }
    Ok(())
}

#[tauri::command]
fn hide_thought_cloud(app: AppHandle) -> Result<(), String> {
    if let Some(cloud) = app.get_webview_window("cloud") {
        let _ = cloud.hide();
    }
    Ok(())
}

#[tauri::command]
fn accept_thought_cloud(
    app: AppHandle,
    mode: String,
    text: String,
) -> Result<(), String> {
    if let Some(cloud) = app.get_webview_window("cloud") {
        let _ = cloud.hide();
    }
    let tab = match mode.as_str() {
        "reply" => "reply",
        "fix" => "fix",
        "ask" => "chat",
        _ => "shrink",
    };
    win32::show_hud_anchored(&app, Some(tab))?;
    let _ = app.emit(
        "rom://double-copy",
        win32::DoubleCopyEvent {
            text,
            mode: Some(if mode == "ask" { "ask".to_string() } else { tab.to_string() }),
        },
    );
    Ok(())
}

#[tauri::command]
fn get_recent_activity(state: tauri::State<'_, AppState>) -> Vec<RecentActivityItem> {
    state
        .recent_activity
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn get_active_alert_count() -> u32 {
    db::count_active_radar()
}

#[tauri::command]
fn save_mascot_position(app: AppHandle) -> Result<(), String> {
    win32::save_mascot_anchor(&app)
}

#[tauri::command]
fn focus_window_beacon(query: String) -> bool {
    win32::focus_window_beacon(&query)
}

#[tauri::command]
fn get_active_context(state: tauri::State<'_, AppState>) -> Option<ActiveWindowContext> {
    state.active_context.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn get_context_anchor(state: tauri::State<'_, AppState>) -> Option<ContextAnchor> {
    state.last_work_anchor.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn clear_context_anchor(state: tauri::State<'_, AppState>) {
    if let Ok(mut g) = state.last_work_anchor.lock() {
        *g = None;
    }
}

#[tauri::command]
async fn inspect_target_window(
    state: tauri::State<'_, AppState>,
    delay_ms: Option<u64>,
) -> Result<observer::WindowInspection, String> {
    let known = state
        .settings
        .lock()
        .map(|s| s.known_clients.clone())
        .unwrap_or_default();
    let d = delay_ms.unwrap_or(3000);
    tokio::task::spawn_blocking(move || observer::inspect_window_after_delay(d, &known))
        .await
        .map_err(|e| e.to_string())?
}

// =========================================================================
// OLLAMA LOCAL AI & HARDWARE COMMANDS
// =========================================================================

#[tauri::command]
async fn get_hardware_profile(state: tauri::State<'_, AppState>) -> Result<win32::HardwareProfile, String> {
    let min_free = state
        .settings
        .lock()
        .map(|s| s.ram_guardrail_min_free_gb)
        .unwrap_or(1.0);
    tokio::task::spawn_blocking(move || win32::get_hardware_profile(min_free))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_ollama_status(
    state: tauri::State<'_, AppState>,
) -> Result<ollama::OllamaStatus, String> {
    let (backend, url, model, cloud_provider, gemini_model, has_gemini_key, lan_url, lan_model, lan_key) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.ai_backend.clone(),
            s.ollama_url.clone(),
            s.ollama_model.clone(),
            s.cloud_provider.clone(),
            s.gemini_model.clone(),
            !s.gemini_api_key.trim().is_empty(),
            s.lan_server_url.clone(),
            s.lan_server_model.clone(),
            s.lan_server_api_key.clone(),
        )
    };
    if cloud_provider == "lan_server" {
        return Ok(ollama::check_lan_server_status(&lan_url, &lan_model, &lan_key).await);
    }
    if cloud_provider == "gemini" {
        let gm = if gemini_model.trim().is_empty() {
            "gemini-2.5-flash".to_string()
        } else {
            gemini_model
        };
        return Ok(ollama::OllamaStatus {
            reachable: has_gemini_key,
            installed_locally: true,
            installed_models: vec![gm.clone()],
            active_model: format!("Google {}", gm),
            active_model_installed: has_gemini_key,
            error: if has_gemini_key {
                None
            } else {
                Some("Paste your Google AI Studio API key in Settings -> Brain & Safety.".to_string())
            },
        });
    }
    if backend == "builtin_llama" {
        let es = engine::get_engine_status(&model, &backend);
        let last_err = engine::get_last_progress().and_then(|p| p.error);
        return Ok(ollama::OllamaStatus {
            reachable: es.engine_installed && es.active_model_installed,
            installed_locally: es.engine_installed,
            installed_models: es.installed_models,
            active_model: es.active_model,
            active_model_installed: es.active_model_installed,
            error: if es.active_model_installed {
                None
            } else if let Some(err) = last_err {
                Some(err)
            } else if engine::is_downloading() {
                Some("Downloading built-in AI model directly from Hugging Face...".to_string())
            } else {
                Some("Model not downloaded yet — click Download from HF to install automatically.".to_string())
            },
        });
    }
    Ok(ollama::check_status(&url, &model).await)
}

#[tauri::command]
fn get_model_progress() -> Option<ollama::ModelProgressEvent> {
    engine::get_last_progress()
}

#[tauri::command]
async fn test_gemini_connection(
    state: tauri::State<'_, AppState>,
    api_key_override: Option<String>,
    model_override: Option<String>,
) -> Result<cloud_ai::GeminiTestResult, String> {
    let (saved_key, saved_model) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (s.gemini_api_key.clone(), s.gemini_model.clone())
    };
    let raw_key = api_key_override.unwrap_or_default();
    let key = if raw_key.trim().is_empty() || raw_key.trim() == security::TOKEN_MASK_SENTINEL {
        saved_key
    } else {
        raw_key
    };
    let model = model_override
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(saved_model);
    cloud_ai::test_gemini_connection(&key, &model).await
}

#[tauri::command]
async fn list_gemini_models(
    state: tauri::State<'_, AppState>,
    api_key_override: Option<String>,
) -> Result<Vec<cloud_ai::GeminiModelOption>, String> {
    let saved_key = state
        .settings
        .lock()
        .map_err(|e| e.to_string())?
        .gemini_api_key
        .clone();
    let raw_key = api_key_override.unwrap_or_default();
    let key = if raw_key.trim().is_empty() || raw_key.trim() == security::TOKEN_MASK_SENTINEL {
        saved_key
    } else {
        raw_key
    };
    cloud_ai::list_gemini_models(&key).await
}

#[tauri::command]
async fn test_lan_server_connection(
    state: tauri::State<'_, AppState>,
    url_override: Option<String>,
    model_override: Option<String>,
    api_key_override: Option<String>,
) -> Result<ollama::LanServerTestResult, String> {
    let (saved_url, saved_model, saved_key) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.lan_server_url.clone(),
            s.lan_server_model.clone(),
            s.lan_server_api_key.clone(),
        )
    };
    let url = url_override
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| saved_url.clone());
    let model = model_override
        .filter(|m| !m.trim().is_empty())
        .or_else(|| if saved_model.trim().is_empty() { None } else { Some(saved_model) });
    let raw_key = api_key_override.unwrap_or_default();
    let same_target = url.trim().trim_end_matches('/').eq_ignore_ascii_case(saved_url.trim().trim_end_matches('/'));
    // Confused-deputy guard: NEVER send the DPAPI-decrypted saved_key to a different host/URL override!
    let api_key = if raw_key.trim() == security::TOKEN_MASK_SENTINEL {
        if same_target { saved_key } else { String::new() }
    } else if raw_key.trim().is_empty() {
        String::new()
    } else {
        raw_key
    };
    ollama::test_lan_server_connection(&url, model.as_deref(), &api_key).await
}

#[tauri::command]
async fn list_lan_server_models(
    state: tauri::State<'_, AppState>,
    url_override: Option<String>,
    api_key_override: Option<String>,
) -> Result<Vec<ollama::LanModelOption>, String> {
    let (saved_url, saved_key) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (s.lan_server_url.clone(), s.lan_server_api_key.clone())
    };
    let url = url_override
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| saved_url.clone());
    let raw_key = api_key_override.unwrap_or_default();
    let same_target = url.trim().trim_end_matches('/').eq_ignore_ascii_case(saved_url.trim().trim_end_matches('/'));
    let api_key = if raw_key.trim() == security::TOKEN_MASK_SENTINEL || raw_key.trim().is_empty() {
        if same_target { saved_key } else { String::new() }
    } else {
        raw_key
    };
    let (_, models) = ollama::probe_lan_server_models(&url, &api_key).await?;
    Ok(models)
}

#[tauri::command]
fn cancel_ai_request(window: tauri::WebviewWindow, request_id: String) -> bool {
    ai_requests::cancel(window.label(), request_id)
}

#[tauri::command]
async fn ask_ollama_stream(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request_id: String,
    system_prompt: String,
    user_prompt: String,
    images_base64: Option<Vec<String>>,
    force_bypass_ram_guard: Option<bool>,
) -> Result<String, String> {
    let request = ai_requests::Request::start(window.label(), &request_id)?;
    stream_chat(app, state, request, request_id, system_prompt, user_prompt, images_base64, force_bypass_ram_guard).await
}

async fn stream_chat(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    request: ai_requests::Request,
    request_id: String,
    system_prompt: String,
    user_prompt: String,
    images_base64: Option<Vec<String>>,
    force_bypass_ram_guard: Option<bool>,
) -> Result<String, String> {
    let (
        backend,
        url,
        model,
        keep_alive,
        num_ctx,
        min_free,
        cloud_provider,
        gemini_model,
        gemini_key,
        lan_url,
        lan_model,
        lan_key,
    ) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.ai_backend.clone(),
            s.ollama_url.clone(),
            s.ollama_model.clone(),
            s.ollama_keep_alive.clone(),
            s.ollama_num_ctx,
            s.ram_guardrail_min_free_gb,
            s.cloud_provider.clone(),
            s.gemini_model.clone(),
            s.gemini_api_key.clone(),
            s.lan_server_url.clone(),
            s.lan_server_model.clone(),
            s.lan_server_api_key.clone(),
        )
    };

    if request_id.starts_with("follow-") && cloud_provider != "local" {
        return Err("Live screen text can only use a local model.".into());
    }
    let active_anim = if images_base64.as_ref().map(|v| !v.is_empty()).unwrap_or(false) {
        "scanning"
    } else {
        "thinking"
    };
    let _ = set_mascot_state(app.clone(), state.clone(), active_anim.to_string(), None);

    // Strictly honor the user's selected AI provider — NEVER silently jump between providers!
    if cloud_provider == "lan_server" {
        let res = request.run(ollama::stream_lan_chat(
            &app,
            &lan_url,
            &lan_model,
            &lan_key,
            &system_prompt,
            &user_prompt,
            images_base64,
            num_ctx,
            &request_id,
        )).await?;
        if !request_id.starts_with("agent-")
            && !state.is_speaking.load(std::sync::atomic::Ordering::Relaxed)
        {
            let restore = if state.focus_sprint_active.load(Ordering::Relaxed) {
                "focus_sprint"
            } else {
                "idle"
            };
            let _ = set_mascot_state(app.clone(), state.clone(), restore.to_string(), None);
        }
        return res;
    }

    if cloud_provider == "gemini" {
        let res = request.run(cloud_ai::stream_gemini(
            &app,
            &gemini_key,
            &gemini_model,
            &system_prompt,
            &user_prompt,
            images_base64,
            &request_id,
        )).await?;
        if !request_id.starts_with("agent-")
            && !state.is_speaking.load(std::sync::atomic::Ordering::Relaxed)
        {
            let restore = if state.focus_sprint_active.load(Ordering::Relaxed) {
                "focus_sprint"
            } else {
                "idle"
            };
            let _ = set_mascot_state(app.clone(), state.clone(), restore.to_string(), None);
        }
        return res.map_err(|e| e.trim_start_matches("NETWORK_ERROR: ").to_string());
    }

    let result = request.run(async {
        let already_loaded = backend == "builtin_llama" && engine::is_server_running_for(&model);
        if !already_loaded && min_free > 0.0 && !force_bypass_ram_guard.unwrap_or(false) {
            let hw = win32::get_hardware_profile(min_free);
            if let Some(warn) = hw.ram_guardrail_warning {
                return Err(warn);
            }
        }

        if backend == "builtin_llama" {
            engine::stream_chat_builtin(
                &app, &model, &system_prompt, &user_prompt, images_base64, num_ctx, &request_id,
            ).await
        } else {
            ollama::stream_chat(
                &app, &url, &model, &system_prompt, &user_prompt, images_base64, &keep_alive,
                num_ctx, &request_id,
            ).await
        }
    }).await?;

    // Piper uses the atomic flag. WebView speech reports playback through the mascot.
    if !state.is_speaking.load(Ordering::Relaxed)
        && state.mascot_state.lock().is_ok_and(|m| *m != "speaking")
    {
        let restore = if state.focus_sprint_active.load(Ordering::Relaxed) {
            "focus_sprint"
        } else {
            "idle"
        };
        let _ = set_mascot_state(app.clone(), state, restore.to_string(), None);
    }
    result
}

/// Native structured tool-calling JARVIS turn (Ollama `tools[]` & Gemini `functionDeclarations`).
#[tauri::command]
async fn ask_jarvis_turn(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request_id: String,
    system_prompt: String,
    history: Vec<jarvis_tools::JarvisChatMessage>,
    user_prompt: String,
    images_base64: Option<Vec<String>>,
    enable_tools: Option<bool>,
) -> Result<jarvis_tools::JarvisTurnResponse, String> {
    let request = ai_requests::Request::start(window.label(), &request_id)?;
    let (
        cloud_provider,
        gemini_model,
        gemini_key,
        lan_url,
        lan_model,
        lan_key,
        num_ctx,
        allow_actions,
        memory_enabled,
        auto_web_search,
    ) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (
            s.cloud_provider.clone(),
            s.gemini_model.clone(),
            s.gemini_api_key.clone(),
            s.lan_server_url.clone(),
            s.lan_server_model.clone(),
            s.lan_server_api_key.clone(),
            s.ollama_num_ctx,
            s.allow_actions,
            s.memory_enabled,
            s.auto_web_search,
        )
    };

    let use_tools = enable_tools.unwrap_or(true);
    let active_anim = if images_base64.as_ref().map(|v| !v.is_empty()).unwrap_or(false) {
        "scanning"
    } else {
        "thinking"
    };
    let _ = set_mascot_state(app.clone(), state.clone(), active_anim.to_string(), None);

    if cloud_provider == "lan_server" {
        let tools = use_tools.then(|| ollama::lan_tools(allow_actions, memory_enabled, auto_web_search));
        let res = request.run(ollama::stream_lan_jarvis_turn(
            &app,
            &lan_url,
            &lan_model,
            &lan_key,
            &system_prompt,
            &history,
            &user_prompt,
            images_base64,
            num_ctx,
            tools.as_ref(),
            &request_id,
        )).await?;
        if !state.is_speaking.load(Ordering::Relaxed) {
            let restore = if state.focus_sprint_active.load(Ordering::Relaxed) {
                "focus_sprint"
            } else {
                "idle"
            };
            let _ = set_mascot_state(app.clone(), state.clone(), restore.to_string(), None);
        }
        return res;
    }

    if cloud_provider == "gemini" {
        let res = request.run(cloud_ai::stream_gemini_jarvis_turn(
            &app,
            &gemini_key,
            &gemini_model,
            &system_prompt,
            &history,
            &user_prompt,
            images_base64,
            allow_actions,
            use_tools,
            &request_id,
        )).await?;
        if !state.is_speaking.load(Ordering::Relaxed) {
            let restore = if state.focus_sprint_active.load(Ordering::Relaxed) {
                "focus_sprint"
            } else {
                "idle"
            };
            let _ = set_mascot_state(app.clone(), state.clone(), restore.to_string(), None);
        }
        return res;
    }

    // Fallback for local PC built-in engine (streams cleanly with zero tool schema overhead)
    let hist_prefix = if history.is_empty() {
        String::new()
    } else {
        history
            .iter()
            .rev()
            .take(6)
            .rev()
            .map(|h| format!("{}: {}", h.role, h.content))
            .collect::<Vec<_>>()
            .join("\n")
            + "\n\n"
    };
    let text = stream_chat(
        app,
        state,
        request,
        request_id,
        system_prompt,
        format!("{}{}", hist_prefix, user_prompt),
        images_base64,
        None,
    )
    .await?;
    Ok(jarvis_tools::JarvisTurnResponse {
        text,
        tool_calls: Vec::new(),
    })
}

#[tauri::command]
fn evaluate_math(expression: String) -> Result<String, String> {
    jarvis_tools::evaluate_math_expression(&expression)
}

#[tauri::command]
fn build_site_search_url(site: String, query: String) -> Result<jarvis_tools::SiteSearchTarget, String> {
    jarvis_tools::build_site_search_url(&site, &query)
}

#[tauri::command]
fn match_user_skills(query: String, window_label: Option<String>) -> Vec<skills::MatchedSkill> {
    skills::match_user_skills(&query, window_label.as_deref().unwrap_or(""))
}

#[tauri::command]
fn list_user_skills() -> Vec<skills::UserSkillSummary> {
    skills::list_user_skills()
}

#[tauri::command]
fn record_execution_trace(
    domain_key: String,
    goal: String,
    tool_name: String,
    action_summary: String,
    success: bool,
    latency_ms: i64,
) -> Result<(), String> {
    db::record_execution_trace(&domain_key, &goal, &tool_name, &action_summary, success, latency_ms)
}

#[tauri::command]
async fn focus_app_or_tab(target: String) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || uia::focus_window_or_browser_tab(&target))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search_new_outlook_emails(query: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || actions::search_new_outlook_emails(&query))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_mailto_draft(
    to: Option<String>,
    subject: Option<String>,
    body: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        actions::open_mailto_draft(to.as_deref(), subject.as_deref(), &body)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn append_conversation_turn(channel: String, role: String, content: String) -> Result<(), String> {
    db::append_conversation_turn(&channel, &role, &content)
}

#[tauri::command]
fn load_recent_conversation_turns(channel: String, limit: Option<usize>) -> Vec<db::PersistedTurn> {
    db::load_recent_conversation_turns(&channel, limit.unwrap_or(8))
}

#[tauri::command]
fn get_core_memory_block() -> String {
    db::get_core_memory_block()
}

#[tauri::command]
fn set_core_memory(key: String, value: String) -> Result<(), String> {
    db::set_core_memory(&key, &value)
}

#[tauri::command]
fn upsert_semantic_memory(
    category: String,
    title: String,
    content: String,
    importance: Option<i64>,
) -> Result<db::MemoryEntry, String> {
    db::upsert_semantic_memory(&category, &title, &content, importance.unwrap_or(4))
}

#[tauri::command]
fn record_procedural_skill(
    domain_key: String,
    goal_pattern: String,
    action_hint: String,
) -> Result<(), String> {
    db::record_procedural_skill(&domain_key, &goal_pattern, &action_hint)
}

#[tauri::command]
fn recall_procedural_skills(domain_hint: String, limit: Option<usize>) -> Vec<db::ProceduralSkill> {
    db::recall_procedural_skills(&domain_hint, limit.unwrap_or(3))
}

#[tauri::command]
async fn unload_ollama_model(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let (backend, url, model) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (s.ai_backend.clone(), s.ollama_url.clone(), s.ollama_model.clone())
    };
    if backend == "builtin_llama" {
        engine::stop_llama_server();
        return Ok(());
    }
    ollama::unload_model(&url, &model).await
}

#[tauri::command]
async fn pull_local_model(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    model: Option<String>,
) -> Result<(), String> {
    let (backend, url, active_model) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (s.ai_backend.clone(), s.ollama_url.clone(), s.ollama_model.clone())
    };
    let target = model.unwrap_or(active_model);
    if backend == "builtin_llama" {
        engine::ensure_model_downloaded(&app, &target).await?;
        return Ok(());
    }
    ollama::pull_model_stream(&app, &url, &target).await
}

#[tauri::command]
async fn auto_setup_local_ai(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    model: Option<String>,
) -> Result<(), String> {
    let (backend, url, active_model) = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        (s.ai_backend.clone(), s.ollama_url.clone(), s.ollama_model.clone())
    };
    let target = model.unwrap_or(active_model);
    if backend == "builtin_llama" {
        engine::ensure_model_downloaded(&app, &target).await?;
        return Ok(());
    }
    ollama::auto_install_ollama_and_model(&app, &url, &target).await
}

// =========================================================================
// REGION SNIP VISION & PINNED-ZONE OCR COMMANDS
// =========================================================================

#[tauri::command]
fn start_region_snip(app: AppHandle, state: tauri::State<'_, AppState>, mode: Option<String>) -> Result<(), String> {
    if let Ok(mut m) = state.snip_mode.lock() {
        *m = mode.unwrap_or_else(|| "vision".to_string());
    }
    win32::open_snip_overlay(&app)
}

#[tauri::command]
fn complete_region_snip(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<win32::CaptureResult, String> {
    if let Some(snip) = app.get_webview_window("snip") {
        let _ = snip.hide();
    }
    std::thread::sleep(std::time::Duration::from_millis(65));

    let mode = state
        .snip_mode
        .lock()
        .map(|m| m.clone())
        .unwrap_or_else(|_| "vision".to_string());

    if mode == "pin_ocr" {
        let zone = PinnedOcrZone {
            label: "HaloPSA Queue".to_string(),
            x,
            y,
            width,
            height,
            enabled: true,
            poll_interval_sec: 8,
        };
        let updated = {
            let mut s = state.settings.lock().map_err(|e| e.to_string())?;
            s.pinned_ocr_zone = Some(zone);
            save_settings_to_disk(&s)?;
            s.redacted_for_frontend()
        };
        let _ = app.emit("rom://settings-updated", updated);
        let _ = win32::show_hud_anchored(&app, Some("settings"));
        return win32::capture_screen_region(x, y, width, height);
    }

    let capture = win32::capture_screen_region(x, y, width, height)?;
    if let Some(mascot) = app.get_webview_window("mascot") {
        let _ = mascot.show();
    }
    let _ = win32::show_hud_anchored(&app, Some("assist"));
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

// =========================================================================
// FOCUS RADAR, FIX VAULT, EOD RECAP & TEAMS CALL THREADS (SQLITE)
// =========================================================================

#[tauri::command]
fn list_radar_items(include_completed: Option<bool>) -> Result<Vec<db::FocusRadarItem>, String> {
    db::list_radar_items(include_completed.unwrap_or(false))
}

#[tauri::command]
fn add_radar_item(
    app: AppHandle,
    title: String,
    detail: Option<String>,
    urgency: Option<String>,
    source: Option<String>,
    client: Option<String>,
    ticket_id: Option<String>,
    window_hint: Option<String>,
) -> Result<db::FocusRadarItem, String> {
    let item = db::add_radar_item(
        &title,
        detail.as_deref().unwrap_or(""),
        urgency.as_deref().unwrap_or("normal"),
        source.as_deref().unwrap_or("manual"),
        client.as_deref(),
        ticket_id.as_deref(),
        window_hint.as_deref(),
    )?;
    let cnt = db::count_active_radar();
    let _ = app.emit("rom://alert-count", cnt);
    let _ = app.emit("rom://radar-updated", cnt);
    Ok(item)
}

fn sync_alert_count_and_state(app: &AppHandle) -> u32 {
    let cnt = db::count_active_radar();
    if let Ok(mut c) = app.state::<AppState>().alert_count.lock() {
        *c = cnt;
    }
    if cnt == 0 {
        let restore = if app
            .state::<AppState>()
            .focus_sprint_active
            .load(Ordering::Relaxed)
        {
            "focus_sprint"
        } else {
            "idle"
        };
        let mut changed = false;
        if let Ok(mut ms) = app.state::<AppState>().mascot_state.lock() {
            if *ms == "alert" {
                *ms = restore.to_string();
                changed = true;
            }
        }
        if changed {
            let _ = app.emit("rom://mascot-state", restore);
        }
    }
    let _ = app.emit("rom://alert-count", cnt);
    let _ = app.emit("rom://radar-updated", cnt);
    tray::update_tray_visuals(app);
    cnt
}

#[tauri::command]
fn complete_radar_item(app: AppHandle, id: i64, completed: bool) -> Result<(), String> {
    db::complete_radar_item(id, completed)?;
    sync_alert_count_and_state(&app);
    Ok(())
}

#[tauri::command]
fn complete_all_radar_items(app: AppHandle) -> Result<(), String> {
    db::complete_all_radar_items()?;
    sync_alert_count_and_state(&app);
    Ok(())
}

#[tauri::command]
fn delete_radar_item(app: AppHandle, id: i64) -> Result<(), String> {
    db::delete_radar_item(id)?;
    sync_alert_count_and_state(&app);
    Ok(())
}

#[tauri::command]
fn save_fix_vault_entry(
    title: String,
    symptom: String,
    root_cause: String,
    resolution: String,
    error_codes: String,
    tags: String,
) -> Result<db::FixVaultEntry, String> {
    db::save_fix_vault_entry(&title, &symptom, &root_cause, &resolution, &error_codes, &tags)
}

#[tauri::command]
fn search_fix_vault(query: String, limit: Option<usize>) -> Result<Vec<db::FixVaultEntry>, String> {
    db::search_fix_vault(&query, limit.unwrap_or(15))
}

#[tauri::command]
fn increment_fix_reused(id: i64) -> Result<(), String> {
    db::increment_fix_reused(id)
}

#[tauri::command]
fn delete_fix_vault_entry(id: i64) -> Result<(), String> {
    db::delete_fix_vault_entry(id)
}

#[tauri::command]
fn get_daily_recap(date: Option<String>) -> Result<db::DailyRecap, String> {
    db::get_daily_recap(date.as_deref())
}

#[tauri::command]
fn list_call_threads() -> Result<Vec<db::CallThreadRecord>, String> {
    db::list_call_threads()
}

#[tauri::command]
fn start_manual_call_thread(
    app: AppHandle,
    caller_label: String,
    is_meeting: bool,
    client: Option<String>,
) -> Result<db::CallThreadRecord, String> {
    let rec = db::upsert_call_thread(&caller_label, is_meeting, "active", client.as_deref())?;
    let _ = app.emit("rom://mascot-state", "on_call");
    Ok(rec)
}

#[tauri::command]
fn set_call_thread_status(
    app: AppHandle,
    id: i64,
    transcript_notes: String,
    summary: String,
    promises: Vec<String>,
    halo_note: String,
    duration_sec: i64,
    status: Option<String>,
) -> Result<(), String> {
    db::update_call_thread_notes(
        id,
        &transcript_notes,
        &summary,
        &promises,
        &halo_note,
        duration_sec,
        status.as_deref(),
    )?;
    if let Some(ref st) = status {
        let anim = match st.as_str() {
            "on_hold" => "on_hold",
            "active" => "on_call",
            _ => "idle",
        };
        let _ = app.emit("rom://mascot-state", anim);
    }
    Ok(())
}

// =========================================================================
// VOICE, RAM-ONLY CALL AUDIO & CLIPBOARD COMMANDS
// =========================================================================

#[tauri::command]
fn get_voice_status(app: AppHandle) -> voice::VoiceStatus {
    voice::get_status(&app)
}

#[tauri::command]
async fn install_neural_voice(app: AppHandle, voice_id: String) -> Result<voice::VoiceStatus, String> {
    voice::install_neural_voice(app, voice_id).await
}

#[tauri::command]
fn speak_text(app: AppHandle, text: String) -> Result<String, String> {
    voice::speak(app, text)
}

#[tauri::command]
fn speak_text_queued(app: AppHandle, text: String) -> Result<String, String> {
    voice::speak_queued(app, text)
}

#[tauri::command]
fn toggle_direct_voice(app: AppHandle) -> Result<(), String> {
    let _ = app.emit("rom://toggle-direct-voice", true);
    Ok(())
}

#[tauri::command]
fn stop_speaking(app: AppHandle) -> Result<(), String> {
    voice::stop_speaking(&app);
    Ok(())
}

#[tauri::command]
fn set_ram_call_monitor(app: AppHandle, enable: bool) -> audio::AudioStreamTelemetry {
    audio::set_ram_call_monitor(app, enable)
}

#[tauri::command]
async fn capture_voice_brain_dump(app: AppHandle) -> Result<String, String> {
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || audio::capture_voice_brain_dump_once(&app_clone))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_stt_status(app: AppHandle) -> audio::SttStatus {
    audio::get_stt_status(&app)
}

#[tauri::command]
async fn install_whisper_stt(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    model: Option<String>,
) -> Result<audio::SttStatus, String> {
    let chosen = model.unwrap_or_else(|| {
        state
            .settings
            .lock()
            .map(|s| s.stt_whisper_model.clone())
            .unwrap_or_else(|_| "small-q5_1".to_string())
    });
    audio::ensure_whisper_installed(app, &chosen).await
}

// =========================================================================
// LONG-TERM SELF-LEARNING MEMORY COMMANDS (SQLITE FTS5)
// =========================================================================

#[tauri::command]
fn save_memory(
    category: String,
    title: String,
    content: String,
    client: Option<String>,
    tags: Option<String>,
    pinned: Option<bool>,
    importance: Option<i64>,
) -> Result<db::MemoryEntry, String> {
    db::save_memory(
        &category,
        &title,
        &content,
        client.as_deref(),
        tags.as_deref().unwrap_or(""),
        pinned.unwrap_or(false),
        importance.unwrap_or(3),
    )
}

#[tauri::command]
fn list_memories(
    query: Option<String>,
    category: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<db::MemoryEntry>, String> {
    db::list_memories(
        query.as_deref().unwrap_or(""),
        category.as_deref(),
        limit.unwrap_or(40),
    )
}

#[tauri::command]
fn recall_memories(
    query: String,
    active_client: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<db::MemoryEntry>, String> {
    db::recall_memories(&query, active_client.as_deref(), limit.unwrap_or(6))
}

#[tauri::command]
fn toggle_pin_memory(id: i64, pinned: bool) -> Result<(), String> {
    db::toggle_pin_memory(id, pinned)
}

#[tauri::command]
fn delete_memory(id: i64) -> Result<(), String> {
    db::delete_memory(id)
}

#[tauri::command]
fn get_memory_stats() -> Result<db::MemoryStats, String> {
    db::get_memory_stats()
}

#[tauri::command]
fn clear_clipboard_now() -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.set_text("").map_err(|e| e.to_string())
}

#[tauri::command]
fn read_clipboard_now() -> Result<String, String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.get_text().map_err(|e| e.to_string())
}

#[tauri::command]
fn capture_active_work_window(
    app: AppHandle,
    monitor_index: Option<usize>,
) -> Result<win32::ActiveWindowCapture, String> {
    win32::capture_last_work_window(&app, monitor_index)
}

#[tauri::command]
fn list_monitors(app: AppHandle) -> Vec<win32::MonitorInfo> {
    win32::list_monitors_with_context(&app)
}

#[tauri::command]
fn move_rom_to_monitor(app: AppHandle, monitor_index: usize) -> Result<win32::MonitorInfo, String> {
    win32::move_rom_to_monitor(&app, monitor_index)
}

// =========================================================================
// IN-APP AUTO-UPDATER (GITHUB RELEASES)
// =========================================================================

#[tauri::command]
async fn check_for_updates(
    state: tauri::State<'_, AppState>,
) -> Result<updater::UpdateInfo, String> {
    let token = state
        .settings
        .lock()
        .map(|s| s.github_update_token.clone())
        .unwrap_or_default();
    updater::check_for_updates(&token).await
}

#[tauri::command]
async fn install_update(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    download_url: String,
) -> Result<(), String> {
    let token = state
        .settings
        .lock()
        .map(|s| s.github_update_token.clone())
        .unwrap_or_default();
    updater::download_and_install(app, download_url, token).await
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

// =========================================================================
// ASK ROM ACTION ENGINE (WEB SEARCH, APP LAUNCHER, TEAMS CALL CONTROLS, NET)
// =========================================================================

#[tauri::command]
async fn web_search(query: String, max_results: Option<usize>) -> Result<actions::WebSearchResponse, String> {
    actions::web_search(&query, max_results.unwrap_or(5)).await
}

#[tauri::command]
async fn fetch_web_snippet(url: String) -> Result<String, String> {
    actions::fetch_web_snippet(&url).await
}

#[tauri::command]
async fn open_notification_app(
    app_hint: String,
    title: Option<String>,
    detail: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        actions::open_notification_app(&app_hint, title.as_deref(), detail.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_classic_outlook_emails(
    limit: Option<usize>,
    unread_only: Option<bool>,
) -> Result<Vec<actions::OutlookEmailSummary>, String> {
    let lim = limit.unwrap_or(8);
    let unread = unread_only.unwrap_or(false);
    tokio::task::spawn_blocking(move || actions::read_classic_outlook_emails(lim, unread))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_classic_outlook_by_id(
    entry_id: String,
    store_id: Option<String>,
    subject_fallback: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        actions::open_classic_outlook_by_id(
            &entry_id,
            store_id.as_deref(),
            subject_fallback.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_classic_outlook_draft(
    entry_id: Option<String>,
    store_id: Option<String>,
    to: Option<String>,
    subject: Option<String>,
    body: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        actions::create_classic_outlook_draft(
            entry_id.as_deref(),
            store_id.as_deref(),
            to.as_deref(),
            subject.as_deref(),
            &body,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn scan_workspace_screen(
    app: AppHandle,
    keywords: Vec<String>,
) -> Result<actions::WorkspaceReviewResult, String> {
    tokio::task::spawn_blocking(move || {
        let refs: Vec<&str> = keywords.iter().map(|s| s.as_str()).collect();
        actions::scan_workspace_screen(&app, &refs)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_classic_outlook_calendar(
    days_ahead: Option<u32>,
) -> Result<Vec<actions::CalendarEventSummary>, String> {
    let d = days_ahead.unwrap_or(2);
    tokio::task::spawn_blocking(move || actions::read_classic_outlook_calendar(d))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn search_classic_outlook_emails(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<actions::OutlookEmailSummary>, String> {
    let lim = limit.unwrap_or(6);
    tokio::task::spawn_blocking(move || actions::search_classic_outlook_emails(&query, lim))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_calculator_task(expression: String) -> Result<actions::CalculatorResult, String> {
    tokio::task::spawn_blocking(move || actions::run_calculator_task(&expression))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn arrange_windows_side_by_side(
    app: AppHandle,
    left_query: String,
    right_query: String,
) -> Result<String, String> {
    win32::arrange_windows_side_by_side(&app, &left_query, &right_query)
}

#[tauri::command]
fn show_screen_overlay(app: AppHandle, payload: win32::OverlayPayload) -> Result<(), String> {
    win32::show_screen_overlay(&app, payload)
}

#[tauri::command]
fn clear_screen_overlay(app: AppHandle) -> Result<(), String> {
    win32::clear_screen_overlay(&app)
}

#[tauri::command]
fn emit_audio_level(app: AppHandle, level: f32) -> Result<(), String> {
    let clamped = level.clamp(0.0, 1.0);
    let _ = app.emit("rom://audio-level", clamped);
    Ok(())
}

#[tauri::command]
async fn transcribe_wav_base64(
    app: AppHandle,
    wav_base64: String,
) -> Result<String, String> {
    // The answer provider is independent of the local speech recognition backend.
    if let Ok(Some(text)) = audio::transcribe_wav_via_warm_server(&app, &wav_base64).await {
        return Ok(text);
    }

    let local_started = std::time::Instant::now();
    let res = tokio::task::spawn_blocking(move || audio::transcribe_wav_base64(&app, &wav_base64))
        .await
        .map_err(|e| e.to_string())?;
    match &res {
        Ok(t) => diag::log_line(
            "STT",
            &format!("local STT OK in {}ms chars={}", local_started.elapsed().as_millis(), t.len()),
        ),
        Err(e) => diag::log_line(
            "STT",
            &format!("local STT ERR in {}ms: {}", local_started.elapsed().as_millis(), e),
        ),
    }
    res
}

#[tauri::command]
fn get_diagnostic_log(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    max_lines: Option<usize>,
) -> Result<String, String> {
    let ver = app.package_info().version.to_string();
    let header = state
        .settings
        .lock()
        .map(|s| {
            let lan_summary = if s.lan_server_url.trim().is_empty() {
                "unset"
            } else if s.lan_server_url.starts_with("https://") {
                "configured (https)"
            } else {
                "configured (lan)"
            };
            format!(
                "=== Rom v{} Diagnostics ===\nprovider={} | lan_server={} ({}) | gemini_model={} | key_set={} | voice={}/{} (piper_ready={}) | allow_actions={} | auto_follow={}\nlog_file=%APPDATA%\\Rom\\rom-diagnostics.log\n--- Recent Events ---\n",
                ver,
                s.cloud_provider,
                lan_summary,
                if s.lan_server_model.is_empty() { "unset" } else { s.lan_server_model.as_str() },
                s.gemini_model,
                !s.gemini_api_key.trim().is_empty(),
                s.voice_backend,
                s.voice_preset,
                voice::is_neural_voice_ready(&s.voice_preset),
                s.allow_actions,
                s.auto_follow_workspace,
            )
        })
        .unwrap_or_else(|_| format!("=== Rom v{} Diagnostics ===\n", ver));
    let body = diag::read_recent_lines(max_lines.unwrap_or(140));
    if body.is_empty() {
        Ok(format!("{}(No events recorded yet — talk to Kibo once, then click Copy Log.)", header))
    } else {
        Ok(format!("{}{}", header, body))
    }
}

#[tauri::command]
fn clear_diagnostic_log() -> Result<(), String> {
    diag::clear_log()
}

#[tauri::command]
fn open_diagnostic_log() -> Result<String, String> {
    let path = diag::log_file_path();
    if !path.exists() {
        diag::log_line("APP", "Diagnostic log initialized");
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("notepad.exe")
            .arg(&path)
            .spawn();
    }
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn log_frontend_diag(category: String, message: String) {
    diag::log_line(&category, &message);
}

#[tauri::command]
async fn desktop_readiness(app: AppHandle, window: tauri::WebviewWindow) -> Option<String> {
    if !matches!(window.label(), "mascot" | "hud" | "settings") {
        return None;
    }
    tokio::task::spawn_blocking(move || automation::desktop_readiness(&app))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
async fn preview_desktop_action(
    app: AppHandle,
    req: automation::DesktopActionRequest,
) -> Result<automation::TargetPreview, String> {
    tokio::task::spawn_blocking(move || automation::preview_desktop_action(&app, &req))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn execute_desktop_action(
    app: AppHandle,
    expected_target: String,
    req: automation::DesktopActionRequest,
) -> Result<automation::DesktopActionResult, String> {
    tokio::task::spawn_blocking(move || automation::execute_desktop_action(&app, req, &expected_target))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn inspect_desktop_awareness(
    app: AppHandle,
    target_hint: Option<String>,
    include_vision: bool,
) -> Result<awareness::DesktopAwareness, String> {
    tokio::task::spawn_blocking(move || {
        awareness::inspect_desktop_awareness(&app, target_hint, include_vision)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_second_brain_status(
    state: tauri::State<'_, AppState>,
) -> Result<brain::SecondBrainStatus, String> {
    let guard = state.settings.lock().map_err(|e| e.to_string())?;
    Ok(brain::inspect_second_brain(
        &guard.second_brain_path,
        guard.second_brain_enabled,
    ))
}

#[tauri::command]
fn init_second_brain(
    state: tauri::State<'_, AppState>,
    custom_path: Option<String>,
) -> Result<brain::SecondBrainStatus, String> {
    if let Some(ref p) = custom_path {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            policy::validate_safe_user_file_path(std::path::Path::new(trimmed))?;
        }
    }
    let path = {
        let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
        if let Some(p) = custom_path {
            let trimmed = p.trim();
            if !trimmed.is_empty() {
                guard.second_brain_path = trimmed.to_string();
            }
        }
        policy::validate_safe_user_file_path(std::path::Path::new(&guard.second_brain_path))?;
        guard.second_brain_enabled = true;
        let _ = save_settings_to_disk(&guard);
        guard.second_brain_path.clone()
    };
    brain::init_second_brain(&path)
}

#[tauri::command]
async fn save_second_brain_note(
    state: tauri::State<'_, AppState>,
    folder: String,
    title: String,
    body: String,
) -> Result<String, String> {
    let path = state
        .settings
        .lock()
        .map_err(|e| e.to_string())?
        .second_brain_path
        .clone();
    policy::validate_safe_user_file_path(std::path::Path::new(&path))?;
    tokio::task::spawn_blocking(move || brain::save_second_brain_note(&path, &folder, &title, &body))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_second_brain_context(
    state: tauri::State<'_, AppState>,
    query: String,
) -> Result<String, String> {
    let (enabled, path) = {
        let guard = state.settings.lock().map_err(|e| e.to_string())?;
        (guard.second_brain_enabled, guard.second_brain_path.clone())
    };
    if !enabled {
        return Ok(String::new());
    }
    tokio::task::spawn_blocking(move || brain::build_second_brain_context(&path, &query))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_second_brain_folder(state: tauri::State<'_, AppState>) -> Result<String, String> {
    let path = state
        .settings
        .lock()
        .map_err(|e| e.to_string())?
        .second_brain_path
        .clone();
    policy::validate_safe_user_file_path(std::path::Path::new(&path))?;
    let p = std::path::Path::new(&path);
    if !p.is_dir() {
        brain::init_second_brain(&path)?;
    }
    if !p.is_dir() {
        return Err("Second Brain path is not a valid folder.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
    }
    Ok(format!("Opened {}", path))
}

#[tauri::command]
async fn read_recent_download_text(
    query: Option<String>,
) -> Result<actions::DownloadedFileExcerpt, String> {
    tokio::task::spawn_blocking(move || actions::read_recent_download_text(query.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn organize_downloads_safe() -> Result<actions::OrganizeDownloadsResult, String> {
    tokio::task::spawn_blocking(actions::organize_downloads_safe)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn search_screen_recall(query: String, limit: Option<usize>) -> Result<Vec<db::ScreenRecallEntry>, String> {
    db::search_screen_recall(&query, limit.unwrap_or(8))
}

#[tauri::command]
fn clear_screen_recall() -> Result<(), String> {
    db::clear_screen_recall()
}

#[tauri::command]
fn get_screen_recall_stats() -> Result<db::ScreenRecallStats, String> {
    db::get_screen_recall_stats()
}

#[tauri::command]
fn add_reminder(
    app: AppHandle,
    title: String,
    notes: Option<String>,
    category: Option<String>,
    due_at: String,
    repeat_rule: Option<String>,
) -> Result<db::ReminderItem, String> {
    let item = db::add_reminder(
        &title,
        notes.as_deref().unwrap_or(""),
        category.as_deref().unwrap_or("personal"),
        &due_at,
        repeat_rule.as_deref().unwrap_or("none"),
    )?;
    let _ = app.emit("rom://reminders-updated", true);
    Ok(item)
}

#[tauri::command]
fn list_reminders(include_completed: Option<bool>) -> Result<Vec<db::ReminderItem>, String> {
    db::list_reminders(include_completed.unwrap_or(false))
}

#[tauri::command]
fn complete_reminder(app: AppHandle, id: i64, completed: bool) -> Result<(), String> {
    db::complete_reminder(id, completed)?;
    let _ = app.emit("rom://reminders-updated", true);
    Ok(())
}

#[tauri::command]
fn snooze_reminder(app: AppHandle, id: i64, minutes: Option<i64>) -> Result<String, String> {
    let next = db::snooze_reminder(id, minutes.unwrap_or(15))?;
    let _ = app.emit("rom://reminders-updated", true);
    Ok(next)
}

#[tauri::command]
fn delete_reminder(app: AppHandle, id: i64) -> Result<(), String> {
    db::delete_reminder(id)?;
    let _ = app.emit("rom://reminders-updated", true);
    Ok(())
}

#[tauri::command]
async fn launch_app_or_tool(query: String) -> Result<actions::LaunchResult, String> {
    tokio::task::spawn_blocking(move || actions::launch_app_or_tool(&query))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_installed_apps() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(actions::list_installed_apps)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn control_teams_call(action: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || actions::control_teams_call(&action))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_safe_net_diag(kind: String, target: String) -> Result<actions::NetDiagResult, String> {
    tokio::task::spawn_blocking(move || actions::run_safe_net_diag(&kind, &target))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn lock_workstation() -> Result<String, String> {
    actions::lock_workstation()
}

fn register_global_hotkeys(app: &AppHandle) {
    let (toggle_hk, ask_hk, snip_hk, dump_hk) = {
        let st = app.state::<AppState>();
        let s = st.settings.lock().ok();
        (
            s.as_ref().map(|x| x.toggle_hotkey.clone()).unwrap_or_else(|| "Ctrl+Shift+Space".to_string()),
            s.as_ref().map(|x| x.ask_hotkey.clone()).unwrap_or_else(|| "Ctrl+Shift+K".to_string()),
            s.as_ref().map(|x| x.snip_hotkey.clone()).unwrap_or_else(|| "Ctrl+Alt+S".to_string()),
            s.as_ref().map(|x| x.brain_dump_hotkey.clone()).unwrap_or_else(|| "Ctrl+Alt+V".to_string()),
        )
    };

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if !toggle_hk.trim().is_empty() && !toggle_hk.eq_ignore_ascii_case("off") {
        let _ = gs.on_shortcut(toggle_hk.as_str(), |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_mascot_and_hud(app_handle);
            }
        });
    }
    if !snip_hk.trim().is_empty() && !snip_hk.eq_ignore_ascii_case("off") {
        let _ = gs.on_shortcut(snip_hk.as_str(), |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if let Ok(mut m) = app_handle.state::<AppState>().snip_mode.lock() {
                    *m = "vision".to_string();
                }
                let _ = win32::open_snip_overlay(app_handle);
            }
        });
    }
    if !dump_hk.trim().is_empty() && !dump_hk.eq_ignore_ascii_case("off") {
        let _ = gs.on_shortcut(dump_hk.as_str(), |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if let Some(mascot) = app_handle.get_webview_window("mascot") {
                    let _ = mascot.show();
                }
                let _ = win32::show_hud_anchored(app_handle, Some("chat"));
                let _ = app_handle.emit("rom://trigger-voice-ask", true);
            }
        });
    }
    if !ask_hk.trim().is_empty() && !ask_hk.eq_ignore_ascii_case("off") {
        let _ = gs.on_shortcut(ask_hk.as_str(), |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if let Some(mascot) = app_handle.get_webview_window("mascot") {
                    let _ = mascot.show();
                }
                let _ = win32::show_hud_anchored(app_handle, Some("chat"));
                let _ = app_handle.emit("rom://focus-command-bar", true);
            }
        });
    }
    session::register_stop_shortcut(app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env_logger::init();
    if let Err(e) = db::init_db() {
        log::error!("SQLite init failed: {}", e);
    }
    audio::sweep_stale_cache_wavs();
    let app_state = AppState::load();

    let app = tauri::Builder::default()
        .manage(app_state)
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let handle = app.handle().clone();

            let (stealth, vis_mode, mascot_size) = {
                let st = handle.state::<AppState>();
                let s = st.settings.lock().unwrap_or_else(|e| e.into_inner());
                (
                    s.stealth_on_screen_share,
                    s.visibility_mode.clone(),
                    s.mascot_size.clamp(64, 200),
                )
            };

            if let Some(mascot) = handle.get_webview_window("mascot") {
                let pad_size = (mascot_size + 20) as f64;
                let _ = mascot.set_size(LogicalSize::new(pad_size, pad_size));
                win32::apply_mascot_window_styles(&mascot);
                win32::apply_stealth_affinity(&mascot, stealth);
                win32::restore_mascot_anchor(&handle);

                if vis_mode == "hidden" || vis_mode == "auto_peek" {
                    session::hide(&mascot);
                }

                let m_clone = mascot.clone();
                mascot.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        session::hide(&m_clone);
                    } else if let WindowEvent::ScaleFactorChanged { .. } = event {
                        win32::force_dwm_repaint(&m_clone);
                    }
                });
            }

            if let Some(hud) = handle.get_webview_window("hud") {
                win32::apply_stealth_affinity(&hud, stealth);
                let h_clone = hud.clone();
                let h_app = handle.clone();
                hud.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        session::hide(&h_clone);
                    } else if matches!(event, WindowEvent::Resized(_)) && h_clone.is_minimized().unwrap_or(false) {
                        session::notify_hidden(&h_clone);
                    } else if let WindowEvent::Focused(false) = event {
                        let pinned = h_app
                            .state::<AppState>()
                            .hud_pinned
                            .load(Ordering::Relaxed);
                        if !pinned && !session::hud_active() && !win32::is_hud_full_view() && !win32::hud_shown_recently_ms(260) {
                            session::hide(&h_clone);
                        }
                    }
                });
            }
            if let Some(settings_win) = handle.get_webview_window("settings") {
                win32::apply_stealth_affinity(&settings_win, stealth);
                let s_clone = settings_win.clone();
                settings_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = s_clone.hide();
                    }
                });
            }
            if let Some(cloud) = handle.get_webview_window("cloud") {
                win32::apply_mascot_window_styles(&cloud);
                win32::apply_stealth_affinity(&cloud, stealth);
            }
            if let Some(overlay) = handle.get_webview_window("overlay") {
                win32::apply_stealth_affinity(&overlay, stealth);
            }
            if let Some(snip) = handle.get_webview_window("snip") {
                win32::apply_stealth_affinity(&snip, stealth);
            }
            if let Some(menu) = handle.get_webview_window("quickmenu") {
                win32::apply_stealth_affinity(&menu, stealth);
                let m_clone = menu.clone();
                menu.on_window_event(move |event| {
                    if let WindowEvent::Focused(false) = event {
                        if !win32::menu_shown_recently_ms(220) {
                            win32::mark_menu_hidden();
                            let _ = m_clone.hide();
                        }
                    }
                });
            }

            let _ = tray::setup_tray(&handle);
            register_global_hotkeys(&handle);
            win32::spawn_double_copy_watcher(handle.clone());
            win32::spawn_global_cursor_gaze(handle.clone());
            win32::spawn_workspace_auto_follower(handle.clone());
            observer::spawn_background_observer(handle.clone());
            ocr::spawn_pinned_ocr_watcher(handle.clone());
            engine::spawn_builtin_bootstrap_and_idle_watchdog(handle.clone());
            ollama::spawn_lan_server_prewarm(handle.clone());
            scheduler::spawn_quiet_memory_consolidator(handle.clone());
            voice::spawn_neural_voice_bootstrap(handle.clone());
            // Always spawn the checker; it gates each hourly tick on runtime settings.auto_check_updates
            updater::spawn_background_update_checker(handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            session::get_double_click_ms,
            session::set_hud_session_active,
            session::stop_session,
            session::prewarm_local_voice,
            get_settings,
            update_settings,
            set_mascot_state,
            set_focus_sprint_active,
            trigger_mascot_trick,
            toggle_hud,
            set_hud_pinned,
            hide_hud,
            resize_hud_window,
            set_hud_full_view,
            open_settings_window,
            hide_settings_window,
            minimize_settings_window,
            toggle_quick_menu,
            hide_quick_menu,
            hide_all_to_tray,
            hide_thought_cloud,
            accept_thought_cloud,
            get_recent_activity,
            get_active_alert_count,
            save_mascot_position,
            focus_window_beacon,
            get_active_context,
            get_context_anchor,
            clear_context_anchor,
            inspect_target_window,
            get_hardware_profile,
            check_ollama_status,
            test_gemini_connection,
            list_gemini_models,
            test_lan_server_connection,
            list_lan_server_models,
            get_model_progress,
            ask_ollama_stream,
            ask_jarvis_turn,
            cancel_ai_request,
            evaluate_math,
            build_site_search_url,
            match_user_skills,
            list_user_skills,
            record_execution_trace,
            focus_app_or_tab,
            search_new_outlook_emails,
            open_mailto_draft,
            append_conversation_turn,
            load_recent_conversation_turns,
            get_core_memory_block,
            set_core_memory,
            upsert_semantic_memory,
            record_procedural_skill,
            recall_procedural_skills,
            unload_ollama_model,
            pull_local_model,
            auto_setup_local_ai,
            start_region_snip,
            complete_region_snip,
            cancel_region_snip,
            list_radar_items,
            add_radar_item,
            complete_radar_item,
            complete_all_radar_items,
            delete_radar_item,
            save_fix_vault_entry,
            search_fix_vault,
            increment_fix_reused,
            delete_fix_vault_entry,
            get_daily_recap,
            list_call_threads,
            start_manual_call_thread,
            set_call_thread_status,
            get_voice_status,
            install_neural_voice,
            speak_text,
            speak_text_queued,
            toggle_direct_voice,
            stop_speaking,
            set_ram_call_monitor,
            capture_voice_brain_dump,
            get_stt_status,
            install_whisper_stt,
            save_memory,
            list_memories,
            recall_memories,
            toggle_pin_memory,
            delete_memory,
            get_memory_stats,
            clear_clipboard_now,
            read_clipboard_now,
            capture_active_work_window,
            list_monitors,
            move_rom_to_monitor,
            check_for_updates,
            install_update,
            get_app_version,
            web_search,
            fetch_web_snippet,
            open_notification_app,
            read_classic_outlook_emails,
            open_classic_outlook_by_id,
            create_classic_outlook_draft,
            scan_workspace_screen,
            read_classic_outlook_calendar,
            search_classic_outlook_emails,
            run_calculator_task,
            arrange_windows_side_by_side,
            show_screen_overlay,
            clear_screen_overlay,
            emit_audio_level,
            transcribe_wav_base64,
            desktop_readiness,
            preview_desktop_action,
            execute_desktop_action,
            inspect_desktop_awareness,
            get_second_brain_status,
            init_second_brain,
            save_second_brain_note,
            get_second_brain_context,
            open_second_brain_folder,
            read_recent_download_text,
            organize_downloads_safe,
            search_screen_recall,
            clear_screen_recall,
            get_screen_recall_stats,
            add_reminder,
            list_reminders,
            complete_reminder,
            snooze_reminder,
            delete_reminder,
            launch_app_or_tool,
            list_installed_apps,
            control_teams_call,
            run_safe_net_diag,
            lock_workstation,
            get_diagnostic_log,
            clear_diagnostic_log,
            open_diagnostic_log,
            log_frontend_diag,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Rom");

    app.run(|_handle, event| {
        if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
            engine::stop_llama_server();
            voice::shutdown_warm_piper();
            audio::shutdown_warm_whisper();
        }
    });
}
