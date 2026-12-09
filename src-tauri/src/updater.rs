use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Write;
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};

use crate::security;
use crate::state::AppState;

const GITHUB_RELEASES_API: &str = "https://api.github.com/repos/d1same/rom/releases/latest";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_notes: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub release_page_url: String,
    pub needs_token_hint: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub percent: u32,
    pub status: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    body: Option<String>,
    html_url: String,
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    url: String,
    browser_download_url: String,
}

fn parse_semver(v: &str) -> (u64, u64, u64, Option<String>) {
    let clean = v.trim().trim_start_matches(['v', 'V']);
    let (core, prerelease) = match clean.split_once('-') {
        Some((c, pre)) => (c, Some(pre.to_ascii_lowercase())),
        None => (clean, None),
    };
    let mut parts = core.split('.').map(|p| {
        p.chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse::<u64>()
            .unwrap_or(0)
    });
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        prerelease,
    )
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let (c_maj, c_min, c_pat, c_pre) = parse_semver(current);
    let (l_maj, l_min, l_pat, l_pre) = parse_semver(latest);
    match (l_maj, l_min, l_pat).cmp(&(c_maj, c_min, c_pat)) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => match (c_pre, l_pre) {
            (Some(_), None) => true,          // prerelease -> stable is newer
            (None, Some(_)) => false,         // stable -> prerelease is older
            (None, None) => false,            // identical stable
            (Some(c), Some(l)) => l > c,      // alpha.1 -> beta.1 is newer
        },
    }
}

/// Queries GitHub Releases for `d1same/rom` (supporting both private repos via PAT and public repos).
pub async fn check_for_updates(token: &str) -> Result<UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = build_github_client(12)?;

    let mut req = client
        .get(GITHUB_RELEASES_API)
        .header("Accept", "application/vnd.github+json");
    let has_token = !token.trim().is_empty();
    if has_token {
        req = req.header("Authorization", format!("Bearer {}", token.trim()));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Could not check GitHub releases: {}", e))?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            current_version: current.clone(),
            latest_version: current,
            update_available: false,
            release_notes: if !has_token {
                "Private GitHub repo detected — add a read-only GitHub token (Contents: Read) below to enable automatic in-app updates.".to_string()
            } else {
                "No published GitHub release yet — push to main to publish your first release.".to_string()
            },
            download_url: None,
            asset_name: None,
            release_page_url: "https://github.com/d1same/rom/releases".to_string(),
            needs_token_hint: !has_token,
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub API returned HTTP {}", resp.status()));
    }

    let release: GithubRelease = resp.json().await.map_err(|e| e.to_string())?;
    let latest = release.tag_name.trim_start_matches(['v', 'V']).to_string();

    let chosen_asset = release
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        });

    let update_available = is_newer_version(&current, &latest) && chosen_asset.is_some();

    // For private repos with token, use the API asset URL (supports Bearer + octet-stream redirect)
    let download_url = chosen_asset.map(|a| {
        if has_token {
            a.url.clone()
        } else {
            a.browser_download_url.clone()
        }
    });

    Ok(UpdateInfo {
        current_version: current,
        latest_version: latest,
        update_available,
        release_notes: release.body.unwrap_or_default(),
        download_url,
        asset_name: chosen_asset.map(|a| a.name.clone()),
        release_page_url: release.html_url,
        needs_token_hint: false,
    })
}

fn build_github_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Too many redirects during update download");
        }
        if attempt.url().scheme() != "https" {
            return attempt.error("Refused non-HTTPS redirect during update");
        }
        let host = attempt.url().host_str().unwrap_or("");
        if !security::is_trusted_github_redirect_host(host) {
            return attempt.error("Refused redirect to untrusted host during update");
        }
        attempt.follow()
    });
    reqwest::Client::builder()
        .user_agent(format!("Rom-Desktop/{}", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .redirect(policy)
        .build()
        .map_err(|e| e.to_string())
}

/// Fetches the expected SHA-256 hash for `asset_name` from a specific release's `SHA256SUMS.txt`.
async fn fetch_expected_sha256_for_release(
    client: &reqwest::Client,
    release: &GithubRelease,
    token: &str,
    asset_name: &str,
) -> Result<String, String> {
    let has_token = !token.trim().is_empty();
    let sums_asset = release
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
        .ok_or_else(|| "Release is missing SHA256SUMS.txt integrity manifest; aborting update.".to_string())?;
    let sums_url = if has_token {
        &sums_asset.url
    } else {
        &sums_asset.browser_download_url
    };
    security::validate_rom_update_url(sums_url)?;

    let mut sreq = client
        .get(sums_url)
        .header("Accept", "application/octet-stream");
    if has_token && sums_url.starts_with("https://api.github.com/") {
        sreq = sreq.header("Authorization", format!("Bearer {}", token.trim()));
    }
    let resp = sreq
        .send()
        .await
        .map_err(|e| format!("Failed downloading SHA256SUMS.txt: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("SHA256SUMS.txt returned HTTP {}; aborting update.", resp.status()));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading SHA256SUMS.txt: {}", e))?;
    let target_low = asset_name.to_ascii_lowercase();
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        let Some(hash) = parts.next() else { continue };
        let Some(fname) = parts.next() else { continue };
        let clean_name = fname.trim_start_matches('*').to_ascii_lowercase();
        if clean_name == target_low && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok(hash.to_ascii_lowercase());
        }
    }
    Err(format!("No SHA-256 entry found for {} in SHA256SUMS.txt; aborting update.", asset_name))
}

