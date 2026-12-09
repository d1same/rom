/**
 * Streams LLM token chunks straight to local Piper Neural TTS sentence-by-sentence
 * so Rom begins speaking within ~1 second instead of waiting for the full text reply.
 */

import { speakTextQueued, stopSpeaking } from "./tauriApi";

// Require whitespace or newline after sentence punctuation while streaming so decimals ($49.99),
// IP addresses (192.168.1.1), and versions (v2.0) never split mid-token (`flush()` handles end-of-stream).
const SENTENCE_END_RE = /([.!?]\s+|\n+)/;

export class StreamingSpeechBuffer {
  private buf = "";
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
      const m = SENTENCE_END_RE.exec(this.buf);
      if (!m || m.index === undefined) break;

      const endIdx = m.index + m[0].length;
      const candidate = this.buf.slice(0, endIdx).trim();

      // Avoid breaking on tiny abbreviations like "Dr." or numbered bullets "1."
      if (candidate.length < 18 && !m[0].includes("\n")) {
        const rest = this.buf.slice(endIdx);
        const nextMatch = SENTENCE_END_RE.exec(rest);
        if (!nextMatch || nextMatch.index === undefined) break;
        const combinedEnd = endIdx + nextMatch.index + nextMatch[0].length;
        const combined = this.buf.slice(0, combinedEnd).trim();
        this.buf = this.buf.slice(combinedEnd);
        this.emitSentence(combined);
        continue;
      }

      this.buf = this.buf.slice(endIdx);
      this.emitSentence(candidate);
    }

    // If the model produces a long run-on clause without punctuation, speak at a natural comma/clause break
    // (140 chars keeps normal 1-sentence replies as ONE continuous seamless audio clip without clipping!)
    if (!this.cancelled && this.buf.length >= 140) {
      const commaIdx = this.buf.lastIndexOf(", ", 134);
      const cut = commaIdx >= 56 ? commaIdx + 2 : this.buf.lastIndexOf(" ", 128);
      if (cut > 36) {
        const chunk = this.buf.slice(0, cut).trim();
        this.buf = this.buf.slice(cut);
        this.emitSentence(chunk);
      }
    }
  }

  flush(): void {
    if (this.cancelled) return;
    const rem = this.buf.trim();
    this.buf = "";
    if (rem.length > 0) {
      this.emitSentence(rem);
    }
  }

  cancel(): void {
    this.cancelled = true;
    this.buf = "";
    void stopSpeaking();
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
