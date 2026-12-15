import type { TaskControls } from "./confirmation";
import { clearClipboardNow, controlTeamsCall, evaluateMath, lockWorkstation, organizeDownloadsSafe } from "../tauriApi";

// Whole requests only. Never discard extra words that might change the operation.
export async function quickReply(raw: string, now = new Date()): Promise<string | null> {
  const q = raw.toLowerCase().trim().replace(/[’]/g, "'").replace(/\s+/g, " ")
    .replace(/^(?:(?:hey )?(?:rom|kibo)[, ]+)?(?:(?:can|could|would) you )?(?:please )?/, "").replace(/[.!?]+$/, "");
  if (/^(?:what time is it(?: now)?|what(?:'s| is) the (?:current |local )?time|tell me the time|time)$/.test(q)) {
    return now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  if (/^(?:what(?:'s| is) (?:the date(?: today)?|today's date)|what day is (?:it|today)|today's date)$/.test(q)) {
    return now.toLocaleDateString(undefined, { dateStyle: "full" });
  }
  if (/^(?:what can you do|how can you help(?: me)?)$/.test(q)) {
    return "Try “Follow my screen”, then “What changed?” Or point to a button and ask “What’s this?” Say “Stop listening” to end voice.";
  }
  const expression = q.replace(/^(?:what(?:'s| is)|how much is|calculate|compute) /, "")
    .replace(/\bplus\b/g, "+").replace(/\bminus\b/g, "-").replace(/\b(?:times|multiplied by)\b/g, "*")
    .replace(/\bdivided by\b/g, "/").replace(/\bpercent of\b/g, "% of ").replace(/(\d)\s*x\s*(?=\d)/g, "$1*");
  if (expression.length > 256 || !/\d/.test(expression) || !/[\d)]\s*[+\-*/×÷%]/.test(expression) ||
      !/^[\d().+\-*/×÷% ]+$/.test(expression.replace(/%\s*of\b/g, "%"))) return null;
  try {
    return await evaluateMath(expression);
  } catch {
    return "I couldn’t calculate that expression. Check the numbers and operators.";
  }
}

// Commands with visible side effects require the same single-use approval in voice and chat.
export async function confirmedShortcut(raw: string, controls: TaskControls): Promise<string | null> {
  const q = raw.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!?]+$/, "")
    .replace(/^(?:(?:hey )?(?:rom|kibo)[, ]+)?(?:(?:can|could|would) you )?(?:please )?/, "");
  async function approved(summary: string, run: () => Promise<string>): Promise<string> {
    if (controls.isCancelled() || !await controls.confirm(summary) || controls.isCancelled()) return "Cancelled.";
    return run();
  }
  if (/^(?:lock|lock (?:my |the )?(?:pc|screen|workstation))$/.test(q)) {
    return approved("Lock this computer", lockWorkstation);
  }
  if (/^(?:clear|wipe) (?:my |the )?clipboard$/.test(q)) {
    return approved("Clear the current clipboard", async () => {
      await clearClipboardNow();
      return "Clipboard cleared.";
    });
  }
  if (/^(?:organize|clean up|sort) (?:my )?downloads(?: folder)?$/.test(q)) {
    return approved("Move loose files in Downloads into subfolders by type", async () => {
      const result = await organizeDownloadsSafe();
      if (!result.movedCount) return "No loose files needed sorting.";
      return "Moved " + result.movedCount + " files into subfolders.\n" + result.summaryLines.join("\n");
    });
  }
  if (/^(?:answer|pick up|accept)(?: the)? (?:phone|call)$/.test(q)) {
    return approved("Answer the incoming Teams call", () => controlTeamsCall("answer"));
  }
  if (/^(?:decline|reject)(?: the)? (?:phone|call)$/.test(q)) {
    return approved("Decline the incoming Teams call", () => controlTeamsCall("decline"));
  }
  if (/^(?:hang ?up|(?:end|leave) (?:the )?call)$/.test(q)) {
    return approved("Leave the current Teams call", () => controlTeamsCall("hangup"));
  }
  if (/^(?:mute|unmute|toggle mute)(?: mic| microphone)?$/.test(q)) {
    return approved("Toggle the Teams microphone. This can unmute it", () => controlTeamsCall("mute"));
  }
  return null;
}
