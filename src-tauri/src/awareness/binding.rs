//! A short-lived identity shared by desktop inspection, action preview and execution.
//! Raw window handles and titles used for the comparison stay in the native process.

use super::OpenWindowSummary;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hash, Hasher};
use std::sync::OnceLock;

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct WindowBinding {
    pub(crate) handle: usize,
    pub(crate) token: String,
}

impl WindowBinding {
    fn new(handle: usize, pid: u32, app: &str, title: &str, rect: [i32; 4], revision: u64) -> Self {
        static KEY: OnceLock<RandomState> = OnceLock::new();
        let mut hash = KEY.get_or_init(RandomState::new).build_hasher();
        (handle, pid, app, title, rect, revision).hash(&mut hash);
        Self {
            handle,
            token: format!("{:016x}", hash.finish()),
        }
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn read(
        hwnd: windows::Win32::Foundation::HWND,
        app: &str,
        title: &str,
    ) -> Option<Self> {
        use windows::Win32::Foundation::RECT;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        };
        let mut rect = RECT::default();
        let mut pid = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0
                || pid == std::process::id()
                || IsIconic(hwnd).as_bool()
                || !IsWindowVisible(hwnd).as_bool()
            {
                return None;
            }
            GetWindowRect(hwnd, &mut rect).ok()?;
        }
        Some(Self::new(
            hwnd.0 as usize,
            pid,
            app,
            title,
            [rect.left, rect.top, rect.right, rect.bottom],
            crate::session::revision(),
        ))
    }

    #[cfg(target_os = "windows")]
    pub(super) fn still_matches(&self) -> bool {
        let hwnd = windows::Win32::Foundation::HWND(self.handle as *mut _);
        let (app, title) = super::window_probe::identity(hwnd);
        !app.is_empty()
            && !crate::policy::is_private_window(&app, &title)
            && Self::read(hwnd, &app, &title).as_ref() == Some(self)
    }
}

pub(super) fn requested_token(hint: &str, include_vision: bool) -> Result<Option<&str>, String> {
    let Some(token) = hint.strip_prefix("__controls__:") else {
        return Ok(None);
    };
    if !include_vision || token.len() != 16 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid control recheck.".into());
    }
    Ok(Some(token))
}

/// Match before redacting the title. Never use the pointer, focus, or a lookalike
/// window as a substitute if the original target has changed.
pub(super) fn resolve(
    windows: &[OpenWindowSummary],
    token: &str,
) -> Result<OpenWindowSummary, String> {
    let mut matches = windows
        .iter()
        .filter(|w| w.binding.as_ref().is_some_and(|b| b.token == token));
    let target = matches
        .next()
        .ok_or("The selected window moved or changed. Please try again.")?;
    if matches.next().is_some()
        || crate::automation::is_blocked_target_window(&target.app_name, &target.title)
    {
        return Err("I can’t verify a safe target for this control.".into());
    }
    Ok(target.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window(handle: usize) -> OpenWindowSummary {
        OpenWindowSummary {
            app_name: "editor.exe".into(),
            title: "Draft".into(),
            monitor_index: 1,
            is_foreground: false,
            is_under_cursor: false,
            x: -900,
            y: 0,
            width: 800,
            height: 500,
            binding: Some(WindowBinding::new(
                handle,
                7,
                "editor.exe",
                "Draft",
                [-900, 0, -100, 500],
                2,
            )),
        }
    }

    #[test]
    fn control_recheck_ignores_focus_pointer_and_identical_titles() {
        let original = window(42);
        let token = &original.binding.as_ref().unwrap().token;
        let mut other = window(44);
        other.is_under_cursor = true;
        other.is_foreground = true;
        let request = format!("__controls__:{token}");
        let key = requested_token(&request, true).unwrap().unwrap();
        assert_eq!(
            resolve(&[other.clone(), original.clone()], key).unwrap(),
            original
        );
        assert!(resolve(&[other], key).is_err());
        assert!(resolve(&[original.clone(), original.clone()], key).is_err());
        assert!(serde_json::to_value(&original)
            .unwrap()
            .get("binding")
            .is_none());
        let mut protected = original.clone();
        protected.title = "Incognito".into();
        assert!(resolve(&[protected], key).is_err());
        let mut system = original.clone();
        system.app_name = "regedit.exe".into();
        assert!(resolve(&[system], key).is_err());
    }

    #[test]
    fn changes_to_window_identity_geometry_or_stop_revision_invalidate_a_preview() {
        let rect = [-900, 0, -100, 500];
        let preview = window(42).binding.unwrap();
        assert_eq!(
            preview,
            WindowBinding::new(42, 7, "editor.exe", "Draft", rect, 2)
        );
        for changed in [
            WindowBinding::new(43, 7, "editor.exe", "Draft", rect, 2),
            WindowBinding::new(42, 8, "editor.exe", "Draft", rect, 2),
            WindowBinding::new(42, 7, "other.exe", "Draft", rect, 2),
            WindowBinding::new(42, 7, "editor.exe", "New title", rect, 2),
            WindowBinding::new(42, 7, "editor.exe", "Draft", [-901, 0, -101, 500], 2),
            WindowBinding::new(42, 7, "editor.exe", "Draft", rect, 3),
        ] {
            assert_ne!(preview.token, changed.token);
        }
    }

    #[test]
    fn malformed_control_rechecks_cannot_fall_back_to_default_capture() {
        for hint in [
            "__controls__:",
            "__controls__:invalid",
            "__controls__:0000000000000000:suffix",
        ] {
            assert!(requested_token(hint, true).is_err());
        }
        assert!(requested_token("__controls__:0123456789abcdef", false).is_err());
        for hint in ["__controls__", "__agent__", "__agent__:notes", ""] {
            assert_eq!(requested_token(hint, true).unwrap(), None);
        }
    }
}
