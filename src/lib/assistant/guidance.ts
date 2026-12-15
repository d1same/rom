import {
  DESKTOP_ACTIONS_OFF, desktopInputPoint, locateVisualTargetWithAI, pointedControl, recheckControl, type DesktopCommandIntent, type LocatedTarget,
} from "../jarvisBrain";
import type { DesktopAwareness } from "../../types/rom";
import { inspectDesktopAwareness, showScreenOverlay } from "../tauriApi";
import { combineTyping, performAction, type TaskControls } from "./confirmation";

type VisualCommand = Exclude<DesktopCommandIntent, { kind: "direct_action" }>;
type Highlight = { name: string; role: string; windowLabel: string; windowToken?: string | null; until: number };

export function isPointerQuestion(text: string): boolean {
  const question = text.trim().replace(/\s+/g, " ")
    .replace(/^(?:(?:hey )?(?:rom|kibo)[, ]+)?(?:(?:can|could|would) you )?(?:please )?(?:tell me )?/i, "")
    .replace(/[?!.]+$/, "");
  return /^(?:what|(?:what|which) (?:button|link|control|field|tab|icon))(?:(?: is|['’]s) (?:under|beneath) (?:my|the) (?:mouse(?: pointer)?|pointer|cursor)| (?:am i|i['’]m|i am) (?:pointing (?:at|to)|hovering (?:over|on))| is my (?:cursor|mouse|pointer) (?:over|on))$/i.test(question);
}

const roleNames: Record<string, string> = {
  Edit: "text field", ComboBox: "combo box", Button: "button", Link: "link", Tab: "tab",
  MenuItem: "menu item", CheckBox: "checkbox", Radio: "radio button",
};

function showTarget(loc: LocatedTarget) {
  return showScreenOverlay({
    durationMs: 5500,
    items: [{ kind: "ring", x: loc.normX, y: loc.normY, radius: 38, label: loc.label, color: "#7ca396" }],
  });
}

export function isGuidedClick(text: string): boolean {
  return /^(?:(?:can|could|would) you |please )?(?:now )?click (?:on )?(?:it|that|that one|the highlighted (?:one|button))(?: for me| please)?[.!?]*$/i.test(text.trim());
}

// A highlight can name a control for one follow-up. Never cache its coordinates or image.
export class ControlGuide {
  private highlight: Highlight | null = null;

  reset(): void { this.highlight = null; }

  private remember(snapshot: DesktopAwareness, loc: LocatedTarget, allowActions: boolean): string {
    const mark = loc.mark;
    if (!allowActions || !mark?.name || !snapshot.inspectedLabel ||
        snapshot.uiElements?.filter((el) => el.name === mark.name).length !== 1) return "";
    this.highlight = { name: mark.name, role: mark.role, windowLabel: snapshot.inspectedLabel, windowToken: snapshot.windowToken, until: Date.now() + 45_000 };
    return " You can say “click it”.";
  }

  // No screenshot leaves the native process on this path. Fall through to the
  // regular vision question when a chart, canvas or picture has no accessible name.
  async identifyPointer(controls: TaskControls, allowActions: boolean): Promise<string | null> {
    this.reset();
    if (controls.isCancelled()) return "Stopped.";
    const snapshot = await inspectDesktopAwareness("__controls__", true).catch(() => null);
    if (controls.isCancelled()) return "Stopped.";
    if (!snapshot) return null;
    if (snapshot.privacyBlocked) return "Screen reading paused for privacy.";
    if (snapshot.cursorOnRom) return "Your pointer is on Rom. Move it over a control, then ask again.";
    const loc = pointedControl(snapshot);
    if (loc === "sensitive") return "I can’t read out this control’s sensitive label.";
    if (!loc?.mark) return null;
    await showTarget(loc);
    if (controls.isCancelled()) return "Stopped.";
    const kind = roleNames[loc.mark.role] || "control";
    return "You’re pointing at the “" + loc.label + "” " + kind + "." + this.remember(snapshot, loc, allowActions);
  }

  async pointOrAct(cmd: VisualCommand, controls: TaskControls, allowActions: boolean): Promise<string> {
    const followUp = cmd.kind === "visual_action" && isGuidedClick("click " + cmd.targetDesc);
    const previous = this.highlight;
    this.reset();
    if (cmd.kind === "visual_action" && !allowActions) return DESKTOP_ACTIONS_OFF;
    if (followUp && (!previous || previous.until < Date.now())) return "Please point out the control by name first.";
    if (controls.isCancelled()) return "Stopped.";
    const hint = previous?.windowToken ? "__controls__:" + previous.windowToken : "__controls__";
    const snapshot = await inspectDesktopAwareness(followUp ? hint : "__agent__", true);
    if (controls.isCancelled()) return "Stopped.";
    if (snapshot.privacyBlocked) return "Screen reading paused for privacy.";
    const name = followUp && previous ? previous.name : cmd.targetDesc;
    if (followUp && previous) {
      const hits = snapshot.uiElements?.filter((el) => el.name === name) ?? [];
      const changed = previous.windowToken ? snapshot.windowToken !== previous.windowToken : snapshot.inspectedLabel !== previous.windowLabel;
      if (changed || !snapshot.inspectedLabel ||
          hits.length !== 1 || hits[0].role !== previous.role || previous.until < Date.now()) {
        return "The window or control changed. Please point it out again.";
      }
    }
    const loc = await locateVisualTargetWithAI(name, snapshot, followUp);
    if (controls.isCancelled()) return "Stopped.";
    if (loc && "problem" in loc) return loc.problem;
    if (!loc?.found) return "I couldn’t find that control in this window. Try its full name or point and say “click here”.";
    await showTarget(loc);
    if (controls.isCancelled()) return "Stopped.";
    if (cmd.kind === "visual_highlight") {
      return "I highlighted " + loc.label + "." + this.remember(snapshot, loc, allowActions);
    }
    if (cmd.thenType && loc.mark && !["Edit", "ComboBox"].includes(loc.mark.role)) {
      return "That control isn’t a text field. Please choose a field to type into.";
    }
    const req = combineTyping({
      kind: cmd.actionType, label: loc.label,
      ...desktopInputPoint({ ...loc, overlayX: loc.normX, overlayY: loc.normY }),
    }, cmd.thenType);
    const verify = loc.mark && recheckControl(snapshot, loc.mark, followUp, loc.matchedDescription);
    const review = followUp || !loc.mark || loc.requireApproval;
    const result = await performAction(req, review ? { ...controls, askBeforeAction: true } : controls, verify, snapshot.windowToken);
    return result.message || "Done.";
  }
}
