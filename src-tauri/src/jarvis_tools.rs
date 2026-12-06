//! Native Structured Tool Calling & Fast Deterministic Math Evaluator for Rom JARVIS v2.
//!
//! Instead of fragile regex routing or hoping an LLM emits magic strings, Rom passes
//! native JSON-Schema `tools` definitions to Ollama (e.g. Gemma 4 / Qwen2.5-VL / Qwen3)
//! and Google Gemini (`functionDeclarations`). Models invoke tools directly with structured
//! arguments or stream a crisp 1-2 sentence spoken answer.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JarvisToolCall {
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JarvisTurnResponse {
    pub text: String,
    pub tool_calls: Vec<JarvisToolCall>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JarvisChatMessage {
    pub role: String, // "user" | "assistant"
    pub content: String,
}

/// Core 6-tool schema in OpenAI / Ollama format (lean, zero-bloat so models pick cleanly).
pub fn ollama_jarvis_tools(allow_actions: bool) -> Value {
    let mut tools = vec![
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "calculate",
                "description": "Compute exact math, arithmetic, percentages, or conversions (e.g. '24 * 18', '15% of 320', '(1200 + 450) / 3'). Always use this for math instead of estimating.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "expression": {
                            "type": "string",
                            "description": "Math expression using numbers, +, -, *, /, ^, %, parentheses, or 'X% of Y'."
                        }
                    },
                    "required": ["expression"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "open_app_or_url",
                "description": "Launch a Windows desktop app (e.g. 'chrome', 'spotify', 'outlook', 'calculator', 'notepad') OR open a website URL directly (e.g. 'https://www.amazon.com').",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target": {
                            "type": "string",
                            "description": "App name or https:// URL to open."
                        }
                    },
                    "required": ["target"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "web_lookup",
                "description": "Search the live internet for fresh facts, news, weather, prices, error codes, or documentation. Do NOT use this when the user wants you to search inside an already-open website on their screen — use act_on_screen for that.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "description": "Concise search query."
                        }
                    },
                    "required": ["query"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "remember_fact",
                "description": "Save or update a durable personal preference, workflow rule, or fact about the user in long-term memory.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "Short 2-5 word memory title." },
                        "fact": { "type": "string", "description": "Concise factual statement to remember." },
                        "category": {
                            "type": "string",
                            "enum": ["preference", "fact", "workflow", "client_env"],
                            "description": "Memory category."
                        }
                    },
                    "required": ["title", "fact", "category"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "schedule_reminder",
                "description": "Schedule a one-shot or recurring reminder/routine for the user.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "What to remind the user about." },
                        "minutes_from_now": { "type": "number", "description": "Minutes from now until due (e.g. 15, 60)." },
                        "repeat_rule": {
                            "type": "string",
                            "enum": ["none", "daily", "weekdays"],
                            "description": "Optional repeat cadence."
                        }
                    },
                    "required": ["title", "minutes_from_now"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "inspect_screen",
                "description": "Capture and read what is currently visible on the user's active screen or a named window (e.g. 'amazon', 'outlook', 'monitor 2') when you need visual context to answer.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_hint": {
                            "type": "string",
                            "description": "Optional app, website, or monitor name (leave empty for active window)."
                        }
                    }
                }
            }
        }),
    ];

    if allow_actions {
        tools.insert(
            0,
            serde_json::json!({
                "type": "function",
                "function": {
                    "name": "act_on_screen",
                    "description": "Execute a real task directly on the user's open desktop or browser window: search inside Amazon/YouTube/any open website, click buttons/links, scroll through tickets/pages, navigate to a URL, fill boxes, or type a reply. ALWAYS call this instead of explaining manual steps.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "goal": {
                                "type": "string",
                                "description": "Clear, concrete task to execute on screen (e.g. 'Search for USB-C cable on Amazon', 'Scroll down this ticket and summarize it')."
                            },
                            "target_app": {
                                "type": "string",
                                "description": "Optional app or website name visible in a window title (e.g. 'amazon', 'youtube', 'chrome', 'outlook')."
                            }
                        },
                        "required": ["goal"]
                    }
                }
            }),
        );
    }

    Value::Array(tools)
}

/// Same tool schemas formatted for Google Gemini `v1beta` `tools: [{ functionDeclarations: [...] }]`.
pub fn gemini_jarvis_tools(allow_actions: bool) -> Value {
    let arr = ollama_jarvis_tools(allow_actions);
    let decls: Vec<Value> = arr
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|item| item.get("function").cloned())
        .collect();
    serde_json::json!([{ "functionDeclarations": decls }])
}

// =========================================================================
// FAST ZERO-DEPENDENCY DETERMINISTIC MATH EVALUATOR (<0.1ms)
// =========================================================================

/// Evaluates arithmetic expressions safely without eval/shells:
/// supports `+`, `-`, `*`, `/`, `^`, parentheses, decimals, and `X% of Y` / `X%`.
pub fn evaluate_math_expression(raw: &str) -> Result<String, String> {
    let mut s = raw
        .trim()
        .replace(',', "")
        .replace('×', "*")
        .replace('÷', "/")
        .replace('−', "-");

    // Normalize natural phrasing: "15% of 240" -> "(15 / 100) * 240"
    let pct_re = regex::Regex::new(r"(?i)(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)")
        .map_err(|e| e.to_string())?;
    s = pct_re.replace_all(&s, "(($1 / 100) * $2)").to_string();

    // Normalize trailing standalone percent: "20%" -> "(20 / 100)"
    let pct_solo = regex::Regex::new(r"(\d+(?:\.\d+)?)\s*%").map_err(|e| e.to_string())?;
    s = pct_solo.replace_all(&s, "($1 / 100)").to_string();

    // Strip natural leading words like "what is", "calculate", "="
    let lead_re = regex::Regex::new(r"(?i)^(?:what(?:'s|\s+is)\s+|calculate\s+|compute\s+|solve\s+)").unwrap();
    s = lead_re.replace(&s, "").trim().trim_end_matches(['?', '=', '.']).to_string();

    let tokens = tokenize_math(&s)?;
    let mut pos = 0usize;
    let val = parse_expr(&tokens, &mut pos)?;
    if pos != tokens.len() {
        return Err("Unexpected characters in math expression.".to_string());
    }
    if !val.is_finite() {
        return Err("Math result is undefined (division by zero or overflow).".to_string());
    }
    if (val - val.round()).abs() < 1e-9 && val.abs() < 1e15 {
        Ok(format!("{}", val.round() as i64))
    } else {
        let formatted = format!("{:.6}", val);
        Ok(formatted.trim_end_matches('0').trim_end_matches('.').to_string())
    }
}

