use chrono::Local;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

use crate::state::app_data_dir;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusRadarItem {
    pub id: i64,
    pub title: String,
    pub detail: String,
    pub urgency: String, // "urgent" | "normal" | "promise"
    pub source: String,  // "halo" | "teams" | "outlook" | "ocr" | "voice" | "manual"
    pub client: Option<String>,
    pub ticket_id: Option<String>,
    pub window_hint: Option<String>,
    pub completed: bool,
    pub created_at: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixVaultEntry {
    pub id: i64,
    pub title: String,
    pub symptom: String,
    pub root_cause: String,
    pub resolution: String,
    pub error_codes: String,
    pub tags: String,
    pub times_reused: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineSummaryRow {
    pub label: String,
    pub client: Option<String>,
    pub ticket_id: Option<String>,
    pub total_minutes: u64,
    pub billable_minutes: u64,
    pub app_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyRecap {
    pub date: String,
    pub entries: Vec<TimelineSummaryRow>,
    pub halo_markdown: String,
    pub tickets_completed: i64,
    pub calls_handled: i64,
    pub fixes_vaulted: i64,
    pub total_tracked_minutes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallThreadRecord {
    pub id: i64,
    pub caller_label: String,
    pub is_meeting: bool,
    pub status: String, // "active" | "on_hold" | "ended"
    pub client: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub duration_sec: i64,
    pub transcript_notes: String,
    pub summary: String,
    pub promises: Vec<String>,
    pub halo_note: String,
}

pub fn db_path() -> PathBuf {
    app_data_dir().join("rom.db")
}

pub fn open_conn() -> Result<Connection, String> {
    let conn = Connection::open(db_path()).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;",
    )
    .map_err(|e| e.to_string())?;
    Ok(conn)
}

pub fn init_db() -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS focus_radar (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            urgency TEXT NOT NULL DEFAULT 'normal',
            source TEXT NOT NULL DEFAULT 'manual',
            client TEXT,
            ticket_id TEXT,
            window_hint TEXT,
            completed INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            completed_at TEXT
        );

        CREATE TABLE IF NOT EXISTS fix_vault (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            symptom TEXT NOT NULL,
            root_cause TEXT NOT NULL DEFAULT '',
            resolution TEXT NOT NULL,
            error_codes TEXT NOT NULL DEFAULT '',
            tags TEXT NOT NULL DEFAULT '',
            times_reused INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS fix_vault_fts USING fts5(
            title, symptom, root_cause, resolution, error_codes, tags,
            content='fix_vault',
            content_rowid='id'
        );

        CREATE TRIGGER IF NOT EXISTS fix_vault_ai AFTER INSERT ON fix_vault BEGIN
            INSERT INTO fix_vault_fts(rowid, title, symptom, root_cause, resolution, error_codes, tags)
            VALUES (new.id, new.title, new.symptom, new.root_cause, new.resolution, new.error_codes, new.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS fix_vault_ad AFTER DELETE ON fix_vault BEGIN
            INSERT INTO fix_vault_fts(fix_vault_fts, rowid, title, symptom, root_cause, resolution, error_codes, tags)
            VALUES ('delete', old.id, old.title, old.symptom, old.root_cause, old.resolution, old.error_codes, old.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS fix_vault_au AFTER UPDATE ON fix_vault BEGIN
            INSERT INTO fix_vault_fts(fix_vault_fts, rowid, title, symptom, root_cause, resolution, error_codes, tags)
            VALUES ('delete', old.id, old.title, old.symptom, old.root_cause, old.resolution, old.error_codes, old.tags);
            INSERT INTO fix_vault_fts(rowid, title, symptom, root_cause, resolution, error_codes, tags)
            VALUES (new.id, new.title, new.symptom, new.root_cause, new.resolution, new.error_codes, new.tags);
        END;

        CREATE TABLE IF NOT EXISTS timeline_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            day TEXT NOT NULL,
            app_name TEXT NOT NULL,
            window_title TEXT NOT NULL,
            client TEXT,
            ticket_id TEXT,
            duration_sec INTEGER NOT NULL,
            recorded_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS call_threads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            day TEXT NOT NULL,
            caller_label TEXT NOT NULL,
            is_meeting INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active',
            client TEXT,
            started_at TEXT NOT NULL,
            ended_at TEXT,
            duration_sec INTEGER NOT NULL DEFAULT 0,
            transcript_notes TEXT NOT NULL DEFAULT '',
            summary TEXT NOT NULL DEFAULT '',
            promises_json TEXT NOT NULL DEFAULT '[]',
            halo_note TEXT NOT NULL DEFAULT ''
        );
        "#,
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// =========================================================================
// FOCUS RADAR
// =========================================================================

pub fn list_radar_items(include_completed: bool) -> Result<Vec<FocusRadarItem>, String> {
    let conn = open_conn()?;
    let sql = if include_completed {
        "SELECT id, title, detail, urgency, source, client, ticket_id, window_hint, completed, created_at, completed_at
         FROM focus_radar
         ORDER BY completed ASC,
           CASE urgency WHEN 'urgent' THEN 0 WHEN 'promise' THEN 1 ELSE 2 END ASC,
           id DESC
         LIMIT 50"
    } else {
        "SELECT id, title, detail, urgency, source, client, ticket_id, window_hint, completed, created_at, completed_at
         FROM focus_radar
         WHERE completed = 0
         ORDER BY
           CASE urgency WHEN 'urgent' THEN 0 WHEN 'promise' THEN 1 ELSE 2 END ASC,
           id DESC
         LIMIT 30"
    };

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(FocusRadarItem {
                id: r.get(0)?,
                title: r.get(1)?,
                detail: r.get(2)?,
                urgency: r.get(3)?,
                source: r.get(4)?,
                client: r.get(5)?,
                ticket_id: r.get(6)?,
                window_hint: r.get(7)?,
                completed: r.get::<_, i64>(8)? != 0,
                created_at: r.get(9)?,
                completed_at: r.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for row in rows {
        if let Ok(item) = row {
            out.push(item);
        }
    }
    Ok(out)
}

pub fn add_radar_item(
    title: &str,
    detail: &str,
    urgency: &str,
    source: &str,
    client: Option<&str>,
    ticket_id: Option<&str>,
    window_hint: Option<&str>,
) -> Result<FocusRadarItem, String> {
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();

    // Prevent exact duplicate active radar spam from OCR / toast polling
    let exists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM focus_radar WHERE completed = 0 AND lower(title) = lower(?1)",
            params![title.trim()],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if exists > 0 {
        let existing = list_radar_items(false)?
            .into_iter()
            .find(|i| i.title.eq_ignore_ascii_case(title.trim()));
        if let Some(item) = existing {
            return Ok(item);
        }
    }

    conn.execute(
        "INSERT INTO focus_radar (title, detail, urgency, source, client, ticket_id, window_hint, completed, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
        params![
            title.trim(),
            detail.trim(),
            urgency,
            source,
            client,
            ticket_id,
            window_hint,
            now
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    Ok(FocusRadarItem {
        id,
        title: title.trim().to_string(),
        detail: detail.trim().to_string(),
        urgency: urgency.to_string(),
        source: source.to_string(),
        client: client.map(|s| s.to_string()),
        ticket_id: ticket_id.map(|s| s.to_string()),
        window_hint: window_hint.map(|s| s.to_string()),
        completed: false,
        created_at: now,
        completed_at: None,
    })
}

pub fn complete_radar_item(id: i64, completed: bool) -> Result<(), String> {
    let conn = open_conn()?;
    let now = if completed {
        Some(Local::now().format("%Y-%m-%d %H:%M:%S").to_string())
    } else {
        None
    };
    conn.execute(
        "UPDATE focus_radar SET completed = ?1, completed_at = ?2 WHERE id = ?3",
        params![if completed { 1 } else { 0 }, now, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_radar_item(id: i64) -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute("DELETE FROM focus_radar WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn count_active_radar() -> u32 {
    open_conn()
        .ok()
        .and_then(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM focus_radar WHERE completed = 0",
                [],
                |r| r.get::<_, i64>(0),
            )
            .ok()
        })
        .unwrap_or(0) as u32
}

// =========================================================================
// PERSONAL FIX VAULT (FTS5 + ERROR CODE MATCHING)
// =========================================================================

pub fn save_fix_vault_entry(
    title: &str,
    symptom: &str,
    root_cause: &str,
    resolution: &str,
    error_codes: &str,
    tags: &str,
) -> Result<FixVaultEntry, String> {
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    conn.execute(
        "INSERT INTO fix_vault (title, symptom, root_cause, resolution, error_codes, tags, times_reused, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)",
        params![title, symptom, root_cause, resolution, error_codes, tags, now],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    Ok(FixVaultEntry {
        id,
        title: title.to_string(),
        symptom: symptom.to_string(),
        root_cause: root_cause.to_string(),
        resolution: resolution.to_string(),
        error_codes: error_codes.to_string(),
        tags: tags.to_string(),
        times_reused: 0,
        created_at: now,
    })
}

pub fn search_fix_vault(query: &str, limit: usize) -> Result<Vec<FixVaultEntry>, String> {
    let conn = open_conn()?;
    let trimmed = query.trim();

    if trimmed.is_empty() {
        let mut stmt = conn
            .prepare(
                "SELECT id, title, symptom, root_cause, resolution, error_codes, tags, times_reused, created_at
                 FROM fix_vault ORDER BY id DESC LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![limit as i64], map_fix_row)
            .map_err(|e| e.to_string())?;
        return Ok(rows.filter_map(Result::ok).collect());
    }

    // Build safe FTS5 OR-query from alphanumeric tokens (handles Event IDs, hex codes, phrases cleanly)
    let tokens: Vec<String> = trimmed
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .filter(|t| t.len() >= 2)
        .take(10)
        .map(|t| format!("\"{}\"*", t.replace('"', "")))
        .collect();

    if tokens.is_empty() {
        return Ok(vec![]);
    }

    let fts_expr = tokens.join(" OR ");
    let mut stmt = conn
        .prepare(
            "SELECT f.id, f.title, f.symptom, f.root_cause, f.resolution, f.error_codes, f.tags, f.times_reused, f.created_at
             FROM fix_vault_fts fts
             JOIN fix_vault f ON f.id = fts.rowid
             WHERE fix_vault_fts MATCH ?1
             ORDER BY bm25(fix_vault_fts, 3.0, 2.0, 1.5, 1.0, 4.0, 2.0) ASC
             LIMIT ?2",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![fts_expr, limit as i64], map_fix_row)
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn increment_fix_reused(id: i64) -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute(
        "UPDATE fix_vault SET times_reused = times_reused + 1 WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_fix_vault_entry(id: i64) -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute("DELETE FROM fix_vault WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn map_fix_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<FixVaultEntry> {
    Ok(FixVaultEntry {
        id: r.get(0)?,
        title: r.get(1)?,
        symptom: r.get(2)?,
        root_cause: r.get(3)?,
        resolution: r.get(4)?,
        error_codes: r.get(5)?,
        tags: r.get(6)?,
        times_reused: r.get(7)?,
        created_at: r.get(8)?,
    })
}

// =========================================================================
// AUTO-TIMELINE & END-OF-DAY HALO TIME-ENTRY RECAP + DAILY WINS
// =========================================================================

pub fn record_timeline_chunk(
    app_name: &str,
    window_title: &str,
    client: Option<&str>,
    ticket_id: Option<&str>,
    duration_sec: u64,
) -> Result<(), String> {
    if duration_sec < 15 {
        return Ok(());
    }
    let conn = open_conn()?;
    let now = Local::now();
    let day = now.format("%Y-%m-%d").to_string();
    let ts = now.format("%H:%M:%S").to_string();
    conn.execute(
        "INSERT INTO timeline_events (day, app_name, window_title, client, ticket_id, duration_sec, recorded_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            day,
            app_name,
            window_title,
            client,
            ticket_id,
            duration_sec as i64,
            ts
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_daily_recap(date_opt: Option<&str>) -> Result<DailyRecap, String> {
    let conn = open_conn()?;
    let day = date_opt
        .map(|s| s.to_string())
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());

    let mut stmt = conn
        .prepare(
            "SELECT
                COALESCE(ticket_id, '') as t_id,
                COALESCE(client, '') as c_name,
                app_name,
                MAX(window_title) as sample_title,
                SUM(duration_sec) as total_sec
             FROM timeline_events
             WHERE day = ?1
             GROUP BY t_id, c_name, app_name
             HAVING total_sec >= 60
             ORDER BY total_sec DESC
             LIMIT 25",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![day], |r| {
            let t_id: String = r.get(0)?;
            let c_name: String = r.get(1)?;
            let app_name: String = r.get(2)?;
            let sample_title: String = r.get(3)?;
            let total_sec: i64 = r.get(4)?;
            let total_min = ((total_sec.max(0) as u64) + 30) / 60;
            // Round up to clean 15-minute HaloPSA billable blocks
            let billable = ((total_min.max(1) + 14) / 15) * 15;
            let label = if !t_id.is_empty() {
                if !c_name.is_empty() {
                    format!("Ticket {} — {}", t_id, c_name)
                } else {
                    format!("Ticket {} ({})", t_id, app_name)
                }
            } else if !c_name.is_empty() {
                format!("{} — {}", c_name, app_name)
            } else {
                let short: String = sample_title.chars().take(48).collect();
                format!("{} ({})", short, app_name)
            };

            Ok(TimelineSummaryRow {
                label,
                client: if c_name.is_empty() { None } else { Some(c_name) },
                ticket_id: if t_id.is_empty() { None } else { Some(t_id) },
                total_minutes: total_min,
                billable_minutes: billable,
                app_name,
            })
        })
        .map_err(|e| e.to_string())?;

    let entries: Vec<TimelineSummaryRow> = rows.filter_map(Result::ok).collect();
    let total_tracked: u64 = entries.iter().map(|e| e.total_minutes).sum();

    let tickets_completed: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM focus_radar WHERE completed = 1 AND completed_at LIKE ?1",
            params![format!("{}%", day)],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let calls_handled: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM call_threads WHERE day = ?1",
            params![day],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let fixes_vaulted: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM fix_vault WHERE created_at LIKE ?1",
            params![format!("{}%", day)],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let mut md = format!("### Halo Time-Entry Recap ({})\n", day);
    if entries.is_empty() {
        md.push_str("- No tracked blocks yet today. Rom logs active ticket/app blocks quietly in the background.");
    } else {
        for e in &entries {
            md.push_str(&format!(
                "- **{}** — {} min actual (**{:.2}h** billable)\n",
                e.label,
                e.total_minutes,
                (e.billable_minutes as f64) / 60.0
            ));
        }
    }

    Ok(DailyRecap {
        date: day,
        entries,
        halo_markdown: md,
        tickets_completed,
        calls_handled,
        fixes_vaulted,
        total_tracked_minutes: total_tracked,
    })
}

// =========================================================================
// MICROSOFT TEAMS CALL THREADS (TEXT SUMMARIES ONLY — ZERO AUDIO ON DISK!)
// =========================================================================

pub fn list_call_threads() -> Result<Vec<CallThreadRecord>, String> {
    let conn = open_conn()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, caller_label, is_meeting, status, client, started_at, ended_at, duration_sec, transcript_notes, summary, promises_json, halo_note
             FROM call_threads
             ORDER BY
               CASE status WHEN 'active' THEN 0 WHEN 'on_hold' THEN 1 ELSE 2 END ASC,
               id DESC
             LIMIT 25",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            let p_json: String = r.get(10)?;
            let promises: Vec<String> = serde_json::from_str(&p_json).unwrap_or_default();
            Ok(CallThreadRecord {
                id: r.get(0)?,
                caller_label: r.get(1)?,
                is_meeting: r.get::<_, i64>(2)? != 0,
                status: r.get(3)?,
                client: r.get(4)?,
                started_at: r.get(5)?,
                ended_at: r.get(6)?,
                duration_sec: r.get(7)?,
                transcript_notes: r.get(8)?,
                summary: r.get(9)?,
                promises,
                halo_note: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;

    Ok(rows.filter_map(Result::ok).collect())
}

pub fn upsert_call_thread(
    caller_label: &str,
    is_meeting: bool,
    status: &str,
    client: Option<&str>,
) -> Result<CallThreadRecord, String> {
    let conn = open_conn()?;
    let now = Local::now();
    let day = now.format("%Y-%m-%d").to_string();
    let ts = now.format("%H:%M:%S").to_string();

    // Check if there is an open (active or on_hold) thread for this caller
    let existing_id: Option<i64> = conn
        .query_row(
            "SELECT id FROM call_threads WHERE status != 'ended' AND lower(caller_label) = lower(?1) ORDER BY id DESC LIMIT 1",
            params![caller_label],
            |r| r.get(0),
        )
        .ok();

    if let Some(id) = existing_id {
        let ended_at = if status == "ended" { Some(ts.clone()) } else { None };
        conn.execute(
            "UPDATE call_threads SET status = ?1, ended_at = COALESCE(?2, ended_at) WHERE id = ?3",
            params![status, ended_at, id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO call_threads (day, caller_label, is_meeting, status, client, started_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                day,
                caller_label,
                if is_meeting { 1 } else { 0 },
                status,
                client,
                ts
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    list_call_threads()?
        .into_iter()
        .find(|c| c.caller_label.eq_ignore_ascii_case(caller_label))
        .ok_or_else(|| "Failed to read call thread".to_string())
}

pub fn update_call_thread_notes(
    id: i64,
    transcript_notes: &str,
    summary: &str,
    promises: &[String],
    halo_note: &str,
    duration_sec: i64,
    status: Option<&str>,
) -> Result<(), String> {
    let conn = open_conn()?;
    let p_json = serde_json::to_string(promises).unwrap_or_else(|_| "[]".to_string());
    let ended_at = if status == Some("ended") {
        Some(Local::now().format("%H:%M:%S").to_string())
    } else {
        None
    };
    conn.execute(
        "UPDATE call_threads
         SET transcript_notes = ?1,
             summary = ?2,
             promises_json = ?3,
             halo_note = ?4,
             duration_sec = MAX(duration_sec, ?5),
             status = COALESCE(?6, status),
             ended_at = COALESCE(?7, ended_at)
         WHERE id = ?8",
        params![
            transcript_notes,
            summary,
            p_json,
            halo_note,
            duration_sec,
            status,
            ended_at,
            id
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
