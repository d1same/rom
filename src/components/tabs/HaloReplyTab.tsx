import React, { useMemo, useState } from "react";
import { AlertTriangle, Check, Copy, MessageSquareText, Sparkles } from "lucide-react";
import type { ActiveWindowContext, ReplyTone, RomSettings } from "../../types/rom";
import {
  buildHaloReplySystemPrompt,
  detectWrongClientMismatch,
  sanitizeCliches,
} from "../../lib/prompts";
import { scanAndRedactSecrets } from "../../lib/secretGuard";
import { askOllamaStream, copyToClipboard, onRomEvent } from "../../lib/tauriApi";

interface Props {
  settings: RomSettings;
  activeContext: ActiveWindowContext | null;
  onSecretDetected: (kind: string | null) => void;
}

const TONE_OPTIONS: { id: ReplyTone; label: string; hint: string }[] = [
  { id: "quick_casual", label: "Quick & Casual", hint: "Short, friendly human update" },
  { id: "calm_clear", label: "Calm & Clear", hint: "De-escalate frustrated VIPs" },
  { id: "internal_note", label: "Internal Tech Note", hint: "Bulleted Halo PSA facts" },
];

export const HaloReplyTab: React.FC<Props> = ({
  settings,
  activeContext,
  onSecretDetected,
}) => {
  const [context, setContext] = useState("");
  const [tone, setTone] = useState<ReplyTone>("quick_casual");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Wrong-Client / Wrong-Tenant Guardrail!
  const clientWarning = useMemo(() => {
    const activeClient = activeContext?.detectedClient ?? null;
    return (
      detectWrongClientMismatch(draft, activeClient, settings.knownClients) ||
      detectWrongClientMismatch(context, activeClient, settings.knownClients)
    );
  }, [draft, context, activeContext, settings.knownClients]);

  const generateDraft = async () => {
    if (!context.trim()) return;
    setError(null);
    setDraft("");
    setLoading(true);

    const scan = scanAndRedactSecrets(context);
    if (scan.detected) onSecretDetected(scan.kind);

    const requestId = `reply-${Date.now()}`;
    const unlisten = await onRomEvent<{
      requestId: string;
      delta: string;
      done: boolean;
    }>("rom://ai-chunk", (ev) => {
      if (ev.requestId === requestId) {
        if (ev.delta) setDraft((prev) => prev + ev.delta);
        if (ev.done) setLoading(false);
      }
    });

    try {
      const full = await askOllamaStream({
        requestId,
        systemPrompt: buildHaloReplySystemPrompt(tone, settings.userStyleSamples),
        userPrompt: `Draft a reply based on these rough notes / client ticket context:\n\n${scan.redactedText}`,
      });
      setDraft(sanitizeCliches(full || draft));
    } catch (e) {
      setError(String(e));
    } finally {
      unlisten();
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Wrong-Client / Wrong-Tenant Guardrail Alert */}
      {clientWarning && (
        <div className="rounded-xl border border-rose-500/55 bg-rose-500/15 p-3 flex items-start gap-2 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
          <div>
            <strong>Wrong-Client Guardrail!</strong> Your active window looks like{" "}
            <span className="underline font-bold">{clientWarning.activeClient}</span>, but this reply mentions{" "}
            <span className="underline font-bold text-amber-200">{clientWarning.mismatchedClient}</span>. Double-check your Cordon tenant before pasting!
          </div>
        </div>
      )}

      {/* Tone Dial */}
      <div className="grid grid-cols-3 gap-1.5">
        {TONE_OPTIONS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTone(t.id)}
            title={t.hint}
            className={`rounded-lg px-2 py-2 text-[11px] font-semibold border transition cursor-pointer ${
              tone === t.id
                ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-accent)]"
                : "bg-[#13191f] border-slate-700/70 text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <textarea
        value={context}
        onChange={(e) => setContext(e.target.value)}
        rows={3}
        placeholder="Rough brain-dump or client message (e.g. 'fixed print spooler on DC2, cleared stuck queue, ask Sarah to test printing again')..."
        className="w-full rounded-xl bg-[#13191f] border border-slate-700/80 focus:border-[var(--rom-accent)] focus:outline-none p-3 text-xs text-slate-100 placeholder:text-slate-500 resize-none select-text"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">
          {settings.userStyleSamples.length > 0
            ? `Matching ${settings.userStyleSamples.length} "Sounds Like Me" samples`
            : "Tip: add past replies in Settings -> Voice & Style"}
        </span>
        <button
          disabled={loading || !context.trim()}
          onClick={() => void generateDraft()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--rom-accent)] hover:brightness-110 disabled:opacity-45 text-slate-950 font-semibold px-3.5 py-1.5 text-xs transition cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {loading ? "Drafting..." : "Draft Human Reply"}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {draft && (
        <div className="rounded-xl border border-[var(--rom-border)] bg-[#121920] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--rom-accent)]">
              <MessageSquareText className="w-3.5 h-3.5" />
              Ready for Halo (Never Auto-Sends)
            </span>
            <button
              onClick={async () => {
                await copyToClipboard(draft);
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--rom-accent-soft)] border border-[var(--rom-border)] px-2.5 py-1 text-xs font-semibold text-[var(--rom-accent)] cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? "Copied!" : "1-Click Copy"}
            </button>
          </div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={5}
            className="w-full rounded-lg bg-[#0d1217] border border-slate-800 p-2.5 text-xs text-slate-100 leading-relaxed focus:outline-none select-text"
          />
        </div>
      )}
    </div>
  );
};
