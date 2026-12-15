//! Keep visible sessions open while the user works in another app.
//! Explicit hide and emergency stop always take priority over pinning.
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

static HUD_ACTIVE: AtomicBool = AtomicBool::new(false);
static SHORTCUT_READY: AtomicBool = AtomicBool::new(false);
static STOP_REVISION: AtomicU64 = AtomicU64::new(0);

pub fn revision() -> u64 {
    STOP_REVISION.load(Ordering::SeqCst)
}

pub fn hud_active() -> bool {
    HUD_ACTIVE.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn set_hud_session_active(window: WebviewWindow, active: bool) -> bool {
    if window.label() == "hud" {
        HUD_ACTIVE.store(active && window.is_visible().unwrap_or(false), Ordering::SeqCst);
    }
    SHORTCUT_READY.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn get_double_click_ms() -> u32 {
    #[cfg(target_os = "windows")]
    unsafe {
        windows::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime()
    }
    #[cfg(not(target_os = "windows"))]
    { 500 }
}

#[tauri::command]
pub async fn prewarm_local_voice(app: AppHandle) -> Result<bool, String> {
    crate::engine::prewarm_local_voice(app).await
}

pub fn notify_hidden(window: &WebviewWindow) {
    let event = match window.label() {
        "hud" => {
            HUD_ACTIVE.store(false, Ordering::SeqCst);
            crate::win32::mark_hud_hidden();
            "rom://hud-hidden"
        }
        "mascot" => "rom://mascot-hidden",
        _ => return,
    };
    let _ = window.emit_to(window.label(), event, ());
}

pub fn hide(window: &WebviewWindow) {
    notify_hidden(window);
    let _ = window.hide();
}

#[tauri::command]
pub fn stop_session(app: AppHandle) {
    STOP_REVISION.fetch_add(1, Ordering::SeqCst);
    HUD_ACTIVE.store(false, Ordering::SeqCst);
    let _ = app.emit("rom://stop-session", ());
    let _ = crate::win32::clear_screen_overlay(&app);
    crate::voice::stop_speaking(&app);
}

pub fn register_stop_shortcut(app: &AppHandle) {
    let registered = app.global_shortcut().on_shortcut(
        "Ctrl+Alt+Backspace",
        |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                stop_session(app.clone());
            }
        },
    );
    SHORTCUT_READY.store(registered.is_ok(), Ordering::SeqCst);
}
