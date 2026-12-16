//! OpenAI-compatible LAN completions, including oMLX. Only the voice router
//! requests tools. Planner and ordinary text requests retain their own formats.
use super::with_optional_bearer;
use crate::ai_requests::{
    contains_tool_markup,
    stream::{self, Format},
};
use crate::jarvis_tools::{ollama_jarvis_tools, JarvisToolCall, JarvisTurnResponse};
use reqwest::{Client, Response, StatusCode};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::AppHandle;

const UNVERIFIED: &str =
    "I couldn’t verify that action. Nothing was run. Please ask for one step at a time.";
const TOOL_PROMPT: &str = "For an action, use exactly one of the available functions through the native tool interface. Never print tool calls, function names, parameter tags or arguments as your answer. For an ordinary answer use plain spoken text. Never claim an action succeeded before execution.";
const TEXT_PROMPT: &str = "No functions are available for this reply. Answer questions in plain text. For actions, briefly say that the model cannot call tools. Never emit tool markup, task directives, or claim to have performed an action.";

pub(super) fn unsupported_chat_route(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED
    )
}

pub(crate) fn lan_tools(actions: bool, memory: bool, web: bool) -> Value {
    let mut tools = ollama_jarvis_tools(actions);
    if let Some(list) = tools.as_array_mut() {
        list.retain(|tool| match tool["function"]["name"].as_str() {
            Some("remember_fact") => memory,
            Some("web_lookup") => web,
            _ => true,
        });
    }
    tools
}

// Check the actual subset sent for this turn, including required fields and
// enumerations. A missing field must never become a default action in the UI.
fn permitted(call: &JarvisToolCall, tools: &Value) -> bool {
    let Some(args) = call.arguments.as_object() else {
        return false;
    };
    let Some(definition) = tools.as_array().and_then(|entries| {
        entries
            .iter()
            .find(|entry| entry["function"]["name"].as_str() == Some(call.name.as_str()))
    }) else {
        return false;
    };
    let schema = &definition["function"]["parameters"];
    let Some(fields) = schema["properties"].as_object() else {
        return false;
    };
    let has = |key: &str| {
        args.get(key)
            .is_some_and(|value| value.as_str().map_or(true, |s| !s.trim().is_empty()))
    };
    if schema["required"]
        .as_array()
        .is_some_and(|keys| keys.iter().any(|key| !key.as_str().is_some_and(has)))
    {
        return false;
    }
    if !args.iter().all(|(field, value)| {
        let Some(spec) = fields.get(field) else {
            return false;
        };
        let valid = match spec["type"].as_str() {
            Some("string") => value.as_str().is_some_and(|s| !contains_tool_markup(s)),
            Some("number") => value.as_f64().is_some_and(f64::is_finite),
            _ => false,
        };
        valid
            && spec["enum"]
                .as_array()
                .map_or(true, |allowed| allowed.contains(value))
    }) {
        return false;
    }
    match call.name.as_str() {
        "check_outlook" if args["mode"] == "search_emails" => has("query"),
        "check_outlook" if args["mode"] == "create_draft" => has("body"),
        "network_check" => args["kind"] == "ip" || has("target"),
        "schedule_reminder" => args["minutes_from_now"].as_f64().is_some_and(|n| n > 0.0),
        _ => true,
    }
}

fn checked_reply(
    mut reply: JarvisTurnResponse,
    tools: Option<&Value>,
) -> Result<JarvisTurnResponse, String> {
    match reply.tool_calls.as_slice() {
        [] if !contains_tool_markup(&reply.text) => Ok(reply),
        [call] if tools.is_some_and(|list| permitted(call, list)) => {
            reply.text.clear();
            Ok(reply)
        }
        _ => Err(UNVERIFIED.into()),
    }
}

fn set_mode(body: &mut Value, tools: Option<&Value>) {
    if let Some(functions) = tools {
        body["tools"] = functions.clone();
        body["tool_choice"] = json!("auto");
    } else if let Some(fields) = body.as_object_mut() {
        fields.remove("tools");
        fields.remove("tool_choice");
    }
    if let Some(Value::String(system)) = body["messages"][0].get_mut("content") {
        if tools.is_some() {
            system.push_str("\n\n");
            system.push_str(TOOL_PROMPT);
        } else {
            // Remove contradictory instructions to call functions on text-only retries.
            *system = TEXT_PROMPT.into();
        }
    }
}

