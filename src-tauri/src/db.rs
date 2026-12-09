use chrono::{Duration as ChronoDuration, Local};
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEntry {
    pub id: i64,
    pub category: String, // "preference" | "client_env" | "workflow" | "fact" | "glossary"
    pub title: String,
    pub content: String,
    pub client: Option<String>,
    pub tags: String,
    pub pinned: bool,
    pub importance: i64, // 1..5
    pub recall_count: i64,
    pub last_recalled_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryStats {
    pub total_memories: i64,
    pub pinned_memories: i64,
    pub total_recalls: i64,
    pub glossary_terms: i64,
}

pub fn db_path() -> PathBuf {
    app_data_dir().join("rom.db")
}

pub fn open_conn() -> Result<Connection, String> {
    let conn = Connection::open(db_path()).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;",
    )
    .map_err(|e| e.to_string())?;
    Ok(conn)
}

/// Builds a safe FTS5 OR-query from user text: strips punctuation-only tokens (e.g. `--`),
/// quotes every token so reserved FTS5 operators (`NOT`, `AND`, `OR`, `NEAR`) never trigger syntax errors.
pub fn build_fts5_or_query(raw: &str, min_len: usize, max_tokens: usize) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|t| t.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|t| t.len() >= min_len && t.chars().any(|c| c.is_alphanumeric()))
        .take(max_tokens)
        .map(|t| format!("\"{}\"*", t.replace('"', "\"\"")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" OR "))
    }
}

