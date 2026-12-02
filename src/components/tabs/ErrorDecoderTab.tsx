import React, { useEffect, useState } from "react";
import { Bug, Camera, Check, Copy, Volume2 } from "lucide-react";
import { buildErrorDecoderPrompt } from "../../lib/prompts";
import { scanAndRedactSecrets } from "../../lib/secretGuard";
import {
  askOllamaStream,
  copyToClipboard,
  onRomEvent,
  speakText,
  startRegionSnip,
} from "../../lib/tauriApi";

interface Props {
  initialText?: string;
  initialImageBase64?: string;
  onSecretDetected: (kind: string | null) => void;
  onClearIncoming: () => void;
}

export const ErrorDecoderTab: React.FC<Props> = ({
  initialText,
  initialImageBase64,
  onSecretDetected,
  onClearIncoming,
}) => {
  const [errorInput, setErrorInput] = useState(initialText ?? "");
  const [imageBase64, setImageBase64] = useState<string | null>(
    initialImageBase64 ?? null
  );
  const [output, setOutput] = useState("");
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialText) {
      setErrorInput(initialText);
      onClearIncoming();
    }
  }, [initialText, onClearIncoming]);

  useEffect(() => {
    if (initialImageBase64) {
      setImageBase64(initialImageBase64);
      onClearIncoming();
    }
  }, [initialImageBase64, onClearIncoming]);

  const decodeError = async () => {
    if (!errorInput.trim() && !imageBase64) return;
    setErrMsg(null);
    setOutput("");
    setLoading(true);

    const scan = scanAndRedactSecrets(errorInput);
    if (scan.detected) onSecretDetected(scan.kind);

    const requestId = `err-${Date.now()}`;
    const unlisten = await onRomEvent<{
      requestId: string;
      delta: string;
      done: boolean;
    }>("rom://ai-chunk", (ev) => {
      if (ev.requestId === requestId) {
        if (ev.delta) setOutput((prev) => prev + ev.delta);
        if (ev.done) setLoading(false);
      }
    });

    try {
      const full = await askOllamaStream({
        requestId,
        systemPrompt: buildErrorDecoderPrompt(Boolean(imageBase64)),
        userPrompt:
          scan.redactedText.trim() ||
          "Decode the error code or Event ID shown in this screenshot.",
        imagesBase64: imageBase64 ? [imageBase64] : undefined,
      });
      if (!output && full) setOutput(full);
    } catch (e) {
      setErrMsg(String(e));
    } finally {
      unlisten();
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <textarea
        value={errorInput}
        onChange={(e) => setErrorInput(e.target.value)}
        rows={3}
        placeholder="Paste Event ID (e.g. Event 4625 / 10016), PowerShell error, BSOD stop code, or Entra AADSTS50076..."
        className="w-full rounded-[5px] bg-[var(--rom-bg-panel)] border border-[var(--rom-border-strong)] focus:border-cyan-400/60 focus:outline-none p-3 text-xs font-mono text-[var(--rom-text)] placeholder:text-[var(--rom-text-muted)] resize-none select-text"
      />

      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => void startRegionSnip()}
          className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--rom-bg-panel)] hover:bg-slate-700/80 border border-[var(--rom-border-strong)] px-2.5 py-1.5 text-xs text-[var(--rom-text)] cursor-pointer"
        >
          <Camera className="w-3.5 h-3.5 text-cyan-300" />
          Snip Event Viewer / BSOD
        </button>

        <button
          disabled={loading || (!errorInput.trim() && !imageBase64)}
          onClick={() => void decodeError()}
          className="inline-flex items-center gap-1.5 rounded-[4px] bg-cyan-400 hover:bg-cyan-300 disabled:opacity-45 text-[var(--rom-accent-fg)] font-semibold px-3.5 py-1.5 text-xs transition cursor-pointer"
        >
          <Bug className="w-3.5 h-3.5" />
          {loading ? "Decoding..." : "Decode Error"}
        </button>
      </div>

      {errMsg && (
        <div className="rounded-[5px] border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
          {errMsg}
        </div>
      )}

      {output && (
        <div className="rounded-[5px] border border-cyan-400/25 bg-[var(--rom-bg-panel)] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
              Decoded Error
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void speakText(output)}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-bg-panel)] hover:bg-slate-700 px-2 py-1 text-[11px] text-[var(--rom-text)] cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-cyan-300" />
                Speak
              </button>
              <button
                onClick={async () => {
                  await copyToClipboard(output);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-bg-panel)] hover:bg-slate-700 px-2 py-1 text-[11px] text-[var(--rom-text)] cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
          <div className="text-xs text-[var(--rom-text)] whitespace-pre-wrap leading-relaxed select-text">
            {output}
          </div>
        </div>
      )}
    </div>
  );
};