static UPDATE_IN_FLIGHT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

struct UpdateFlightGuard;
impl Drop for UpdateFlightGuard {
    fn drop(&mut self) {
        UPDATE_IN_FLIGHT.store(false, std::sync::atomic::Ordering::Release);
    }
}

/// Downloads the latest Windows NSIS `.exe` installer from GitHub Releases with live progress,
/// enforces fail-closed SHA-256 checksum verification against `SHA256SUMS.txt`,
/// and launches the verified installer.
pub async fn download_and_install(
    app: AppHandle,
    download_url: String,
    token: String,
) -> Result<(), String> {
    security::validate_rom_update_url(&download_url)?;
    if UPDATE_IN_FLIGHT
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::AcqRel,
            std::sync::atomic::Ordering::Acquire,
        )
        .is_err()
    {
        return Err("An update download is already in progress.".to_string());
    }
    let _flight_guard = UpdateFlightGuard;

    let _ = app.emit(
        "rom://update-progress",
        UpdateProgressEvent {
            percent: 2,
            status: "Verifying latest GitHub release...".to_string(),
        },
    );

    let client = build_github_client(300)?;
    let has_token = !token.trim().is_empty();

    // Fetch official release metadata ONCE so the downloaded asset and SHA256SUMS.txt always match
    let mut rel_req = client
        .get(GITHUB_RELEASES_API)
        .header("Accept", "application/vnd.github+json");
    if has_token {
        rel_req = rel_req.header("Authorization", format!("Bearer {}", token.trim()));
    }
    let rel_resp = rel_req
        .send()
        .await
        .map_err(|e| format!("Could not fetch latest GitHub release metadata: {}", e))?;
    if !rel_resp.status().is_success() {
        return Err(format!("GitHub release metadata returned HTTP {}", rel_resp.status()));
    }
    let release: GithubRelease = rel_resp.json().await.map_err(|e| e.to_string())?;
    let latest = release.tag_name.trim_start_matches(['v', 'V']);
    if !is_newer_version(env!("CARGO_PKG_VERSION"), latest) {
        return Err(format!("Already up to date (current {}, latest {}).", env!("CARGO_PKG_VERSION"), latest));
    }
    let chosen_asset = release
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| release.assets.iter().find(|a| a.name.to_lowercase().ends_with(".exe")))
        .ok_or_else(|| "Latest GitHub release has no Windows .exe installer asset.".to_string())?;
    let canonical_url = if has_token {
        chosen_asset.url.clone()
    } else {
        chosen_asset.browser_download_url.clone()
    };
    security::validate_rom_update_url(&canonical_url)?;
    if download_url.trim() != chosen_asset.url && download_url.trim() != chosen_asset.browser_download_url {
        return Err("Update URL does not match the latest verified GitHub release asset; please re-check updates.".to_string());
    }

    // Fetch expected SHA-256 up-front (fail closed!)
    let expected_hash = fetch_expected_sha256_for_release(&client, &release, &token, &chosen_asset.name).await?;

    let _ = app.emit(
        "rom://update-progress",
        UpdateProgressEvent {
            percent: 5,
            status: "Downloading update from GitHub...".to_string(),
        },
    );

    let mut req = client
        .get(&canonical_url)
        .header("Accept", "application/octet-stream");
    if has_token && canonical_url.starts_with("https://api.github.com/") {
        req = req.header("Authorization", format!("Bearer {}", token.trim()));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Download failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Update download returned HTTP {}", resp.status()));
    }

    let total_size = resp.content_length().unwrap_or(0);
    let updates_dir = security::private_updates_dir();
    // Sweep old cached installers before writing a fresh one
    if let Ok(rd) = std::fs::read_dir(&updates_dir) {
        for ent in rd.flatten() {
            let p = ent.path();
            if p.is_file() {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
    let ts_nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let tmp_path = updates_dir.join(format!("Rom-AutoUpdate-{}-{}.tmp", std::process::id(), ts_nonce));
    let installer_path = updates_dir.join(format!("Rom-AutoUpdate-{}-{}.exe", std::process::id(), ts_nonce));
    let mut file = File::create(&tmp_path).map_err(|e| e.to_string())?;

    let mut downloaded: u64 = 0;
    let mut last_pct: u32 = 5;
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = match item {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&tmp_path);
                return Err(e.to_string());
            }
        };
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = std::fs::remove_file(&tmp_path);
            return Err(e.to_string());
        }
        downloaded += chunk.len() as u64;
        if downloaded > 300 * 1024 * 1024 {
            drop(file);
            let _ = std::fs::remove_file(&tmp_path);
            return Err("Update installer exceeded 300 MB safety limit; aborted.".to_string());
        }

        if let Some(raw_pct) = (downloaded * 92).checked_div(total_size) {
            let pct = (raw_pct.min(92) as u32).max(5);
            if pct >= last_pct + 4 || pct == 92 {
                last_pct = pct;
                let _ = app.emit(
                    "rom://update-progress",
                    UpdateProgressEvent {
                        percent: pct,
                        status: format!("Downloading update... {}%", pct),
                    },
                );
            }
        }
    }
    if let Err(e) = file.flush() {
        drop(file);
        let _ = std::fs::remove_file(&tmp_path);
        return Err(e.to_string());
    }
    drop(file);

    if downloaded < 100_000 {
        let _ = std::fs::remove_file(&tmp_path);
        return Err("Downloaded installer looks incomplete; aborting update.".to_string());
    }

    // Fail-closed cryptographic SHA-256 verification on blocking pool before renaming to .exe
    let _ = app.emit(
        "rom://update-progress",
        UpdateProgressEvent {
            percent: 95,
            status: "Verifying installer SHA-256 integrity...".to_string(),
        },
    );
    let hash_path = tmp_path.clone();
    let actual_hash = tokio::task::spawn_blocking(move || security::sha256_file_hex(&hash_path))
        .await
        .map_err(|e| e.to_string())??;
    if actual_hash != expected_hash {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(
            "Update integrity check failed (SHA-256 mismatch) — installer deleted and aborted."
                .to_string(),
        );
    }

    std::fs::rename(&tmp_path, &installer_path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp_path);
        format!("Failed finalizing verified installer: {}", e)
    })?;

    let _ = app.emit(
        "rom://update-progress",
        UpdateProgressEvent {
            percent: 98,
            status: "Launching verified installer...".to_string(),
        },
    );

    #[cfg(target_os = "windows")]
    {
        // Release any running built-in llama-server, warm Piper, and warm Whisper daemons before exiting
        crate::engine::stop_llama_server();
        crate::voice::shutdown_warm_piper();
        crate::audio::shutdown_warm_whisper();

        Command::new(&installer_path)
            .spawn()
            .map_err(|e| format!("Failed to launch update installer: {}", e))?;

        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        app.exit(0);
    }

    Ok(())
}

/// Checks GitHub Releases automatically on startup (after 10s) and every 60 minutes,
/// respecting runtime changes to `settings.auto_check_updates`.
pub fn spawn_background_update_checker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        loop {
            let (enabled, token) = app
                .state::<AppState>()
                .settings
                .lock()
                .map(|s| (s.auto_check_updates, s.github_update_token.clone()))
                .unwrap_or((false, String::new()));
            if enabled {
                if let Ok(info) = check_for_updates(&token).await {
                    if info.update_available {
                        let _ = app.emit("rom://update-available", info);
                    }
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prerelease_semver_comparison_is_ordered_correctly() {
        assert!(is_newer_version("1.0.1-beta.1", "1.0.1"));
        assert!(!is_newer_version("1.0.1", "1.0.1-beta.1"));
        assert!(is_newer_version("1.0.1", "1.0.2"));
        assert!(!is_newer_version("1.0.2", "1.0.2"));
        assert!(is_newer_version("1.0.1-alpha.1", "1.0.1-beta.1"));
    }
}
