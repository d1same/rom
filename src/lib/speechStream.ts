/**
 * Streams LLM token chunks straight to local Piper Neural TTS sentence-by-sentence
 * so Rom begins speaking within ~1 second instead of waiting for the full text reply.
 */

import { speakTextQueued, stopSpeaking } from "./tauriApi";

// Require whitespace or newline after sentence punctuation while streaming so decimals ($49.99),
// IP addresses (192.168.1.1), and versions (v2.0) never split mid-token (`flush()` handles end-of-stream).
const SENTENCE_END_RE = /([.!?]\s+|\n+)/;
const FENCE_START = /^[ \t]*(```|~~~)/;

export class StreamingSpeechBuffer {
  private buf = "";
  private codeFence: string | null = null;
  private cancelled = false;
  private spokenCount = 0;
  private ipcChain: Promise<unknown> = Promise.resolve();

  push(delta: string): void {
    if (this.cancelled || !delta) return;
    this.buf += delta;
    this.drainReady();
  }

  private drainReady(): void {
    while (!this.cancelled) {
      // TTS receives separate sentences, so it cannot remember a Markdown
      // fence across requests. Keep code silent even across token boundaries.
      const marker = FENCE_START.exec(this.buf)?.[1];
      if (this.codeFence || marker) {
        const newline = this.buf.indexOf("\n");
        if (newline < 0) return;
        if (!this.codeFence && marker) this.codeFence = marker;
        else if (marker === this.codeFence) this.codeFence = null;
        this.buf = this.buf.slice(newline + 1);
        continue;
      }

      const m = SENTENCE_END_RE.exec(this.buf);
      // Some providers deliver the entire response in one event. Break long
      // clauses before native speech clips the tail of a large chunk.
      if (this.buf.length >= 140 && (!m || m.index > 140)) {
        const commaIdx = this.buf.lastIndexOf(", ", 134);
        const cut = commaIdx >= 56 ? commaIdx + 2 : this.buf.lastIndexOf(" ", 128);
        if (cut > 36) {
          this.emitSentence(this.buf.slice(0, cut));
          this.buf = this.buf.slice(cut);
          continue;
        }
      }
      if (!m || m.index === undefined) break;

      const endIdx = m.index + m[0].length;
      const candidate = this.buf.slice(0, endIdx).trim();

      // Avoid breaking on tiny abbreviations like "Dr." or numbered bullets "1."
      if (candidate.length < 18 && !m[0].includes("\n")) {
        const rest = this.buf.slice(endIdx);
        const nextMatch = SENTENCE_END_RE.exec(rest);
        if (!nextMatch && this.buf.length < 140) break;
        if (nextMatch && nextMatch.index <= 140) {
          const combinedEnd = endIdx + nextMatch.index + nextMatch[0].length;
          const combined = this.buf.slice(0, combinedEnd).trim();
          this.buf = this.buf.slice(combinedEnd);
          this.emitSentence(combined);
          continue;
        }
      }

      this.buf = this.buf.slice(endIdx);
      this.emitSentence(candidate);
    }
  }

  flush(): void {
    if (this.cancelled) return;
    const rem = this.codeFence || FENCE_START.test(this.buf) ? "" : this.buf.trim();
    this.buf = "";
    this.codeFence = null;
    if (rem.length > 0) {
      this.emitSentence(rem);
    }
  }

  cancel(): boolean {
    // A stale stream can finish after a new turn starts. Repeated cancellation
    // must never stop that newer turn's audio.
    if (this.cancelled) return false;
    this.cancelled = true;
    this.buf = "";
    this.codeFence = null;
    void stopSpeaking().catch(() => {});
    return true;
  }

  hasSpoken(): boolean {
    return this.spokenCount > 0;
  }

  private emitSentence(sentence: string): void {
    const clean = sentence.replace(/\s+/g, " ").trim();
    if (!clean || this.cancelled) return;
    this.spokenCount += 1;
    this.ipcChain = this.ipcChain
      .then(() => (this.cancelled ? undefined : speakTextQueued(clean)))
      .catch(() => {});
  }
}
