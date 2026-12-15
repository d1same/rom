use super::{validate_action_policy, AppHandle, AppState, DesktopActionRequest, Manager};
use serde::Serialize;
use std::hash::{DefaultHasher, Hash, Hasher};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetPreview {
    pub app_name: String,
    pub token: String,
}

fn window_token(handle: usize, app: &str, title: &str, rect: [i32; 4]) -> String {
    let mut hash = DefaultHasher::new();
    (handle, app, title, rect).hash(&mut hash);
    format!("{:016x}", hash.finish())
}

#[cfg(target_os = "windows")]
fn read_root_window_identity(hwnd: windows::Win32::Foundation::HWND) -> Option<(String, String)> {
    (!hwnd.0.is_null()).then(|| crate::awareness::window_probe::identity(hwnd))
}

#[cfg(target_os = "windows")]
pub(super) fn ensure_window_focused(hwnd: windows::Win32::Foundation::HWND) {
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

#[cfg(target_os = "windows")]
fn find_target(
    app: &AppHandle,
    req: &DesktopActionRequest,
) -> Option<windows::Win32::Foundation::HWND> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};

    if let (Some(x), Some(y)) = (req.x, req.y) {
        let (x, y) = super::resolve_screen_xy(app, x, y);
        let hwnd = unsafe { GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) };
        return (!hwnd.0.is_null()).then_some(hwnd);
    }
    foreground_target(app)
}

/// Resolve keyboard input and readiness against the same work window when the HUD has focus.
#[cfg(target_os = "windows")]
pub(crate) fn foreground_target(app: &AppHandle) -> Option<windows::Win32::Foundation::HWND> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindow, IsIconic, IsWindowVisible, GW_HWNDNEXT,
    };
    let mut hwnd = unsafe { GetForegroundWindow() };
    if !read_root_window_identity(hwnd)?
        .0
        .eq_ignore_ascii_case("rom.exe")
    {
        return Some(hwnd);
    }
    // The HUD gained focus to accept a command. Locate the actual previous
    // work window so keyboard input cannot land in Rom itself.
    let previous = app
        .state::<AppState>()
        .active_context
        .lock()
        .ok()?
        .clone()?;
    for _ in 0..128 {
        hwnd = unsafe { GetWindow(hwnd, GW_HWNDNEXT) }.ok()?;
        if unsafe { IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() } {
            if let Some((name, title)) = read_root_window_identity(hwnd) {
                if name.eq_ignore_ascii_case(&previous.app_name) && title == previous.window_title {
                    return Some(hwnd);
                }
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
pub(super) fn checked_target(
    app: &AppHandle,
    req: &DesktopActionRequest,
) -> Result<(windows::Win32::Foundation::HWND, TargetPreview), String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let enabled = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.allow_actions)
        .unwrap_or(false);
    let hwnd = find_target(app, req).ok_or("Focus the target window and try again.")?;
    let (app_name, title) =
        read_root_window_identity(hwnd).ok_or("Could not identify the target.")?;
    validate_action_policy(enabled, req, &app_name, &title)?;
    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect) }.map_err(|_| "The target is no longer available.")?;
    let token = window_token(
        hwnd.0 as usize,
        &app_name,
        &title,
        [rect.left, rect.top, rect.right, rect.bottom],
    );
    let token = format!("{}-{token}", crate::session::revision());
    Ok((hwnd, TargetPreview { app_name, token }))
}

pub fn preview(app: &AppHandle, req: &DesktopActionRequest) -> Result<TargetPreview, String> {
    #[cfg(target_os = "windows")]
    {
        checked_target(app, req).map(|(_, preview)| preview)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, req);
        Err("Desktop automation requires Windows.".into())
    }
}

#[test]
fn confirmation_tracks_window_title_position_and_identity() {
    let original = window_token(1, "notes", "Draft", [0, 0, 800, 600]);
    assert_ne!(
        original,
        window_token(2, "notes", "Draft", [0, 0, 800, 600])
    );
    assert_ne!(
        original,
        window_token(1, "notes", "Other", [0, 0, 800, 600])
    );
    assert_ne!(
        original,
        window_token(1, "notes", "Draft", [5, 0, 805, 600])
    );
}
