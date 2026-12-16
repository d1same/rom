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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ListApp {
    Halo,
    Teams,
}

/// Unlike the tab switcher, a read-only query must not guess based on generic
/// words such as "tickets", "chat", or "my open", or on a document filename.
pub(crate) fn list_app(app: &str, title: &str) -> Option<ListApp> {
    let app = app.to_ascii_lowercase();
    match app.as_str() {
        "ms-teams.exe" | "teams.exe" | "msteams.exe" => return Some(ListApp::Teams),
        "halopsa.exe" | "cordon.exe" => return Some(ListApp::Halo),
        _ if !crate::uia::is_browser_process(&app) => return None,
        _ => {}
    }
    let title = title.to_ascii_lowercase().replace(" - ", "|");
    let mut found = None;
    let mut unknown_suffix = false;
    for item in title.split(['|', '—', '–', '·', '>', ':']) {
        let segment = item.trim();
        let brand = segment
            .strip_prefix('(')
            .and_then(|s| s.split_once(')'))
            .filter(|(count, _)| !count.is_empty() && count.bytes().all(|c| c.is_ascii_digit()))
            .map_or(segment, |(_, rest)| rest.trim());
        let kind = match brand {
            "halo" | "halo psa" | "halopsa" | "cordon" => ListApp::Halo,
            "microsoft teams" | "ms teams" | "ms-teams" | "teams" => ListApp::Teams,
            _ => {
                // "Chat | Microsoft Teams" is an app title. "Microsoft Teams
                // - Google Search" mentions the app on an unrelated page.
                let browser = matches!(
                    brand,
                    "google chrome" | "microsoft edge" | "mozilla firefox"
                ) || crate::uia::is_browser_process(brand);
                let context = match found {
                    Some(ListApp::Halo) => {
                        matches!(brand, "my open" | "followed tickets")
                            || brand.starts_with("ticket ")
                            || brand.starts_with("tickets")
                    }
                    Some(ListApp::Teams) => {
                        matches!(brand, "chat" | "chats" | "channels" | "activity")
                    }
                    None => false,
                };
                unknown_suffix |= !browser && !context;
                continue;
            }
        };
        if found.is_some_and(|other| other != kind) {
            return None;
        }
        found = Some(kind);
        unknown_suffix = false;
    }
    found.filter(|_| !unknown_suffix)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ControlTarget<'a> {
    Token(&'a str),
    App(ListApp),
}

pub(super) fn requested_target(
    hint: &str,
    include_vision: bool,
) -> Result<Option<ControlTarget<'_>>, String> {
    let Some(value) = hint.strip_prefix("__controls__:") else {
        return Ok(None);
    };
    if !include_vision {
        return Err("Invalid control recheck.".into());
    }
    Ok(Some(match value {
        "app:halo" => ControlTarget::App(ListApp::Halo),
        "app:teams" => ControlTarget::App(ListApp::Teams),
        token if token.len() == 16 && token.bytes().all(|b| b.is_ascii_hexdigit()) => {
            ControlTarget::Token(token)
        }
        _ => return Err("Invalid control recheck.".into()),
    }))
}

impl ControlTarget<'_> {
    pub(super) fn matches(self, window: &OpenWindowSummary) -> bool {
        match self {
            Self::Token(token) => window.binding.as_ref().is_some_and(|b| b.token == token),
            Self::App(app) => {
                list_app(&window.app_name, &window.title) == Some(app)
                    && !crate::automation::is_blocked_target_window(&window.app_name, &window.title)
            }
        }
    }
}

