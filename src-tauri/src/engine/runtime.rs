//! Lifecycle of the private, single-user llama.cpp server.
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::sync::MutexGuard;

use super::{
    ensure_llama_engine_installed, ensure_model_downloaded, find_llama_server_exe,
    find_model_files, is_downloading, LLAMA_PORT,
};
use crate::ollama::shared_lan_client;
use crate::state::{AppState, RomSettings};

struct RunningServer {
    child: Child,
    model_id: String,
    context: u32,
    ready: bool,
    vision: bool,
    last_used: Instant,
}

static SERVER: Mutex<Option<RunningServer>> = Mutex::new(None);

fn server() -> std::sync::MutexGuard<'static, Option<RunningServer>> {
    SERVER.lock().unwrap_or_else(|e| e.into_inner())
}

fn generation_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

// Hold the permit through generation. A second request cannot reload weights or
// change the context size underneath a stream, even during a cold start.
pub(super) struct Session {
    _permit: MutexGuard<'static, ()>,
    pub(super) vision: bool,
}

impl Drop for Session {
    fn drop(&mut self) {
        if let Some(child) = server().as_mut() {
            child.last_used = Instant::now();
        }
    }
}

impl RunningServer {
    fn is_ready(&mut self, model_id: &str) -> bool {
        self.ready && self.model_id == model_id && matches!(self.child.try_wait(), Ok(None))
    }
}

pub fn is_server_running_for(model_id: &str) -> bool {
    server().as_mut().is_some_and(|s| s.is_ready(model_id))
}

pub fn stop_llama_server() {
    let mut slot = server();
    if let Some(mut old) = slot.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }
}

pub(super) fn stop_if_idle(threshold: Duration) {
    let Ok(_idle) = generation_lock().try_lock() else {
        return;
    };
    let expired = server()
        .as_ref()
        .is_some_and(|s| s.last_used.elapsed() >= threshold);
    if expired {
        stop_llama_server();
    }
}

fn reuse(model_id: &str, context: u32) -> Option<bool> {
    let mut slot = server();
    let running = slot.as_mut()?;
    (running.context == context && running.is_ready(model_id)).then_some(running.vision)
}

// Queueing is cancellable. Once startup owns the shared download and child,
// let it finish even if the caller cancels before requesting generation.
pub(super) async fn acquire(app: &AppHandle, model: &str, num_ctx: u32) -> Result<Session, String> {
    let permit = generation_lock().lock().await;
    let context = num_ctx.clamp(2048, 8192);
    if let Some(vision) = reuse(model, context) {
        return Ok(Session {
            _permit: permit,
            vision,
        });
    }
    let app = app.clone();
    let model = model.to_owned();
    tokio::spawn(async move {
        let (main, projector) = ensure_model_downloaded(&app, &model).await?;
        let exe = ensure_llama_engine_installed(&app, &model).await?;
        let vision = projector.is_some();
        launch(exe, model, context, main, projector).await?;
        Ok(Session {
            _permit: permit,
            vision,
        })
    })
    .await
    .map_err(|e| format!("Built-in AI startup failed: {e}"))?
}

fn warm_enabled(settings: &RomSettings) -> bool {
    settings.cloud_provider == "local"
        && settings.ai_backend == "builtin_llama"
        && settings.ollama_keep_alive.trim() != "0"
}

fn enough_memory(free_gb: f64, min_free_gb: f64, files: u64) -> bool {
    // Leave room for the context cache, the speech model, and the user's RAM guardrail.
    let weights = files as f64 / (1024.0 * 1024.0 * 1024.0);
    free_gb >= weights + 0.75 + min_free_gb.max(1.0)
}

/// Opportunistically overlap an installed local model's cold start with speech.
/// Never queues behind a request, initiates a download or evicts an active model.
pub async fn prewarm_local_voice(app: AppHandle) -> Result<bool, String> {
    let Ok(permit) = generation_lock().try_lock() else {
        return Ok(false);
    };
    let (model, context, min_free) = {
        let state = app.state::<AppState>();
        let settings = state.settings.lock().map_err(|_| "Settings unavailable.")?;
        if !warm_enabled(&settings) || is_downloading() {
            return Ok(false);
        }
        (
            settings.ollama_model.clone(),
            settings.ollama_num_ctx.clamp(2048, 8192),
            settings.ram_guardrail_min_free_gb,
        )
    };
    if reuse(&model, context).is_some() {
        return Ok(true);
    }
    let Some(exe) = find_llama_server_exe() else {
        return Ok(false);
    };
    let (Some(main), projector) = find_model_files(&model) else {
        return Ok(false);
    };
    let mut files = main.metadata().map_err(|e| e.to_string())?.len();
    if let Some(path) = &projector {
        files = files.saturating_add(path.metadata().map_err(|e| e.to_string())?.len());
    }
    let hardware = crate::win32::get_hardware_profile(min_free);
    if !enough_memory(hardware.available_ram_gb, min_free, files) {
        return Ok(false);
    }
    tokio::spawn(async move {
        let _permit = permit;
        launch(exe, model, context, main, projector)
            .await
            .map(|()| true)
    })
    .await
    .map_err(|e| e.to_string())?
}

