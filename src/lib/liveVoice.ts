/**
 * Live voice controller for the mascot and HUD.
 *
 * - Captures microphone audio with echo cancellation & noise suppression via WebAudio.
 * - Streams real-time normalized RMS amplitude (`0..1`) to Kibo's acoustic halo rings (`rom://audio-level`).
 * - Keeps the mic gated through playback and its echo tail. Kibo can interrupt playback.
 * - Silence-detected utterances are encoded to 16 kHz mono 16-bit PCM WAV in RAM and
 *   transcribed locally via `transcribe_wav_base64` (built-in `whisper.cpp` / Windows SAPI).
 */

import { emitAudioLevel, getVoiceStatus, logFrontendDiag, transcribeWavBase64 } from "./tauriApi";

const POST_SPEAK_COOLDOWN_MS = 650;
const PLAYBACK_CHECK_MS = 2500;
const CONFIRMATION_END_MS = 480;
const BRIEF_REQUEST_END_MS = 680;
const SHORT_SILENCE_END_MS = 950;
const LONG_SILENCE_END_MS = 1250;
const MAX_UTTERANCE_MS = 15000;
const MIN_VOICED_MS = 120;
const PRE_ROLL_MS = 260;
const INITIAL_NOISE_FLOOR = 0.0035;

async function withMicDeadline<T>(request: Promise<T>, ms: number, message: string, signal: AbortSignal): Promise<T> {
  let timer: number | undefined;
  let abort = () => {};
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      abort = () => reject(new Error("Microphone start cancelled."));
      signal.addEventListener("abort", abort, { once: true });
      timer = window.setTimeout(() => reject(new Error(message)), ms);
    })]);
  } finally {
    signal.removeEventListener("abort", abort);
    window.clearTimeout(timer);
  }
}

function micStartError(error: unknown): Error {
  if (!(error instanceof Error)) return new Error("Couldn’t start the microphone. Try again.");
  switch (error.name) {
    case "NotAllowedError":
    case "SecurityError":
      return new Error("Allow mic access for desktop apps in Windows Settings → Privacy & security → Microphone, then retry.");
    case "NotFoundError":
      return new Error("No microphone found. Connect an input device.");
    case "NotReadableError":
    case "AbortError":
      return new Error("Mic unavailable. Check Windows Sound → Input and close other apps using the microphone.");
    default:
      return error;
  }
}

export interface LiveVoiceCallbacks {
  onUtterance: (transcript: string) => void;
  /** Recheck native visibility before a late transcript can start a task. */
  canDeliver?: () => Promise<boolean>;
  /** Busy-turn speech is isolated from normal prompts and approval handling. */
  onInterruption?: (transcript: string) => void;
  onStatusChange: (status: "off" | "listening" | "capturing" | "transcribing") => void;
  onError: (message: string) => void;
}

// Test the live microphone and speaker locally even if the answer provider is offline.
export function voiceCheckReply(transcript: string): string | null {
  const text = transcript.trim().replace(/\s+/g, " ");
  return /^(?:(?:hey|hello)[, ]+)?(?:(?:rom|kibo|keybo)[, .]+)?(?:can you hear me(?: now)?|(?:mic|microphone) (?:test|check))[.!?]*$/i.test(text)
    ? "I can hear you."
    : null;
}

/** Only a standalone spoken request should end the session, including during confirmation. */
export function isStopVoiceRequest(text: string): boolean {
  const command = text.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ")
    .replace(/^(?:hey[, ]+)?(?:rom|kibo|keybo)[, ]+/i, "").replace(/^please[, ]+/i, "")
    .replace(/[, ]+please$/i, "").trim();
  return /^(?:stop listening|stop (?:live )?voice|turn (?:the )?mic(?:rophone)? off|turn off (?:the )?mic(?:rophone)?|go to sleep)$/i.test(command);
}

