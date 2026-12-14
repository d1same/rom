use chrono::Local;
use regex::Regex;
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::sync::atomic::Ordering;
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::{
    ActiveWindowContext, AppState, ContextAnchor, RecentActivityItem, RecentDownloadItem,
};
use crate::{db, ocr, policy, security, tray, win32};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RabbitHoleNudge {
    pub ticket_or_title: String,
    pub minutes: u64,
    pub client: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingNudge {
    pub title: String,
    pub app_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInspection {
    pub app_name: String,
    pub window_title: String,
    pub detected_client: Option<String>,
    pub detected_ticket: Option<String>,
    pub raw_tokens: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamsLiveState {
    pub in_call: bool,
    pub on_hold: bool,
    pub is_meeting: bool,
    pub active_caller: Option<String>,
    pub held_callers: Vec<String>,
}

fn ticket_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(?:ticket\s*#?|#|INC|SR|REQ)[- ]?(\d{4,7})").unwrap()
    })
}

fn bracket_tenant_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[([A-Za-z0-9 &._-]{2,32})\]").unwrap())
}

pub fn extract_ticket_id(title: &str) -> Option<String> {
    ticket_regex()
        .captures(title)
        .and_then(|c| c.get(1))
        .map(|m| format!("#{}", m.as_str()))
}

pub fn extract_client_name(title: &str, known_clients: &[String]) -> Option<String> {
    let lower = title.to_lowercase();
    for client in known_clients {
        let trimmed = client.trim();
        if trimmed.len() >= 2 && lower.contains(&trimmed.to_lowercase()) {
            return Some(trimmed.to_string());
        }
    }

    // Cordon tenant badge pattern: "[Contoso] HaloPSA - Ticket #4821"
    if let Some(cap) = bracket_tenant_regex().captures(title) {
        if let Some(m) = cap.get(1) {
            let candidate = m.as_str().trim();
            if !candidate.eq_ignore_ascii_case("external")
                && !candidate.eq_ignore_ascii_case("cordon")
            {
                return Some(candidate.to_string());
            }
        }
    }

    // HaloPSA / IT Glue / Take Control title heuristic: "ClientName | HaloPSA" or "ClientName - IT Glue"
    for sep in [" | ", " - ", " — "] {
        let parts: Vec<&str> = title.split(sep).map(|p| p.trim()).collect();
        if parts.len() >= 2 {
            for (idx, part) in parts.iter().enumerate() {
                let p_low = part.to_lowercase();
                if (p_low.contains("halopsa")
                    || p_low.contains("it glue")
                    || p_low.contains("take control")
                    || p_low.contains("n-able"))
                    && idx > 0
                {
                    let prev = parts[idx - 1];
                    if prev.len() >= 2 && prev.len() <= 36 && !prev.starts_with('#') {
                        return Some(prev.to_string());
                    }
                }
            }
        }
    }

    None
}

fn is_reading_heavy_window(title: &str) -> bool {
    let l = title.to_lowercase();
    l.contains("microsoft learn")
        || l.contains("learn.microsoft.com")
        || l.contains("reddit")
        || l.contains("spiceworks")
        || l.contains("server fault")
        || l.contains("stack overflow")
        || l.contains("github")
        || l.contains("documentation")
        || l.contains("knowledge base")
}

fn is_deep_work_app(app_name: &str, title: &str) -> bool {
    let a = app_name.to_lowercase();
    let t = title.to_lowercase();
    t.contains("halopsa")
        || t.contains("halo")
        || t.contains("it glue")
        || t.contains("n-able")
        || t.contains("take control")
        || a.contains("mstsc")
        || a.contains("cordon")
        || a.contains("powershell")
        || a.contains("windowsterminal")
        || extract_ticket_id(title).is_some()
}

/// Captures the currently focused window metadata on Windows 11 (~0% CPU).
pub fn get_foreground_window_info() -> Option<(String, String)> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.0.is_null() {
            return None;
        }
        Some(crate::awareness::window_probe::identity(hwnd))
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

#[derive(Debug, PartialEq)]
enum Focus {
    Rom,
    Blocked,
    Work(String, String),
}

