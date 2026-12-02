import React, { useEffect, useState } from "react";
import { Archive, Bug, Check, Copy, Sparkles, Wrench } from "lucide-react";
import type { AssistSubTab, FixVaultEntry } from "../../types/rom";
import { copyToClipboard, incrementFixReused, searchFixVault } from "../../lib/tauriApi";
import { ShrinkItTab } from "./ShrinkItTab";
import { TroubleshootTab } from "./TroubleshootTab";
import { ErrorDecoderTab } from "./ErrorDecoderTab";

interface Props {
  subTab: AssistSubTab;
  onChangeSubTab: (sub: AssistSubTab) => void;
  initialText?: string;
  initialImageBase64?: string;
  blackFrameWarning?: boolean;
  onSecretDetected: (kind: string | null) => void;
  onClearIncoming: () => void;
}

export const AssistTab: React.FC<Props> = ({
  subTab,
  onChangeSubTab,
  initialText,
  initialImageBase64,
  blackFrameWarning,
  onSecretDetected,
  onClearIncoming,
}) => {
  const [vaultHits, setVaultHits] = useState<FixVaultEntry[]>([]);
  const [copiedHitId, setCopiedHitId] = useState<number | null>(null);

  // Proactive Personal Fix Vault Resurfacing: checks local SQLite FTS5 in <5ms on double-copy!
  useEffect(() => {
    if (!initialText || initialText.trim().length < 4) {
      return;
    }
    void searchFixVault(initialText, 2).then(setVaultHits);
  }, [initialText]);

  return (
    <div className="space-y-3">
      {/* Sub-mode switcher */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { id: "shrink", label: "Shrink It", icon: <Sparkles className="w-3.5 h-3.5" /> },
            { id: "troubleshoot", label: "1-Step Fix", icon: <Wrench className="w-3.5 h-3.5" /> },
            { id: "error", label: "Error ID", icon: <Bug className="w-3.5 h-3.5" /> },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => onChangeSubTab(t.id)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-[5px] py-1.5 px-2 text-[11px] font-semibold border transition cursor-pointer ${
              subTab === t.id
                ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-accent)]"
                : "bg-[var(--rom-bg-panel)] border-[var(--rom-border)] text-[var(--rom-text-muted)] hover:text-[var(--rom-text)]"
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* Proactive Fix Vault Memory Banner */}
      {vaultHits.length > 0 && (
        <div className="rounded-[5px] border border-emerald-400/40 bg-emerald-500/12 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              <Archive className="w-3.5 h-3.5" />
              Past Fix Found in Your Vault!
            </span>
            <button
              onClick={() => setVaultHits([])}
              className="text-[10px] text-[var(--rom-text-muted)] hover:text-[var(--rom-text)] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          {vaultHits.map((hit) => (
            <div key={hit.id} className="rounded-[4px] bg-[var(--rom-bg-input)] p-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--rom-text)] truncate">{hit.title}</div>
                <div className="text-[11px] text-[var(--rom-text-sec)] line-clamp-2">{hit.resolution}</div>
              </div>
              <button
                onClick={async () => {
                  await copyToClipboard(hit.resolution);
                  await incrementFixReused(hit.id);
                  setCopiedHitId(hit.id);
                  setTimeout(() => setCopiedHitId(null), 1500);
                }}
                className="shrink-0 inline-flex items-center gap-1 rounded-[4px] bg-emerald-400/20 border border-emerald-400/40 px-2 py-1 text-[10px] font-semibold text-emerald-200 cursor-pointer"
              >
                {copiedHitId === hit.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedHitId === hit.id ? "Copied" : "Use Fix"}
              </button>
            </div>
          ))}
        </div>
      )}

      {subTab === "shrink" && (
        <ShrinkItTab
          initialText={initialText}
          initialImageBase64={initialImageBase64}
          blackFrameWarning={blackFrameWarning}
          onSecretDetected={onSecretDetected}
          onClearIncoming={onClearIncoming}
        />
      )}

      {subTab === "troubleshoot" && (
        <TroubleshootTab onSecretDetected={onSecretDetected} />
      )}

      {subTab === "error" && (
        <ErrorDecoderTab
          initialText={initialText}
          initialImageBase64={initialImageBase64}
          onSecretDetected={onSecretDetected}
          onClearIncoming={onClearIncoming}
        />
      )}
    </div>
  );
};