#[derive(Debug, Clone)]
enum MathTok {
    Num(f64),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
}

fn tokenize_math(input: &str) -> Result<Vec<MathTok>, String> {
    let bytes = input.as_bytes();
    let mut i = 0;
    let mut out = Vec::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b.is_ascii_digit() || b == b'.' {
            let start = i;
            let mut saw_dot = b == b'.';
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_digit() || (bytes[i] == b'.' && !saw_dot)) {
                if bytes[i] == b'.' {
                    saw_dot = true;
                }
                i += 1;
            }
            let num: f64 = input[start..i]
                .parse()
                .map_err(|_| format!("Invalid number '{}'", &input[start..i]))?;
            out.push(MathTok::Num(num));
            continue;
        }
        match b {
            b'+' => out.push(MathTok::Plus),
            b'-' => out.push(MathTok::Minus),
            b'*' => out.push(MathTok::Star),
            b'/' => out.push(MathTok::Slash),
            b'^' => out.push(MathTok::Caret),
            b'(' => out.push(MathTok::LParen),
            b')' => out.push(MathTok::RParen),
            _ => return Err(format!("Unsupported math token '{}'", b as char)),
        }
        i += 1;
    }
    if out.is_empty() {
        return Err("Empty math expression.".to_string());
    }
    Ok(out)
}

fn parse_expr(toks: &[MathTok], pos: &mut usize) -> Result<f64, String> {
    let mut left = parse_term(toks, pos)?;
    while *pos < toks.len() {
        match toks[*pos] {
            MathTok::Plus => {
                *pos += 1;
                left += parse_term(toks, pos)?;
            }
            MathTok::Minus => {
                *pos += 1;
                left -= parse_term(toks, pos)?;
            }
            _ => break,
        }
    }
    Ok(left)
}

fn parse_term(toks: &[MathTok], pos: &mut usize) -> Result<f64, String> {
    let mut left = parse_power(toks, pos)?;
    while *pos < toks.len() {
        match toks[*pos] {
            MathTok::Star => {
                *pos += 1;
                left *= parse_power(toks, pos)?;
            }
            MathTok::Slash => {
                *pos += 1;
                let r = parse_power(toks, pos)?;
                if r == 0.0 {
                    return Err("Division by zero.".to_string());
                }
                left /= r;
            }
            _ => break,
        }
    }
    Ok(left)
}

fn parse_power(toks: &[MathTok], pos: &mut usize) -> Result<f64, String> {
    let base = parse_unary(toks, pos)?;
    if *pos < toks.len() && matches!(toks[*pos], MathTok::Caret) {
        *pos += 1;
        let exp = parse_power(toks, pos)?;
        return Ok(base.powf(exp));
    }
    Ok(base)
}

fn parse_unary(toks: &[MathTok], pos: &mut usize) -> Result<f64, String> {
    if *pos < toks.len() {
        match toks[*pos] {
            MathTok::Plus => {
                *pos += 1;
                return parse_unary(toks, pos);
            }
            MathTok::Minus => {
                *pos += 1;
                return Ok(-parse_unary(toks, pos)?);
            }
            _ => {}
        }
    }
    parse_primary(toks, pos)
}

fn parse_primary(toks: &[MathTok], pos: &mut usize) -> Result<f64, String> {
    if *pos >= toks.len() {
        return Err("Unexpected end of math expression.".to_string());
    }
    match toks[*pos] {
        MathTok::Num(n) => {
            *pos += 1;
            Ok(n)
        }
        MathTok::LParen => {
            *pos += 1;
            let val = parse_expr(toks, pos)?;
            if *pos >= toks.len() || !matches!(toks[*pos], MathTok::RParen) {
                return Err("Missing closing parenthesis.".to_string());
            }
            *pos += 1;
            Ok(val)
        }
        _ => Err("Expected number or '('.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_exact_arithmetic_and_percentages() {
        assert_eq!(evaluate_math_expression("24 * 18").unwrap(), "432");
        assert_eq!(evaluate_math_expression("(1200 + 450) / 3").unwrap(), "550");
        assert_eq!(evaluate_math_expression("15% of 240").unwrap(), "36");
        assert_eq!(evaluate_math_expression("2^10").unwrap(), "1024");
        assert!(evaluate_math_expression("10 / 0").is_err());
    }

    #[test]
    fn builds_ollama_and_gemini_tool_schemas() {
        let on = ollama_jarvis_tools(true);
        assert_eq!(on.as_array().unwrap().len(), 7);
        let off = ollama_jarvis_tools(false);
        assert_eq!(off.as_array().unwrap().len(), 6);
        let gem = gemini_jarvis_tools(true);
        assert_eq!(gem[0]["functionDeclarations"].as_array().unwrap().len(), 7);
    }
}
