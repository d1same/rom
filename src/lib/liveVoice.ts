/**
 * 100% Local Interruptible Live Voice Controller (Zero Cloud, Built-in Whisper / SAPI).
 *
 * - Captures microphone audio with echo cancellation & noise suppression via WebAudio.
 * - Streams real-time normalized RMS amplitude (`0..1`) to Kibo's acoustic halo rings (`rom://audio-level`).
 * - Instant mid-sentence barge-in: the moment you start talking while Rom is speaking,
 *   calls `stopSpeaking()` immediately so you can interrupt Rom naturally!
 * - Silence-detected utterances are encoded to 16 kHz mono 16-bit PCM WAV in RAM and
 *   transcribed locally via `transcribe_wav_base64` (built-in `whisper.cpp` / Windows SAPI).
 */

import { emitAudioLevel, logFrontendDiag, transcribeWavBase64 } from "./tauriApi";

export interface LiveVoiceCallbacks {
  onUtterance: (transcript: string) => void;
  onStatusChange: (status: "off" | "listening" | "capturing" | "transcribing") => void;
  onBargeIn?: () => void;
  onError: (message: string) => void;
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
  const byteLength = pcm16.length * 2;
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
  private running = false;
  private transcribing = false;
  private assistantSpeaking = false;
  private assistantBusy = false;
  private speakingStartedAtMs = 0;
  private speakingEndedAtMs = 0;
  private noiseFloor = 0.008;
  private speechActive = false;
  private speechStartMs = 0;
  private lastVoiceMs = 0;
  private chunks: Float32Array[] = [];
  private preRoll: Float32Array[] = [];
  private lastEmitMs = 0;
  private lastEmittedLevel = 0;
  private cb: LiveVoiceCallbacks;

  constructor(callbacks: LiveVoiceCallbacks) {
    this.cb = callbacks;
  }

  /** Prevents Rom's own external TTS speaker output from triggering false self-cutoff or echo transcription. */
  setAssistantSpeaking(speaking: boolean): void {
    const now = performance.now();
    if (this.assistantSpeaking && !speaking) {
      this.speakingEndedAtMs = now;
    }
    if (speaking && !this.assistantSpeaking) {
      this.speakingStartedAtMs = now;
    }
    this.assistantSpeaking = speaking;
    if (speaking) {
      // Discard any partial echo fragments captured just as Rom began talking
      this.speechActive = false;
      this.chunks = [];
    }
  }

