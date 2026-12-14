import { locateVisualTargetWithAI, type DesktopCommandIntent } from "../jarvisBrain";
import { inspectDesktopAwareness, showScreenOverlay } from "../tauriApi";
import { combineTyping, performAction, type TaskControls } from "./confirmation";

type VisualCommand = Exclude<DesktopCommandIntent, { kind: "direct_action" }>;
type Highlight = { name: string; role: string; windowLabel: string; until: number };

export function isGuidedClick(text: string): boolean {
  return /^(?:(?:can|could|would) you |please )?(?:now )?click (?:on )?(?:it|that|that one|the highlighted (?:one|button))(?: for me| please)?[.!?]*$/i.test(text.trim());
}

// A highlight can name a control for one follow-up. Never cache its coordinates or image.
export class ControlGuide {
  private highlight: Highlight | null = null;

  reset(): void { this.highlight = null; }

  async pointOrAct(cmd: VisualCommand, controls: TaskControls, allowActions: boolean): Promise<string> {
    const followUp = cmd.kind === "visual_action" && isGuidedClick("click " + cmd.targetDesc);
    const previous = this.highlight;
    this.reset();
    if (followUp && (!previous || previous.until < Date.now())) return "Please point out the control by name first.";
    if (controls.isCancelled()) return "Stopped.";
    const snapshot = await inspectDesktopAwareness("__agent__", true);
    if (controls.isCancelled()) return "Stopped.";
    if (snapshot.privacyBlocked) return "Screen reading paused for privacy.";
    const name = followUp && previous ? previous.name : cmd.targetDesc;
    if (followUp && previous) {
      const hits = snapshot.uiElements?.filter((el) => el.name === name) ?? [];
      if (snapshot.inspectedLabel !== previous.windowLabel || !snapshot.inspectedLabel ||
          hits.length !== 1 || hits[0].role !== previous.role || previous.until < Date.now()) {
        return "The window or control changed. Please point it out again.";
      }
    }
    const loc = await locateVisualTargetWithAI(name, snapshot, followUp);
    if (controls.isCancelled()) return "Stopped.";
    if (!loc?.found) return "I couldn’t identify a single matching control. Try a more specific name.";
    await showScreenOverlay({
      durationMs: 5500,
      items: [{ kind: "ring", x: loc.normX, y: loc.normY, radius: 38, label: loc.label, color: "#7ca396" }],
    });
    if (controls.isCancelled()) return "Stopped.";
    if (cmd.kind === "visual_highlight" || !allowActions) {
      const mark = snapshot.uiElements?.find((el) => el.absX === loc.absX && el.absY === loc.absY && el.name === loc.label);
      if (mark && allowActions && snapshot.inspectedLabel) {
        this.highlight = { name: mark.name, role: mark.role, windowLabel: snapshot.inspectedLabel, until: Date.now() + 45_000 };
        return "I highlighted " + loc.label + ". You can say “click it”.";
      }
      return "I highlighted " + loc.label + "." + (cmd.kind === "visual_action" ? " Desktop actions are off in Brain and Safety." : "");
    }
    const req = combineTyping({
      kind: cmd.actionType, x: loc.absX, y: loc.absY, label: loc.label,
    }, cmd.thenType);
    // A page can rearrange controls without changing its window title or bounds.
    const verifyHighlight = followUp && previous ? async () => {
      const fresh = await inspectDesktopAwareness("__agent__", true);
      const hits = fresh.uiElements?.filter((el) => el.name === previous.name) ?? [];
      if (fresh.privacyBlocked || fresh.inspectedLabel !== previous.windowLabel ||
          hits.length !== 1 || hits[0].role !== previous.role ||
          hits[0].absX !== loc.absX || hits[0].absY !== loc.absY) {
        throw new Error("The highlighted control moved or changed. Please point it out again.");
      }
    } : undefined;
    const result = await performAction(req, followUp ? { ...controls, askBeforeAction: true } : controls, verifyHighlight);
    return result.message || "Done.";
  }
}