function resampleTo16k(samples: Float32Array, inputRate: number): Int16Array {
  const targetRate = 16000;
  if (inputRate === targetRate) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  // Linear upsampling for 8 kHz / 11.025 kHz Bluetooth HFP headsets so Whisper never receives 2x chipmunk audio!
  if (inputRate < targetRate) {
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.round(samples.length / ratio));
    const out = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const srcPos = i * ratio;
      const idx = Math.floor(srcPos);
      const frac = srcPos - idx;
      const s0 = samples[Math.min(idx, samples.length - 1)] ?? 0;
      const s1 = samples[Math.min(idx + 1, samples.length - 1)] ?? s0;
      const v = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / targetRate;
  const outLen = Math.floor(samples.length / ratio);
  const out = new Int16Array(outLen);
  let offset = 0;
  for (let i = 0; i < outLen; i++) {
    const nextOffset = Math.min(samples.length, Math.round((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = offset; j < nextOffset; j++) {
      sum += samples[j];
      count++;
    }
    const avg = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offset = nextOffset;
  }
  return out;
}

function encodeWav16kBase64(pcm16: Int16Array): string {
  // Give short answers a full second of PCM for local recognition. The
  // unwritten tail of the ArrayBuffer is silence, with no real-time wait.
  const byteLength = Math.max(16000, pcm16.length) * 2;
  const buf = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, byteLength, true);

  let off = 44;
  for (let i = 0; i < pcm16.length; i++, off += 2) {
    view.setInt16(off, pcm16[i], true);
  }

  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return window.btoa(bin);
}

export class LocalLiveVoiceSession {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private generation = 0;
  private running = false;
  private transcribing = false;
  private assistantSpeaking = false;
  private assistantBusy = false;
  private awaitingConfirmation = false;
  private turnRevision = 0;
  private lastInterruption: { key: string; at: number } | null = null;
  private playbackRevision = 0;
  private nextPlaybackCheckMs = 0;
  private speakingEndedAtMs = -Infinity;
  private noiseFloor = INITIAL_NOISE_FLOOR;
  private quietMic = false;
  private inputCheck: number | undefined;
  private dictationDeadline: number | undefined;
  private startup: AbortController | null = null;
  private speechActive = false;
  private elapsedMs = 0;
  private voicedMs = 0;
  private silentMs = 0;
  private quietMs = 0;
  private chunks: Float32Array[] = [];
  private preRoll: Float32Array[] = [];
  private lastEmitMs = 0;
  private lastEmittedLevel = 0;
  private cb: LiveVoiceCallbacks;

  constructor(callbacks: LiveVoiceCallbacks, private readonly mode: "live" | "once" = "live") {
    this.cb = callbacks;
  }

  private resetCapture(): void {
    this.speechActive = false;
    this.chunks = [];
    this.preRoll = [];
    this.elapsedMs = 0;
    this.voicedMs = 0;
    this.silentMs = 0;
    this.quietMs = 0;
    this.quietMic = false;
  }

  private invalidateTurn(): void {
    // In-flight STT may finish after a prompt, task, or playback transition.
    // Discard its result without blocking capture for the new turn.
    this.turnRevision++;
    this.transcribing = false;
    this.lastInterruption = null;
    this.resetCapture();
  }

  /** Prompt context changes timing only. Approval still requires the recognized words. */
  setAwaitingConfirmation(awaiting: boolean): void {
    if (awaiting !== this.awaitingConfirmation) this.invalidateTurn();
    this.awaitingConfirmation = awaiting;
  }

  private endOfSpeechDelay(): number {
    const span = this.elapsedMs - this.silentMs;
    const pauses = span - this.voicedMs;
    // A clear, compact reply can finish early. A hesitation, correction
    // or noisy tail keeps the normal pause budget for continuing speech.
    if (this.voicedMs >= MIN_VOICED_MS && pauses < 220 && this.quietMs >= 240) {
      if ((this.awaitingConfirmation || this.assistantBusy) && span <= 850) return CONFIRMATION_END_MS;
      if (span <= 1150) return BRIEF_REQUEST_END_MS;
    }
    return this.elapsedMs >= 2600 ? LONG_SILENCE_END_MS : SHORT_SILENCE_END_MS;
  }

  /** Prevents Rom's own external TTS speaker output from triggering false self-cutoff or echo transcription. */
  setAssistantSpeaking(speaking: boolean): void {
    if (this.mode === "once" && this.transcribing) return;
    const now = performance.now();
    if (this.assistantSpeaking && !speaking) {
      this.speakingEndedAtMs = now;
    }
    this.playbackRevision++;
    this.assistantSpeaking = speaking;
    if (speaking) {
      this.nextPlaybackCheckMs = now + PLAYBACK_CHECK_MS;
      this.invalidateTurn();
    }
  }

  // A missed idle event must not strand the mic. A long reply must not unlock
  // it either. A newer speaking event always wins over an in-flight status read.
  private async checkPlayback(): Promise<void> {
    const revision = this.playbackRevision;
    const status = await getVoiceStatus().catch(() => null);
    if (!this.running || revision !== this.playbackRevision || !status) return;
    const synth = window.speechSynthesis;
    const playing = status.isSpeaking || !!synth?.speaking || !!synth?.pending;
    if (playing === this.assistantSpeaking) return;
    this.setAssistantSpeaking(playing);
    if (!playing && !this.assistantBusy && !this.transcribing) {
      this.cb.onStatusChange("listening");
    }
  }

  /** Busy sessions accept only opt-in interruption transcripts. */
  setAssistantBusy(busy: boolean): void {
    if (busy || this.assistantBusy !== busy) this.invalidateTurn();
    this.assistantBusy = busy;
    if (busy) this.awaitingConfirmation = false;
  }

  async start(): Promise<void> {
    if (this.running || this.startup) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access is not available in this WebView.");
    }

    const generation = ++this.generation;
    this.startup = new AbortController();
    const { signal } = this.startup;
    const request = navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    let stream: MediaStream;
    try {
      stream = await withMicDeadline(request, 20000, "Mic request timed out. Allow access and retry.", signal);
    } catch (err) {
      // A permission prompt can resolve after the user has already started over.
      void request.then((late) => late.getTracks().forEach((t) => t.stop())).catch(() => {});
      if (generation !== this.generation) return;
      this.startup = null;
      logFrontendDiag("VOICE_UI", "Microphone request failed: " + (err instanceof Error ? err.name : "unknown"));
      throw micStartError(err);
    }
    if (generation !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    for (const track of stream.getAudioTracks()) {
      track.onended = () => {
        if (generation !== this.generation) return;
        this.cb.onError("Microphone disconnected. Reconnect and start voice again.");
        this.stop();
      };
    }

    let ctx: AudioContext;
    let proc: ScriptProcessorNode;
    try {
      ctx = new AudioContext();
      this.ctx = ctx;
      if (ctx.state === "suspended") {
        await withMicDeadline(ctx.resume(), 4000, "Audio paused. Click the mic again to retry.", signal);
        if (generation !== this.generation) return;
      }
      if (ctx.state !== "running" || !stream.getAudioTracks().some((t) => t.readyState === "live")) {
        throw new Error("Microphone unavailable. Check the input device and try again.");
      }
      this.sourceNode = ctx.createMediaStreamSource(stream);
      // Keep frames close to 40 ms even on low-rate Bluetooth headsets.
      const frameSize = Math.min(16384, Math.max(256, 2 ** Math.round(Math.log2(ctx.sampleRate * 0.04))));
      proc = ctx.createScriptProcessor(frameSize, 1, 1);
      this.processor = proc;
      this.silentGain = ctx.createGain();
      this.silentGain.gain.value = 0;
      this.sourceNode.connect(proc);
      proc.connect(this.silentGain);
      this.silentGain.connect(ctx.destination);
    } catch (err) {
      if (generation !== this.generation) return;
      this.releaseResources();
      throw err;
    }

    this.startup = null;
    this.running = true;
    this.noiseFloor = INITIAL_NOISE_FLOOR;
    this.resetCapture();
    if (!this.assistantBusy) this.cb.onStatusChange("listening");
    void this.checkPlayback();

    if (this.mode === "once") {
      const expire = () => {
        if (generation !== this.generation || this.transcribing) return;
        this.cb.onError("Dictation timed out. Click the mic to try again.");
        this.stop();
      };
      this.dictationDeadline = window.setTimeout(() => {
        if (this.speechActive) this.dictationDeadline = window.setTimeout(expire, MAX_UTTERANCE_MS);
        else expire();
      }, 8000);
    }

    // A live track and a running AudioContext do not guarantee frame delivery.
    this.inputCheck = window.setTimeout(() => {
      if (generation !== this.generation) return;
      logFrontendDiag("VOICE_UI", "Microphone has no input frames");
      this.cb.onError("No mic audio. Unmute or check Windows Sound → Input, then retry.");
      this.stop();
    }, 5000);
    proc.onaudioprocess = (ev) => {
      if (!this.running || generation !== this.generation) return;
      if (this.inputCheck !== undefined) {
        if (!stream.getAudioTracks().some((track) => !track.muted && track.enabled !== false)) return;
        window.clearTimeout(this.inputCheck);
        this.inputCheck = undefined;
        logFrontendDiag("VOICE_UI", "Microphone input active, rate=" + ctx.sampleRate);
      }
      const now = performance.now();
      if (this.assistantSpeaking && (!this.assistantBusy || this.cb.onInterruption) && now >= this.nextPlaybackCheckMs) {
        this.nextPlaybackCheckMs = now + PLAYBACK_CHECK_MS;
        void this.checkPlayback();
      }

      // Native TTS plays outside WebView2, so browser echo cancellation alone is insufficient.
      if (
        this.transcribing ||
        this.assistantSpeaking ||
        (this.assistantBusy && !this.cb.onInterruption) ||
        now - this.speakingEndedAtMs < POST_SPEAK_COOLDOWN_MS
      ) return;

      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input);
      // Segment by actual sample duration. Delayed WebView callbacks are not silence.
      const frameMs = 1000 * copy.length / ctx.sampleRate;

      // Compute RMS amplitude for Kibo ripples & VAD
      let sumSq = 0;
      for (let i = 0; i < copy.length; i++) sumSq += copy[i] * copy[i];
      const rms = Math.sqrt(sumSq / copy.length);
      const normLevel = rms < 0.005 ? 0 : Math.min(1, rms * 8);

      // Only emit over Tauri IPC when amplitude meaningfully changes (stops silent IPC flood!)
      if (
        !this.assistantBusy &&
        now - this.lastEmitMs > 75 &&
        (Math.abs(normLevel - this.lastEmittedLevel) > 0.04 ||
          (normLevel === 0 && this.lastEmittedLevel > 0))
      ) {
        this.lastEmitMs = now;
        this.lastEmittedLevel = normLevel;
        void emitAudioLevel(normLevel);
      }

      // Smooth ambient noise floor while silent so VAD adapts cleanly to any mic/room
      if (!this.speechActive && rms < 0.035) {
        this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
      }

      // A low-gain headset may never reach 0.022 RMS. Keep the higher
      // endpoint threshold for normal voices so desk noise cannot prolong them.
      const startThresh = Math.max(0.007, Math.min(0.055, this.noiseFloor * 2.5));
      const keepThresh = Math.max(this.quietMic ? 0.004 : 0.012, Math.min(0.032, this.noiseFloor * 1.55));

      if (!this.speechActive) {
        if (rms >= startThresh) {
          this.speechActive = true;
          this.quietMic = rms < 0.022;
          this.elapsedMs = frameMs;
          this.voicedMs = frameMs;
          this.chunks = [...this.preRoll, copy];
          this.preRoll = [];
          if (!this.assistantBusy) this.cb.onStatusChange("capturing");
        } else {
          // Keep the first syllable without exceeding Whisper's 15.36 s audio context.
          this.preRoll.push(copy);
          if (this.preRoll.length * frameMs > PRE_ROLL_MS) this.preRoll.shift();
        }
      } else {
        this.chunks.push(copy);
        this.elapsedMs += frameMs;
        if (rms >= 0.022) this.quietMic = false;
        if (rms >= keepThresh) {
          this.silentMs = 0;
          this.quietMs = 0;
          this.voicedMs += frameMs;
        } else {
          this.silentMs += frameMs;
          this.quietMs = rms <= Math.max(0.006, this.noiseFloor * 1.2) ? this.quietMs + frameMs : 0;
        }
        const ended = this.silentMs >= this.endOfSpeechDelay();
        if (ended || this.elapsedMs >= MAX_UTTERANCE_MS) {
          const captured = this.chunks;
          // Count voiced audio only. A tap followed by a second of silence is not a command.
          const hasSpeech = this.voicedMs >= MIN_VOICED_MS && (!this.assistantBusy || ended);
          this.resetCapture();
          if (hasSpeech) {
            void this.flushUtterance(captured, ctx.sampleRate);
          } else if (!this.assistantBusy) {
            this.cb.onStatusChange("listening");
          }
        }
      }
    };
  }

  private async flushUtterance(chunks: Float32Array[], sampleRate: number) {
    if (!this.running) return;
    const generation = this.generation;
    const revision = this.turnRevision;
    const interrupting = this.assistantBusy;
    const current = () => generation === this.generation && revision === this.turnRevision;
    this.transcribing = true;
    // One-shot recording ends before recognition starts. Stop/hide still
    // invalidates the pending transcript, even after the device is released.
    if (this.mode === "once") this.releaseInput();
    if (!interrupting) {
      this.cb.onStatusChange("transcribing");
      void emitAudioLevel(0);
    }

    try {
      const sttStart = performance.now();
      const total = chunks.reduce((acc, c) => acc + c.length, 0);
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      const pcm16 = resampleTo16k(merged, sampleRate);
      const b64 = encodeWav16kBase64(pcm16);
      logFrontendDiag(
        "VOICE_UI",
        `flushUtterance dur=${Math.round((pcm16.length / 16000) * 1000)}ms wav_b64=${Math.round(b64.length / 1024)}KB`
      );
      const text = (await transcribeWavBase64(b64)).trim();
      logFrontendDiag(
        "VOICE_UI",
        `transcribe returned in ${Math.round(performance.now() - sttStart)}ms chars=${text.length}`
      );
      if (!current() || this.assistantSpeaking) return;
      if (this.cb.canDeliver && !await this.cb.canDeliver()) {
        if (current()) this.stop();
        return;
      }
      if (!current()) return;
      if (text.length < 2) {
        if (!interrupting) this.cb.onError("I couldn’t make that out. Please try again.");
        return;
      }
      if (interrupting) {
        const key = text.toLowerCase().replace(/[.!?,]+$/, "").replace(/\s+/g, " ");
        const at = performance.now();
        if (this.lastInterruption?.key === key && at - this.lastInterruption.at < 1800) return;
        this.lastInterruption = { key, at };
        this.cb.onInterruption?.(text);
      } else {
        this.cb.onUtterance(text);
      }
    } catch (err) {
      const emsg = err instanceof Error ? err.message : String(err);
      logFrontendDiag("VOICE_UI", `transcribe ERROR: ${emsg}`);
      if (current() && !interrupting) {
        this.cb.onError(emsg);
      }
    } finally {
      if (current()) {
        this.transcribing = false;
        if (this.mode === "once") this.stop();
        else if (!interrupting && !this.assistantSpeaking) this.cb.onStatusChange("listening");
      }
    }
  }

  stop(): void {
    this.releaseResources();
    this.cb.onStatusChange("off");
  }

  private releaseResources(): void {
    this.generation++;
    this.startup?.abort();
    this.startup = null;
    this.playbackRevision++;
    this.assistantBusy = false;
    this.awaitingConfirmation = false;
    this.assistantSpeaking = false;
    this.speakingEndedAtMs = -Infinity;
    this.running = false;
    this.invalidateTurn();
    this.releaseInput();
  }

  private releaseInput(): void {
    window.clearTimeout(this.dictationDeadline);
    this.dictationDeadline = undefined;
    window.clearTimeout(this.inputCheck);
    this.inputCheck = undefined;
    if (this.processor) this.processor.onaudioprocess = null;
    this.stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    for (const node of [this.sourceNode, this.processor, this.silentGain]) {
      try { node?.disconnect(); } catch { /* The context may have already closed. */ }
    }
    void this.ctx?.close().catch(() => {});
    this.sourceNode = null;
    this.processor = null;
    this.silentGain = null;
    this.ctx = null;
    this.stream = null;
    this.lastEmittedLevel = 0;
    void emitAudioLevel(0);
  }
}
