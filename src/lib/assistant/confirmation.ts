import type { DesktopActionRequest, DesktopActionResult } from "../../types/rom";
import { executeDesktopAction, previewDesktopAction } from "../tauriApi";
import { scanAndRedactSecrets } from "../secretGuard";

export interface Proposal {
  id: number;
  summary: string;
}

export function isApproval(text: string): boolean {
  return /^(?:yes|yeah|yep|sure|okay|ok|go ahead|confirm|do it|proceed|open it|click it|draft it)(?:[,\s]+(?:please|go ahead|do it|confirm))?[.!]*$/i.test(text.trim());
}

// Only the current proposal can resume a waiting task. Spoken corrections and
// ambiguous answers decline it. Deadlines are checked again after system sleep.
export class ConfirmationGate {
  private serial = 0;
  private pending: { id: number; until: number; finish: (yes: boolean) => void } | null = null;

  constructor(private readonly display: (proposal: Proposal | null) => void) {}

  get waiting(): boolean { return this.pending !== null; }

  request(summary: string): Promise<boolean> {
    this.cancel();
    return new Promise((resolve) => {
      const id = ++this.serial;
      const timer = setTimeout(() => this.answer(false, id), 45_000);
      this.pending = {
        id,
        until: Date.now() + 45_000,
        finish: (yes) => {
          clearTimeout(timer);
          this.display(null);
          resolve(yes);
        },
      };
      this.display({ id, summary });
    });
  }

  answer(response: string | boolean, id?: number): boolean {
    const pending = this.pending;
    if (!pending || (id !== undefined && pending.id !== id)) return false;
    this.pending = null;
    const approved = typeof response === "string" ? isApproval(response) : response;
    pending.finish(approved && Date.now() < pending.until);
    return true;
  }

  cancel(): void {
    this.answer(false);
  }
}

// Busy speech can stop work or explicitly replace a request. Ambient conversation
// and approval words must never be passed to the regular command router here.
export function parseInterruption(raw: string): { kind: "stop" } | { kind: "replace"; text: string } | null {
  const text = raw.trim().replace(/^(?:hey[, ]+)?(?:rom|kibo)[, ]+/i, "").replace(/\s+/g, " ");
  if (/^(?:please )?(?:stop|cancel|never mind|nevermind|hold on|wait)(?: (?:that|it|this|the task|the current task))?(?:,? please)?[.!]*$/i.test(text)) {
    return { kind: "stop" };
  }
  const correction = text.match(/^(?:actually|instead|change of plans|no,? instead|scratch that)[, .]+(?:please )?(.+)$/i);
  if (!correction) return null;
  const next = correction[1].replace(/\s+instead([.!?]?)$/i, "$1").trim();
  if (isApproval(next) || !/^(?:open|switch to|show me|read|look at|check|search|find|summarize|explain|click|type|scroll|highlight|point to|draft|write|make|use|change|tell me|what|how|where)\s+\S/i.test(next)) return { kind: "stop" };
  return { kind: "replace", text: next };
}

export interface TaskControls {
  askBeforeAction: boolean;
  confirm: (summary: string) => Promise<boolean>;
  isCancelled: () => boolean;
  canLearn: () => boolean;
  canRecall: () => boolean;
}

export function combineTyping(req: DesktopActionRequest, text?: string): DesktopActionRequest {
  if (!text) return req;
  if (req.kind !== "click") throw new Error("Use a single click to choose a text field.");
  return { ...req, kind: "click_and_type", text, pressEnter: false, clearFirst: false };
}

export function describeAction(req: DesktopActionRequest): string {
  const where = req.label || "the selected field";
  const enter = req.pressEnter ? " and press Enter" : "";
  switch (req.kind) {
    case "type_text": return 'Type “' + req.text + '”';
    case "click_and_type":
      return (req.clearFirst ? "Replace the contents of " : "Click ") + where + ' and type “' + req.text + '”' + enter;
    case "press_key": return "Press " + req.keyCombo?.toUpperCase();
    case "scroll": return (req.scrollDelta ?? 0) > 0 ? "Scroll up" : "Scroll down";
    default: return req.kind.replace("_", " ") + " " + (req.label || "at (" + req.x + ", " + req.y + ")");
  }
}

export function requiresApproval(req: DesktopActionRequest, askEveryTime: boolean): boolean {
  if (askEveryTime || req.kind === "type_text" || req.kind === "click_and_type") return true;
  if (req.kind === "press_key") return !/^(?:up|down|left|right|pageup|pagedown|home|end|tab|escape|esc)$/i.test(req.keyCombo ?? "");
  return /\b(?:send|submit|apply|delete|remove|buy|pay|order|checkout|post|publish|resolve|close|save|accept|approve)\b/i.test(req.label ?? "");
}

export async function performAction(
  req: DesktopActionRequest,
  controls: TaskControls,
  beforeInput?: () => Promise<void>,
  expectedWindowToken?: string | null,
): Promise<DesktopActionResult> {
  if (controls.isCancelled()) throw new Error("Stopped.");
  const summary = describeAction(req);
  if (scanAndRedactSecrets(summary).detected || /\[REDACTED/i.test(summary)) throw new Error("Please enter sensitive information yourself.");
  const target = await previewDesktopAction(req);
  if (controls.isCancelled()) throw new Error("Stopped.");
  if (expectedWindowToken && target.token !== expectedWindowToken) {
    throw new Error("The target window changed. Please select the control again.");
  }
  if (requiresApproval(req, controls.askBeforeAction)) {
    if (!await controls.confirm(summary + " in " + target.appName.replace(/\.exe$/i, ""))) {
      throw new Error("Cancelled.");
    }
  }
  if (controls.isCancelled()) throw new Error("Stopped.");
  if (beforeInput) await beforeInput();
  if (controls.isCancelled()) throw new Error("Stopped.");
  const result = await executeDesktopAction(req, target.token);
  if (!result.ok) throw new Error(result.message || "The desktop action failed.");
  return result;
}