fn rejects_tools(status: StatusCode, message: &str) -> bool {
    if !matches!(status.as_u16(), 400 | 422 | 501) {
        return false;
    }
    let lower = message.to_ascii_lowercase();
    (lower.contains("tool") || lower.contains("function calling"))
        && [
            "not support",
            "unsupported",
            "not implemented",
            "not available",
            "not allowed",
            "extra inputs are not permitted",
            "unknown field",
            "unrecognized",
        ]
        .iter()
        .any(|phrase| lower.contains(phrase))
}

async fn send(
    client: &Client,
    base: &str,
    api_key: &str,
    mut body: Value,
    tools: Option<&Value>,
) -> Result<(Response, bool), String> {
    let url = format!("{base}/v1/chat/completions");
    let mut using_tools = tools.is_some();
    if using_tools {
        set_mode(&mut body, tools);
    }
    loop {
        let request = with_optional_bearer(client.post(&url).json(&body), api_key);
        let resp = tokio::time::timeout(Duration::from_secs(45), request.send())
            .await
            .map_err(|_| "The GPU server timed out before responding.".to_string())?
            .map_err(|_| "Could not reach the GPU server.".to_string())?;
        let status = resp.status();
        if status.is_success() {
            return Ok((resp, using_tools));
        }

        // Only retry an explicit rejection *before* generation. Never replay a
        // streamed response, an interrupted tool call or a failed authorization.
        let message = resp.text().await.unwrap_or_default();
        if using_tools && rejects_tools(status, &message) {
            using_tools = false;
            set_mode(&mut body, None);
            crate::diag::log_line("LAN_AI", "Server declined tools, retrying as text.");
            continue;
        }
        return Err(match status.as_u16() {
            401 | 403 => "The GPU server denied access. Check the API token in Brain & Safety.".into(),
            404 => "The GPU server couldn’t find the model or endpoint. Refresh Models in Brain & Safety.".into(),
            _ if contains_tool_markup(&message) => UNVERIFIED.into(),
            _ => format!("GPU server HTTP {}: {}", status.as_u16(), message.chars().take(180).collect::<String>()),
        });
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn complete(
    app: &AppHandle,
    client: &Client,
    base: &str,
    model: &str,
    api_key: &str,
    messages: Vec<Value>,
    max_tokens: u32,
    tools: Option<&Value>,
    request_id: &str,
    started: Instant,
) -> Result<JarvisTurnResponse, String> {
    let body = json!({
        "model": model, "stream": true, "temperature": 0.4,
        "max_tokens": max_tokens, "messages": messages,
    });
    let (resp, enabled) = send(client, base, api_key, body, tools).await?;
    let reply = stream::receive(
        app,
        resp,
        Format::OpenAi,
        enabled,
        request_id,
        started,
        tokio::time::Instant::now() + Duration::from_secs(40),
    )
    .await
    .map_err(|failure| {
        let message = String::from(failure);
        if message == "The model returned tool markup instead of a reply."
            || contains_tool_markup(&message)
        {
            UNVERIFIED.to_string()
        } else {
            message
        }
    })?;
    checked_reply(reply, tools.filter(|_| enabled))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ollama::openai_compat_messages;
    use serde_json::json;
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    use tokio::net::TcpListener;

    async fn receive_request(listener: &TcpListener, response: &str, status: &str) -> Value {
        let (socket, _) = listener.accept().await.unwrap();
        let mut connection = BufReader::new(socket);
        let mut line = String::new();
        connection.read_line(&mut line).await.unwrap();
        assert_eq!(line.trim(), "POST /v1/chat/completions HTTP/1.1");
        let mut size = None;
        loop {
            line.clear();
            assert!(connection.read_line(&mut line).await.unwrap() > 0);
            if line.trim().is_empty() {
                break;
            }
            if let Some(s) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                size = Some(s.trim().parse::<usize>().unwrap());
            }
        }
        let mut bytes = vec![0; size.unwrap()];
        connection.read_exact(&mut bytes).await.unwrap();
        let headers = format!(
            "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n",
            response.len()
        );
        connection.write_all(headers.as_bytes()).await.unwrap();
        connection.write_all(response.as_bytes()).await.unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    #[tokio::test]
    async fn omlx_voice_call_round_trips_through_an_openai_server_without_speech() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let reply = concat!(
                "data: {\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"One second.\"}}]}\n\n",
                "data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":\"act_on_screen\",\"arguments\":\"{\\\"goal\\\":\\\"Click Reply\\\"}\"}}]}}]}\n\n",
                "data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\n",
                "data: [DONE]\n\n"
            );
            receive_request(&listener, reply, "200 OK").await
        });

        let defs = lan_tools(true, false, false);
        let body = json!({"model":"test", "stream":true,
            "messages":openai_compat_messages("Reply briefly.", &[], "Select the reply control", None)});
        let client = Client::builder().no_proxy().build().unwrap();
        let (resp, tools) = send(&client, &base, "", body, Some(&defs)).await.unwrap();
        let wire = server.await.unwrap();
        let names: Vec<_> = wire["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["function"]["name"].as_str().unwrap())
            .collect();
        assert!(names.contains(&"act_on_screen"));
        assert!(!names.contains(&"remember_fact") && !names.contains(&"web_lookup"));
        assert_eq!(wire["messages"][1]["content"], "Select the reply control");
        let mut spoken = String::new();
        let parsed = stream::read(
            resp.bytes_stream(),
            Format::OpenAi,
            tools,
            tokio::time::Instant::now() + Duration::from_secs(3),
            Duration::from_secs(3),
            |part| spoken.push_str(part),
        )
        .await
        .unwrap();
        let result = checked_reply(parsed, Some(&defs)).unwrap();
        assert!(result.text.is_empty() && spoken.is_empty());
        assert_eq!(result.tool_calls.len(), 1);
        assert_eq!(result.tool_calls[0].name, "act_on_screen");
        assert_eq!(result.tool_calls[0].arguments["goal"], "Click Reply");
    }

    #[test]
    fn only_one_complete_authorized_tool_may_reach_voice() {
        let disabled = lan_tools(false, false, false);
        let enabled = lan_tools(true, true, true);
        let check = |name: &str, arguments: Value, tools: Option<&Value>, count: usize| {
            checked_reply(
                JarvisTurnResponse {
                    text: String::new(),
                    tool_calls: vec![
                        JarvisToolCall {
                            name: name.into(),
                            arguments
                        };
                        count
                    ],
                },
                tools,
            )
            .is_ok()
        };
        for (name, args) in [
            ("act_on_screen", json!({"goal":"Click Reply"})),
            (
                "remember_fact",
                json!({"title":"Writing","fact":"Use plain text","category":"preference"}),
            ),
            ("web_lookup", json!({"query":"weather"})),
        ] {
            assert!(!check(name, args.clone(), Some(&disabled), 1));
            assert!(!check(name, args.clone(), None, 1));
            assert!(!check(name, args.clone(), Some(&enabled), 2));
            assert!(check(name, args, Some(&enabled), 1));
        }
        for (name, args) in [
            ("act_on_screen", json!({})),
            ("act_on_screen", json!({"goal":"  "})),
            ("act_on_screen", json!({"goal":"<parameter=target>"})),
            (
                "act_on_screen",
                json!({"goal":"Click Reply","approved":true}),
            ),
            ("unknown", json!({})),
            (
                "schedule_reminder",
                json!({"title":"Break","minutes_from_now":-1}),
            ),
            ("check_outlook", json!({"mode":"send"})),
            ("check_outlook", json!({"mode":"create_draft"})),
            ("open_app_or_url", json!({"target":false})),
        ] {
            assert!(!check(name, args, Some(&enabled), 1), "{name}");
        }
        assert!(check("inspect_screen", json!({}), Some(&enabled), 1));
    }

    #[tokio::test]
    async fn unsupported_tools_retry_once_without_replaying_an_action() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let first = receive_request(
                &listener,
                "This model does not support tools",
                "400 Bad Request",
            )
            .await;
            let next = receive_request(&listener, "data: [DONE]\n\n", "200 OK").await;
            (first, next)
        });
        let body = json!({"messages":openai_compat_messages("Use a tool.", &[], "Tell me the time", None)});
        let client = Client::builder().no_proxy().build().unwrap();
        let (_, tools) = send(&client, &base, "", body, Some(&lan_tools(true, true, true)))
            .await
            .unwrap();
        let (first, retry) = server.await.unwrap();
        assert!(!tools);
        assert!(first["tools"].is_array());
        assert!(retry.get("tools").is_none() && retry.get("tool_choice").is_none());
        assert_eq!(first["messages"][1], retry["messages"][1]);
        assert!(!rejects_tools(
            StatusCode::UNAUTHORIZED,
            "tools not supported"
        ));
        assert!(!rejects_tools(StatusCode::BAD_REQUEST, "invalid image"));
        assert!(!unsupported_chat_route(StatusCode::FORBIDDEN));
        assert!(unsupported_chat_route(StatusCode::METHOD_NOT_ALLOWED));
    }
}
