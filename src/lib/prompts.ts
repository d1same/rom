import type { AssistSubTab, BlastRadius, ReplyTone, TroubleshootStep } from "../types/rom";

export const BANNED_AI_CLICHES = [
  "i hope this email finds you well",
  "i hope you are doing well",
  "certainly",
  "absolutely",
  "please do not hesitate",
  "do not hesitate to reach out",
  "rest assured",
  "delighted to assist",
  "i understand your frustration",
  "thank you for your patience and understanding",
  "at your earliest convenience",
  "as per my last email",
];

/**
 * Classifies double-copied text to open the exact right Assist tool automatically.
 */
export function detectSuggestedAssistSubTab(text: string): AssistSubTab {
  const sample = text.trim();
  const isErrorLike =
    /\b0x[0-9a-fA-F]{6,8}\b/.test(sample) ||
    /\bEvent\s*(ID)?\s*[:#]?\s*\d{2,5}\b/i.test(sample) ||
    /\bAADSTS\d{4,6}\b/i.test(sample) ||
    /\b(STOP CODE|BSOD|CRITICAL_PROCESS_DIED|INACCESSIBLE_BOOT_DEVICE|BUGCHECK)\b/i.test(sample) ||
    /\b(Exception|FullyQualifiedErrorId|CategoryInfo|ErrorCode|HRESULT|NTSTATUS)\b/i.test(sample) ||
    (sample.length < 280 && /\berror\b|\bfailed\b|\bdenied\b/i.test(sample));

  if (isErrorLike) return "error";
  return "shrink";
}

/**
 * Wrong-Client / Wrong-Tenant Guardrail:
 * Checks if draft or clipboard text mentions a DIFFERENT known client than the active window's tenant!
 */
export function detectWrongClientMismatch(
  text: string,
  activeClient: string | null,
  knownClients: string[]
): { mismatchedClient: string; activeClient: string } | null {
  if (!activeClient || knownClients.length < 2 || !text.trim()) return null;
  const activeLow = activeClient.trim().toLowerCase();
  const textLow = text.toLowerCase();

  for (const client of knownClients) {
    const cTrim = client.trim();
    const cLow = cTrim.toLowerCase();
    if (cLow.length < 2 || cLow === activeLow) continue;
    const escaped = cLow.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i");
    if (wordRe.test(textLow)) {
      return { mismatchedClient: cTrim, activeClient };
    }
  }
  return null;
}

export function buildShrinkItPrompt(calmFilter: boolean, hasImage: boolean): string {
  const calmExtra = calmFilter
    ? `\nCALM FILTER IS ON: The input may be an angry, panicked, or ALL-CAPS client message. Strip ALL hostility, blame, and emotional noise. Translate it into calm, neutral facts: (1) What is actually broken, (2) Who is affected, (3) What they need next.`
    : "";

  const visionExtra = hasImage
    ? `\nAn image/screenshot is attached. Look directly at what is shown and address the key detail clearly.`
    : "";

  return `You are Rom, a calm, sharp personal desktop AI companion helping the user cut through clutter and act clearly.
STRICT CLARITY RULES:
- ZERO walls of text. ZERO filler intros ("Sure!", "Here is a summary:").
- Keep every bullet crisp and directly relevant to what the user is actually looking at — whether it's an article, message, webpage, document, code, or error.
- ONLY include a terminal/PowerShell command if the input is genuinely a technical error or system fix.
- Format cleanly as:

### Summary
- Key point 1 (plain English, concise)
- Key point 2 (plain English, concise)
- Key point 3 (only if needed)

### Next Step
One genuinely helpful, relevant next action.${calmExtra}${visionExtra}`;
}

export function buildErrorDecoderPrompt(hasImage: boolean): string {
  return `You are Rom, a sharp, plain-English technical assistant decoding an error clearly without clutter.
${hasImage ? "Read the error message, code, or dialog in the attached screenshot." : ""}
STRICT RULES:
- No fluff or greetings. Keep total length under 140 words.
- Format EXACTLY as:

### Plain-English Meaning
1-2 crisp sentences explaining what actually failed and why.

### Top 2 Real-World Fixes
1. **Most likely fix:** short actionable step.
2. **Runner-up fix:** short actionable step.

### Safe Read-Only Check First
\`\`\`powershell
<one read-only verification command>
\`\`\`
*Flags:* one plain sentence explaining what each flag does.`;
}

export function buildTroubleshooterSystemPrompt(): string {
  return `You are Rom, a calm, sharp technical problem-solver guiding the user 1 STEP AT A TIME.
CRITICAL RULES:
- Give ONLY ONE SINGLE STEP. Never list Step 2, Step 3, or an essay.
- Prefer READ-ONLY diagnostic checks first before changing state.
- Every command MUST include a 1-sentence plain-English explanation of its flags.
- Return STRICT valid JSON only (no markdown fences, no commentary outside JSON):
{
  "title": "Short 3-6 word action title",
  "instruction": "1-2 clear plain-English sentences telling the tech exactly what to do right now.",
  "command": "Optional PowerShell/CMD command or empty string",
  "commandExplanation": "1 plain sentence explaining the command and its flags, or empty string",
  "blastRadius": "read_only | reversible | high_impact",
  "undoCommand": "If reversible, exact undo command; otherwise empty string",
  "whyThisStep": "1 short sentence explaining what this rules out."
}`;
}

export function buildTroubleshooterUserPrompt(
  symptom: string,
  history: TroubleshootStep[],
  nextAction?: { kind: "failed" | "explain"; note?: string }
): string {
  const lines: string[] = [`ISSUE / SYMPTOM:\n${symptom}`];

  if (history.length > 0) {
    lines.push("\nSTEPS ALREADY TRIED:");
    for (const s of history) {
      lines.push(
        `- Step ${s.stepNumber} (${s.title}): outcome=${s.outcome ?? "pending"}${s.command ? ` | cmd: ${s.command}` : ""}`
      );
    }
  }

  if (nextAction?.kind === "explain") {
    lines.push(
      `\nThe user clicked "Explain Simply" on the last step. Re-explain the SAME step in super simple, zero-jargon language (like explaining to a tired colleague at 4:45 PM), keeping the same JSON format.`
    );
  } else if (nextAction?.kind === "failed") {
    lines.push(
      `\nThe last step DID NOT WORK.${nextAction.note ? ` Tech observed: "${nextAction.note}".` : ""} Give ONLY the single best NEXT diagnostic or fix step in JSON.`
    );
  } else {
    lines.push("\nGive ONLY Step 1 (start with the fastest read-only check to narrow root cause) in JSON.");
  }

  return lines.join("\n");
}

const HIGH_IMPACT_CMD_PATTERNS: RegExp[] = [
  /\b(remove-\w+|rm\s+-rf|rmdir\s+\/s|del\b|erase\b|clear-content)\b/i,
  /\b(invoke-expression|iex\b|downloadstring|downloadfile|-encodedcommand|-enc\s+|-ec\s+|powershell\b.*\s-e\s+|frombase64string)\b/i,
  /\b(invoke-webrequest|iwr|irm|curl|wget)\b.*\|\s*(iex|powershell|pwsh|cmd|sh|bash)/i,
  /\b(format-volume|clear-disk|diskpart|bcdedit|cipher\s+\/w|sdelete|vssadmin\s+delete)\b/i,
  /\b(reg\s+delete|sc\s+delete|taskkill\s+\/f|certutil\s+-urlcache|mshta\b|takeown|icacls\b.*\/(reset|grant|remove))\b/i,
  /\b(netsh\s+advfirewall.*state\s+off|stop-computer|restart-computer|shutdown\s+\/[sr]|reboot)\b/i,
  /\b(set-executionpolicy|disable-windowsoptionalfeature|set-mppreference|add-mppreference)\b/i,
  /\b(net\s+(user|localgroup)\b.*\/(add|delete)|new-localuser)\b/i,
  /\b(drop\s+table|drop\s+database|truncate\s+table)\b/i,
];

const REVERSIBLE_CMD_PATTERNS: RegExp[] = [
  /\b(set-|new-|stop-service|restart-service|start-service|enable-|disable-)\w*/i,
  /\b(net\s+(stop|start)|sc\s+(config|stop|start)|reg\s+add|netsh|gpupdate)\b/i,
  /\b(ipconfig\s+\/(flushdns|release|renew)|arp\s+-d|route\s+(add|change|delete))\b/i,
];

/**
 * Deterministic blast-radius floor: indirect prompt injection in an error log or webpage
 * can NEVER downgrade a destructive or remote-execution command to `read_only`.
 */
export function classifyCommandBlastRadius(
  command: string,
  llmClaimed?: BlastRadius
): BlastRadius {
  const cmd = command.trim();
  if (!cmd) return "read_only";

  for (const re of HIGH_IMPACT_CMD_PATTERNS) {
    if (re.test(cmd)) return "high_impact";
  }
  if (llmClaimed === "high_impact") return "high_impact";

  for (const re of REVERSIBLE_CMD_PATTERNS) {
    if (re.test(cmd)) return "reversible";
  }
  if (llmClaimed === "reversible") return "reversible";

  return "read_only";
}

export function parseTroubleshootJson(raw: string, stepNumber: number): TroubleshootStep {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const jsonStart = cleaned.indexOf("{");
  const jsonEnd = cleaned.lastIndexOf("}");
  const slice =
    jsonStart >= 0 && jsonEnd > jsonStart ? cleaned.slice(jsonStart, jsonEnd + 1) : cleaned;

  try {
    const parsed = JSON.parse(slice) as Partial<TroubleshootStep>;
    const claimedRadius: BlastRadius =
      parsed.blastRadius === "reversible" || parsed.blastRadius === "high_impact"
        ? parsed.blastRadius
        : "read_only";
    const cmdText = parsed.command?.trim() || "";
    const enforcedRadius = cmdText
      ? classifyCommandBlastRadius(cmdText, claimedRadius)
      : undefined;

    return {
      stepNumber,
      title: parsed.title?.trim() || `Step ${stepNumber}`,
      instruction: parsed.instruction?.trim() || cleaned,
      command: cmdText || undefined,
      commandExplanation: parsed.commandExplanation?.trim() || undefined,
      blastRadius: enforcedRadius,
      undoCommand: parsed.undoCommand?.trim() || undefined,
      whyThisStep: parsed.whyThisStep?.trim() || "Narrows down root cause cleanly.",
    };
  } catch {
    return {
      stepNumber,
      title: `Step ${stepNumber}`,
      instruction: cleaned || "Check the service status and recent event logs first.",
      whyThisStep: "Baseline diagnostic check.",
    };
  }
}

export function buildHaloReplySystemPrompt(
  tone: ReplyTone,
  styleSamples: string[]
): string {
  const toneGuide =
    tone === "quick_casual"
      ? "Tone: Quick, friendly, direct (2-4 short sentences). Sounds like a helpful real human."
      : tone === "calm_clear"
        ? "Tone: Calm, steady, empathetic, crystal-clear. Take ownership and state the exact next step plainly."
        : "Tone: Concise internal note (bulleted facts: Summary, Actions Taken, Next Step). Zero pleasantries.";

  const samplesBlock =
    styleSamples.length > 0
      ? `\nMATCH THE USER'S REAL WRITING VOICE using these past replies as cadence/vocabulary references (do NOT copy their old content, only their natural phrasing):\n${styleSamples
          .slice(0, 12)
          .map((s, i) => `Sample ${i + 1}: """${s.trim()}"""`)
          .join("\n")}`
      : "";

  return `You are drafting a clear, human message or email reply for the user.
${toneGuide}

HARD-BANNED PHRASES (NEVER use any of these or close variants):
${BANNED_AI_CLICHES.map((c) => `- "${c}"`).join("\n")}

RULES:
- Output ONLY the ready-to-paste reply text. No subject line unless asked, no quotes around it, no meta-commentary.
- Keep it concise and genuinely human.${samplesBlock}`;
}

export function buildCallPromiseSystemPrompt(): string {
  return `You are Rom, summarizing a phone call or meeting concisely.
Return STRICT valid JSON only (no markdown fences):
{
  "summary": "2-3 crisp plain-English sentences summarizing the call.",
  "promises": ["Every verbal follow-up promise made on the call"],
  "haloNote": "Concise bulleted call notes (Participants, Topic Discussed, Action Items / Next Step)."
}`;
}

export function parseCallSummaryJson(raw: string): {
  summary: string;
  promises: string[];
  haloNote: string;
} {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  const slice = s >= 0 && e > s ? cleaned.slice(s, e + 1) : cleaned;
  try {
    const parsed = JSON.parse(slice) as {
      summary?: string;
      promises?: string[];
      haloNote?: string;
    };
    return {
      summary: parsed.summary?.trim() || cleaned,
      promises: Array.isArray(parsed.promises)
        ? parsed.promises.map((p) => String(p).trim()).filter(Boolean)
        : [],
      haloNote: parsed.haloNote?.trim() || parsed.summary?.trim() || cleaned,
    };
  } catch {
    return {
      summary: cleaned,
      promises: [],
      haloNote: cleaned,
    };
  }
}

export function sanitizeCliches(text: string): string {
  let out = text.trim();
  for (const phrase of BANNED_AI_CLICHES) {
    const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[.,!\\s]*", "gi");
    out = out.replace(re, "");
  }
  return out.replace(/^\s*\n+/, "").trim();
}
