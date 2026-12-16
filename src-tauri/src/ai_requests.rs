//! In-flight generation belongs to a single webview and request, never a whole provider.
use std::collections::{hash_map::Entry, HashMap};
use std::future::Future;
use std::sync::{Mutex, OnceLock};
use tokio::sync::oneshot;

pub(crate) mod stream;

// A provider may put Qwen tool syntax in assistant content when a template
// or parser fails. Never turn that text into an authorization or spoken reply.
pub(crate) fn contains_tool_markup(text: &str) -> bool {
    static TAGS: OnceLock<regex::Regex> = OnceLock::new();
    TAGS.get_or_init(|| {
        regex::Regex::new(concat!(
            r"(?im)(?:<\s*/?\s*\|?\s*(?:tool_calls?(?:_start|_end)?|function_call|function|parameter)\s*[>|=]",
            r"|^\s*(?:parameter|function)\s*=\s*[a-z_][a-z0-9_]*\s*>",
            r#"|^\s*\{\s*"(?:tool_calls|function_call)"\s*:)"#
        )).expect("valid tool markers")
    }).is_match(text)
}

pub(crate) fn local_token_limit(request_id: &str) -> Option<u32> {
    if request_id.starts_with("locate-") {
        Some(192)
    } else if request_id.starts_with("orb-") || request_id.starts_with("agent-summary-") {
        Some(420)
    } else if request_id.starts_with("agent-") {
        Some(1024)
    } else {
        None
    }
}

type Key = (String, String);
type Registry = HashMap<Key, Option<oneshot::Sender<()>>>;

fn requests() -> std::sync::MutexGuard<'static, Registry> {
    static IN_FLIGHT: OnceLock<Mutex<Registry>> = OnceLock::new();
    IN_FLIGHT
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|err| err.into_inner())
}

pub fn cancel(window: &str, request_id: String) -> bool {
    let sender = requests()
        .get_mut(&(window.to_owned(), request_id))
        .and_then(Option::take);
    sender.is_some_and(|tx| tx.send(()).is_ok())
}

pub struct Request {
    key: Key,
    stop: oneshot::Receiver<()>,
}

impl Request {
    pub fn start(window: &str, id: &str) -> Result<Self, String> {
        let key = (window.to_owned(), id.to_owned());
        let (tx, stop) = oneshot::channel();
        match requests().entry(key.clone()) {
            Entry::Occupied(_) => return Err("AI request ID already in use.".into()),
            Entry::Vacant(entry) => entry.insert(Some(tx)),
        };
        Ok(Self { key, stop })
    }

    // Dropping the losing future closes its HTTP stream and releases the local
    // generation guard. Only completed requests may restore the mascot state.
    pub async fn run<T>(mut self, work: impl Future<Output = T>) -> Result<T, String> {
        tokio::select! {
            biased;
            _ = &mut self.stop => Err("Cancelled.".into()),
            result = work => {
                // Cancellation may have won while the last poll was running.
                let completed = requests().get_mut(&self.key).and_then(Option::take).is_some();
                if completed { Ok(result) } else { Err("Cancelled.".into()) }
            }
        }
    }
}

impl Drop for Request {
    fn drop(&mut self) {
        requests().remove(&self.key);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancellation_drops_the_pending_stream_only_in_the_invoking_window() {
        let hud = Request::start("hud", "turn").unwrap();
        let mascot = Request::start("mascot", "turn").unwrap();
        let (started, ready) = oneshot::channel();
        let (writer, reader) = oneshot::channel::<String>();
        let task = tokio::spawn(hud.run(async move {
            started.send(()).unwrap();
            reader.await
        }));
        ready.await.unwrap();
        assert!(!cancel("hud", "other".into()));
        assert!(cancel("hud", "turn".into()));
        assert!(task.await.unwrap().is_err());
        assert!(writer.is_closed());
        assert_eq!(mascot.run(async { "Done." }).await.unwrap(), "Done.");
        assert!(!cancel("mascot", "turn".into()));
        assert!(Request::start("hud", "turn").is_ok());
    }

    #[tokio::test]
    async fn cancellation_wins_even_in_the_last_poll() {
        let request = Request::start("hud", "last").unwrap();
        let outcome = request
            .run(async {
                assert!(cancel("hud", "last".into()));
                "late reply"
            })
            .await;
        assert!(outcome.is_err());
        assert!(!cancel("hud", "last".into()));
    }

    #[tokio::test]
    async fn duplicate_id_cannot_replace_the_owner_and_drop_releases_it() {
        let request = Request::start("hud", "reused").unwrap();
        assert!(Request::start("hud", "reused").is_err());
        assert!(cancel("hud", "reused".into()));
        assert!(request
            .run(async { panic!("cancelled work started") })
            .await
            .is_err());
        drop(Request::start("hud", "reused").unwrap());
        assert!(Request::start("hud", "reused").is_ok());
    }
}
