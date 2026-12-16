use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorAnchor {
    pub monitor_name: String,
    pub x_ratio: f64,
    pub y_ratio: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedOcrZone {
    pub label: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub enabled: bool,
    pub poll_interval_sec: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveWindowContext {
    pub app_name: String,
    pub window_title: String,
    pub detected_client: Option<String>,
    pub detected_ticket: Option<String>,
    pub dwell_seconds: u64,
    pub is_teams: bool,
    pub is_reading_page: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextAnchor {
    pub app_name: String,
    pub window_title: String,
    pub client: Option<String>,
    pub ticket_id: Option<String>,
    pub saved_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentActivityItem {
    pub app_name: String,
    pub window_title: String,
    pub client: Option<String>,
    pub ticket_id: Option<String>,
    pub seen_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentDownloadItem {
    pub file_name: String,
    pub full_path: String,
    pub extension: String,
    pub size_kb: u64,
    pub detected_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RomSettings {
    pub skin: String,
    pub theme: String, // "obsidian_sage" | "carbon_amber" | "nordic_slate" | "espresso_copper" | "monochrome_ink" | "paper_light"
    pub popup_style: String, // "spotlight" | "whisper" | "card"
    pub mascot_size: u32,
    pub visibility_mode: String, // "always" | "auto_peek" | "hidden"
    pub stealth_on_screen_share: bool,
    pub toggle_hotkey: String,
    pub ask_hotkey: String,
    pub snip_hotkey: String,
    pub brain_dump_hotkey: String,
    pub double_copy_enabled: bool,
    pub clipboard_secret_auto_clear_sec: u32,
    pub ai_backend: String, // "builtin_llama" | "external_ollama"
    pub cloud_provider: String, // "local" | "gemini" | "lan_server"
    pub gemini_model: String,   // "gemini-2.5-flash" | "gemini-2.5-flash-lite"
    pub gemini_api_key: String, // DPAPI-encrypted on disk, masked in frontend
    pub lan_server_url: String,     // Private LAN/Tailscale or HTTPS GPU server (e.g. http://192.168.1.50:11434 or https://ai.example.com)
    pub lan_server_model: String,   // Active model on the GPU server (e.g. qwen2.5vl:7b)
    pub lan_server_api_key: String, // Optional Bearer token for remote HTTPS proxy/tunnel (DPAPI-encrypted at rest)
    pub ollama_url: String,
    pub ollama_model: String,
    pub ollama_keep_alive: String,
    pub ollama_num_ctx: u32,
    pub ram_guardrail_min_free_gb: f64,
    pub voice_enabled: bool,
    pub voice_backend: String, // "neural_piper" | "windows_native" | "off"
    pub voice_preset: String,  // "alan" (British JARVIS) | "ryan" (Natural) | "lessac" (Studio)
    pub orb_color: String,     // "cyan" | "mint" | "gold" | "violet"
    pub orb_click_to_talk: bool,
    pub auto_follow_workspace: bool,
    pub voice_auto_mute_on_call: bool,
    pub voice_speed: f32,
    pub stt_backend: String,      // "whisper_builtin" | "windows_native"
    pub stt_whisper_model: String, // "small-q5_1" | "base-q5_1"
    pub stt_language: String,     // "auto" | "en" | "translate"
    pub stt_windows_locale: String, // "auto" | "en-US" | "en-GB" | "en-AU" | "en-IN" | "en-CA"
    pub memory_enabled: bool,
    pub memory_auto_learn: bool,
    pub auto_web_search: bool,
    pub screen_recall_enabled: bool,
    pub screen_recall_days: u32,
    pub second_brain_enabled: bool,
    pub second_brain_path: String,
    pub allow_actions: bool,
    pub ask_before_action: bool,
    pub user_style_samples: Vec<String>,
    pub known_clients: Vec<String>,
    pub rabbit_hole_minutes: u32,
    pub focus_sprint_minutes: u32,
    pub toast_watcher_enabled: bool,
    pub teams_watcher_enabled: bool,
    pub auto_check_updates: bool,
    pub github_update_token: String,
    pub pinned_ocr_zone: Option<PinnedOcrZone>,
    pub cloud_fallback_enabled: bool,
    pub monitor_anchor: Option<MonitorAnchor>,
}

impl Default for RomSettings {
    fn default() -> Self {
        Self {
            skin: "jarvis_orb".to_string(),
            theme: "obsidian_sage".to_string(),
            popup_style: "spotlight".to_string(),
            mascot_size: 136,
            visibility_mode: "always".to_string(),
            stealth_on_screen_share: true,
            toggle_hotkey: "Ctrl+Shift+Space".to_string(),
            ask_hotkey: "Ctrl+Shift+K".to_string(),
            snip_hotkey: "Ctrl+Alt+S".to_string(),
            brain_dump_hotkey: "Ctrl+Alt+V".to_string(),
            double_copy_enabled: true,
            clipboard_secret_auto_clear_sec: 30,
            ai_backend: "builtin_llama".to_string(),
            cloud_provider: "local".to_string(),
            gemini_model: "gemini-2.5-flash".to_string(),
            gemini_api_key: String::new(),
            lan_server_url: String::new(),
            lan_server_model: String::new(),
            lan_server_api_key: String::new(),
            ollama_url: "http://127.0.0.1:11434".to_string(),
            ollama_model: "qwen3.5:4b".to_string(),
            ollama_keep_alive: "3m".to_string(),
            ollama_num_ctx: 4096,
            ram_guardrail_min_free_gb: 1.0,
            voice_enabled: true,
            voice_backend: "neural_piper".to_string(),
            voice_preset: "ryan".to_string(),
            orb_color: "cyan".to_string(),
            orb_click_to_talk: true,
            auto_follow_workspace: true,
            voice_auto_mute_on_call: true,
            voice_speed: 1.0,
            stt_backend: "whisper_builtin".to_string(),
            stt_whisper_model: "small-q5_1".to_string(),
            stt_language: "auto".to_string(),
            stt_windows_locale: "auto".to_string(),
            memory_enabled: true,
            memory_auto_learn: true,
            auto_web_search: true,
            screen_recall_enabled: true,
            screen_recall_days: 7,
            second_brain_enabled: true,
            second_brain_path: default_second_brain_path(),
            allow_actions: false,
            ask_before_action: false,
            user_style_samples: Vec::new(),
            known_clients: Vec::new(),
            rabbit_hole_minutes: 25,
            focus_sprint_minutes: 25,
            toast_watcher_enabled: true,
            teams_watcher_enabled: true,
            auto_check_updates: true,
            github_update_token: String::new(),
            pinned_ocr_zone: None,
            cloud_fallback_enabled: false,
            monitor_anchor: None,
        }
    }
}

pub struct AppState {
    pub settings: Mutex<RomSettings>,
    pub mascot_state: Mutex<String>,
    pub alert_count: Mutex<u32>,
    pub is_speaking: AtomicBool,
    pub focus_sprint_active: AtomicBool,
    pub hud_pinned: AtomicBool,
    pub snip_mode: Mutex<String>, // "vision" | "pin_ocr"
    pub active_context: Mutex<Option<ActiveWindowContext>>,
    pub last_work_anchor: Mutex<Option<ContextAnchor>>,
    pub recent_activity: Mutex<Vec<RecentActivityItem>>,
    pub recent_downloads: Mutex<Vec<RecentDownloadItem>>,
}

impl AppState {
    pub fn load() -> Self {
        let settings = load_settings_from_disk().unwrap_or_default();
        Self {
            settings: Mutex::new(settings),
            mascot_state: Mutex::new("idle".to_string()),
            alert_count: Mutex::new(0),
            is_speaking: AtomicBool::new(false),
            focus_sprint_active: AtomicBool::new(false),
            hud_pinned: AtomicBool::new(false),
            snip_mode: Mutex::new("vision".to_string()),
            active_context: Mutex::new(None),
            last_work_anchor: Mutex::new(None),
            recent_activity: Mutex::new(Vec::new()),
            recent_downloads: Mutex::new(Vec::new()),
        }
    }
}

pub fn app_data_dir() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Rom");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn default_second_brain_path() -> String {
    let base = dirs::home_dir().unwrap_or_else(app_data_dir);
    base.join("RomBrain").to_string_lossy().to_string()
}

pub fn settings_file_path() -> PathBuf {
    app_data_dir().join("settings.json")
}

use crate::{policy, security};

fn settings_io_lock() -> &'static Mutex<()> {
    static LOCK: std::sync::OnceLock<Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

pub fn load_settings_from_disk() -> Option<RomSettings> {
    let path = settings_file_path();
    let raw = fs::read_to_string(path).ok()?;
    // Merge with defaults gracefully so upgrading from v0.1 -> v1.0 never drops settings!
    let mut val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let mut def = serde_json::to_value(RomSettings::default()).ok()?;
    if let (Some(def_obj), Some(val_obj)) = (def.as_object_mut(), val.as_object_mut()) {
        for (k, v) in val_obj.iter() {
            def_obj.insert(k.clone(), v.clone());
        }
    }
    let mut settings: RomSettings = serde_json::from_value(def).ok()?;
    // Decrypt DPAPI-protected tokens in Rust memory only
    settings.github_update_token = security::unprotect_secret(&settings.github_update_token);
    settings.gemini_api_key = security::unprotect_secret(&settings.gemini_api_key);
    settings.lan_server_api_key = security::unprotect_secret(&settings.lan_server_api_key);
    // Enforce local loopback-only Ollama URL even if settings.json was externally modified
    settings.ollama_url = security::validate_loopback_url(&settings.ollama_url)
        .unwrap_or_else(|_| "http://127.0.0.1:11434".to_string());
    if !settings.lan_server_url.trim().is_empty() {
        settings.lan_server_url = security::validate_private_lan_url(&settings.lan_server_url)
            .unwrap_or_default();
    }
    // Enforce Tier-0 user-profile boundary on second_brain_path even if settings.json was tampered
    if settings.second_brain_path.trim().is_empty()
        || policy::validate_safe_user_file_path(std::path::Path::new(&settings.second_brain_path))
            .is_err()
    {
        settings.second_brain_path = default_second_brain_path();
    }
    // Migrate legacy Ctrl+Shift+X (conflicts with MSP RMM tools) to Ctrl+Alt+S automatically
    let mut migrated = false;
    if settings.snip_hotkey.eq_ignore_ascii_case("Ctrl+Shift+X") {
        settings.snip_hotkey = "Ctrl+Alt+S".to_string();
        migrated = true;
    }
    // Migrate overly strict legacy 3.5 GB RAM guardrail default -> 1.0 GB for 16 GB Win11 workstations
    if (settings.ram_guardrail_min_free_gb - 3.5).abs() < 0.05 {
        settings.ram_guardrail_min_free_gb = 1.0;
        migrated = true;
    }
    // Migrate to the single unified presence
    if settings.skin != "jarvis_orb" {
        settings.skin = "jarvis_orb".to_string();
        migrated = true;
    }
    // Upgrade legacy default robotic windows_native/auto to high-quality local Piper Neural voice
    if settings.voice_backend == "windows_native" && settings.voice_preset == "auto" {
        settings.voice_backend = "neural_piper".to_string();
        settings.voice_preset = "ryan".to_string();
        settings.voice_speed = 1.0;
        migrated = true;
    }
    if migrated {
        let _ = save_settings_to_disk(&settings);
    }
    Some(settings)
}

pub fn save_settings_to_disk(settings: &RomSettings) -> Result<(), String> {
    let _io_guard = settings_io_lock()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let path = settings_file_path();
    let mut to_disk = settings.clone();
    // Protect sensitive API tokens at rest using Windows DPAPI (refuse silent plaintext fallback)
    to_disk.github_update_token = security::protect_secret(&to_disk.github_update_token)?;
    to_disk.gemini_api_key = security::protect_secret(&to_disk.gemini_api_key)?;
    to_disk.lan_server_api_key = security::protect_secret(&to_disk.lan_server_api_key)?;
    let json = serde_json::to_string_pretty(&to_disk).map_err(|e| e.to_string())?;
    // Atomic write-then-rename so crashes or concurrent updates never truncate settings.json
    let tmp_path = path.with_extension(format!("json.tmp.{}", std::process::id()));
    {
        use std::io::Write;
        let mut f = fs::File::create(&tmp_path).map_err(|e| e.to_string())?;
        f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
        let _ = f.sync_all();
    }
    if fs::rename(&tmp_path, &path).is_err() {
        // Windows rename can fail if destination exists on older filesystems — copy/remove fallback
        let _ = fs::copy(&tmp_path, &path).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(&tmp_path);
    }
    Ok(())
}

impl RomSettings {
    /// Returns a copy safe to expose to WebView windows (never sends raw secret tokens to JS/DOM).
    pub fn redacted_for_frontend(&self) -> Self {
        let mut copy = self.clone();
        if !copy.github_update_token.trim().is_empty() {
            copy.github_update_token = security::TOKEN_MASK_SENTINEL.to_string();
        }
        if !copy.gemini_api_key.trim().is_empty() {
            copy.gemini_api_key = security::TOKEN_MASK_SENTINEL.to_string();
        }
        if !copy.lan_server_api_key.trim().is_empty() {
            copy.lan_server_api_key = security::TOKEN_MASK_SENTINEL.to_string();
        }
        copy
    }
}

#[cfg(test)]
mod tests {
    use super::RomSettings;

    #[test]
    fn direct_mode_keeps_input_permission_separate_and_respects_saved_approval() {
        let fresh: RomSettings = serde_json::from_str("{}").unwrap();
        assert!(!fresh.allow_actions && !fresh.ask_before_action);
        let saved: RomSettings =
            serde_json::from_str(r#"{"allowActions":true,"askBeforeAction":true}"#).unwrap();
        assert!(saved.allow_actions && saved.ask_before_action);
        let stored = serde_json::to_value(saved).unwrap();
        assert_eq!(stored["askBeforeAction"], true);
    }
}
