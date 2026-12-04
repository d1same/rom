/**
 * 100% Local Interruptible Live Voice Controller (Zero Cloud, Built-in Whisper / SAPI).
 *
 * - Captures microphone audio with echo cancellation & noise suppression via WebAudio.
 * - Streams real-time normalized RMS amplitude (`0..1`) to the JARVIS 3D Energy Orb (`rom://audio-level`).
 * - Instant mid-sentence barge-in: the moment you start talking while Rom is speaking,
 *   calls `stopSpeaking()` immediately so you can interrupt Rom naturally!
 * - Silence-detected utterances are encoded to 16 kHz mono 16-bit PCM WAV in RAM and
 *   transcribed locally via `transcribe_wav_base64` (built-in `whisper.cpp` / Windows SAPI).
 */

import { emitAudioLevel, stopSpeaking, transcribeWavBase64 } from "./tauriApi";

export interface LiveVoiceCallbacks {
  onUtterance: (transcript: string) => void;
  onStatusChange: (status: "off" | "listening" | "capturing" | "transcribing") => void;
  onBargeIn?: () => void;
  onError: (message: string) => void;
}

function downsampleTo16k(samples: Float32Array, inputRate: number): Int16Array {
  const targetRate = 16000;
  if (inputRate <= targetRate) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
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
  private processor: ScriptProcessorNode | null = null;
  private running = false;
  private transcribing = false;
  private speechActive = false;
  private speechStartMs = 0;
  private lastVoiceMs = 0;
  private chunks: Float32Array[] = [];
  private preRoll: Float32Array[] = [];
  private lastEmitMs = 0;
  private cb: LiveVoiceCallbacks;

  constructor(callbacks: LiveVoiceCallbacks) {
    this.cb = callbacks;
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

    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(2048, 1, 1);

    this.stream = stream;
    this.ctx = ctx;
    this.processor = proc;
    this.running = true;
    this.speechActive = false;
    this.chunks = [];
    this.preRoll = [];
    this.cb.onStatusChange("listening");

    const VOICE_THRESH = 0.030;
    const SILENCE_END_MS = 720;
    const MAX_UTTERANCE_MS = 9500;
    const MIN_SPEECH_MS = 260;

    proc.onaudioprocess = (ev) => {
      if (!this.running) return;
      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);

      // Compute RMS amplitude for JARVIS Orb ripples & VAD
      let sumSq = 0;
      for (let i = 0; i < copy.length; i++) sumSq += copy[i] * copy[i];
      const rms = Math.sqrt(sumSq / copy.length);
      const normLevel = Math.min(1, rms * 6.5);

      const now = performance.now();
      if (now - this.lastEmitMs > 65) {
        this.lastEmitMs = now;
        void emitAudioLevel(normLevel);
      }

      if (this.transcribing) return;

      if (rms >= VOICE_THRESH) {
        this.lastVoiceMs = now;
        if (!this.speechActive) {
          this.speechActive = true;
          this.speechStartMs = now;
          this.chunks = [...this.preRoll, copy];
          this.cb.onStatusChange("capturing");
          // Instant mid-sentence barge-in: stop Rom's TTS immediately when user speaks!
          this.cb.onBargeIn?.();
          void stopSpeaking();
        } else {
          this.chunks.push(copy);
        }
      } else if (this.speechActive) {
        this.chunks.push(copy);
        const silenceDur = now - this.lastVoiceMs;
        const totalDur = now - this.speechStartMs;
        if (silenceDur >= SILENCE_END_MS || totalDur >= MAX_UTTERANCE_MS) {
          const captured = this.chunks;
          this.chunks = [];
          this.speechActive = false;
          if (totalDur >= MIN_SPEECH_MS) {
            void this.flushUtterance(captured, ctx.sampleRate);
          } else {
            this.cb.onStatusChange("listening");
          }
        }
      } else {
        // Keep ~350ms pre-roll ring buffer so the first syllable is never clipped!
        this.preRoll.push(copy);
        if (this.preRoll.length > 4) this.preRoll.shift();
      }
    };

    src.connect(proc);
    proc.connect(ctx.destination);
  }

  private async flushUtterance(chunks: Float32Array[], sampleRate: number) {
    if (!this.running) return;
    this.transcribing = true;
    this.cb.onStatusChange("transcribing");
    void emitAudioLevel(0);

    try {
      const total = chunks.reduce((acc, c) => acc + c.length, 0);
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      const pcm16 = downsampleTo16k(merged, sampleRate);
      const b64 = encodeWav16kBase64(pcm16);
      const text = (await transcribeWavBase64(b64)).trim();
      if (text.length >= 2 && this.running) {
        this.cb.onUtterance(text);
      }
    } catch (err) {
      if (this.running) {
        this.cb.onError(err instanceof Error ? err.message : String(err));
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
      this.processor?.disconnect();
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
    this.processor = null;
    this.ctx = null;
    this.stream = null;
    void emitAudioLevel(0);
    this.cb.onStatusChange("off");
  }
}
