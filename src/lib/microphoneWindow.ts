import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { claimMicrophone, isTauriRuntime, onRomEvent } from "./tauriApi";
import type { LocalLiveVoiceSession } from "./liveVoice";

type Owner = "hud" | "mascot";
const HUD_CLOSING = "rom-hud-closing";

// Native speech enters "speaking" before synthesis. Both Windows and neural
// voices publish a playback envelope after output starts, while input is gated.
export class SpokenApproval {
  queued = false;
  speaking = false;
  private played = false;

  get available(): boolean {
    return this.queued && this.played;
  }

  observeLevel(level: number): boolean {
    if (!this.speaking || this.played || !(level > 0)) return false;
    this.played = true;
    return this.available;
  }
}

// Stop synchronously before awaiting the native hide or leaving full view.
export function notifyHudClosing(): void {
  window.dispatchEvent(new Event(HUD_CLOSING));
}

export function onMicrophoneHidden(owner: Owner, release: () => void): () => void {
  let disposed = false;
  const stop = () => { if (!disposed) release(); };
  const visibility = () => { if (document.hidden) stop(); };
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", stop);
  if (owner === "hud") window.addEventListener(HUD_CLOSING, stop);
  const hidden = onRomEvent("rom://" + owner + "-hidden", stop);
  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", stop);
    if (owner === "hud") window.removeEventListener(HUD_CLOSING, stop);
    void hidden.then((off) => off());
  };
}

export async function microphoneVisible(): Promise<boolean> {
  if (!isTauriRuntime()) return !document.hidden;
  try {
    const win = getCurrentWindow();
    return await win.isVisible() && !await win.isMinimized();
  } catch {
    return false;
  }
}

// Check both sides of the IPC handoff. A late permission grant must never
// bring back a session that was stopped, hidden, or replaced in the meantime.
export async function startVisibleMicrophone(
  owner: Owner,
  session: LocalLiveVoiceSession,
  current: () => boolean,
): Promise<boolean> {
  if (!await microphoneVisible() || !current()) return false;
  await claimMicrophone(owner);
  if (!current() || !await microphoneVisible() || !current()) return false;
  await session.start();
  return current() && await microphoneVisible() && current();
}

// A Windows double-click is measured between button-down events. Cancel
// on the second press, even if the user holds it past the system delay.
export class MascotGesture {
  private revision = 0;
  private timer?: number;
  private origin?: { x: number; y: number };

  cancel(): void {
    this.revision++;
    this.origin = undefined;
    window.clearTimeout(this.timer);
    this.timer = undefined;
  }

  press(button: number, detail: number, x: number, y: number): void {
    this.cancel();
    if (button === 0 && detail < 2) this.origin = { x, y };
  }

  startDrag(buttons: number, x: number, y: number): boolean {
    if (!this.origin || !(buttons & 1)) return false;
    if (Math.hypot(x - this.origin.x, y - this.origin.y) <= 4) return false;
    this.cancel();
    return true;
  }

  async click(button: number, detail: number, single: () => void): Promise<void> {
    if (!this.origin || button !== 0 || detail > 1) return;
    this.origin = undefined;
    const revision = this.revision;
    const interval = isTauriRuntime()
      ? await invoke<number>("get_double_click_ms").catch(() => 5000)
      : 500;
    if (revision !== this.revision) return;
    // Leave one event-loop frame for a button-down already queued by Windows.
    const delay = Number.isFinite(interval) && interval > 0 ? interval : 5000;
    this.timer = window.setTimeout(() => {
      if (revision !== this.revision) return;
      this.timer = undefined;
      single();
    }, delay + 32);
  }
}
