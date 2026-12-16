import type { JarvisTurnResponse } from "../../types/rom";

export const INVALID_MODEL_REPLY = "I couldn't read the model's reply. Please try again.";

// Recognize protocol boundaries, never parse or execute their contents. Bare
// assignments are reserved only at the start of a line, not in ordinary prose.
const MARKER = /<\s*(\/?)\s*\|?\s*(?:(function|parameter)\s*=|(tool_calls?|tool_response|function_call|function|parameter)(?:_(start|end))?\s*\|?>)|(?:^|\n)[ \t]*(function|parameter)=|\b(function|parameter)=[\w.-]+>/i;
const CLOSERS: Record<string, RegExp> = {
  tool_call: /<\/tool_call\s*>|<\|tool_call_end\|>/i,
  tool_calls: /<\/tool_calls\s*>|<\|tool_calls_end\|>/i,
  tool_response: /<\/tool_response\s*>|<\|tool_response_end\|>/i,
  function_call: /<\/function_call\s*>|<\|function_call_end\|>/i,
  function: /<\/function\s*>/i,
  parameter: /<\/parameter\s*>/i,
};

// Only hold a suffix that can still become a marker. Ordinary text is emitted
// immediately, even when the backend supplies one character per event.
function pendingSuffix(text: string): string {
  const tag = /<\s*\/?\s*\|?\s*[a-z_]*\s*\|?$/i.exec(text)?.[0];
  if (tag) return tag;
  const assignment = /\b(?:parameter|function)=[\w.-]*$/i.exec(text)?.[0];
  if (assignment) return assignment;
  const word = /\b([a-z]+)$/i.exec(text)?.[1]?.toLowerCase();
  return word && ("function".startsWith(word) || "parameter".startsWith(word))
    ? text.slice(-word.length) : "";
}

export class ModelOutput {
  private held = "";
  private closing: RegExp | undefined;
  private lineStart = true;
  filtered = false;

  push(delta: string, final = false): string {
    let text = this.held + delta;
    this.held = "";
    let visible = "";
    while (text) {
      if (this.closing) {
        const end = this.closing.exec(text);
        if (!end) {
          // No need to retain an entire hidden argument or response.
          this.held = text.slice(-48);
          break;
        }
        text = text.slice(end.index + end[0].length);
        this.closing = undefined;
        this.lineStart = true;
        continue;
      }
      // The sentinel stops a new chunk from making an inline "parameter="
      // look like a line-leading assignment.
      const offset = this.lineStart ? 0 : 1;
      const input = offset ? "#" + text : text;
      const marker = MARKER.exec(input);
      if (!marker) {
        this.held = final ? "" : pendingSuffix(input);
        const part = text.slice(0, text.length - this.held.length);
        visible += part;
        if (part) this.lineStart = /(?:^|\n)[ \t]*$/.test((offset ? "#" : "") + part);
        break;
      }
      this.filtered = true;
      visible += text.slice(0, marker.index - offset);
      const name = (marker[2] || marker[3] || marker[5] || marker[6]).toLowerCase();
      if (!marker[1] && marker[4]?.toLowerCase() !== "end") this.closing = CLOSERS[name];
      text = text.slice(marker.index - offset + marker[0].length);
      this.lineStart = true;
    }
    return visible;
  }
}

export function modelReply(text: string): string {
  const stream = new ModelOutput();
  const visible = stream.push(text, true);
  if (!stream.filtered) return text;
  // Removing a tag must never create a runnable directive or planner object.
  if (!visible.trim() || /(\[RUN_TASK:|[{}])/i.test(visible)) return INVALID_MODEL_REPLY;
  return visible.trim();
}

export function modelTurn(turn: JarvisTurnResponse): JarvisTurnResponse {
  if (turn.toolCalls.length > 1) throw new Error("Please ask for one action at a time.");
  const tool = turn.toolCalls[0];
  if (tool && (!tool.arguments || MARKER.test(tool.name) ||
      Object.values(tool.arguments).some(value => typeof value === "string" && MARKER.test(value)))) {
    throw new Error(INVALID_MODEL_REPLY);
  }
  return { ...turn, text: modelReply(turn.text) };
}

export function modelError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (MARKER.test(message) || /(?:^|:\s*)(?:function|parameter)=|model returned tool markup/i.test(message)) {
    return new Error(INVALID_MODEL_REPLY);
  }
  return error;
}
