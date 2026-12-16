//! Assemble OpenAI chat-completion deltas without exposing a partial call.
use super::{invalid, Failure, JarvisToolCall, Value};
use serde::de::{Deserialize, Deserializer, Error, MapAccess, SeqAccess, Visitor};
use std::collections::{BTreeMap, HashSet};

#[derive(Default)]
pub(super) struct Calls {
    pending: BTreeMap<u64, Function>,
    finished: bool,
    pub(super) bytes: usize,
}

#[derive(Default)]
struct Function {
    id: Option<String>,
    typed: bool,
    name: String,
    arguments: String,
}

impl Calls {
    pub(super) fn process<'a>(
        &mut self,
        frame: &'a Value,
        tools: bool,
        text: &mut String,
    ) -> Result<Option<&'a str>, Failure> {
        let choices = frame["choices"].as_array().ok_or_else(invalid)?;
        // stream_options.include_usage adds a final empty choice list before [DONE].
        if choices.is_empty() && frame["usage"].is_object() {
            return Ok(None);
        }
        let [choice] = choices.as_slice() else {
            return Err(invalid());
        };
        let delta = &choice["delta"];
        if self.finished
            || !choice.is_object()
            || (!choice["index"].is_null() && choice["index"].as_u64() != Some(0))
            || !choice["message"].is_null()
            || !choice["function_call"].is_null()
            || !choice["tool_calls"].is_null()
            || (delta.is_null() && choice["finish_reason"].is_null())
            || (!delta.is_null() && !delta.is_object())
            || !delta["function_call"].is_null()
            || (!delta["role"].is_null() && delta["role"] != "assistant")
            || !delta["refusal"].is_null()
        {
            return Err(invalid());
        }
        if !delta["content"].is_null() {
            text.push_str(delta["content"].as_str().ok_or_else(invalid)?);
        }
        if !delta["tool_calls"].is_null() {
            let fragments = delta["tool_calls"].as_array().ok_or_else(invalid)?;
            if !tools && !fragments.is_empty() {
                return Err(invalid());
            }
            let mut seen = HashSet::new();
            for fragment in fragments {
                let index = fragment["index"].as_u64().ok_or_else(invalid)?;
                if index >= 128 || !seen.insert(index) {
                    return Err(invalid());
                }
                self.bytes += self.pending.entry(index).or_default().append(fragment)?;
            }
        }
        match &choice["finish_reason"] {
            Value::Null => Ok(None),
            Value::String(reason) if reason == "tool_calls" => {
                if self.pending.is_empty() {
                    return Err(invalid());
                }
                self.finished = true;
                Ok(None)
            }
            Value::String(reason) if self.pending.is_empty() || reason == "length" => {
                Ok(Some(reason))
            }
            _ => Err(invalid()),
        }
    }

    // Only [DONE] after an explicit tool_calls finish can release the set.
    pub(super) fn complete(&mut self) -> Result<Vec<JarvisToolCall>, Failure> {
        if !self.finished && !self.pending.is_empty() {
            return Err(invalid());
        }
        let mut ids = HashSet::new();
        let mut calls = Vec::new();
        for (index, call) in std::mem::take(&mut self.pending) {
            if index != calls.len() as u64
                || !call.typed
                || call.name.is_empty()
                || call.id.is_some_and(|id| !ids.insert(id))
            {
                return Err(invalid());
            }
            let arguments = parse_json(&call.arguments)?;
            if !arguments.is_object() {
                return Err(invalid());
            }
            calls.push(JarvisToolCall {
                name: call.name,
                arguments,
            });
        }
        Ok(calls)
    }
}

impl Function {
    fn append(&mut self, fragment: &Value) -> Result<usize, Failure> {
        if !fragment["type"].is_null() {
            if fragment["type"] != "function" {
                return Err(invalid());
            }
            self.typed = true;
        }
        if !fragment["id"].is_null() {
            let id = fragment["id"].as_str().ok_or_else(invalid)?;
            if id.trim().is_empty() || self.id.as_ref().is_some_and(|previous| previous != id) {
                return Err(invalid());
            }
            self.id.get_or_insert_with(|| id.to_owned());
        }
        let function = &fragment["function"];
        if !function.is_object() {
            return Err(invalid());
        }
        let mut added = 0;
        if !function["name"].is_null() {
            let name = function["name"].as_str().ok_or_else(invalid)?;
            if self.name.len() + name.len() > 64
                || !name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            {
                return Err(invalid());
            }
            self.name.push_str(name);
            added += name.len();
        }
        if !function["arguments"].is_null() {
            let arguments = function["arguments"].as_str().ok_or_else(invalid)?;
            self.arguments.push_str(arguments);
            added += arguments.len();
        }
        Ok(added)
    }
}

