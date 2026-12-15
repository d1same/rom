import { useCallback, useEffect, useRef, useState } from "react";
import type { RomSettings } from "../../types/rom";
import { inspectDesktopAwareness } from "../tauriApi";
import { ConfirmationGate, type Proposal, type TaskControls } from "./confirmation";
import { ForegroundFollow, type FollowState } from "./foreground";
import { ControlGuide } from "./guidance";
import { ScreenWatch } from "./screens";

export function useAssistantSession(settings: RomSettings, notify: (message: string) => void) {
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [watchPhrase, setWatchPhrase] = useState<string | null>(null);
  const [followState, setFollowState] = useState<FollowState>("off");
  const [follow] = useState(() => new ForegroundFollow(setFollowState));
  const [guide] = useState(() => new ControlGuide());
  const [confirmation] = useState(() => new ConfirmationGate(setProposal));
  const current = useRef({ settings, notify });
  current.current = { settings, notify };
  const [watch] = useState(() => new ScreenWatch(
    () => inspectDesktopAwareness("all screens", true),
    (message) => current.current.notify(message),
    setWatchPhrase,
  ));

  useEffect(() => () => {
    confirmation.cancel();
    watch.stop();
    follow.stop();
  }, [confirmation, follow, watch]);

  useEffect(() => {
    confirmation.cancel();
    guide.reset();
  }, [confirmation, guide, settings.allowActions, settings.askBeforeAction]);

  const taskControls = useCallback((
    isCancelled: () => boolean,
    prompt: (text: string) => void,
    resume: () => void,
  ): TaskControls => {
    return {
      get askBeforeAction() { return current.current.settings.askBeforeAction; },
      isCancelled,
      canLearn: () => current.current.settings.memoryEnabled && current.current.settings.memoryAutoLearn,
      canRecall: () => current.current.settings.memoryEnabled,
      async confirm(summary) {
        if (isCancelled()) return false;
        const decision = confirmation.request(summary);
        prompt(summary);
        const ok = await decision;
        if (isCancelled()) return false;
        resume();
        return ok;
      },
    };
  }, [confirmation]);

  return { confirmation, proposal, watch, watchPhrase, taskControls, guide, follow, followState };
}