/// Match before redacting the title. Never use the pointer, focus, or a lookalike
/// window as a substitute if the original target has changed.
pub(super) fn resolve(
    windows: &[OpenWindowSummary],
    request: ControlTarget<'_>,
) -> Result<OpenWindowSummary, String> {
    let mut matches = windows.iter().filter(|w| request.matches(w));
    let target = matches.next().ok_or(match request {
        ControlTarget::Token(_) => "The selected window moved or changed. Please try again.",
        ControlTarget::App(_) => "No matching app window is visible.",
    })?;
    if matches.next().is_some() {
        return Err("Multiple matching app windows are visible.".into());
    }
    if target.binding.is_none()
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
        let key = requested_target(&request, true).unwrap().unwrap();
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
    fn named_lookup_selects_only_the_requested_surface_and_rechecks_its_identity() {
        let mut front = window(10);
        front.is_foreground = true;
        front.is_under_cursor = true;
        front.app_name = "chrome.exe".into();
        front.title = "My open tickets - Google Chrome".into();
        let mut halo = window(20);
        halo.app_name = "msedge.exe".into();
        halo.title = "Tickets > My Open | Cordon - Microsoft Edge".into();
        halo.monitor_index = 2;
        let mut teams = window(30);
        teams.app_name = "ms-teams.exe".into();
        teams.title = "Chat | Work".into();
        let windows = [front.clone(), teams.clone(), halo.clone()];
        for (hint, expected) in [
            ("__controls__:app:halo", halo),
            ("__controls__:app:teams", teams),
        ] {
            let request = requested_target(hint, true).unwrap().unwrap();
            let chosen = resolve(&windows, request).unwrap();
            assert_eq!(chosen, expected);
            let token = chosen.binding.as_ref().unwrap().token.as_str();
            let again = ControlTarget::Token(token);
            assert_eq!(resolve(&windows, again).unwrap(), chosen);
            let mut another = chosen.clone();
            another.binding = window(99).binding;
            assert_eq!(
                resolve(&[another.clone(), chosen.clone()], request).unwrap_err(),
                "Multiple matching app windows are visible."
            );
            assert!(resolve(&[another], again).is_err());
            assert_eq!(
                resolve(std::slice::from_ref(&front), request).unwrap_err(),
                "No matching app window is visible."
            );
        }
    }

    #[test]
    fn named_lookup_rejects_private_and_unrelated_window_titles() {
        let mut native = window(43);
        native.app_name = "Cordon.exe".into();
        native.title = "My Open Tickets".into();
        assert_eq!(
            resolve(
                std::slice::from_ref(&native),
                ControlTarget::App(ListApp::Halo)
            )
            .unwrap(),
            native
        );
        assert!(!ControlTarget::App(ListApp::Teams).matches(&native));
        assert_eq!(list_app("brave.exe", "Open | HaloPSA"), Some(ListApp::Halo));
        assert_eq!(
            list_app("chrome.exe", "(2) Microsoft Teams - Google Chrome"),
            Some(ListApp::Teams)
        );
        for (app, title) in [
            ("editor.exe", "HaloPSA"),
            ("chrome.exe", "Halo Infinite - Google Chrome"),
            ("chrome.exe", "Microsoft Teams troubleshooting"),
            ("chrome.exe", "HaloPSA | Microsoft Teams"),
            (
                "chrome.exe",
                "Microsoft Teams - Google Search - Google Chrome",
            ),
            ("msedge.exe", "Halo - Wikipedia - Microsoft Edge"),
            ("chrome.exe", "HaloPSA - Incognito"),
            ("ms-teams.exe", "Sign in to your account"),
            ("bitwarden.exe", "Teams"),
        ] {
            let mut candidate = window(42);
            candidate.app_name = app.into();
            candidate.title = title.into();
            for app in [ListApp::Halo, ListApp::Teams] {
                assert!(!ControlTarget::App(app).matches(&candidate));
            }
        }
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
            "__controls__:app:browser",
            "__controls__:app:teams:extra",
        ] {
            assert!(requested_target(hint, true).is_err());
        }
        assert!(requested_target("__controls__:0123456789abcdef", false).is_err());
        assert!(requested_target("__controls__:app:halo", false).is_err());
        for hint in ["__controls__", "__agent__", "__agent__:notes", ""] {
            assert_eq!(requested_target(hint, true).unwrap(), None);
        }
    }
}