fn classify_focus(active: Option<(String, String)>) -> Focus {
    match active {
        Some((app, _)) if app.eq_ignore_ascii_case("rom.exe") => Focus::Rom,
        Some((app, title))
            if !app.is_empty()
                && !title.is_empty()
                && !policy::is_private_window(&app, &title) =>
        {
            Focus::Work(app, policy::redact_notification_text(&title))
        }
        _ => Focus::Blocked,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn focus_distinguishes_hud_from_blackout_and_scrubs_work_titles() {
        let focus = |app: &str, title: &str| classify_focus(Some((app.into(), title.into())));
        assert_eq!(focus("ROM.exe", "Rom"), Focus::Rom);
        assert_eq!(focus("chrome.exe", "Incognito"), Focus::Blocked);
        assert_eq!(focus("KeePass.exe", "Vault"), Focus::Blocked);
        assert_eq!(focus("", "Unknown"), Focus::Blocked);
        assert_eq!(classify_focus(None), Focus::Blocked);
        assert_eq!(
            focus("editor.exe", "Ticket #10824 password=abcd1234"),
            Focus::Work("editor.exe".into(), "Ticket #10824 password=[REDACTED]".into()),
        );
    }
}

/// Enumerates visible Microsoft Teams windows to detect 1-on-1 calls, multi-person meetings,
/// and simultaneous Call A (On Hold) + Call B (Active) switches.
fn detect_teams_live_state() -> TeamsLiveState {
    let windows = win32::enumerate_visible_windows();
    let call_audio = win32::is_call_audio_active();

    let mut active_callers: Vec<String> = Vec::new();
    let mut held_callers: Vec<String> = Vec::new();
    let mut is_meeting = false;

    for (app, title) in windows {
        let a_low = app.to_lowercase();
        if !a_low.contains("ms-teams") && !a_low.contains("teams.exe") {
            continue;
        }
        let t_low = title.to_lowercase();
        // Skip the generic main Teams chat window when no call indicator is present
        if title.eq_ignore_ascii_case("microsoft teams") || t_low.starts_with("chat |") || t_low.starts_with("activity |") {
            continue;
        }

        if t_low.contains("meeting") || t_low.contains("standup") || t_low.contains("sync") || t_low.contains("huddle") {
            is_meeting = true;
        }

        let clean_label = title
            .replace("| Microsoft Teams", "")
            .replace("- Microsoft Teams", "")
            .trim()
            .to_string();

        if clean_label.is_empty() {
            continue;
        }

        if t_low.contains("on hold") || t_low.contains("(hold)") {
            held_callers.push(clean_label);
        } else if t_low.contains("call") || call_audio || clean_label.contains('(') || clean_label.chars().filter(|c| c.is_ascii_digit()).count() >= 7 {
            active_callers.push(clean_label);
        }
    }

    // If two separate Teams call windows exist and audio is active, treat the non-foreground one as held
    if active_callers.len() >= 2 {
        let first = active_callers.remove(0);
        for other in active_callers.drain(..) {
            if !held_callers.contains(&other) {
                held_callers.push(other);
            }
        }
        active_callers.push(first);
    }

    let in_call = !active_callers.is_empty() || !held_callers.is_empty() || call_audio;
    let on_hold = active_callers.is_empty() && !held_callers.is_empty();
    let active_caller = active_callers.into_iter().next().or_else(|| {
        if call_audio {
            Some("Active Teams Call".to_string())
        } else {
            None
        }
    });

    TeamsLiveState {
        in_call,
        on_hold,
        is_meeting,
        active_caller,
        held_callers,
    }
}

fn decode_xml_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .trim()
        .to_string()
}

