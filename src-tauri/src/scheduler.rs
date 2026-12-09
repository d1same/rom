//! Quiet-Aware Proactive Scheduler & Sleep-Time Memory Consolidator (Letta / Mem0 pattern).
//!
//! - Monitors user idle time via Win32 `GetLastInputInfo` so background consolidation NEVER
//!   competes with active typing, speaking, or Teams/Zoom calls.
//! - When idle >= 120s and >= 4 unconsolidated conversation turns exist, runs a single compact
//!   background extraction pass on the user's configured LAN GPU server (or Gemini) to distill
//!   durable facts/preferences into SQLite (`rom_memory` / `core_memory`).

use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::{AppHandle, Manager};

use crate::state::AppState;
use crate::{db, diag, security, win32};

#[cfg(target_os = "windows")]
fn user_idle_seconds() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut lii).as_bool() {
            let now = GetTickCount();
            return (now.wrapping_sub(lii.dwTime) / 1000) as u64;
        }
    }
    0
}

#[cfg(not(target_os = "windows"))]
fn user_idle_seconds() -> u64 {
    0
}

/// Spawns the quiet-aware background consolidator loop (runs every 60s, only acts when idle >= 120s).
pub fn spawn_quiet_memory_consolidator(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(45)).await;
        let mut lan_backoff_until: Option<std::time::Instant> = None;
        let mut lan_fail_streak: u32 = 0;

        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;

            // Quiet-aware gate: never run while speaking, on a call, or actively typing/mousing
            let (is_speaking, mem_auto, provider, lan_url, lan_model, lan_key) = {
                let st = app.state::<AppState>();
                let speaking = st.is_speaking.load(Ordering::Relaxed);
                let Ok(s) = st.settings.lock() else { continue; };
                (
                    speaking,
                    s.memory_enabled && s.memory_auto_learn,
                    s.cloud_provider.clone(),
                    s.lan_server_url.clone(),
                    s.lan_server_model.clone(),
                    s.lan_server_api_key.clone(),
                )
            };

            if !mem_auto || is_speaking || user_idle_seconds() < 120 {
                continue;
            }
            let on_call = tokio::task::spawn_blocking(win32::is_call_audio_active)
                .await
                .unwrap_or(false);
            if on_call {
                continue;
            }

            // Trace-driven procedural skill learning (offloaded off Tokio worker pool)
            if let Ok(Ok(learned)) = tokio::task::spawn_blocking(db::distill_execution_traces).await {
                if learned > 0 {
                    diag::log_line(
                        "LEARNING",
                        &format!("distilled execution traces -> {} procedural skill updates", learned),
                    );
                }
            }

            let turns = tokio::task::spawn_blocking(|| db::get_unconsolidated_turns(12))
                .await
                .unwrap_or_default();
            if turns.len() < 4 {
                continue;
            }
            let max_id = turns.last().map(|t| t.id).unwrap_or(0);

            // Run zero-cost sleep-time consolidation on the user's LAN GPU server when configured
            if provider == "lan_server" && !lan_url.trim().is_empty() && !lan_model.trim().is_empty() {
                if let Some(until) = lan_backoff_until {
                    if std::time::Instant::now() < until {
                        continue;
                    }
                }
                if let Ok(safe_base) = security::validate_private_lan_url(&lan_url) {
                    let transcript = turns
                        .iter()
                        .map(|t| format!("{}: {}", t.role, t.content))
                        .collect::<Vec<_>>()
                        .join("\n");
                    match consolidate_via_lan_gpu(&safe_base, &lan_model, &lan_key, &transcript).await {
                        Ok(saved) => {
                            lan_fail_streak = 0;
                            lan_backoff_until = None;
                            let _ = tokio::task::spawn_blocking(move || db::mark_turns_consolidated(max_id)).await;
                            diag::log_line(
                                "MEMORY",
                                &format!("sleep-time consolidation processed {} turns -> {} durable facts", turns.len(), saved),
                            );
                        }
                        Err(err) => {
                            lan_fail_streak = lan_fail_streak.saturating_add(1).min(5);
                            let backoff_secs = (300u64 << (lan_fail_streak - 1)).min(1800);
                            lan_backoff_until = Some(std::time::Instant::now() + Duration::from_secs(backoff_secs));
                            diag::log_line(
                                "MEMORY",
                                &format!("sleep-time LAN consolidation failed ({}); backing off {}s", err, backoff_secs),
                            );
                        }
                    }
                }
            } else {
                // Mark old turns consolidated without spending paid cloud tokens during idle background cycles
                let _ = tokio::task::spawn_blocking(move || db::mark_turns_consolidated(max_id)).await;
            }
        }
    });
}

async fn consolidate_via_lan_gpu(
    safe_base: &str,
    model: &str,
    api_key: &str,
    transcript: &str,
) -> Result<usize, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;

    let sys = "Extract ONLY durable, reusable personal facts, preferences, or workflow rules from this conversation. Ignore one-off questions, math, or ephemeral searches. Return STRICT JSON ONLY: {\"facts\":[{\"title\":\"short title\",\"fact\":\"concise durable fact\",\"category\":\"preference|fact|workflow|client_env\"}]} or {\"facts\":[]} if nothing durable.";
    let mut body = serde_json::json!({
        "model": model,
        "stream": false,
        "keep_alive": "30m",
        "messages": [
            { "role": "system", "content": sys },
            { "role": "user", "content": transcript }
        ],
        "options": { "num_ctx": 4096, "temperature": 0.1, "num_predict": 220 }
    });
    if model.to_ascii_lowercase().starts_with("gemma4")
        || model.to_ascii_lowercase().starts_with("qwen3")
    {
        body["think"] = serde_json::json!(false);
    }

    let mut req = client.post(format!("{}/api/chat", safe_base)).json(&body);
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let raw = val
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("");
    let s = raw.find('{').unwrap_or(0);
    let e = raw.rfind('}').unwrap_or(0);
    if e <= s {
        return Ok(0);
    }
    let parsed: serde_json::Value = serde_json::from_str(&raw[s..=e]).unwrap_or_default();
    let mut items_to_save: Vec<(String, String, String)> = Vec::new();
    if let Some(arr) = parsed.get("facts").and_then(|f| f.as_array()) {
        for item in arr.iter().take(3) {
            let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
            let fact = item.get("fact").and_then(|v| v.as_str()).unwrap_or("").trim();
            let cat = item.get("category").and_then(|v| v.as_str()).unwrap_or("fact");
            if title.len() >= 3 && fact.len() >= 6 {
                items_to_save.push((cat.to_string(), title.to_string(), fact.to_string()));
            }
        }
    }
    let saved = tokio::task::spawn_blocking(move || {
        let mut count = 0usize;
        for (cat, title, fact) in items_to_save {
            if db::upsert_semantic_memory(&cat, &title, &fact, 4).is_ok() {
                count += 1;
            }
        }
        count
    })
    .await
    .unwrap_or(0);
    Ok(saved)
}