// Value normally keeps the last duplicate key. An ambiguous function, index
// or argument must fail the entire turn, including escaped duplicate names.
pub(super) fn parse_json(input: &str) -> Result<Value, Failure> {
    serde_json::from_str::<Unique>(input)
        .map(|json| json.0)
        .map_err(|_| invalid())
}

struct Unique(Value);

impl<'de> Deserialize<'de> for Unique {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Json;
        impl<'de> Visitor<'de> for Json {
            type Value = Unique;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("unambiguous JSON")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Unique, M::Error> {
                let mut object = serde_json::Map::new();
                while let Some((key, value)) = map.next_entry::<String, Unique>()? {
                    if object.insert(key, value.0).is_some() {
                        return Err(M::Error::custom("duplicate key"));
                    }
                }
                Ok(Unique(Value::Object(object)))
            }
            fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<Unique, S::Error> {
                let mut array = Vec::new();
                while let Some(value) = seq.next_element::<Unique>()? {
                    array.push(value.0);
                }
                Ok(Unique(Value::Array(array)))
            }
            fn visit_unit<E>(self) -> Result<Unique, E> {
                Ok(Unique(Value::Null))
            }
            fn visit_bool<E>(self, value: bool) -> Result<Unique, E> {
                Ok(Unique(value.into()))
            }
            fn visit_str<E>(self, value: &str) -> Result<Unique, E> {
                Ok(Unique(value.into()))
            }
            fn visit_u64<E>(self, value: u64) -> Result<Unique, E> {
                Ok(Unique(value.into()))
            }
            fn visit_i64<E>(self, value: i64) -> Result<Unique, E> {
                Ok(Unique(value.into()))
            }
            fn visit_f64<E>(self, value: f64) -> Result<Unique, E> {
                Ok(Unique(value.into()))
            }
        }
        deserializer.deserialize_any(Json)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{read, Deadline, Duration, Failure, Format, JarvisTurnResponse};
    use futures_util::stream;
    use serde_json::{json, Value};

    const FINISH: &str =
        "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\n";
    const DONE: &str = "data: [DONE]\n\n";

    fn event(delta: Value) -> String {
        format!(
            "data: {}\n\n",
            json!({"choices":[{"index":0,"delta":delta}]})
        )
    }

    fn call(arguments: Value) -> Value {
        json!({"index":0, "id":"call_0", "type":"function",
               "function":{"name":"inspect_screen","arguments":arguments}})
    }

    async fn receive(
        wire: &str,
        tools: bool,
    ) -> (Result<JarvisTurnResponse, Failure>, Vec<String>) {
        let mut chunks = Vec::new();
        let result = read(
            stream::iter(wire.as_bytes().chunks(3).map(Ok::<_, &str>)),
            Format::OpenAi,
            tools,
            Deadline::now() + Duration::from_secs(1),
            Duration::from_secs(1),
            |chunk| chunks.push(chunk.to_string()),
        )
        .await;
        (result, chunks)
    }

    #[tokio::test]
    async fn interleaved_calls_are_ordered_and_never_spoken() {
        let wire = [
            event(json!({"role":"assistant","content":"Let me look."})),
            event(json!({"tool_calls":[
                {"index":1,"type":"function","id":"call_1","function":{"name":"web_","arguments":"{\"query\":"}},
                {"index":0,"type":"function","id":"call_0","function":{"name":"calculate","arguments":""}}
            ]})),
            event(json!({"tool_calls":[
                {"index":0,"function":{"arguments":"{\"expression\":\"2+"}},
                {"index":1,"function":{"name":"lookup","arguments":"\"café\"}"}}
            ]})),
            event(json!({"tool_calls":[{"index":0,"function":{"arguments":"3\"}"}}]})),
            FINISH.into(),
            "data: {\"choices\":[],\"usage\":{\"completion_tokens\":64}}\n\n".into(),
            DONE.into(),
        ].concat();
        let (result, chunks) = receive(&wire, true).await;
        let reply = result.unwrap();
        assert!(chunks.is_empty());
        assert!(reply.text.is_empty());
        assert_eq!(reply.tool_calls.len(), 2);
        assert_eq!(reply.tool_calls[0].name, "calculate");
        assert_eq!(reply.tool_calls[0].arguments, json!({"expression":"2+3"}));
        assert_eq!(reply.tool_calls[1].name, "web_lookup");
        assert_eq!(reply.tool_calls[1].arguments, json!({"query":"café"}));
        assert!(receive(&wire, false).await.0.is_err());
    }