fn classify_notification_source(primary_id: &str, joined_lower: &str) -> (String, String) {
    let pid = primary_id.to_lowercase();
    if pid.contains("teams") || joined_lower.contains("teams") || joined_lower.contains("mentioned you") {
        ("teams".to_string(), "teams".to_string())
    } else if pid.contains("outlookforwindows") || pid.contains("olk") {
        ("outlook_new".to_string(), "outlook_new".to_string())
    } else if pid.contains("outlook.exe") || pid.contains("office.outlook") {
        ("outlook_classic".to_string(), "outlook_classic".to_string())
    } else if pid.contains("outlook") || pid.contains("mail") || joined_lower.contains("outlook") {
        // Distinguish Classic Outlook (OUTLOOK.EXE) vs New Outlook (olk.exe) live on the desktop!
        if win32::is_process_window_open("outlook.exe") {
            ("outlook_classic".to_string(), "outlook_classic".to_string())
        } else if win32::is_process_window_open("olk.exe") {
            ("outlook_new".to_string(), "outlook_new".to_string())
        } else {
            ("outlook".to_string(), "outlook".to_string())
        }
    } else if joined_lower.contains("halo") || joined_lower.contains("ticket") || joined_lower.contains("sla") {
        ("halo".to_string(), "halo".to_string())
    } else if pid.contains("cordon") || joined_lower.contains("cordon") {
        ("cordon".to_string(), "cordon".to_string())
    } else if pid.contains("slack") || joined_lower.contains("slack") {
        ("slack".to_string(), "slack".to_string())
    } else if pid.contains("discord") {
        ("discord".to_string(), "discord".to_string())
    } else if joined_lower.contains("n-able") || joined_lower.contains("rmm") || joined_lower.contains("take control") {
        ("rmm".to_string(), "n-able".to_string())
    } else if pid.contains("msedge") || pid.contains("edge") {
        ("browser".to_string(), "edge".to_string())
    } else if pid.contains("chrome") {
        ("browser".to_string(), "chrome".to_string())
    } else if !pid.is_empty() {
        // Extract friendly token from AUMID like "Microsoft.Windows.SecHealthUI_..." or "Zoom.Zoom"
        let clean = primary_id
            .split(['!', '\\', '/'])
            .last()
            .unwrap_or(primary_id)
            .split('_')
            .next()
            .unwrap_or(primary_id)
            .split('.')
            .last()
            .unwrap_or(primary_id)
            .trim()
            .to_string();
        if clean.is_empty() {
            ("windows".to_string(), "settings".to_string())
        } else {
            (clean.to_lowercase(), clean)
        }
    } else {
        ("windows".to_string(), "settings".to_string())
    }
}

fn file_stamp(p: &std::path::Path) -> Option<(u64, u64)> {
    let meta = fs::metadata(p).ok()?;
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    Some((mtime, meta.len()))
}

/// Zero-MSIX Windows 11 notification catch-up: skips copying `wpndatabase.db` when unchanged
/// (eliminating SSD write amplification), shadow-copies only on change, and scrubs secrets/OTPs.
fn poll_windows_notifications(
    seen_ids: &mut HashSet<i64>,
    last_wpn_stamp: &mut Option<(Option<(u64, u64)>, Option<(u64, u64)>)>,
) -> Vec<(String, String, String, String)> {
    use std::sync::OnceLock;
    static TAG_RE: OnceLock<Regex> = OnceLock::new();

    let mut results = Vec::new();
    let Some(local_app) = dirs::data_local_dir() else {
        return results;
    };
    let notif_dir = local_app
        .join("Microsoft")
        .join("Windows")
        .join("Notifications");
    let src_db = notif_dir.join("wpndatabase.db");
    if !src_db.exists() {
        return results;
    }

    // Fast change-detection: avoid copying a 2–20 MB DB every 5s when no notification arrived!
    let cur_stamp = (file_stamp(&src_db), file_stamp(&notif_dir.join("wpndatabase.db-wal")));
    if last_wpn_stamp.as_ref() == Some(&cur_stamp) {
        return results;
    }
    *last_wpn_stamp = Some(cur_stamp);

    let tmp_dir = security::private_cache_dir().join("wpn_shadow");
    let _ = fs::create_dir_all(&tmp_dir);
    let dst_db = tmp_dir.join("wpndatabase.db");
    if fs::copy(&src_db, &dst_db).is_err() {
        return results;
    }
    for ext in ["wpndatabase.db-wal", "wpndatabase.db-shm"] {
        let s = notif_dir.join(ext);
        if s.exists() {
            let _ = fs::copy(&s, tmp_dir.join(ext));
        }
    }

    {
        if let Ok(conn) = Connection::open(&dst_db) {
            let query_with_handler =
                "SELECT n.Id, n.Payload, COALESCE(h.PrimaryId, '') \
                 FROM Notification n \
                 LEFT JOIN NotificationHandler h ON n.HandlerId = h.RecordId \
                 WHERE n.Payload IS NOT NULL \
                 ORDER BY n.Id DESC LIMIT 25";
            let query_fallback =
                "SELECT Id, Payload, '' FROM Notification WHERE Payload IS NOT NULL ORDER BY Id DESC LIMIT 25";

            let stmt_res = conn
                .prepare(query_with_handler)
                .or_else(|_| conn.prepare(query_fallback));

            if let Ok(mut stmt) = stmt_res {
                let tag_re = TAG_RE.get_or_init(|| Regex::new(r"<text[^>]*>([^<]+)</text>").unwrap());
                let initial_seed = seen_ids.is_empty();

                if let Ok(rows) = stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, Vec<u8>>(1)?,
                        r.get::<_, String>(2).unwrap_or_default(),
                    ))
                }) {
                    for row in rows.flatten() {
                        let (id, bytes, primary_id) = row;
                        if seen_ids.contains(&id) {
                            continue;
                        }
                        // Bound seen_ids memory over multi-week uptimes
                        if seen_ids.len() > 2048 {
                            if let Some(&min_id) = seen_ids.iter().min() {
                                seen_ids.remove(&min_id);
                            }
                        }
                        seen_ids.insert(id);
                        if initial_seed {
                            continue; // Don't flood Inbox with old notifications on first boot
                        }

                        // Never echo Rom's own notifications or password-manager/authenticator alerts
                        let pid_low = primary_id.to_lowercase();
                        if pid_low.contains("d1same.rom")
                            || pid_low.contains("bitwarden")
                            || pid_low.contains("1password")
                            || pid_low.contains("keepass")
                            || pid_low.contains("authy")
                            || pid_low.contains("authenticator")
                        {
                            continue;
                        }

                        let xml = String::from_utf8_lossy(&bytes);
                        let mut texts = Vec::new();
                        for cap in tag_re.captures_iter(&xml) {
                            if let Some(m) = cap.get(1) {
                                let t = decode_xml_entities(m.as_str());
                                if !t.is_empty() {
                                    texts.push(t);
                                }
                            }
                        }
                        if texts.is_empty() {
                            continue;
                        }

                        let title = policy::redact_notification_text(&texts[0]);
                        let body = if texts.len() > 1 {
                            policy::redact_notification_text(&texts[1..].join(" — "))
                        } else {
                            String::new()
                        };
                        let joined = format!("{} {}", title, body).to_lowercase();
                        let (source, app_hint) = classify_notification_source(&primary_id, &joined);

                        results.push((title, body, source, app_hint));
                    }
                }
            }
        }
    }

    // Immediately clean up notification shadow copies so no transient email/Teams snippets linger on disk
    for fname in ["wpndatabase.db", "wpndatabase.db-wal", "wpndatabase.db-shm"] {
        let _ = fs::remove_file(tmp_dir.join(fname));
    }

    results
}