async fn launch(
    exe: PathBuf,
    model_id: String,
    context: u32,
    model: PathBuf,
    projector: Option<PathBuf>,
) -> Result<(), String> {
    let client = shared_lan_client()?;
    stop_llama_server();
    // Never mistake a pre-existing listener on our private port for this child.
    let port = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, LLAMA_PORT))
        .map_err(|_| "The local AI port is already in use. Close the other instance and retry.")?;
    let threads = std::thread::available_parallelism()
        .map(|n| (n.get() / 2).clamp(2, 8))
        .unwrap_or(4);
    let mut command = Command::new(exe);
    command
        .args([
            "--host",
            "127.0.0.1",
            "--port",
            &LLAMA_PORT.to_string(),
            "--parallel",
            "1",
            "-c",
            &context.to_string(),
            "-t",
            &threads.to_string(),
            "--cache-type-k",
            "q8_0",
            "--cache-type-v",
            "q8_0",
            "--jinja",
            "-m",
        ])
        .arg(model);
    if let Some(path) = &projector {
        command.arg("--mmproj").arg(path);
    }
    if model_id.to_ascii_lowercase().starts_with("qwen3") {
        command.args(["--reasoning-budget", "0"]);
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    drop(port);
    let child = command
        .spawn()
        .map_err(|e| format!("Failed to launch built-in llama-server.exe: {e}"))?;
    crate::win32::assign_child_to_job_object(&child);
    *server() = Some(RunningServer {
        child,
        model_id,
        context,
        ready: false,
        vision: projector.is_some(),
        last_used: Instant::now(),
    });

    let url = format!("http://127.0.0.1:{LLAMA_PORT}/health");
    let result = wait_for_health(Duration::from_secs(45), || async {
        ensure_alive(false)?;
        let healthy = client
            .get(&url)
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success());
        if healthy {
            ensure_alive(true)?;
        }
        Ok(healthy)
    })
    .await;
    if result.is_err() {
        stop_llama_server();
    }
    result
}

fn ensure_alive(ready: bool) -> Result<(), String> {
    let mut slot = server();
    let child = slot.as_mut().ok_or("Local AI startup was cancelled.")?;
    match child.child.try_wait() {
        Ok(None) => {
            if ready {
                child.ready = true;
                child.last_used = Instant::now();
            }
            Ok(())
        }
        Ok(Some(code)) => Err(format!("Built-in AI server exited unexpectedly ({code}).")),
        Err(e) => Err(format!("Could not check the built-in AI process: {e}")),
    }
}

async fn wait_for_health<F, Fut>(limit: Duration, mut probe: F) -> Result<(), String>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<bool, String>>,
{
    tokio::time::timeout(limit, async {
        let mut interval = Duration::from_millis(60);
        while !probe().await? {
            tokio::time::sleep(interval).await;
            interval = (interval * 2).min(Duration::from_millis(250));
        }
        Ok(())
    })
    .await
    .map_err(|_| {
        "The local model took too long to load. Try a smaller model or close a few tabs."
    })?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warmup_respects_provider_keep_alive_and_ram_reserve() {
        let mut settings = RomSettings::default();
        assert!(warm_enabled(&settings));
        for provider in ["gemini", "lan_server", "unknown"] {
            settings.cloud_provider = provider.into();
            assert!(!warm_enabled(&settings));
        }
        settings.cloud_provider = "local".into();
        settings.ai_backend = "external_ollama".into();
        assert!(!warm_enabled(&settings));
        settings.ai_backend = "builtin_llama".into();
        settings.ollama_keep_alive = "0".into();
        assert!(!warm_enabled(&settings));
        let weights = 3 * 1024_u64.pow(3);
        assert!(enough_memory(6.0, 1.0, weights));
        assert!(!enough_memory(6.0, 3.0, weights));
        assert!(!enough_memory(3.5, 0.0, weights));
    }

    #[tokio::test]
    async fn health_probe_checks_immediately_and_reports_child_exit() {
        let limit = Duration::from_millis(20);
        assert!(wait_for_health(limit, || async { Ok(true) }).await.is_ok());
        assert_eq!(
            wait_for_health(limit, || async { Err("child exited".into()) })
                .await
                .unwrap_err(),
            "child exited"
        );
    }

    #[tokio::test]
    async fn stalled_health_probe_has_one_overall_deadline() {
        let result = wait_for_health(Duration::from_millis(15), std::future::pending).await;
        assert!(result.unwrap_err().contains("too long"));
    }
}
