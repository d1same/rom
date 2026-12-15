import { useEffect, useState } from "react";
import { AudioLines, Keyboard, ScanText, Shield, Square } from "lucide-react";
import type { FollowState } from "../../lib/assistant/foreground";
import { setHudSessionActive, stopSession } from "../../lib/tauriApi";

const labels: Record<FollowState, string> = {
  off: "Follow screen", starting: "Reading…", ready: "Following",
  changed: "Text changed", private: "Privacy pause", unavailable: "Waiting for text",
};

interface Props {
  voice: "off" | "starting" | "listening" | "capturing" | "transcribing";
  following: FollowState;
  active: boolean;
  disabled: boolean;
  onVoice: () => void;
  onFollow: () => void;
  onStop: () => void;
}

export function SessionControls({ voice, following, active, disabled, onVoice, onFollow, onStop }: Props) {
  const [shortcut, setShortcut] = useState(false);
  const listening = voice !== "off";
  const reading = following !== "off";
  useEffect(() => {
    let current = true;
    void setHudSessionActive(active).then(ready => { if (current) setShortcut(ready); });
    return () => { current = false; };
  }, [active]);
  useEffect(() => () => { void setHudSessionActive(false); }, []);

  useEffect(() => {
    const changeMode = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "d" || !e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      if (!disabled && !e.repeat) onVoice();
    };
    window.addEventListener("keydown", changeMode);
    return () => window.removeEventListener("keydown", changeMode);
  }, [disabled, onVoice]);

  const button = "flex items-center gap-1.5 px-2 h-7 rounded-lg whitespace-nowrap cursor-pointer hover:bg-[var(--rom-bg-hover)] disabled:opacity-50 disabled:cursor-default transition-colors";
  const selected = " bg-[var(--rom-accent-soft)] text-[var(--rom-accent)]";
  return (
    <div className="flex items-center shrink-0 gap-1 text-[11px] font-medium text-[var(--rom-text-sec)]" role="group" aria-label="Session controls">
      <button type="button" disabled={disabled} onClick={onVoice} className={button + (listening ? selected : "")}
        aria-pressed={listening} aria-label={listening ? "Stop live voice" : "Start live voice"} aria-keyshortcuts="Control+d"
        title={(listening ? "Switch to typing and keep this task" : "Start hands-free voice") + " (Ctrl+D)"}>
        {listening ? <Keyboard size={15} /> : <AudioLines size={15} />}
        {listening ? <span role="status">
          {voice === "capturing" ? "Hearing you…" : voice === "starting" ? "Starting mic…" :
            voice === "transcribing" ? "Transcribing…" : "Listening…"}
        </span> : <>Voice <span aria-hidden className="hidden min-[390px]:inline text-[10px] opacity-75">Ctrl D</span></>}
      </button>
      <button type="button" aria-pressed={reading} onClick={onFollow} className={button + (reading ? selected : "")}
        aria-label={reading ? "Stop following screen" : "Follow screen"}
        title={reading ? "Stop reading and forget both snapshots" : "Read the active window’s text on this PC for ten minutes. Ask “What changed?”"}>
        {following === "private" ? <Shield size={14} /> : <ScanText size={14} />}
        <span role="status">{labels[following]}</span>
      </button>
      <button type="button" className={button + " ml-auto" + (active ? " text-[var(--rom-danger,#ee786d)]" : "")}
        onClick={() => void stopSession().then(stopped => { if (!stopped) onStop(); })}
        aria-label="Stop all activity" title={"Stop all tasks, voice and screen reading" + (shortcut ? " (Ctrl+Alt+Backspace)" : "")}>
        <Square size={10} fill="currentColor" /> Stop all
      </button>
    </div>
  );
}