/// Built-in "Inspect Target Window" diagnostic helper (waits 3s so user can click Cordon/Teams).
pub fn inspect_window_after_delay(
    delay_ms: u64,
    known_clients: &[String],
) -> Result<WindowInspection, String> {
    thread::sleep(Duration::from_millis(delay_ms.clamp(0, 6000)));
    let Focus::Work(app_name, window_title) = classify_focus(get_foreground_window_info()) else {
        return Err("No public work window is in focus.".to_string());
    };
    let detected_client = extract_client_name(&window_title, known_clients);
    let detected_ticket = extract_ticket_id(&window_title);
    let raw_tokens: Vec<String> = window_title
        .split(['|', '-', '—', '[', ']'])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    Ok(WindowInspection {
        app_name,
        window_title,
        detected_client,
        detected_ticket,
        raw_tokens,
    })
}

/// Spawns the ultra-lightweight Layer-1 Background Observer:
/// - Active window & client/ticket context tracking
/// - Context-Switch Anchor (remembers last Halo ticket before a call/interruption)
/// - Rabbit-Hole Brake (hyperfocus drift nudge)
/// - Reading-Overwhelm nudge
/// - Auto-Timeline logging into SQLite for EOD Halo recap
/// - Zero-MSIX Windows 11 Toast Watcher
/// - Microsoft Teams Call & Hold-Switch thread manager
pub fn spawn_background_observer(app: AppHandle) {
    thread::spawn(move || {
        let mut current_key = String::new();
        let mut current_app = String::new();
        let mut current_title = String::new();
        let mut current_client: Option<String> = None;
        let mut current_ticket: Option<String> = None;
        let mut dwell_start = Instant::now();
        let mut unflushed_start = Instant::now();
        let mut rabbit_nudged_key = String::new();
        let mut reading_nudged_key = String::new();
        let mut last_emitted_ctx_key = String::new();
        let mut last_emitted_ctx_min: u64 = u64::MAX;

        let mut last_toast_poll = Instant::now();
        let mut seen_toast_ids: HashSet<i64> = HashSet::new();
        let mut last_wpn_stamp: Option<(Option<(u64, u64)>, Option<(u64, u64)>)> = None;
        let mut last_recall_poll = Instant::now();
        let mut last_reminder_poll = Instant::now();
        let mut last_download_poll = Instant::now();
        let mut last_teams_poll = Instant::now();
        let mut seen_downloads: HashSet<String> = HashSet::new();
        // Seed existing Downloads so we only notice newly downloaded files
        if let Some(dl_dir) = dirs::download_dir() {
            if let Ok(entries) = fs::read_dir(&dl_dir) {
                for e in entries.flatten().take(1024) {
                    seen_downloads.insert(e.file_name().to_string_lossy().to_string());
                }
            }
        }

        let mut prev_teams_in_call = false;
        let mut prev_teams_on_hold = false;
        let mut prev_active_caller: Option<String> = None;
        let mut prev_held_callers: Vec<String> = Vec::new();

        loop {
            thread::sleep(Duration::from_millis(1500));

            let (known_clients, rabbit_min, toast_enabled, teams_enabled, recall_enabled, recall_days) = {
                let st = app.state::<AppState>();
                let cfg = match st.settings.lock() {
                    Ok(s) => (
                        s.known_clients.clone(),
                        s.rabbit_hole_minutes.max(5) as u64,
                        s.toast_watcher_enabled,
                        s.teams_watcher_enabled,
                        s.screen_recall_enabled,
                        s.screen_recall_days.clamp(1, 30),
                    ),
                    Err(_) => (vec![], 25, false, false, false, 7),
                };
                cfg
            };

            // 1. Active Window Focus, Dwell, Context-Switch Anchor & Auto-Timeline
            match classify_focus(get_foreground_window_info()) {
                Focus::Rom => {} // Preserve the work context while the user asks Rom about it.
                Focus::Blocked => {
                    if !current_key.is_empty() {
                        let seconds = unflushed_start.elapsed().as_secs();
                        if seconds >= 15 {
                            let _ = db::record_timeline_chunk(
                                &current_app, &current_title, current_client.as_deref(),
                                current_ticket.as_deref(), seconds,
                            );
                        }
                        // End the dwell session so private time cannot be charged to the last ticket.
                        current_key.clear();
                        current_title.clear();
                        current_app.clear();
                        current_client = None;
                        current_ticket = None;
                        last_emitted_ctx_key.clear();
                        if let Ok(mut context) = app.state::<AppState>().active_context.lock() {
                            *context = None;
                        }
                        let _ = app.emit("rom://active-context", None::<ActiveWindowContext>);
                    }
                }
                Focus::Work(app_name, title) => {
                    let client = extract_client_name(&title, &known_clients);
                    let ticket = extract_ticket_id(&title);
                    let key = format!("{}::{}", app_name, ticket.as_deref().unwrap_or(&title));
                    let is_teams = app_name.to_lowercase().contains("teams");
                    let is_reading = is_reading_heavy_window(&title);

                    let title_changed = title != current_title;
                    if key != current_key {
                        rabbit_nudged_key.clear();
                        reading_nudged_key.clear();
                        // Only flush the UNFLUSHED remainder so >60s sessions are NEVER double-counted!
                        let unflushed_sec = unflushed_start.elapsed().as_secs();
                        let total_dwell = dwell_start.elapsed().as_secs();
                        if !current_key.is_empty() && unflushed_sec >= 15 {
                            let _ = db::record_timeline_chunk(
                                &current_app,
                                &current_title,
                                current_client.as_deref(),
                                current_ticket.as_deref(),
                                unflushed_sec,
                            );
                        }
                        if !current_key.is_empty() && total_dwell >= 20 {
                            // If leaving deep-work (Halo/RDP/Cordon) into Teams/Outlook, anchor it!
                            if is_deep_work_app(&current_app, &current_title) && (is_teams || app_name.to_lowercase().contains("outlook")) {
                                let anchor = ContextAnchor {
                                    app_name: current_app.clone(),
                                    window_title: current_title.clone(),
                                    client: current_client.clone(),
                                    ticket_id: current_ticket.clone(),
                                    saved_at: Local::now().format("%H:%M").to_string(),
                                };
                                if let Ok(mut guard) = app.state::<AppState>().last_work_anchor.lock() {
                                    *guard = Some(anchor.clone());
                                }
                                let _ = app.emit("rom://context-anchor", anchor);
                            }
                        }

                        current_key = key.clone();
                        current_app = app_name.clone();
                        current_title = title.clone();
                        current_client = client.clone();
                        current_ticket = ticket.clone();
                        dwell_start = Instant::now();
                        unflushed_start = Instant::now();

                        // Record into Rom's rolling recent-activity ring buffer (last 8 windows)
                        let activity_item = RecentActivityItem {
                            app_name: app_name.clone(),
                            window_title: title.chars().take(120).collect(),
                            client: client.clone(),
                            ticket_id: ticket.clone(),
                            seen_at: Local::now().format("%H:%M").to_string(),
                        };
                        if let Ok(mut hist) = app.state::<AppState>().recent_activity.lock() {
                            hist.retain(|x| !(x.app_name == activity_item.app_name && x.window_title == activity_item.window_title));
                            hist.insert(0, activity_item);
                            hist.truncate(8);
                            let _ = app.emit("rom://recent-activity", hist.clone());
                        }
                    } else if unflushed_start.elapsed().as_secs() >= 60 {
                        let chunk = unflushed_start.elapsed().as_secs();
                        let _ = db::record_timeline_chunk(
                            &current_app,
                            &current_title,
                            current_client.as_deref(),
                            current_ticket.as_deref(),
                            chunk,
                        );
                        unflushed_start = Instant::now();
                    }

                    if title_changed {
                        current_title = title.clone();
                        current_client = client.clone();
                    }
                    let dwell_sec = dwell_start.elapsed().as_secs();
                    let ctx = ActiveWindowContext {
                        app_name: app_name.clone(),
                        window_title: title.clone(),
                        detected_client: client.clone(),
                        detected_ticket: ticket.clone(),
                        dwell_seconds: dwell_sec,
                        is_teams,
                        is_reading_page: is_reading,
                    };
                    if let Ok(mut g) = app.state::<AppState>().active_context.lock() {
                        *g = Some(ctx.clone());
                    }
                    let dwell_min = dwell_sec / 60;
                    if title_changed || last_emitted_ctx_key != current_key || last_emitted_ctx_min != dwell_min {
                        last_emitted_ctx_key = current_key.clone();
                        last_emitted_ctx_min = dwell_min;
                        let _ = app.emit("rom://active-context", ctx);
                    }

                    // Rabbit-Hole Brake nudge
                    if dwell_sec >= rabbit_min * 60 && rabbit_nudged_key != current_key {
                        rabbit_nudged_key = current_key.clone();
                        let _ = app.emit(
                            "rom://rabbit-hole-nudge",
                            RabbitHoleNudge {
                                ticket_or_title: ticket
                                    .clone()
                                    .unwrap_or_else(|| title.chars().take(48).collect()),
                                minutes: dwell_sec / 60,
                                client: client.clone(),
                            },
                        );
                    }

                    // Reading-Overwhelm nudge (>3 min on long doc/Reddit/MS Learn)
                    if is_reading && dwell_sec >= 180 && reading_nudged_key != current_key {
                        reading_nudged_key = current_key.clone();
                        let _ = app.emit(
                            "rom://reading-nudge",
                            ReadingNudge {
                                title: title.chars().take(60).collect(),
                                app_name: app_name.clone(),
                            },
                        );
                    }
                }
            }

            // 2. Zero-MSIX Toast Notification Catch-Up (every 5s — fast, interactive & actionable!)
            if toast_enabled && last_toast_poll.elapsed().as_secs() >= 5 {
                last_toast_poll = Instant::now();
                let new_toasts = poll_windows_notifications(&mut seen_toast_ids, &mut last_wpn_stamp);
                if !new_toasts.is_empty() {
                    let mut latest_cloud: Option<win32::ThoughtCloudPayload> = None;
                    let mut latest_cloud_urgent = false;
                    for (title, body, src, app_hint) in new_toasts {
                        let joined_low = format!("{} {}", title, body).to_lowercase();
                        let is_urgent = joined_low.contains("urgent")
                            || joined_low.contains("down")
                            || joined_low.contains("sla")
                            || joined_low.contains("critical")
                            || joined_low.contains("missed call");
                        let urgency = if is_urgent { "urgent" } else { "normal" };
                        let detected_client = extract_client_name(&format!("{} {}", title, body), &known_clients);
                        let detected_ticket = extract_ticket_id(&format!("{} {}", title, body));
                        let saved = db::add_radar_item(
                            &title,
                            &body,
                            urgency,
                            &src,
                            detected_client.as_deref(),
                            detected_ticket.as_deref(),
                            Some(&app_hint),
                        );
                        let radar_id = saved.ok().map(|item| item.id);
                        let full_text = if body.is_empty() {
                            title.clone()
                        } else {
                            format!("{}: {}", title, body)
                        };
                        let preview: String = if body.is_empty() {
                            title.chars().take(72).collect()
                        } else {
                            body.chars().take(72).collect()
                        };
                        let display_src = match src.as_str() {
                            "outlook_classic" => "OUTLOOK CLASSIC".to_string(),
                            "outlook_new" => "OUTLOOK NEW".to_string(),
                            other => other.to_uppercase(),
                        };
                        if !latest_cloud_urgent || is_urgent {
                            latest_cloud_urgent = is_urgent;
                            latest_cloud = Some(win32::ThoughtCloudPayload {
                                kind: "notification".to_string(),
                                title: format!("{} · {}", display_src, title.chars().take(44).collect::<String>()),
                                preview,
                                full_text,
                                radar_id,
                                reminder_id: None,
                                app_hint: Some(app_hint),
                                source: Some(src),
                            });
                        }
                    }
                    let count = db::count_active_radar();
                    let in_sprint = app
                        .state::<AppState>()
                        .focus_sprint_active
                        .load(Ordering::Relaxed);
                    if !in_sprint {
                        if let Ok(mut ms) = app.state::<AppState>().mascot_state.lock() {
                            if *ms == "idle" {
                                *ms = "alert".to_string();
                                let _ = app.emit("rom://mascot-state", "alert");
                            }
                        }
                        // Float interactive Notification Thought-Cloud right above Rom (never steals focus!)
                        if let Some(cloud_payload) = latest_cloud {
                            let _ = win32::show_thought_cloud_anchored(&app, cloud_payload);
                        }
                    }
                    let _ = app.emit("rom://alert-count", count);
                    let _ = app.emit("rom://radar-updated", count);
                    tray::update_tray_visuals(&app);
                }
            }

            // 3. Microsoft Teams Call & Hold-Switch State Machine (every 3s to reduce COM/process churn)
            if teams_enabled && last_teams_poll.elapsed().as_secs() >= 3 {
                last_teams_poll = Instant::now();
                let teams = detect_teams_live_state();
                let changed = teams.in_call != prev_teams_in_call
                    || teams.on_hold != prev_teams_on_hold
                    || teams.active_caller != prev_active_caller
                    || teams.held_callers != prev_held_callers;

                if changed {
                    if teams.in_call {
                        if let Some(ref caller) = teams.active_caller {
                            let client = extract_client_name(caller, &known_clients);
                            let _ = db::upsert_call_thread(
                                caller,
                                teams.is_meeting,
                                if teams.on_hold { "on_hold" } else { "active" },
                                client.as_deref(),
                            );
                        }
                        for held in &teams.held_callers {
                            let client = extract_client_name(held, &known_clients);
                            let _ = db::upsert_call_thread(
                                held,
                                false,
                                "on_hold",
                                client.as_deref(),
                            );
                        }

                        let new_anim = if teams.on_hold { "on_hold" } else { "on_call" };
                        if let Ok(mut ms) = app.state::<AppState>().mascot_state.lock() {
                            *ms = new_anim.to_string();
                        }
                        let _ = app.emit("rom://mascot-state", new_anim);
                        tray::update_tray_visuals(&app);
                    } else if prev_teams_in_call {
                        // Call ended -> mark open & held threads ended & restore idle (or focus sprint)
                        if let Some(ref last_caller) = prev_active_caller {
                            let _ = db::upsert_call_thread(last_caller, false, "ended", None);
                        }
                        for held in &prev_held_callers {
                            let _ = db::upsert_call_thread(held, false, "ended", None);
                        }
                        let restore = if app
                            .state::<AppState>()
                            .focus_sprint_active
                            .load(Ordering::Relaxed)
                        {
                            "focus_sprint"
                        } else {
                            "idle"
                        };
                        if let Ok(mut ms) = app.state::<AppState>().mascot_state.lock() {
                            *ms = restore.to_string();
                        }
                        let _ = app.emit("rom://mascot-state", restore);
                        tray::update_tray_visuals(&app);
                    }

                    let _ = app.emit("rom://teams-state", teams.clone());
                    prev_teams_in_call = teams.in_call;
                    prev_teams_on_hold = teams.on_hold;
                    prev_active_caller = teams.active_caller;
                    prev_held_callers = teams.held_callers;
                }
            }

            // 4. Rolling Local Screen Recall (~18s, Privacy-Blackout Protected, Secret-Redacted)
            if recall_enabled
                && last_recall_poll.elapsed().as_secs() >= 18
                && !current_app.is_empty()
                && !current_title.is_empty()
                && !policy::is_private_window(&current_app, &current_title)
            {
                last_recall_poll = Instant::now();
                if let Some((live_app, live_title)) = get_foreground_window_info() {
                    if live_app == current_app
                        && !policy::is_private_window(&live_app, &live_title)
                        && policy::redact_notification_text(&live_title) == current_title
                    {
                        if let Some(frame) = win32::capture_foreground_window(&live_app, &live_title) {
                            let safe_title = current_title.clone();
                            let live_client = current_client.clone();
                            let handle = app.clone();
                            thread::spawn(move || {
                                if let Ok(raw_text) = ocr::recognize_screen(&frame) {
                                    let safe_text = policy::redact_notification_text(&raw_text);
                                    let enabled = handle.state::<AppState>().settings.lock()
                                        .map(|s| s.screen_recall_enabled)
                                        .unwrap_or(false);
                                    if enabled {
                                        let _ = db::record_screen_recall(
                                            &live_app,
                                            &safe_title,
                                            live_client.as_deref(),
                                            &safe_text,
                                            recall_days,
                                        );
                                    }
                                }
                            });
                        }
                    }
                }
            }

            // 5. Real Timed Work & Personal Reminder Scheduler (every 10s)
            if last_reminder_poll.elapsed().as_secs() >= 10 {
                last_reminder_poll = Instant::now();
                let due_list = db::take_due_reminders();
                if !due_list.is_empty() {
                    for rem in due_list {
                        let badge = if rem.category == "work" {
                            "WORK REMINDER"
                        } else {
                            "REMINDER"
                        };
                        let preview = if rem.notes.is_empty() {
                            format!("Scheduled for {}", rem.due_at)
                        } else {
                            rem.notes.chars().take(72).collect()
                        };
                        let full = if rem.notes.is_empty() {
                            rem.title.clone()
                        } else {
                            format!("{}: {}", rem.title, rem.notes)
                        };
                        let _ = win32::show_thought_cloud_anchored(
                            &app,
                            win32::ThoughtCloudPayload {
                                kind: "reminder".to_string(),
                                title: format!("{} · {}", badge, rem.title.chars().take(42).collect::<String>()),
                                preview,
                                full_text: full,
                                radar_id: None,
                                reminder_id: Some(rem.id),
                                app_hint: None,
                                source: Some(rem.category),
                            },
                        );
                    }
                    let _ = app.emit("rom://reminders-updated", true);
                }
            }

            // 6. Quiet Downloads Folder Watcher (every 15s — spots new PDFs/CSVs/Docs!)
            if last_download_poll.elapsed().as_secs() >= 15 {
                last_download_poll = Instant::now();
                if let Some(dl_dir) = dirs::download_dir() {
                    if let Ok(entries) = fs::read_dir(&dl_dir) {
                        for entry in entries.flatten() {
                            let fname = entry.file_name().to_string_lossy().to_string();
                            if fname.starts_with('.')
                                || fname.ends_with(".crdownload")
                                || fname.ends_with(".tmp")
                                || fname.ends_with(".part")
                                || seen_downloads.contains(&fname)
                            {
                                continue;
                            }
                            let path = entry.path();
                            if !path.is_file() {
                                continue;
                            }
                            seen_downloads.insert(fname.clone());
                            let ext = path
                                .extension()
                                .and_then(|e| e.to_str())
                                .unwrap_or("")
                                .to_lowercase();
                            let size_kb = entry.metadata().map(|m| m.len() / 1024).unwrap_or(0);
                            let item = RecentDownloadItem {
                                file_name: fname.clone(),
                                full_path: path.to_string_lossy().to_string(),
                                extension: ext.clone(),
                                size_kb,
                                detected_at: Local::now().format("%H:%M").to_string(),
                            };
                            if let Ok(mut dl_list) = app.state::<AppState>().recent_downloads.lock() {
                                dl_list.insert(0, item.clone());
                                dl_list.truncate(12);
                                let _ = app.emit("rom://downloads-updated", dl_list.clone());
                            }
                            // Gently offer to summarize new documents/PDFs/spreadsheets!
                            if matches!(ext.as_str(), "pdf" | "docx" | "txt" | "csv" | "md" | "log") {
                                let _ = win32::show_thought_cloud_anchored(
                                    &app,
                                    win32::ThoughtCloudPayload {
                                        kind: "download".to_string(),
                                        title: format!("Downloaded · {}", fname.chars().take(40).collect::<String>()),
                                        preview: format!("{} KB .{} — want me to summarize it?", size_kb, ext),
                                        full_text: format!("Summarize the file I just downloaded: {}", fname),
                                        radar_id: None,
                                        reminder_id: None,
                                        app_hint: None,
                                        source: Some("downloads".to_string()),
                                    },
                                );
                            }
                        }
                    }
                }
            }
        }
    });
}