pub fn init_db() -> Result<(), String> {
    let conn = open_conn()?;
    // Enable WAL mode once at startup (not on every query, which would contend for an exclusive write lock)
    conn.execute_batch("PRAGMA journal_mode = WAL;")
        .map_err(|e| e.to_string())?;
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

        CREATE TABLE IF NOT EXISTS rom_memory (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            category TEXT NOT NULL DEFAULT 'fact',
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            client TEXT,
            tags TEXT NOT NULL DEFAULT '',
            pinned INTEGER NOT NULL DEFAULT 0,
            importance INTEGER NOT NULL DEFAULT 3,
            recall_count INTEGER NOT NULL DEFAULT 0,
            last_recalled_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS rom_memory_fts USING fts5(
            category, title, content, client, tags,
            content='rom_memory',
            content_rowid='id'
        );

        CREATE TRIGGER IF NOT EXISTS rom_memory_ai AFTER INSERT ON rom_memory BEGIN
            INSERT INTO rom_memory_fts(rowid, category, title, content, client, tags)
            VALUES (new.id, new.category, new.title, new.content, COALESCE(new.client, ''), new.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS rom_memory_ad AFTER DELETE ON rom_memory BEGIN
            INSERT INTO rom_memory_fts(rom_memory_fts, rowid, category, title, content, client, tags)
            VALUES ('delete', old.id, old.category, old.title, old.content, COALESCE(old.client, ''), old.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS rom_memory_au AFTER UPDATE ON rom_memory BEGIN
            INSERT INTO rom_memory_fts(rom_memory_fts, rowid, category, title, content, client, tags)
            VALUES ('delete', old.id, old.category, old.title, old.content, COALESCE(old.client, ''), old.tags);
            INSERT INTO rom_memory_fts(rowid, category, title, content, client, tags)
            VALUES (new.id, new.category, new.title, new.content, COALESCE(new.client, ''), new.tags);
        END;

        CREATE TABLE IF NOT EXISTS screen_recall (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            app_name TEXT NOT NULL,
            window_title TEXT NOT NULL,
            client TEXT,
            extracted_text TEXT NOT NULL,
            captured_at TEXT NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS screen_recall_fts USING fts5(
            app_name, window_title, client, extracted_text,
            content='screen_recall',
            content_rowid='id'
        );

        CREATE TRIGGER IF NOT EXISTS screen_recall_ai AFTER INSERT ON screen_recall BEGIN
            INSERT INTO screen_recall_fts(rowid, app_name, window_title, client, extracted_text)
            VALUES (new.id, new.app_name, new.window_title, COALESCE(new.client, ''), new.extracted_text);
        END;

        CREATE TRIGGER IF NOT EXISTS screen_recall_ad AFTER DELETE ON screen_recall BEGIN
            INSERT INTO screen_recall_fts(screen_recall_fts, rowid, app_name, window_title, client, extracted_text)
            VALUES ('delete', old.id, old.app_name, old.window_title, COALESCE(old.client, ''), old.extracted_text);
        END;

        CREATE TABLE IF NOT EXISTS reminders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT 'personal',
            due_at TEXT NOT NULL,
            repeat_rule TEXT NOT NULL DEFAULT 'none',
            fired INTEGER NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS conversation_turns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            channel TEXT NOT NULL DEFAULT 'voice',
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            consolidated INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS core_memory (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS procedural_skills (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            domain_key TEXT NOT NULL,
            goal_pattern TEXT NOT NULL,
            action_hint TEXT NOT NULL,
            success_count INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL,
            UNIQUE(domain_key, goal_pattern)
        );

        CREATE TABLE IF NOT EXISTS execution_traces (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            domain_key TEXT NOT NULL,
            goal TEXT NOT NULL,
            tool_name TEXT NOT NULL,
            action_summary TEXT NOT NULL,
            success INTEGER NOT NULL DEFAULT 1,
            latency_ms INTEGER NOT NULL DEFAULT 0,
            distilled INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_traces_distilled ON execution_traces(distilled, id);
        CREATE INDEX IF NOT EXISTS idx_timeline_day ON timeline_events(day, id);
        CREATE INDEX IF NOT EXISTS idx_radar_completed ON focus_radar(completed, id);
        CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(completed, fired, due_at);
        CREATE INDEX IF NOT EXISTS idx_call_threads_status ON call_threads(status, day);

        CREATE TRIGGER IF NOT EXISTS screen_recall_au AFTER UPDATE ON screen_recall BEGIN
            INSERT INTO screen_recall_fts(screen_recall_fts, rowid, app_name, window_title, client, extracted_text)
            VALUES ('delete', old.id, old.app_name, old.window_title, COALESCE(old.client, ''), old.extracted_text);
            INSERT INTO screen_recall_fts(rowid, app_name, window_title, client, extracted_text)
            VALUES (new.id, new.app_name, new.window_title, COALESCE(new.client, ''), new.extracted_text);
        END;
        "#,
    )
    .map_err(|e| e.to_string())?;
    // Lightweight retention pruning at startup (keeps timeline_events & completed focus_radar bounded to 90 days)
    let cutoff_day = (Local::now() - chrono::Duration::days(90))
        .format("%Y-%m-%d")
        .to_string();
    let _ = conn.execute("DELETE FROM timeline_events WHERE day < ?1", params![cutoff_day]);
    let _ = conn.execute(
        "DELETE FROM focus_radar WHERE completed = 1 AND substr(created_at, 1, 10) < ?1",
        params![cutoff_day],
    );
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
    for item in rows.flatten() {
        out.push(item);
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

    // Prevent exact duplicate active radar spam from OCR / toast polling (on the same connection!)
    if let Ok(existing) = conn.query_row(
        "SELECT id, title, detail, urgency, source, client, ticket_id, window_hint, completed, created_at, completed_at
         FROM focus_radar
         WHERE completed = 0 AND lower(title) = lower(?1)
         ORDER BY id DESC LIMIT 1",
        params![title.trim()],
        |r| {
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
        },
    ) {
        return Ok(existing);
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

pub fn complete_all_radar_items() -> Result<(), String> {
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    conn.execute(
        "UPDATE focus_radar SET completed = 1, completed_at = ?1 WHERE completed = 0",
        params![now],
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
    let Some(fts_expr) = build_fts5_or_query(trimmed, 2, 10) else {
        return Ok(vec![]);
    };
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

    let row_id = existing_id.unwrap_or_else(|| conn.last_insert_rowid());
    conn.query_row(
        "SELECT id, caller_label, is_meeting, status, client, started_at, ended_at, duration_sec, transcript_notes, summary, promises_json, halo_note
         FROM call_threads WHERE id = ?1",
        params![row_id],
        |r| {
            let p_str: String = r.get(10)?;
            let promises: Vec<String> = serde_json::from_str(&p_str).unwrap_or_default();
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
        },
    )
    .map_err(|e| format!("Failed to read call thread: {}", e))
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

// =========================================================================
// LONG-TERM SELF-LEARNING MEMORY (SQLITE FTS5 + CLIENT BOOST + REINFORCEMENT)
// =========================================================================

fn map_memory_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<MemoryEntry> {
    Ok(MemoryEntry {
        id: r.get(0)?,
        category: r.get(1)?,
        title: r.get(2)?,
        content: r.get(3)?,
        client: r.get(4)?,
        tags: r.get(5)?,
        pinned: r.get::<_, i64>(6)? != 0,
        importance: r.get(7)?,
        recall_count: r.get(8)?,
        last_recalled_at: r.get(9)?,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

pub fn save_memory(
    category: &str,
    title: &str,
    content: &str,
    client: Option<&str>,
    tags: &str,
    pinned: bool,
    importance: i64,
) -> Result<MemoryEntry, String> {
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let clean_cat = match category.trim().to_lowercase().as_str() {
        "preference" | "client_env" | "workflow" | "fact" | "glossary" => category.trim().to_lowercase(),
        _ => "fact".to_string(),
    };
    let clean_title = title.trim();
    let clean_content = content.trim();
    if clean_content.is_empty() {
        return Err("Memory content cannot be empty.".to_string());
    }
    let final_title = if clean_title.is_empty() {
        clean_content.chars().take(60).collect::<String>()
    } else {
        clean_title.chars().take(120).collect::<String>()
    };
    let imp = importance.clamp(1, 5);
    let clean_client = client.map(|c| c.trim()).filter(|c| !c.is_empty());

    // Smart deduplication: if an exact content or same title+client exists, reinforce & update it!
    let existing_id: Option<i64> = conn
        .query_row(
            "SELECT id FROM rom_memory
             WHERE lower(content) = lower(?1)
                OR (lower(title) = lower(?2) AND COALESCE(lower(client), '') = COALESCE(lower(?3), ''))
             LIMIT 1",
            params![clean_content, final_title, clean_client],
            |r| r.get(0),
        )
        .ok();

    let row_id = if let Some(id) = existing_id {
        conn.execute(
            "UPDATE rom_memory
             SET category = ?1,
                 title = ?2,
                 content = ?3,
                 client = COALESCE(?4, client),
                 tags = CASE WHEN ?5 != '' THEN ?5 ELSE tags END,
                 pinned = MAX(pinned, ?6),
                 importance = MAX(importance, ?7),
                 updated_at = ?8
             WHERE id = ?9",
            params![
                clean_cat,
                final_title,
                clean_content,
                clean_client,
                tags.trim(),
                if pinned { 1 } else { 0 },
                imp,
                now,
                id
            ],
        )
        .map_err(|e| e.to_string())?;
        id
    } else {
        conn.execute(
            "INSERT INTO rom_memory (category, title, content, client, tags, pinned, importance, recall_count, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?8)",
            params![
                clean_cat,
                final_title,
                clean_content,
                clean_client,
                tags.trim(),
                if pinned { 1 } else { 0 },
                imp,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.last_insert_rowid()
    };

    conn.query_row(
        "SELECT id, category, title, content, client, tags, pinned, importance, recall_count, last_recalled_at, created_at, updated_at
         FROM rom_memory WHERE id = ?1",
        params![row_id],
        map_memory_row,
    )
    .map_err(|e| e.to_string())
}

pub fn list_memories(
    query: &str,
    category: Option<&str>,
    limit: usize,
) -> Result<Vec<MemoryEntry>, String> {
    let conn = open_conn()?;
    let trimmed = query.trim();
    let lim = limit.clamp(1, 100) as i64;
    let cat_filter = category
        .map(|c| c.trim().to_lowercase())
        .filter(|c| !c.is_empty() && c != "all");

    if trimmed.is_empty() {
        let mut out = Vec::new();
        if let Some(cat) = cat_filter {
            let mut stmt = conn
                .prepare(
                    "SELECT id, category, title, content, client, tags, pinned, importance, recall_count, last_recalled_at, created_at, updated_at
                     FROM rom_memory
                     WHERE category = ?1
                     ORDER BY pinned DESC, importance DESC, recall_count DESC, id DESC
                     LIMIT ?2",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt.query_map(params![cat, lim], map_memory_row).map_err(|e| e.to_string())?;
            out.extend(rows.filter_map(Result::ok));
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, category, title, content, client, tags, pinned, importance, recall_count, last_recalled_at, created_at, updated_at
                     FROM rom_memory
                     ORDER BY pinned DESC, importance DESC, recall_count DESC, id DESC
                     LIMIT ?1",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt.query_map(params![lim], map_memory_row).map_err(|e| e.to_string())?;
            out.extend(rows.filter_map(Result::ok));
        }
        return Ok(out);
    }

    let Some(fts_expr) = build_fts5_or_query(trimmed, 2, 12) else {
        return Ok(vec![]);
    };
    let mut res: Vec<MemoryEntry> = Vec::new();
    if let Some(cat) = cat_filter {
        let mut stmt = conn
            .prepare(
                "SELECT m.id, m.category, m.title, m.content, m.client, m.tags, m.pinned, m.importance, m.recall_count, m.last_recalled_at, m.created_at, m.updated_at
                 FROM rom_memory_fts fts
                 JOIN rom_memory m ON m.id = fts.rowid
                 WHERE rom_memory_fts MATCH ?1 AND m.category = ?2
                 ORDER BY m.pinned DESC, bm25(rom_memory_fts, 1.0, 3.0, 2.0, 3.5, 2.0) ASC
                 LIMIT ?3",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![fts_expr, cat, lim], map_memory_row)
            .map_err(|e| e.to_string())?;
        res.extend(rows.filter_map(Result::ok));
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT m.id, m.category, m.title, m.content, m.client, m.tags, m.pinned, m.importance, m.recall_count, m.last_recalled_at, m.created_at, m.updated_at
                 FROM rom_memory_fts fts
                 JOIN rom_memory m ON m.id = fts.rowid
                 WHERE rom_memory_fts MATCH ?1
                 ORDER BY m.pinned DESC, bm25(rom_memory_fts, 1.0, 3.0, 2.0, 3.5, 2.0) ASC
                 LIMIT ?2",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![fts_expr, lim], map_memory_row)
            .map_err(|e| e.to_string())?;
        res.extend(rows.filter_map(Result::ok));
    }
    Ok(res)
}

/// Contextual Recall Engine: pulls Pinned core preferences + Active-Client facts + FTS5 BM25 matches,
/// deduplicates cleanly, and reinforces `recall_count` so Rom continuously gets smarter!
pub fn recall_memories(
    query: &str,
    active_client: Option<&str>,
    limit: usize,
) -> Result<Vec<MemoryEntry>, String> {
    let conn = open_conn()?;
    let max_items = limit.clamp(1, 12);
    let mut selected: Vec<MemoryEntry> = Vec::new();
    let mut seen_ids: std::collections::HashSet<i64> = std::collections::HashSet::new();

    // 1. Always recall top Pinned preferences/facts (up to 3)
    {
        let mut stmt = conn
            .prepare(
                "SELECT id, category, title, content, client, tags, pinned, importance, recall_count, last_recalled_at, created_at, updated_at
                 FROM rom_memory
                 WHERE pinned = 1
                 ORDER BY importance DESC, recall_count DESC, id DESC
                 LIMIT 3",
            )
            .map_err(|e| e.to_string())?;
        if let Ok(rows) = stmt.query_map([], map_memory_row) {
            for m in rows.flatten() {
                if selected.len() < max_items && seen_ids.insert(m.id) {
                    selected.push(m);
                }
            }
        };
    }

    // 2. Boost memories belonging to the currently active client window!
    if let Some(client) = active_client.map(|c| c.trim()).filter(|c| c.len() >= 2) {
        let mut stmt = conn
            .prepare(
                "SELECT id, category, title, content, client, tags, pinned, importance, recall_count, last_recalled_at, created_at, updated_at
                 FROM rom_memory
                 WHERE lower(COALESCE(client, '')) = lower(?1)
                 ORDER BY importance DESC, recall_count DESC, id DESC
                 LIMIT 3",
            )
            .map_err(|e| e.to_string())?;
        if let Ok(rows) = stmt.query_map(params![client], map_memory_row) {
            for m in rows.flatten() {
                if selected.len() < max_items && seen_ids.insert(m.id) {
                    selected.push(m);
                }
            }
        };
    }

    // 3. FTS5 BM25 contextual search on query words
    if let (Some(fts_expr), true) = (build_fts5_or_query(query, 3, 12), selected.len() < max_items) {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT m.id, m.category, m.title, m.content, m.client, m.tags, m.pinned, m.importance, m.recall_count, m.last_recalled_at, m.created_at, m.updated_at
             FROM rom_memory_fts fts
             JOIN rom_memory m ON m.id = fts.rowid
             WHERE rom_memory_fts MATCH ?1
             ORDER BY bm25(rom_memory_fts, 1.0, 3.0, 2.0, 3.5, 2.0) ASC, m.importance DESC
             LIMIT ?2",
        ) {
            if let Ok(rows) = stmt.query_map(params![fts_expr, (max_items * 2) as i64], map_memory_row) {
                for m in rows.flatten() {
                    if selected.len() < max_items && seen_ids.insert(m.id) {
                        selected.push(m);
                    }
                }
            }
        }
    }

    // Reinforce recalled memories
    if !selected.is_empty() {
        let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
        for m in &selected {
            let _ = conn.execute(
                "UPDATE rom_memory SET recall_count = recall_count + 1, last_recalled_at = ?1 WHERE id = ?2",
                params![now, m.id],
            );
        }
    }

    Ok(selected)
}

/// Collects user glossary terms & client names from memory to feed into Whisper's accent/jargon prompt!
pub fn get_speech_vocab_hints() -> Vec<String> {
    let Ok(conn) = open_conn() else {
        return vec![];
    };
    let mut terms = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT title, content, COALESCE(client, '') FROM rom_memory
         WHERE category IN ('glossary', 'client_env')
         ORDER BY pinned DESC, importance DESC, recall_count DESC
         LIMIT 20",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        }) {
            for (title, content, client) in rows.flatten() {
                if !client.trim().is_empty() {
                    terms.push(client.trim().to_string());
                }
                if !title.trim().is_empty() {
                    terms.push(title.trim().to_string());
                }
                if content.len() <= 48 && !content.trim().is_empty() {
                    terms.push(content.trim().to_string());
                }
            }
        }
    }
    terms
}

pub fn toggle_pin_memory(id: i64, pinned: bool) -> Result<(), String> {
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    conn.execute(
        "UPDATE rom_memory SET pinned = ?1, updated_at = ?2 WHERE id = ?3",
        params![if pinned { 1 } else { 0 }, now, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_memory(id: i64) -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute("DELETE FROM rom_memory WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_memory_stats() -> Result<MemoryStats, String> {
    let conn = open_conn()?;
    let total_memories: i64 = conn
        .query_row("SELECT COUNT(*) FROM rom_memory", [], |r| r.get(0))
        .unwrap_or(0);
    let pinned_memories: i64 = conn
        .query_row("SELECT COUNT(*) FROM rom_memory WHERE pinned = 1", [], |r| r.get(0))
        .unwrap_or(0);
    let total_recalls: i64 = conn
        .query_row("SELECT COALESCE(SUM(recall_count), 0) FROM rom_memory", [], |r| r.get(0))
        .unwrap_or(0);
    let glossary_terms: i64 = conn
        .query_row("SELECT COUNT(*) FROM rom_memory WHERE category = 'glossary'", [], |r| r.get(0))
        .unwrap_or(0);
    Ok(MemoryStats {
        total_memories,
        pinned_memories,
        total_recalls,
        glossary_terms,
    })
}

// =========================================================================
// LOCAL SCREEN RECALL TIMELINE (ROLLING FTS5 SEARCH, AUTO-PRUNED)
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRecallEntry {
    pub id: i64,
    pub app_name: String,
    pub window_title: String,
    pub client: Option<String>,
    pub extracted_text: String,
    pub captured_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRecallStats {
    pub total_snapshots: i64,
    pub oldest_at: Option<String>,
    pub newest_at: Option<String>,
}

pub fn record_screen_recall(
    app_name: &str,
    window_title: &str,
    client: Option<&str>,
    extracted_text: &str,
    retention_days: u32,
) -> Result<(), String> {
    let clean_text = extracted_text.trim();
    if clean_text.len() < 24 {
        return Ok(());
    }
    let conn = open_conn()?;
    let now = Local::now();
    let now_str = now.format("%Y-%m-%d %H:%M:%S").to_string();

    // Skip duplicate back-to-back snapshot of the same window with near-identical text
    let last_same: Option<(String, String)> = conn
        .query_row(
            "SELECT window_title, extracted_text FROM screen_recall ORDER BY id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    if let Some((prev_title, prev_text)) = last_same {
        if prev_title == window_title {
            let prefix_a: String = prev_text.chars().take(120).collect();
            let prefix_b: String = clean_text.chars().take(120).collect();
            if prefix_a == prefix_b {
                return Ok(());
            }
        }
    }

    let capped: String = clean_text.chars().take(2400).collect();
    conn.execute(
        "INSERT INTO screen_recall (app_name, window_title, client, extracted_text, captured_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![app_name, window_title, client, capped, now_str],
    )
    .map_err(|e| e.to_string())?;

    // Rolling retention pruning (default 7 days) + hard cap at 1500 snapshots (~3 MB max!)
    let cutoff = (now - ChronoDuration::days(retention_days.clamp(1, 30) as i64))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    let _ = conn.execute(
        "DELETE FROM screen_recall WHERE captured_at < ?1",
        params![cutoff],
    );
    let _ = conn.execute(
        "DELETE FROM screen_recall WHERE id NOT IN (SELECT id FROM screen_recall ORDER BY id DESC LIMIT 1500)",
        [],
    );
    Ok(())
}

pub fn search_screen_recall(query: &str, limit: usize) -> Result<Vec<ScreenRecallEntry>, String> {
    let conn = open_conn()?;
    let lim = limit.clamp(1, 25) as i64;
    let mut out = Vec::new();
    if let Some(fts_q) = build_fts5_or_query(query, 2, 6) {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT r.id, r.app_name, r.window_title, r.client, r.extracted_text, r.captured_at
             FROM screen_recall_fts f
             JOIN screen_recall r ON r.id = f.rowid
             WHERE screen_recall_fts MATCH ?1
             ORDER BY bm25(screen_recall_fts), r.id DESC
             LIMIT ?2",
        ) {
            if let Ok(rows) = stmt.query_map(params![fts_q, lim], |r| {
                Ok(ScreenRecallEntry {
                    id: r.get(0)?,
                    app_name: r.get(1)?,
                    window_title: r.get(2)?,
                    client: r.get(3)?,
                    extracted_text: r.get(4)?,
                    captured_at: r.get(5)?,
                })
            }) {
                for row in rows.flatten() {
                    out.push(row);
                }
            };
        }
    }

    if out.is_empty() {
        let mut stmt = conn
            .prepare(
                "SELECT id, app_name, window_title, client, extracted_text, captured_at
                 FROM screen_recall
                 ORDER BY id DESC
                 LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        if let Ok(rows) = stmt.query_map(params![lim], |r| {
            Ok(ScreenRecallEntry {
                id: r.get(0)?,
                app_name: r.get(1)?,
                window_title: r.get(2)?,
                client: r.get(3)?,
                extracted_text: r.get(4)?,
                captured_at: r.get(5)?,
            })
        }) {
            for row in rows.flatten() {
                out.push(row);
            }
        };
    }

    Ok(out)
}

pub fn clear_screen_recall() -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute("DELETE FROM screen_recall", [])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_screen_recall_stats() -> Result<ScreenRecallStats, String> {
    let conn = open_conn()?;
    let total_snapshots: i64 = conn
        .query_row("SELECT COUNT(*) FROM screen_recall", [], |r| r.get(0))
        .unwrap_or(0);
    let oldest_at: Option<String> = conn
        .query_row("SELECT MIN(captured_at) FROM screen_recall", [], |r| r.get(0))
        .ok()
        .flatten();
    let newest_at: Option<String> = conn
        .query_row("SELECT MAX(captured_at) FROM screen_recall", [], |r| r.get(0))
        .ok()
        .flatten();
    Ok(ScreenRecallStats {
        total_snapshots,
        oldest_at,
        newest_at,
    })
}

// =========================================================================
// TIMED WORK & PERSONAL REMINDERS
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderItem {
    pub id: i64,
    pub title: String,
    pub notes: String,
    pub category: String, // "work" | "personal"
    pub due_at: String,   // "YYYY-MM-DD HH:MM"
    pub repeat_rule: String,
    pub fired: bool,
    pub completed: bool,
    pub created_at: String,
}

pub fn add_reminder(
    title: &str,
    notes: &str,
    category: &str,
    due_at: &str,
    repeat_rule: &str,
) -> Result<ReminderItem, String> {
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let cat = if category.eq_ignore_ascii_case("work") {
        "work"
    } else {
        "personal"
    };
    conn.execute(
        "INSERT INTO reminders (title, notes, category, due_at, repeat_rule, fired, completed, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, ?6)",
        params![title.trim(), notes.trim(), cat, due_at.trim(), repeat_rule.trim(), now],
    )
    .map_err(|e| e.to_string())?;
    let id = conn.last_insert_rowid();
    Ok(ReminderItem {
        id,
        title: title.trim().to_string(),
        notes: notes.trim().to_string(),
        category: cat.to_string(),
        due_at: due_at.trim().to_string(),
        repeat_rule: repeat_rule.trim().to_string(),
        fired: false,
        completed: false,
        created_at: now,
    })
}

pub fn list_reminders(include_completed: bool) -> Result<Vec<ReminderItem>, String> {
    let conn = open_conn()?;
    let sql = if include_completed {
        "SELECT id, title, notes, category, due_at, repeat_rule, fired, completed, created_at
         FROM reminders ORDER BY completed ASC, due_at ASC LIMIT 60"
    } else {
        "SELECT id, title, notes, category, due_at, repeat_rule, fired, completed, created_at
         FROM reminders WHERE completed = 0 ORDER BY due_at ASC LIMIT 40"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    if let Ok(rows) = stmt.query_map([], |r| {
        Ok(ReminderItem {
            id: r.get(0)?,
            title: r.get(1)?,
            notes: r.get(2)?,
            category: r.get(3)?,
            due_at: r.get(4)?,
            repeat_rule: r.get(5)?,
            fired: r.get::<_, i64>(6)? != 0,
            completed: r.get::<_, i64>(7)? != 0,
            created_at: r.get(8)?,
        })
    }) {
        for row in rows.flatten() {
            out.push(row);
        }
    };
    Ok(out)
}

pub fn complete_reminder(id: i64, completed: bool) -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute(
        "UPDATE reminders SET completed = ?1, fired = 1 WHERE id = ?2",
        params![if completed { 1 } else { 0 }, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn snooze_reminder(id: i64, minutes: i64) -> Result<String, String> {
    let conn = open_conn()?;
    let next_due = (Local::now() + ChronoDuration::minutes(minutes.clamp(1, 1440)))
        .format("%Y-%m-%d %H:%M")
        .to_string();
    conn.execute(
        "UPDATE reminders SET due_at = ?1, fired = 0, completed = 0 WHERE id = ?2",
        params![next_due, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(next_due)
}

pub fn delete_reminder(id: i64) -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute("DELETE FROM reminders WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn next_repeating_due_at(current_due: &str, repeat_rule: &str) -> Option<String> {
    use chrono::{Datelike, NaiveDateTime, Weekday};
    let rule = repeat_rule.trim().to_ascii_lowercase();
    if rule.is_empty() || rule == "none" {
        return None;
    }
    let dt = NaiveDateTime::parse_from_str(current_due.trim(), "%Y-%m-%d %H:%M")
        .or_else(|_| NaiveDateTime::parse_from_str(current_due.trim(), "%Y-%m-%d %H:%M:%S"))
        .ok()?;
    let next_dt = match rule.as_str() {
        "daily" => dt + chrono::Duration::days(1),
        "weekly" => dt + chrono::Duration::days(7),
        "weekdays" => {
            let mut d = dt + chrono::Duration::days(1);
            while matches!(d.weekday(), Weekday::Sat | Weekday::Sun) {
                d += chrono::Duration::days(1);
            }
            d
        }
        _ => return None,
    };
    Some(next_dt.format("%Y-%m-%d %H:%M").to_string())
}

/// Returns all unfired, incomplete reminders whose `due_at <= now` and atomically marks them `fired = 1`
/// (or advances `due_at` for repeating reminders).
pub fn take_due_reminders() -> Vec<ReminderItem> {
    let Ok(mut conn) = open_conn() else {
        return vec![];
    };
    let now_str = Local::now().format("%Y-%m-%d %H:%M").to_string();
    let Ok(tx) = conn.transaction() else {
        return vec![];
    };
    let mut due = Vec::new();
    if let Ok(mut stmt) = tx.prepare(
        "SELECT id, title, notes, category, due_at, repeat_rule, fired, completed, created_at
         FROM reminders
         WHERE completed = 0 AND fired = 0 AND due_at <= ?1
         ORDER BY due_at ASC",
    ) {
        if let Ok(rows) = stmt.query_map(params![now_str], |r| {
            Ok(ReminderItem {
                id: r.get(0)?,
                title: r.get(1)?,
                notes: r.get(2)?,
                category: r.get(3)?,
                due_at: r.get(4)?,
                repeat_rule: r.get(5)?,
                fired: r.get::<_, i64>(6)? != 0,
                completed: r.get::<_, i64>(7)? != 0,
                created_at: r.get(8)?,
            })
        }) {
            for row in rows.flatten() {
                due.push(row);
            }
        };
    }

    for r in &due {
        if let Some(next_due) = next_repeating_due_at(&r.due_at, &r.repeat_rule) {
            let _ = tx.execute(
                "UPDATE reminders SET due_at = ?1, fired = 0 WHERE id = ?2",
                params![next_due, r.id],
            );
        } else {
            let _ = tx.execute("UPDATE reminders SET fired = 1 WHERE id = ?1", params![r.id]);
        }
    }
    let _ = tx.commit();
    due
}

// =========================================================================
// 4-TIER COGNITIVE MEMORY (PERSISTENT TURNS, CORE BLOCK, PROCEDURAL SKILLS)
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedTurn {
    pub id: i64,
    pub channel: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProceduralSkill {
    pub domain_key: String,
    pub goal_pattern: String,
    pub action_hint: String,
    pub success_count: i64,
}

pub fn append_conversation_turn(channel: &str, role: &str, content: &str) -> Result<(), String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let capped: String = trimmed.chars().take(1200).collect();
    conn.execute(
        "INSERT INTO conversation_turns (channel, role, content, consolidated, created_at)
         VALUES (?1, ?2, ?3, 0, ?4)",
        params![channel, role, capped, now],
    )
    .map_err(|e| e.to_string())?;
    // Keep table lean (rolling last 250 turns)
    let _ = conn.execute(
        "DELETE FROM conversation_turns WHERE id NOT IN (SELECT id FROM conversation_turns ORDER BY id DESC LIMIT 250)",
        [],
    );
    Ok(())
}

pub fn load_recent_conversation_turns(channel: &str, limit: usize) -> Vec<PersistedTurn> {
    let Ok(conn) = open_conn() else {
        return Vec::new();
    };
    let mut rows_out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, channel, role, content, created_at
         FROM conversation_turns
         WHERE channel = ?1
         ORDER BY id DESC
         LIMIT ?2",
    ) {
        if let Ok(rows) = stmt.query_map(params![channel, limit as i64], |r| {
            Ok(PersistedTurn {
                id: r.get(0)?,
                channel: r.get(1)?,
                role: r.get(2)?,
                content: r.get(3)?,
                created_at: r.get(4)?,
            })
        }) {
            for item in rows.flatten() {
                rows_out.push(item);
            }
        }
    }
    rows_out.reverse();
    rows_out
}

pub fn get_unconsolidated_turns(limit: usize) -> Vec<PersistedTurn> {
    let Ok(conn) = open_conn() else {
        return Vec::new();
    };
    let mut rows_out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, channel, role, content, created_at
         FROM conversation_turns
         WHERE consolidated = 0
         ORDER BY id ASC
         LIMIT ?1",
    ) {
        if let Ok(rows) = stmt.query_map(params![limit as i64], |r| {
            Ok(PersistedTurn {
                id: r.get(0)?,
                channel: r.get(1)?,
                role: r.get(2)?,
                content: r.get(3)?,
                created_at: r.get(4)?,
            })
        }) {
            for item in rows.flatten() {
                rows_out.push(item);
            }
        }
    }
    rows_out
}

pub fn mark_turns_consolidated(max_id: i64) -> Result<(), String> {
    let conn = open_conn()?;
    conn.execute(
        "UPDATE conversation_turns SET consolidated = 1 WHERE id <= ?1",
        params![max_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn set_core_memory(key: &str, value: &str) -> Result<(), String> {
    let k = key.trim().to_ascii_lowercase();
    let v = value.trim();
    if k.is_empty() || v.is_empty() {
        return Ok(());
    }
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    conn.execute(
        "INSERT INTO core_memory (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![k, v.chars().take(240).collect::<String>(), now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Returns a deterministic, sorted Core Memory block (byte-for-byte stable for KV-cache prefix pinning!).
pub fn get_core_memory_block() -> String {
    let Ok(conn) = open_conn() else {
        return String::new();
    };
    let mut lines: Vec<String> = Vec::new();
    if let Ok(mut stmt) =
        conn.prepare("SELECT key, value FROM core_memory ORDER BY key ASC LIMIT 12")
    {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for (k, v) in rows.flatten() {
                lines.push(format!("- {}: {}", k, v));
            }
        }
    }
    // Also include top pinned rom_memory entries in deterministic order
    if let Ok(mut stmt) = conn.prepare(
        "SELECT title, content FROM rom_memory WHERE pinned = 1 ORDER BY id ASC LIMIT 8",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for (t, c) in rows.flatten() {
                lines.push(format!("- {}: {}", t, c.chars().take(160).collect::<String>()));
            }
        }
    }
    if lines.is_empty() {
        String::new()
    } else {
        format!("Core User Memory:\n{}", lines.join("\n"))
    }
}

/// Mem0-style smart CRUD upsert: updates existing memory with matching title+category instead of duplicating.
pub fn upsert_semantic_memory(
    category: &str,
    title: &str,
    content: &str,
    importance: i64,
) -> Result<MemoryEntry, String> {
    let clean_title = title.trim();
    let clean_content = content.trim();
    if clean_title.is_empty() || clean_content.is_empty() {
        return Err("Memory title and content cannot be empty.".to_string());
    }
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let existing_id: Option<i64> = conn
        .query_row(
            "SELECT id FROM rom_memory WHERE LOWER(title) = LOWER(?1) AND LOWER(category) = LOWER(?2) LIMIT 1",
            params![clean_title, category],
            |r| r.get(0),
        )
        .ok();

    if let Some(id) = existing_id {
        conn.execute(
            "UPDATE rom_memory SET content = ?1, importance = MAX(importance, ?2), updated_at = ?3 WHERE id = ?4",
            params![clean_content, importance.clamp(1, 5), now, id],
        )
        .map_err(|e| e.to_string())?;
        return conn
            .query_row(
                "SELECT id, category, title, content, client, tags, pinned, importance, recall_count, last_recalled_at, created_at, updated_at
                 FROM rom_memory WHERE id = ?1",
                params![id],
                |r| {
                    Ok(MemoryEntry {
                        id: r.get(0)?,
                        category: r.get(1)?,
                        title: r.get(2)?,
                        content: r.get(3)?,
                        client: r.get(4)?,
                        tags: r.get(5)?,
                        pinned: r.get::<_, i64>(6)? != 0,
                        importance: r.get(7)?,
                        recall_count: r.get(8)?,
                        last_recalled_at: r.get(9)?,
                        created_at: r.get(10)?,
                        updated_at: r.get(11)?,
                    })
                },
            )
            .map_err(|e| e.to_string());
    }

    save_memory(category, clean_title, clean_content, None, "", false, importance)
}

pub fn record_procedural_skill(
    domain_key: &str,
    goal_pattern: &str,
    action_hint: &str,
) -> Result<(), String> {
    let dk = domain_key.trim().to_ascii_lowercase();
    let gp: String = goal_pattern.trim().chars().take(120).collect();
    let ah: String = action_hint.trim().chars().take(240).collect();
    if dk.is_empty() || gp.is_empty() || ah.is_empty() {
        return Ok(());
    }
    let conn = open_conn()?;
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    conn.execute(
        "INSERT INTO procedural_skills (domain_key, goal_pattern, action_hint, success_count, updated_at)
         VALUES (?1, ?2, ?3, 1, ?4)
         ON CONFLICT(domain_key, goal_pattern) DO UPDATE SET
           action_hint = excluded.action_hint,
           success_count = procedural_skills.success_count + 1,
           updated_at = excluded.updated_at",
        params![dk, gp, ah, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn recall_procedural_skills(domain_hint: &str, limit: usize) -> Vec<ProceduralSkill> {
    let Ok(conn) = open_conn() else {
        return Vec::new();
    };
    let low = domain_hint.trim().to_ascii_lowercase();
    let escaped = low
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    let mut out = Vec::new();
    if !low.is_empty() {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT domain_key, goal_pattern, action_hint, success_count
             FROM procedural_skills
             WHERE instr(?1, domain_key) > 0 OR domain_key LIKE '%' || ?2 || '%' ESCAPE '\\'
             ORDER BY success_count DESC, updated_at DESC
             LIMIT ?3",
        ) {
            if let Ok(rows) = stmt.query_map(params![low, escaped, limit as i64], |r| {
                Ok(ProceduralSkill {
                    domain_key: r.get(0)?,
                    goal_pattern: r.get(1)?,
                    action_hint: r.get(2)?,
                    success_count: r.get(3)?,
                })
            }) {
                for s in rows.flatten() {
                    out.push(s);
                }
            }
        }
    }
    out
}

/// Records a compact local execution trace (inspired by OpenJarvis trace-driven learning).
/// Auto-prunes to the latest 240 rows so SQLite stays tiny and fast.
pub fn record_execution_trace(
    domain_key: &str,
    goal: &str,
    tool_name: &str,
    action_summary: &str,
    success: bool,
    latency_ms: i64,
) -> Result<(), String> {
    let conn = open_conn()?;
    record_execution_trace_on(&conn, domain_key, goal, tool_name, action_summary, success, latency_ms)
}

fn record_execution_trace_on(
    conn: &Connection,
    domain_key: &str,
    goal: &str,
    tool_name: &str,
    action_summary: &str,
    success: bool,
    latency_ms: i64,
) -> Result<(), String> {
    let dk = {
        let s = domain_key.trim().to_ascii_lowercase();
        if s.is_empty() { "desktop".to_string() } else { s.chars().take(40).collect() }
    };
    let g: String = goal.trim().chars().take(120).collect();
    let t: String = tool_name.trim().chars().take(40).collect();
    let a: String = action_summary.trim().chars().take(200).collect();
    if g.is_empty() || t.is_empty() {
        return Ok(());
    }
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    conn.execute(
        "INSERT INTO execution_traces (domain_key, goal, tool_name, action_summary, success, latency_ms, distilled, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)",
        params![dk, g, t, a, if success { 1 } else { 0 }, latency_ms.max(0), now],
    )
    .map_err(|e| e.to_string())?;

    let _ = conn.execute(
        "DELETE FROM execution_traces WHERE id NOT IN (SELECT id FROM execution_traces ORDER BY id DESC LIMIT 240)",
        [],
    );
    Ok(())
}

/// Distills undistilled local execution traces into reusable `procedural_skills` during quiet idle cycles.
/// - Repeated successful tool/action patterns are reinforced.
/// - Repeated failures on the same domain/tool record a concise `Avoid:` hint so Rom adapts automatically.
pub fn distill_execution_traces() -> Result<usize, String> {
    let conn = open_conn()?;
    distill_execution_traces_on(&conn)
}

fn distill_execution_traces_on(conn: &Connection) -> Result<usize, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, domain_key, goal, tool_name, action_summary, success
             FROM execution_traces
             WHERE distilled = 0
             ORDER BY id ASC
             LIMIT 40",
        )
        .map_err(|e| e.to_string())?;

    let rows: Vec<(i64, String, String, String, String, i64)> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    if rows.is_empty() {
        return Ok(0);
    }

    let max_id = rows.last().map(|r| r.0).unwrap_or(0);
    let now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let mut learned = 0usize;

    // Group failures by (domain_key, tool_name) so recurring friction becomes an explicit avoidance lesson
    let mut fail_counts: std::collections::HashMap<(String, String), (usize, String)> =
        std::collections::HashMap::new();

    for (_, dk, goal, tool, summary, success) in &rows {
        if *success == 1 && !summary.trim().is_empty() {
            let pattern: String = goal.chars().take(80).collect();
            let hint: String = format!("{}: {}", tool, summary).chars().take(220).collect();
            let _ = conn.execute(
                "INSERT INTO procedural_skills (domain_key, goal_pattern, action_hint, success_count, updated_at)
                 VALUES (?1, ?2, ?3, 1, ?4)
                 ON CONFLICT(domain_key, goal_pattern) DO UPDATE SET
                   action_hint = excluded.action_hint,
                   success_count = procedural_skills.success_count + 1,
                   updated_at = excluded.updated_at",
                params![dk, pattern, hint, now],
            );
            learned += 1;
        } else if *success == 0 {
            let entry = fail_counts
                .entry((dk.clone(), tool.clone()))
                .or_insert_with(|| (0, summary.clone()));
            entry.0 += 1;
            if !summary.trim().is_empty() {
                entry.1 = summary.clone();
            }
        }
    }

    for ((dk, tool), (cnt, last_err)) in fail_counts {
        if cnt >= 2 {
            let pattern = format!("avoid_retry_{}", tool);
            let hint: String = format!(
                "Avoid repeating failed {} ({}) — switch strategy or use direct URL/keyboard.",
                tool,
                last_err.chars().take(90).collect::<String>()
            )
            .chars()
            .take(220)
            .collect();
            let _ = conn.execute(
                "INSERT INTO procedural_skills (domain_key, goal_pattern, action_hint, success_count, updated_at)
                 VALUES (?1, ?2, ?3, 1, ?4)
                 ON CONFLICT(domain_key, goal_pattern) DO UPDATE SET
                   action_hint = excluded.action_hint,
                   success_count = procedural_skills.success_count + 1,
                   updated_at = excluded.updated_at",
                params![dk, pattern, hint, now],
            );
            learned += 1;
        }
    }

    conn.execute(
        "UPDATE execution_traces SET distilled = 1 WHERE id <= ?1",
        params![max_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(learned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_and_distills_execution_traces_into_procedural_skills() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE procedural_skills (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                domain_key TEXT NOT NULL,
                goal_pattern TEXT NOT NULL,
                action_hint TEXT NOT NULL,
                success_count INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL,
                UNIQUE(domain_key, goal_pattern)
            );
            CREATE TABLE execution_traces (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                domain_key TEXT NOT NULL,
                goal TEXT NOT NULL,
                tool_name TEXT NOT NULL,
                action_summary TEXT NOT NULL,
                success INTEGER NOT NULL DEFAULT 1,
                latency_ms INTEGER NOT NULL DEFAULT 0,
                distilled INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            "#,
        )
        .unwrap();

        record_execution_trace_on(&conn, "amazon", "search mac mini", "search_website", "Opened direct Amazon search", true, 180).unwrap();
        record_execution_trace_on(&conn, "halopsa", "click ticket reply", "act_on_screen", "no visual delta", false, 900).unwrap();
        record_execution_trace_on(&conn, "halopsa", "click ticket reply", "act_on_screen", "no visual delta", false, 850).unwrap();

        let learned = distill_execution_traces_on(&conn).unwrap();
        assert_eq!(learned, 2);

        // Second pass should find 0 undistilled rows
        assert_eq!(distill_execution_traces_on(&conn).unwrap(), 0);

        let avoid_hint: String = conn
            .query_row(
                "SELECT action_hint FROM procedural_skills WHERE domain_key = 'halopsa' AND goal_pattern = 'avoid_retry_act_on_screen'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(avoid_hint.starts_with("Avoid repeating failed act_on_screen"));
    }

    #[test]
    fn quotes_fts5_boolean_keywords_and_operators_safely() {
        let q = build_fts5_or_query("NOT working --force OR timeout NEAR/2", 2, 10).unwrap();
        assert!(q.contains("\"working\"*"));
        assert!(q.contains("\"force\"*"));
        assert!(q.contains("\"timeout\"*"));
        assert!(!q.contains("--"));
        // Verify SQLite FTS5 actually parses the generated MATCH query without error
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE VIRTUAL TABLE t_fts USING fts5(body); INSERT INTO t_fts VALUES ('timeout error');").unwrap();
        let hits: i64 = conn
            .query_row("SELECT COUNT(*) FROM t_fts WHERE t_fts MATCH ?1", params![q], |r| r.get(0))
            .unwrap();
        assert_eq!(hits, 1);
    }
}
