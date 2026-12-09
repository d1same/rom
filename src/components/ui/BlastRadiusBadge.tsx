import React, { useEffect, useRef, useState } from "react";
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
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setRevealed(blastRadius !== "high_impact");
  }, [blastRadius, command]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const badge =
    blastRadius === "high_impact"
      ? {
          label: "HIGH IMPACT",
          style: {
            backgroundColor: "var(--rom-danger-bg)",
            color: "var(--rom-danger)",
            borderColor: "var(--rom-danger)",
          },
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
        }
      : blastRadius === "reversible"
        ? {
            label: "REVERSIBLE",
            style: {
              backgroundColor: "var(--rom-warning-bg)",
              color: "var(--rom-warning)",
              borderColor: "var(--rom-warning)",
            },
            icon: <ShieldAlert className="w-3.5 h-3.5" />,
          }
        : {
            label: "READ-ONLY SAFE",
            style: {
              backgroundColor: "var(--rom-success-bg)",
              color: "var(--rom-success)",
              borderColor: "var(--rom-success)",
            },
            icon: <ShieldCheck className="w-3.5 h-3.5" />,
          };

  const handleCopy = async () => {
    await copyToClipboard(command);
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="rounded-[5px] border border-[var(--rom-border-strong)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span
          style={badge.style}
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-[3px] border"
        >
          {badge.icon}
          {badge.label}
        </span>

        {revealed ? (
          <button
            type="button"
            onClick={handleCopy}
            style={{ color: copied ? "var(--rom-success)" : "var(--rom-text-sec)" }}
            className="inline-flex items-center gap-1 text-xs hover:text-[var(--rom-accent)] transition cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setRevealed(true)}
            style={{ color: "var(--rom-danger)" }}
            className="text-xs font-medium underline hover:opacity-85 cursor-pointer"
          >
            Reveal High-Impact Command
          </button>
        )}
      </div>

      {revealed ? (
        <pre
          style={{ color: "var(--rom-text)" }}
          className="text-xs font-mono bg-[var(--rom-bg-input)] rounded-[4px] p-2.5 overflow-x-auto select-text whitespace-pre-wrap break-all border border-[var(--rom-border)]"
        >
          {command}
        </pre>
      ) : (
        <div
          style={{
            color: "var(--rom-danger)",
            backgroundColor: "var(--rom-danger-bg)",
            borderColor: "var(--rom-danger)",
          }}
          className="text-xs border rounded-[4px] p-2.5"
        >
          Hidden by Safe-Run Guardrail. Verify host &amp; tenant before revealing.
        </div>
      )}

      {explanation && (
        <p className="text-xs text-[var(--rom-text-sec)] leading-relaxed">
          <span style={{ color: "var(--rom-accent)" }} className="font-medium">
            What it does:{" "}
          </span>
          {explanation}
        </p>
      )}

      {undoCommand && blastRadius === "reversible" && (
        <div
          style={{
            color: "var(--rom-warning)",
            backgroundColor: "var(--rom-warning-bg)",
            borderColor: "var(--rom-warning)",
          }}
          className="flex items-start gap-1.5 text-[11px] border rounded-[4px] px-2.5 py-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span className="select-text">
            <strong>Undo:</strong> <code className="font-mono">{undoCommand}</code>
          </span>
        </div>
      )}
    </div>
  );
};