    #[tokio::test]
    async fn only_tool_enabled_turns_buffer_normal_replies() {
        let first = event(json!({"content":"Hello","tool_calls":[]}));
        let second = event(json!({"content":" café","tool_calls":null}));
        let wire = format!("{first}{second}{DONE}");
        for (tools, expected) in [(true, vec!["Hello café"]), (false, vec!["Hello", " café"])] {
            let (result, chunks) = receive(&wire, tools).await;
            assert_eq!(result.unwrap().text, "Hello café");
            assert_eq!(chunks, expected);
        }
        let (result, chunks) = receive(&first, true).await;
        assert!(result.is_err() && chunks.is_empty());
    }

    #[tokio::test]
    async fn tool_turns_require_both_terminals_without_errors_or_late_deltas() {
        let delta = event(json!({"tool_calls":[call(json!("{}"))]}));
        for suffix in [
            "".into(),
            FINISH.into(),
            DONE.into(),
            format!("{FINISH}{FINISH}{DONE}"),
            format!("{FINISH}{delta}{DONE}"),
            format!("{FINISH}data: {{\"error\":{{\"message\":\"busy\"}}}}\n{DONE}"),
            format!("{}{DONE}", FINISH.replace("tool_calls", "length")),
            format!("{}{DONE}", FINISH.replace("tool_calls", "stop")),
        ] {
            let (result, chunks) = receive(&format!("{delta}{suffix}"), true).await;
            assert!(result.is_err() && chunks.is_empty(), "{suffix}");
        }
        assert!(receive(&format!("{FINISH}{DONE}"), true).await.0.is_err());
        let (result, _) = receive(&format!("{delta}{FINISH}{DONE}"), true).await;
        assert_eq!(result.unwrap().tool_calls[0].arguments, json!({}));
    }

    #[tokio::test]
    async fn malformed_or_ambiguous_fragments_discard_the_whole_turn() {
        let valid = call(json!("{}"));
        let mut invalid = vec![
            event(json!({"function_call":{"name":"inspect_screen"}})),
            event(json!({"tool_calls":[valid, valid]})),
            event(
                json!({"tool_calls":[valid, {"index":1,"id":"call_0","type":"function",
                   "function":{"name":"other","arguments":"{}"}}]}),
            ),
            event(json!({"tool_calls":[valid]})).replace("\"index\":0", "\"index\":1,\"index\":0"),
            event(json!({"tool_calls":[valid]}))
                + &event(json!({"tool_calls":[
                {"index":0,"id":"different","function":{"arguments":" "}}]})),
        ];
        for arguments in [
            json!({}),
            json!(null),
            json!(""),
            json!("[]"),
            json!("null"),
            json!("1"),
            json!("{} {}"),
            json!("{\"x\":"),
            json!("{\"x\":1,\"\\u0078\":2}"),
        ] {
            invalid.push(event(json!({"tool_calls":[call(arguments)]})));
        }
        for (key, bad) in [
            ("index", json!(null)),
            ("index", json!(1)),
            ("index", json!(-1)),
            ("type", json!("custom")),
            ("type", json!(null)),
            ("id", json!(" ")),
            ("function", json!({"arguments":"{}"})),
            ("function", json!({"name":"bad name","arguments":"{}"})),
        ] {
            let mut broken = valid.clone();
            broken[key] = bad;
            invalid.push(event(json!({"tool_calls":[broken]})));
        }
        for delta in invalid {
            let (result, chunks) = receive(&format!("{delta}{FINISH}{DONE}"), true).await;
            assert!(result.is_err() && chunks.is_empty(), "{delta}");
        }
    }
}
