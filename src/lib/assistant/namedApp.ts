import type { DesktopAwareness, UiElementMark } from "../../types/rom";
import {
  DESKTOP_ACTIONS_OFF, desktopInputPoint, needsTicketContext, recheckControl, spokenRequest,
} from "../jarvisBrain";
import { desktopReadiness, inspectDesktopAwareness } from "../tauriApi";
import { performAction, type TaskControls } from "./confirmation";
import { settleDesktop } from "./desktopTiming";
import { safeControlLabel, screenPoint } from "./screens";

type Target = { app: "halo" | "teams"; query: string; explicit: boolean };
const halo = /\b(?:halo(?:\s*psa)?|cordon)\b/i;
const teams = /\b(?:microsoft\s+)?teams\b/i;
const rows = new Set(["ListItem", "DataItem", "TreeItem", "Link", "Button", "Text"]);
const unsafeAction = /^(?:send|delete|remove|archive|block|mute|resolve|close|call|join|leave|forward|assign|edit|create|new)\b/i;

function parseTarget(raw: string): Target | null {
  const text = spokenRequest(raw).replace(/[.!?]+$/, "").replace(/,? (?:please|for me)$/i, "");
  const action = text.match(/^(?:open|find|show me|go to|pull up|bring up|look up)\s+(?:(?:my|the|a)\s+)?(.+)$/i);
  if (!action || /\b(?:and then|then|and (?:type|send|reply|write|call|delete|post|close))\b/i.test(text)) return null;
  const what = action[1];
  if (teams.test(what)) {
    const chat = what.replace(/^(?:microsoft )?teams (?:and (?:open|find) )?/i, "")
      .replace(/ (?:on|in) (?:microsoft )?teams$/i, "");
    const person = chat.match(/^(?:(?:my|the) )?(?:conversation|chat|messages?|direct messages?|dm|thread) (?:with|to|from|for) (.+)$/i)?.[1]
      ?? chat.match(/^(.+?)(?:['’]s)? (?:chat|messages?|conversation|thread)$/i)?.[1];
    if (person) return { app: "teams", query: person.trim(), explicit: true };
  }
  if (!needsTicketContext(text) || /\b(?:jira|servicenow|zendesk|freshdesk|flight|concert|train|movie|boarding)\b/i.test(text)) return null;
  const ticket = what.replace(/(?:^|\s)(?:(?:on|in|from) )?(?:halo(?:\s*psa)?|cordon)(?=\s|$)/ig, " ")
    .replace(/\bticket\b\s*(?:(?:number|titled as|titled|called|named|for|about|regarding|with (?:the )?title)\b\s*)?[#:\-]?\s*(?:(?:an?|the)\s+)?/i, " ")
    .replace(/["“”]/g, "").replace(/\s+/g, " ").trim().replace(/^(?:a|the) /i, "");
  if (!ticket || /^(?:list|queue|screen|page|window|current|selected|last|first|this|that|it|open)$/i.test(ticket)) return null;
  return { app: "halo", query: ticket, explicit: halo.test(what) };
}

function words(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function matches(row: UiElementMark, target: Target) {
  if (!rows.has(row.role) || !safeControlLabel(row.name) || unsafeAction.test(row.name)) return false;
  if (target.app === "teams" && /\b(?:call|mute|unmute|block|leave|invite|join|delete|remove)\b/i.test(row.name) &&
      (row.role === "Button" || row.role === "Link")) return false;
  const query = words(target.query);
  const name = words(row.name);
  if (!query.length || !query.every(token => name.includes(token))) return false;
  if (target.app === "teams") {
    // Avoid a message preview that merely mentions a different person.
    const person = name.slice(name[0] === "chat" && name[1] === "with" ? 2 : 0);
    return query.every((token, i) => person[i] === token);
  }
  return true;
}

function searchBox(row: UiElementMark) {
  return ["Edit", "ComboBox"].includes(row.role) && safeControlLabel(row.name) &&
    /^(?:global )?(?:search|find|filter)(?: (?:for )?(?:tickets?|people|chats?|teams|messages|contacts|anything|everything|box|field|here|by .+))?(?:\s*(?:…|\.{3}|\(ctrl\+k\)))?$/i.test(row.name.trim());
}

function candidates(snapshot: DesktopAwareness, target: Target, search: boolean) {
  return (snapshot.uiElements ?? []).filter(row => search ? searchBox(row) : matches(row, target));
}

function ambiguity(target: Target, count: number) {
  return target.app === "teams"
    ? "I found " + count + " matching Teams entries. Give me the full name, or point and say “click here”."
    : "I found " + count + " matching tickets. Give me the ticket number or more of the title.";
}

// Use the original application token for the second look, even when the
// confirmation moved focus to the HUD or the pointer is on a different display.
async function selectControl(
  snapshot: DesktopAwareness, target: Target, row: UiElementMark, search: boolean, controls: TaskControls,
) {
  const point = screenPoint(snapshot, row.absX, row.absY);
  if (!snapshot.windowToken || !point) throw new Error("I couldn’t verify that window. Please try again.");
  const verify = recheckControl(snapshot, row, true, undefined, current => {
    const hits = candidates(current, target, search);
    return hits.length === 1 && hits[0].absX === row.absX && hits[0].absY === row.absY;
  });
  await performAction({
    kind: search ? "click_and_type" : "click",
    ...desktopInputPoint(point),
    label: row.name,
    ...(search && { text: target.query, clearFirst: true, pressEnter: target.app === "halo" }),
  }, controls, verify, snapshot.windowToken, search ? (target.app === "halo" ? "haloSearch" : "teamsSearch") : "direct");
}

export async function namedAppAction(
  text: string, controls: TaskControls, allowActions: boolean,
): Promise<string | null> {
  const target = parseTarget(text);
  if (!target) return null;
  if (!allowActions) return DESKTOP_ACTIONS_OFF;
  if (controls.isCancelled()) return "Stopped.";
  if (!safeControlLabel(target.query) || target.query.length > 140 || !words(target.query).length ||
      /^(?:this person|that person|them|him|her|someone|anyone|it)$/i.test(target.query)) {
    return target.app === "teams" ? "Whose Teams chat should I open?" : "Which ticket number or title should I look for?";
  }
  const hint = "__controls__:app:" + target.app;
  const app = target.app === "teams" ? "Teams" : "Halo";
  let snapshot: DesktopAwareness;
  try {
    snapshot = await inspectDesktopAwareness(hint, true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (reason.includes("No matching app") && !target.explicit) return null;
    if (reason.includes("Multiple matching")) return "I see multiple " + app + " windows. Leave the one you want visible and try again.";
    return "I couldn’t check " + app + ". Bring its window into view and try again.";
  }
  if (controls.isCancelled()) return "Stopped.";
  if (snapshot.privacyBlocked) return "Screen reading paused for privacy.";
  if (!snapshot.windowToken) return "I couldn’t verify the " + app + " window. Please try again.";
  let hits = candidates(snapshot, target, false);
  if (hits.length > 1) return ambiguity(target, hits.length);
  if (hits.length === 0) {
    const fields = candidates(snapshot, target, true);
    if (fields.length > 1) return "I see several search fields in " + app + ". Point out the one to use.";
    if (!fields.length) {
      // Let the vision planner inspect a custom-drawn ticket queue.
      if (target.app === "halo") return null;
      return "I couldn’t identify the Teams search box. Show the chat list and try again.";
    }
    const before = await desktopReadiness();
    const searchedWindow = snapshot.windowToken;
    await selectControl(snapshot, target, fields[0], true, controls);
    await settleDesktop(before, "results", controls.isCancelled);
    if (controls.isCancelled()) return "Stopped.";
    snapshot = await inspectDesktopAwareness(hint, true);
    if (controls.isCancelled()) return "Stopped.";
    if (snapshot.privacyBlocked) return "Screen reading paused for privacy.";
    if (snapshot.windowToken !== searchedWindow) return "The search window changed. Please try again.";
    hits = candidates(snapshot, target, false);
    if (!hits.length) return "I searched " + app + " but couldn’t verify a matching result. Try a more specific name or title.";
    if (hits.length > 1) return ambiguity(target, hits.length);
  }
  await selectControl(snapshot, target, hits[0], false, controls);
  return "Done.";
}