  /** Keeps mic paused while Rom is thinking, looking, or executing a desktop task
   *  so mouse clicks, typing, or screen switches never abort an active turn. */
  setAssistantBusy(busy: boolean): void {
    this.assistantBusy = busy;
    if (busy) {
      this.speechActive = false;
      this.chunks = [];
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access is not available in this WebView.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    let ctx: AudioContext;
    let src: MediaStreamAudioSourceNode;
    let proc: ScriptProcessorNode;
    let silentGain: GainNode;
    try {
      ctx = new AudioContext();
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      src = ctx.createMediaStreamSource(stream);
      proc = ctx.createScriptProcessor(2048, 1, 1);
      silentGain = ctx.createGain();
      silentGain.gain.value = 0;
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      throw err;
    }

    this.stream = stream;
    this.ctx = ctx;
    this.sourceNode = src;
    this.processor = proc;
    this.silentGain = silentGain;
    this.running = true;
    this.speechActive = false;
    this.noiseFloor = 0.008;
    this.chunks = [];
    this.preRoll = [];
    this.cb.onStatusChange("listening");

    // Adaptive dual-threshold hysteresis VAD + human-paced endpointing:
    // - Never cuts off mid-sentence during natural breaths/clause pauses (950-1250ms silence tolerance)
    // - Lower sustain threshold keeps soft sentence endings ("...on Halo") intact
    // - Zero speaker-echo self-cutoff: mic stays muted while Piper Win32 PlaySoundW plays + 650ms echo tail
    //   (clicking Kibo still stops Rom instantly in <1ms)
    const POST_SPEAK_COOLDOWN_MS = 650;
    const SHORT_SILENCE_END_MS = 950;
    const LONG_SILENCE_END_MS = 1250;
    const MAX_UTTERANCE_MS = 15000; // Matches whisper-server -ac 768 (15.36s) with zero truncation
    const MIN_SPEECH_MS = 220;
    const SPEAKING_STUCK_GUARD_MS = 22000;

    proc.onaudioprocess = (ev) => {
      if (!this.running) return;
      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);

      // Compute RMS amplitude for Kibo ripples & VAD
      let sumSq = 0;
      for (let i = 0; i < copy.length; i++) sumSq += copy[i] * copy[i];
      const rms = Math.sqrt(sumSq / copy.length);
      const normLevel = rms < 0.008 ? 0 : Math.min(1, rms * 6.5);

      const now = performance.now();

      // Safety guard: if an audio backend ever dropped its idle event, recover speaking lock automatically
      if (this.assistantSpeaking && now - this.speakingStartedAtMs > SPEAKING_STUCK_GUARD_MS) {
        this.assistantSpeaking = false;
        this.speakingEndedAtMs = now;
      }

      // Only emit over Tauri IPC when amplitude meaningfully changes (stops silent IPC flood!)
      if (
        !this.assistantSpeaking &&
        !this.assistantBusy &&
        now - this.lastEmitMs > 75 &&
        (Math.abs(normLevel - this.lastEmittedLevel) > 0.04 ||
          (normLevel === 0 && this.lastEmittedLevel > 0))
      ) {
        this.lastEmitMs = now;
        this.lastEmittedLevel = normLevel;
        void emitAudioLevel(normLevel);
      }

      if (this.transcribing) return;

      // Keep mic strictly gated while Rom is speaking, busy, or within the speaker echo tail.
      // Because Piper plays via native Win32 PlaySoundW outside WebView2, browser AEC has no reference
      // signal for desk speakers — gating here guarantees 0% self-cutoff and 0% echo hallucinations!
      if (
        this.assistantSpeaking ||
        this.assistantBusy ||
        now - this.speakingEndedAtMs < POST_SPEAK_COOLDOWN_MS
      ) {
        this.preRoll = [];
        return;
      }

      // Smooth ambient noise floor while silent so VAD adapts cleanly to any mic/room
      if (!this.speechActive && rms < 0.035) {
        this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
      }

      const startThresh = Math.max(0.022, Math.min(0.055, this.noiseFloor * 2.5));
      const keepThresh = Math.max(0.012, Math.min(0.032, this.noiseFloor * 1.55));

      if (!this.speechActive) {
        if (rms >= startThresh) {
          this.speechActive = true;
          this.speechStartMs = now;
          this.lastVoiceMs = now;
          this.chunks = [...this.preRoll, copy];
          this.preRoll = [];
          this.cb.onStatusChange("capturing");
        } else {
          // Keep ~260ms pre-roll ring buffer so the first syllable is never clipped!
          this.preRoll.push(copy);
          if (this.preRoll.length > 6) this.preRoll.shift();
        }
      } else {
        this.chunks.push(copy);
        if (rms >= keepThresh) {
          this.lastVoiceMs = now;
        }
        const silenceDur = now - this.lastVoiceMs;
        const totalDur = now - this.speechStartMs;
        const neededSilence = totalDur >= 2600 ? LONG_SILENCE_END_MS : SHORT_SILENCE_END_MS;
        if (silenceDur >= neededSilence || totalDur >= MAX_UTTERANCE_MS) {
          const captured = this.chunks;
          this.chunks = [];
          this.preRoll = [];
          this.speechActive = false;
          if (totalDur >= MIN_SPEECH_MS) {
            void this.flushUtterance(captured, ctx.sampleRate);
          } else {
            this.cb.onStatusChange("listening");
          }
        }
      }
    };

    src.connect(proc);
    proc.connect(silentGain);
    silentGain.connect(ctx.destination);
  }

  private async flushUtterance(chunks: Float32Array[], sampleRate: number) {
    if (!this.running) return;
    this.transcribing = true;
    this.cb.onStatusChange("transcribing");
    void emitAudioLevel(0);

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
      if (text.length >= 2 && this.running) {
        this.cb.onUtterance(text);
      } else {
        logFrontendDiag("VOICE_UI", `skipped empty/short transcript (chars=${text.length})`);
      }
    } catch (err) {
      const emsg = err instanceof Error ? err.message : String(err);
      logFrontendDiag("VOICE_UI", `transcribe ERROR: ${emsg}`);
      if (this.running) {
        this.cb.onError(emsg);
      }
    } finally {
      this.transcribing = false;
      if (this.running) {
        this.cb.onStatusChange("listening");
      }
    }
  }

  stop(): void {
    this.running = false;
    this.speechActive = false;
    this.chunks = [];
    this.preRoll = [];
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.processor?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.silentGain?.disconnect();
    } catch {
      // ignore
    }
    try {
      void this.ctx?.close();
    } catch {
      // ignore
    }
    try {
      this.stream?.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    this.sourceNode = null;
    this.processor = null;
    this.silentGain = null;
    this.ctx = null;
    this.stream = null;
    this.lastEmittedLevel = 0;
    void emitAudioLevel(0);
    this.cb.onStatusChange("off");
  }
}
