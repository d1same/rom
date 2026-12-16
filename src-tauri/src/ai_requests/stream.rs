//! Shared framing for the providers. Only a completed response may become a desktop action.
mod openai;

use futures_util::{Stream, StreamExt};
use serde_json::Value;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::time::Instant as Deadline;

use crate::ai_requests::contains_tool_markup;
use crate::diag;
use crate::jarvis_tools::{JarvisToolCall, JarvisTurnResponse};
use crate::ollama::{AiChunkEvent, AiErrorEvent};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Format {
    Ollama,
    OpenAi,
    Gemini,
}

#[derive(Debug)]
pub(crate) enum Failure {
    RetryWithoutTools,
    Failed(String),
}

impl From<Failure> for String {
    fn from(error: Failure) -> String {
        match error {
            Failure::Failed(reason) => reason,
            Failure::RetryWithoutTools => {
                "The model could not interpret the requested tools.".into()
            }
        }
    }
}

fn invalid() -> Failure {
    Failure::Failed("The AI returned an invalid streaming response.".into())
}

fn tool_call(call: &Value, key: &str) -> Result<JarvisToolCall, Failure> {
    let name = call["name"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(invalid)?;
    let arguments = match call.get(key) {
        Some(value) if value.is_object() => value.clone(),
        None => serde_json::json!({}),
        _ => return Err(invalid()),
    };
    Ok(JarvisToolCall {
        name: name.into(),
        arguments,
    })
}

struct Reply {
    format: Format,
    tools: bool,
    openai: openai::Calls,
    output: JarvisTurnResponse,
}

impl Reply {
    fn empty(&self) -> bool {
        self.output.text.is_empty() && self.output.tool_calls.is_empty()
    }

    fn process(&mut self, bytes: &[u8]) -> Result<bool, Failure> {
        let line = std::str::from_utf8(bytes).map_err(|_| invalid())?.trim();
        let data = if self.format == Format::Ollama {
            line
        } else if let Some(payload) = line.strip_prefix("data:") {
            payload.trim()
        } else if line.is_empty()
            || line.starts_with([':', '\u{feff}'])
            || ["event:", "id:", "retry:"]
                .iter()
                .any(|key| line.starts_with(key))
        {
            return Ok(false);
        } else {
            return Err(invalid());
        };
        if data.is_empty() {
            return Ok(false);
        }
        if self.format == Format::OpenAi && data == "[DONE]" {
            self.output.tool_calls = self.openai.complete()?;
            return Ok(true);
        }
        let value: Value = if self.format == Format::OpenAi && self.tools {
            openai::parse_json(data)?
        } else {
            serde_json::from_str(data).map_err(|_| invalid())?
        };
        if !value["error"].is_null() {
            let message = value["error"]
                .as_str()
                .or_else(|| value["error"]["message"].as_str())
                .unwrap_or("The AI provider returned a streaming error.");
            check_text(message, 0, true)?;
            let lower = message.to_ascii_lowercase();
            if self.format == Format::Ollama
                && self.tools
                && self.empty()
                && (lower.contains("tool")
                    || lower.contains("expected '{'")
                    || lower.contains("parse"))
            {
                return Err(Failure::RetryWithoutTools);
            }
            return Err(Failure::Failed(message.chars().take(240).collect()));
        }
        let reply = &mut self.output;
        let finish = match self.format {
            Format::Ollama => {
                let message = &value["message"];
                if let Some(calls) = message.get("tool_calls").filter(|c| !c.is_null()) {
                    for call in calls.as_array().ok_or_else(invalid)? {
                        reply
                            .tool_calls
                            .push(tool_call(&call["function"], "arguments")?);
                    }
                }
                if let Some(text) = message["content"].as_str() {
                    reply.text.push_str(text);
                }
                if value["done"].as_bool() == Some(true) {
                    Some(value["done_reason"].as_str().unwrap_or("stop"))
                } else {
                    None
                }
            }
            Format::OpenAi => self.openai.process(&value, self.tools, &mut reply.text)?,
            Format::Gemini => {
                if !value["promptFeedback"]["blockReason"].is_null() {
                    return Err(Failure::Failed("Gemini declined this request.".into()));
                }
                let candidate = &value["candidates"][0];
                if let Some(parts) = candidate["content"]["parts"].as_array() {
                    for part in parts {
                        if part["thought"].as_bool() == Some(true) {
                            continue;
                        }
                        if let Some(call) = part.get("functionCall") {
                            reply.tool_calls.push(tool_call(call, "args")?);
                        }
                        if let Some(text) = part["text"].as_str() {
                            reply.text.push_str(text);
                        }
                    }
                }
                candidate["finishReason"].as_str()
            }
        };
        if !self.tools && !reply.tool_calls.is_empty() {
            return Err(invalid());
        }
        match finish {
            None => Ok(false),
            Some("stop" | "STOP") => Ok(true),
            Some("length" | "MAX_TOKENS") => Err(Failure::Failed(
                "The AI reached its output limit. Try a shorter request.".into(),
            )),
            Some(_) => Err(Failure::Failed(
                "The AI stopped without finishing its response.".into(),
            )),
        }
    }
}

// Overlap the previous chunk for fragmented delimiters. Scan the full reply
// once at completion, including replies buffered while a tool may still arrive.
fn check_text(text: &str, previous: usize, done: bool) -> Result<(), Failure> {
    let mut start = if done { 0 } else { previous.saturating_sub(96) };
    while !text.is_char_boundary(start) {
        start -= 1;
    }
    // Preserve line-start semantics if the overlap begins in the middle of prose.
    let continued;
    let tail = if start == 0 || text[..start].ends_with('\n') {
        &text[start..]
    } else {
        continued = format!("x{}", &text[start..]);
        &continued
    };
    if contains_tool_markup(tail) {
        return Err(Failure::Failed(
            "The model returned tool markup instead of a reply.".into(),
        ));
    }
    Ok(())
}

// Bound both a missing newline and a provider that sends content indefinitely.
const MAX_LINE: usize = 2 * 1024 * 1024;
const MAX_WIRE: usize = 32 * 1024 * 1024;

pub(crate) async fn read<S, B, E>(
    stream: S,
    format: Format,
    tools: bool,
    mut deadline: Deadline,
    idle: Duration,
    mut on_progress: impl FnMut(&str),
) -> Result<JarvisTurnResponse, Failure>
where
    S: Stream<Item = Result<B, E>> + Unpin,
    B: AsRef<[u8]>,
    E: std::fmt::Display,
{
    let mut reply = Reply {
        format,
        tools,
        openai: openai::Calls::default(),
        output: JarvisTurnResponse {
            text: String::new(),
            tool_calls: vec![],
        },
    };
    // A provider can send a spoken preamble before its first tool delta.
    let buffer_text = format == Format::OpenAi && tools;
    let mut line = Vec::new();
    let mut wire_total = 0usize;
    let mut stream = stream;
    loop {
        let timeout = || Failure::Failed("The AI timed out waiting for a response token.".into());
        if Deadline::now() >= deadline {
            return Err(timeout());
        }
        let item = tokio::time::timeout_at(deadline, stream.next())
            .await
            .map_err(|_| timeout())?
            .transpose()
            .map_err(|e| Failure::Failed(format!("AI stream interrupted ({e})")))?;
        // Flush a final unterminated record on EOF. It must still contain a completion marker.
        let bytes = item.as_ref().map_or(&b"\n"[..], |b| b.as_ref());
        wire_total = wire_total.saturating_add(bytes.len());
        if wire_total > MAX_WIRE {
            return Err(invalid());
        }
        for part in bytes.split_inclusive(|&b| b == b'\n') {
            if line.len() + part.len() > MAX_LINE {
                return Err(invalid());
            }
            line.extend_from_slice(part);
            if !part.ends_with(b"\n") {
                continue;
            }
            let text_len = reply.output.text.len();
            let tool_count = reply.output.tool_calls.len();
            let call_bytes = reply.openai.bytes;
            let done = reply.process(&line)?;
            line.clear();
            let text_changed = text_len != reply.output.text.len();
            if done || text_changed {
                check_text(&reply.output.text, text_len, done)?;
            }
            if text_changed
                || tool_count != reply.output.tool_calls.len()
                || call_bytes != reply.openai.bytes
            {
                deadline = Deadline::now() + idle;
                if !buffer_text {
                    on_progress(if reply.output.tool_calls.is_empty() {
                        &reply.output.text[text_len..]
                    } else {
                        ""
                    });
                }
            }
            if done {
                if reply.output.tool_calls.is_empty() && reply.output.text.trim().is_empty() {
                    return Err(Failure::Failed("The AI returned no answer.".into()));
                }
                if buffer_text {
                    if reply.output.tool_calls.is_empty() {
                        on_progress(&reply.output.text);
                    } else {
                        reply.output.text.clear();
                    }
                }
                return Ok(reply.output);
            }
        }
        if item.is_none() {
            return Err(Failure::Failed(
                "The AI disconnected before finishing the response.".into(),
            ));
        }
    }
}

pub(crate) async fn receive(
    app: &AppHandle,
    response: reqwest::Response,
    format: Format,
    tools: bool,
    request_id: &str,
    started: Instant,
    first_deadline: Deadline,
) -> Result<JarvisTurnResponse, Failure> {
    let mut first_ms = None;
    let mut spoken = false;
    let emit = |delta: &str, done| {
        let _ = app.emit(
            "rom://ai-chunk",
            AiChunkEvent {
                request_id: request_id.into(),
                delta: delta.into(),
                done,
            },
        );
    };
    let output = read(
        response.bytes_stream(),
        format,
        tools,
        first_deadline,
        Duration::from_secs(18),
        |text| {
            first_ms.get_or_insert_with(|| started.elapsed().as_millis());
            if !text.is_empty() {
                spoken = true;
                emit(text, false);
            }
        },
    )
    .await
    .inspect_err(|failure| {
        if let Failure::Failed(message) = failure {
            let _ = app.emit(
                "rom://ai-error",
                AiErrorEvent {
                    request_id: request_id.into(),
                    message: message.clone(),
                },
            );
        }
    })?;
    if spoken {
        emit("", true);
    }
    diag::log_line("AI", &format!(
        "stream done req={request_id} format={format:?} first={}ms total={}ms bytes={} tools={}",
        first_ms.unwrap_or_default(), started.elapsed().as_millis(), output.text.len(), output.tool_calls.len(),
    ));
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;

    async fn split_reply(
        wire: &str,
        format: Format,
        tools: bool,
    ) -> Result<JarvisTurnResponse, Failure> {
        read(
            stream::iter(wire.as_bytes().chunks(2).map(Ok::<_, &str>)),
            format,
            tools,
            Deadline::now() + Duration::from_secs(1),
            Duration::from_secs(1),
            |_| {},
        )
        .await
    }

    #[tokio::test]
    async fn tool_markup_in_content_is_rejected_before_sending_the_offending_delta() {
        for (format, tools) in [
            (Format::OpenAi, true),
            (Format::OpenAi, false),
            (Format::Ollama, true),
            (Format::Gemini, true),
        ] {
            let mut wire = String::new();
            for part in ["<tool_ca", "ll>inspect_screen"] {
                let frame = match format {
                    Format::OpenAi => serde_json::json!({"choices":[{"delta":{"content":part}}]}),
                    Format::Ollama => serde_json::json!({"message":{"content":part}}),
                    Format::Gemini => {
                        serde_json::json!({"candidates":[{"content":{"parts":[{"text":part}]}}]})
                    }
                };
                if format != Format::Ollama {
                    wire.push_str("data: ");
                }
                wire.push_str(&format!("{frame}\n"));
            }
            let mut emitted = String::new();
            let result = read(
                stream::iter(wire.as_bytes().chunks(2).map(Ok::<_, &str>)),
                format,
                tools,
                Deadline::now() + Duration::from_secs(1),
                Duration::from_secs(1),
                |part| emitted.push_str(part),
            )
            .await;
            assert_eq!(
                String::from(result.unwrap_err()),
                "The model returned tool markup instead of a reply."
            );
            assert!(!emitted.contains("inspect_screen"));
            if format == Format::OpenAi && tools {
                assert!(emitted.is_empty());
            }
        }
    }

    #[tokio::test]
    async fn ollama_preserves_utf8_and_the_last_unterminated_record() {
        let wire = concat!(
            "{\"message\":{\"content\":\"Hello\"},\"done\":false}\r\n",
            "{\"message\":{\"content\":\" café\"},\"done\":true,\"done_reason\":\"stop\"}",
        );
        let reply = split_reply(wire, Format::Ollama, false).await.unwrap();
        assert_eq!(reply.text, "Hello café");
        assert!(reply.tool_calls.is_empty());
    }

    #[tokio::test]
    async fn terminal_marker_finishes_promptly_even_if_the_connection_stays_open() {
        for (format, wire) in [
            (Format::Ollama, "{\"message\":{\"content\":\"ok\"},\"done\":true}\n"),
            (Format::OpenAi, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\ndata: [DONE]\n"),
            (Format::Gemini, "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"ok\"}]},\"finishReason\":\"STOP\"}]}\n"),
        ] {
            let input = stream::iter([Ok::<_, &str>(wire)]).chain(stream::pending());
            let reply = read(
                input,format,false,Deadline::now() + Duration::from_millis(100),Duration::from_millis(100), |_| {},
            ).await.unwrap();
            assert_eq!(reply.text, "ok");
        }
    }

    #[tokio::test]
    async fn partial_error_blocked_and_over_limit_responses_never_return_a_plan() {
        let plan = "{\"message\":{\"content\":\"[RUN_TASK: example]\"}}";
        for end in [
            "",
            "invalid\n{\"done\":true}",
            "{\"done\":true,\"done_reason\":\"length\"}",
            "{\"error\":\"provider busy\"}",
            "{\"done\":false}",
        ] {
            let wire = format!("{plan}\n{end}");
            assert!(split_reply(&wire, Format::Ollama, true).await.is_err());
        }
        for reason in ["MAX_TOKENS", "SAFETY", "MALFORMED_FUNCTION_CALL"] {
            let wire = format!(
                "data: {}",
                serde_json::json!({"candidates":[{
                    "content":{"parts":[{"functionCall":{"name":"calculate","args":{"query":"1+1"}}}]},
                    "finishReason":reason
                }]})
            );
            assert!(split_reply(&wire, Format::Gemini, true).await.is_err());
        }
        for wire in [
            "data: [DONE]\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\ndata: broken\ndata: [DONE]\n",
            "data: {\"error\":{\"message\":\"busy\"}}\ndata: [DONE]\n",
        ] {
            assert!(split_reply(wire, Format::OpenAi, false).await.is_err());
        }
    }

    #[tokio::test]
    async fn tools_must_be_requested_and_hidden_gemini_parts_never_become_calls() {
        let wire = format!(
            "data: {}",
            serde_json::json!({"candidates":[{
                "content":{"parts":[
                    {"thought":true,"functionCall":{"name":"hidden"},"text":"internal"},
                    {"functionCall":{"name":"calculate","args":{"query":"2+2"}}},
                    {"text":"Visible"}
                ]},
                "finishReason":"STOP"
            }]})
        );
        assert!(split_reply(&wire, Format::Gemini, false).await.is_err());
        let reply = split_reply(&wire, Format::Gemini, true).await.unwrap();
        assert_eq!(reply.text, "Visible");
        assert_eq!(reply.tool_calls.len(), 1);
        assert_eq!(reply.tool_calls[0].name, "calculate");
        assert_eq!(reply.tool_calls[0].arguments["query"], "2+2");
        let interrupted = wire.replace(",\"finishReason\":\"STOP\"", "");
        assert!(split_reply(&interrupted, Format::Gemini, true)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn ollama_tool_retry_is_only_permitted_before_any_reply_or_call() {
        let error = "{\"error\":\"expected '{' in tool call\"}";
        let call =
            "{\"message\":{\"tool_calls\":[{\"function\":{\"name\":\"time\",\"arguments\":{}}}]}}";
        assert!(matches!(
            split_reply(error, Format::Ollama, true).await,
            Err(Failure::RetryWithoutTools)
        ));
        assert!(matches!(
            split_reply(error, Format::Ollama, false).await,
            Err(Failure::Failed(_))
        ));
        for prefix in [call, "{\"message\":{\"content\":\"Here\"}}"] {
            let wire = format!("{prefix}\n{error}");
            assert!(matches!(
                split_reply(&wire, Format::Ollama, true).await,
                Err(Failure::Failed(_))
            ));
        }
        let done = format!("{call}\n{{\"done\":true}}");
        let reply = split_reply(&done, Format::Ollama, true).await.unwrap();
        assert_eq!(reply.tool_calls[0].name, "time");
        assert!(split_reply(&done, Format::Ollama, false).await.is_err());
    }

    #[tokio::test]
    async fn keepalives_do_not_extend_the_first_token_deadline() {
        let result = read(
            stream::repeat(Ok::<_, &str>(": ping\n\n")),
            Format::OpenAi,
            false,
            Deadline::now() + Duration::from_millis(10),
            Duration::from_secs(1),
            |_| {},
        )
        .await;
        assert!(String::from(result.unwrap_err()).contains("timed out"));
    }
}
