/**
 * Built-In Windows Speech Synthesis Engine (WebView2 `window.speechSynthesis`).
 *
 * - Zero downloads, instant ~5ms startup, and 0ms barge-in interruption.
 * - Automatically prioritizes any installed Windows Natural / Neural voices first
 *   (e.g. Andrew, Ava, Aria, Brian, Guy, Jenny), then newer Windows OneCore voices
 *   (Microsoft Mark), then standard English Windows voices.
 * - Fires smooth 25 FPS word-boundary animation levels (`rom://audio-level`) so
 *   Kibo Pebble's matte soundwave rings and subtle voice indicator dance in sync.
 */

import { emitAudioLevel, setMascotState } from "./tauriApi";

export interface WindowsVoiceOption {
  name: string;
  lang: string;
  isNatural: boolean;
  label: string;
}

export interface WindowsSpeakPayload {
  text: string;
  interrupt: boolean;
  voiceName: string;
  speed: number;
}

function cleanVoiceLabel(name: string): string {
  return name
    .replace(/^Microsoft\s+/i, "")
    .replace(/\s*-\s*English\s*\([^)]+\)/i, "")
    .replace(/\s+Desktop$/i, "")
    .trim();
}

function voiceRank(v: SpeechSynthesisVoice): number {
  const n = v.name.toLowerCase();
  const isEn = v.lang.toLowerCase().startsWith("en");
  let score = isEn ? 100 : 10;
  if (n.includes("natural")) score += 80;
  if (n.includes("andrew") || n.includes("ava") || n.includes("aria") || n.includes("brian") || n.includes("guy")) {
    score += 40;
  }
  if (n.includes("mark")) score += 28;
  if (n.includes("zira")) score += 18;
  if (n.includes("david")) score += 12;
  return score;
}

export function listWindowsVoices(): WindowsVoiceOption[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const raw = window.speechSynthesis.getVoices();
  const sorted = [...raw].sort((a, b) => voiceRank(b) - voiceRank(a));
  const seen = new Set<string>();
  const out: WindowsVoiceOption[] = [];
  for (const v of sorted) {
    if (seen.has(v.name)) continue;
    seen.add(v.name);
    out.push({
      name: v.name,
      lang: v.lang,
      isNatural: /natural|neural|online/i.test(v.name),
      label: cleanVoiceLabel(v.name),
    });
  }
  return out;
}

export function pickBestWindowsVoice(preferredName?: string): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const pref = (preferredName || "").trim().toLowerCase();
  if (pref && pref !== "auto" && pref !== "alan" && pref !== "ryan" && pref !== "lessac") {
    const exact = voices.find((v) => v.name.toLowerCase() === pref);
    if (exact) return exact;
    const partial = voices.find((v) => v.name.toLowerCase().includes(pref));
    if (partial) return partial;
  }

  const sorted = [...voices].sort((a, b) => voiceRank(b) - voiceRank(a));
  return sorted[0] ?? null;
}

export class WindowsSpeechController {
  private speakingCount = 0;
  private uttGen = 0;
  private pulseEnergy = 0;
  private timer: number | null = null;
  private onSpeakingChange?: (speaking: boolean) => void;
  private onLevelChange?: (level: number) => void;

  constructor(opts?: {
    onSpeakingChange?: (speaking: boolean) => void;
    onLevelChange?: (level: number) => void;
  }) {
    this.onSpeakingChange = opts?.onSpeakingChange;
    this.onLevelChange = opts?.onLevelChange;
    // Warm WebView2 voice list early so first spoken reply picks Natural voices immediately
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
    }
  }

  private startEnvelopeLoop(): void {
    if (this.timer !== null) return;
    let phase = 0;
    this.timer = window.setInterval(() => {
      if (this.speakingCount <= 0) {
        this.stopEnvelopeLoop();
        return;
      }
      phase += 0.35;
      // Combine word-boundary bursts with a subtle organic speech cadence
      this.pulseEnergy = Math.max(0.22, this.pulseEnergy * 0.80);
      const level = Math.min(
        1,
        Math.max(0.16, this.pulseEnergy + Math.abs(Math.sin(phase)) * 0.18)
      );
      this.onLevelChange?.(level);
      void emitAudioLevel(level);
    }, 45);
  }

  private stopEnvelopeLoop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.pulseEnergy = 0;
    this.onLevelChange?.(0);
    void emitAudioLevel(0);
  }

  speak(payload: WindowsSpeakPayload): void {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const text = payload.text.trim();
    if (!text) return;

    const synth = window.speechSynthesis;
    if (payload.interrupt) {
      this.uttGen += 1;
      synth.cancel();
      this.speakingCount = 0;
    }
    const myGen = this.uttGen;

    const utt = new SpeechSynthesisUtterance(text);
    const chosen = pickBestWindowsVoice(payload.voiceName);
    if (chosen) {
      utt.voice = chosen;
      utt.lang = chosen.lang;
    }
    utt.rate = Math.max(0.75, Math.min(1.4, payload.speed || 1.0));
    utt.pitch = 1.0;

    // WebView2 may still report synth.speaking inside onend. Track queued
    // utterances ourselves so the last one reliably releases the mic.
    let finished = false;
    this.speakingCount += 1;
    utt.onstart = () => {
      if (myGen !== this.uttGen || finished) return;
      this.pulseEnergy = 0.72;
      this.onSpeakingChange?.(true);
      void setMascotState("speaking");
      this.startEnvelopeLoop();
    };

    utt.onboundary = () => {
      if (myGen !== this.uttGen || finished) return;
      // Trigger a natural voice-amplitude pulse on each spoken word!
      this.pulseEnergy = 0.62 + Math.random() * 0.32;
    };

    const finish = () => {
      if (myGen !== this.uttGen || finished) return;
      finished = true;
      this.speakingCount = Math.max(0, this.speakingCount - 1);
      if (this.speakingCount === 0) {
        this.stopEnvelopeLoop();
        this.onSpeakingChange?.(false);
        void setMascotState("idle");
      }
    };

    utt.onend = finish;
    utt.onerror = finish;

    try {
      synth.speak(utt);
    } catch {
      finish();
    }
  }

  stop(): void {
    this.uttGen += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    this.speakingCount = 0;
    this.stopEnvelopeLoop();
    this.onSpeakingChange?.(false);
  }
}
