import React, { useState } from "react";
import { Check, Copy, ShieldAlert, ShieldCheck, RotateCcw, AlertTriangle } from "lucide-react";
import type { BlastRadius } from "../../types/rom";
import { copyToClipboard } from "../../lib/tauriApi";

interface Props {
  command: string;
  explanation?: string;
  blastRadius?: BlastRadius;
  undoCommand?: string;
}

export const BlastRadiusCommandCard: React.FC<Props> = ({
  command,
  explanation,
  blastRadius = "read_only",
  undoCommand,
}) => {
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(blastRadius !== "high_impact");

  const badge =
    blastRadius === "high_impact"
      ? {
          label: "HIGH IMPACT",
          cls: "bg-rose-500/15 text-rose-300 border-rose-500/35",
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
        }
      : blastRadius === "reversible"
        ? {
            label: "REVERSIBLE",
            cls: "bg-amber-400/15 text-amber-300 border-amber-400/35",
            icon: <ShieldAlert className="w-3.5 h-3.5" />,
          }
        : {
            label: "READ-ONLY SAFE",
            cls: "bg-emerald-400/15 text-emerald-300 border-emerald-400/35",
            icon: <ShieldCheck className="w-3.5 h-3.5" />,
          };

  const handleCopy = async () => {
    await copyToClipboard(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="rounded-[5px] border border-[var(--rom-border-strong)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-[3px] border ${badge.cls}`}
        >
          {badge.icon}
          {badge.label}
        </span>

        {revealed ? (
          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-1 text-xs text-[var(--rom-text-sec)] hover:text-emerald-300 transition cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        ) : (
          <button
            onClick={() => setRevealed(true)}
            className="text-xs font-medium text-rose-300 hover:text-rose-200 underline cursor-pointer"
          >
            Reveal High-Impact Command
          </button>
        )}
      </div>

      {revealed ? (
        <pre className="text-xs font-mono text-emerald-200 bg-[var(--rom-bg-input)] rounded-[4px] p-2.5 overflow-x-auto select-text whitespace-pre-wrap break-all border border-[var(--rom-border)]">
          {command}
        </pre>
      ) : (
        <div className="text-xs text-rose-200/80 bg-rose-950/30 border border-rose-500/20 rounded-[4px] p-2.5">
          Hidden by Safe-Run Guardrail. Verify host & tenant before revealing.
        </div>
      )}

      {explanation && (
        <p className="text-xs text-[var(--rom-text-sec)] leading-relaxed">
          <span className="text-emerald-300/90 font-medium">What it does: </span>
          {explanation}
        </p>
      )}

      {undoCommand && blastRadius === "reversible" && (
        <div className="flex items-start gap-1.5 text-[11px] text-amber-200/85 bg-amber-500/10 border border-amber-400/20 rounded-[4px] px-2.5 py-1.5">
          <RotateCcw className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span className="select-text">
            <strong>Undo:</strong> <code className="font-mono">{undoCommand}</code>
          </span>
        </div>
      )}
    </div>
  );
};
