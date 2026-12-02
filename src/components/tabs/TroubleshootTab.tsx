import React, { useState } from "react";
import {
  Archive,
  CheckCircle2,
  HelpCircle,
  Play,
  RotateCcw,
  Volume2,
  XCircle,
} from "lucide-react";
import type { TroubleshootStep } from "../../types/rom";
import {
  buildTroubleshooterSystemPrompt,
  buildTroubleshooterUserPrompt,
  parseTroubleshootJson,
} from "../../lib/prompts";
import { scanAndRedactSecrets } from "../../lib/secretGuard";
import {
  askOllamaStream,
  saveFixVaultEntry,
  setMascotState,
  speakText,
} from "../../lib/tauriApi";
import { BlastRadiusCommandCard } from "../ui/BlastRadiusBadge";

interface Props {
  onSecretDetected: (kind: string | null) => void;
}

export const TroubleshootTab: React.FC<Props> = ({ onSecretDetected }) => {
  const [symptom, setSymptom] = useState("");
  const [steps, setSteps] = useState<TroubleshootStep[]>([]);
  const [followUpNote, setFollowUpNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [solved, setSolved] = useState(false);
  const [vaulted, setVaulted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentStep = steps[steps.length - 1] ?? null;

  const fetchStep = async (
    history: TroubleshootStep[],
    nextAction?: { kind: "failed" | "explain"; note?: string }
  ) => {
    if (!symptom.trim()) return;
    setError(null);
    setLoading(true);
    setSolved(false);

    const scan = scanAndRedactSecrets(symptom);
    if (scan.detected) onSecretDetected(scan.kind);

    try {
      const nextNum =
        nextAction?.kind === "explain"
          ? Math.max(1, history.length)
          : history.length + 1;

      const raw = await askOllamaStream({
        requestId: `ts-${Date.now()}`,
        systemPrompt: buildTroubleshooterSystemPrompt(),
        userPrompt: buildTroubleshooterUserPrompt(
          scan.redactedText,
          history,
          nextAction
        ),
      });

      const parsed = parseTroubleshootJson(raw, nextNum);
      if (nextAction?.kind === "explain" && history.length > 0) {
        setSteps([...history.slice(0, -1), { ...parsed, outcome: "explained" }]);
      } else {
        setSteps([...history, parsed]);
      }
      setFollowUpNote("");
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleWorked = async () => {
    if (!currentStep) return;
    setSteps((prev) =>
      prev.map((s, idx) =>
        idx === prev.length - 1 ? { ...s, outcome: "worked" } : s
      )
    );
    setSolved(true);
    await setMascotState("celebrate");
    setTimeout(() => void setMascotState("idle"), 2500);
  };

  const handleDidntWork = async () => {
    if (!currentStep) return;
    const updated = steps.map((s, idx) =>
      idx === steps.length - 1 ? { ...s, outcome: "failed" as const } : s
    );
    setSteps(updated);
    await fetchStep(updated, { kind: "failed", note: followUpNote.trim() });
  };

  const handleExplainSimply = async () => {
    if (!currentStep) return;
    await fetchStep(steps, { kind: "explain" });
  };

  const resetSession = () => {
    setSteps([]);
    setSolved(false);
    setError(null);
    setFollowUpNote("");
  };

  return (
    <div className="space-y-3">
      {!currentStep ? (
        <div className="space-y-2.5">
          <p className="text-xs text-[var(--rom-text-muted)]">
            Tell Rom what's broken. You'll get <strong className="text-emerald-300">ONLY Step 1</strong> — no 10-paragraph essays.
          </p>
          <textarea
            value={symptom}
            onChange={(e) => setSymptom(e.target.value)}
            rows={4}
            placeholder="e.g. Contoso user can't connect to SonicWall NetExtender VPN after Windows 11 24H2 update; error 'Failed to verify server certificate'..."
            className="w-full rounded-[5px] bg-[var(--rom-bg-panel)] border border-[var(--rom-border-strong)] focus:border-emerald-400/60 focus:outline-none p-3 text-xs text-[var(--rom-text)] placeholder:text-[var(--rom-text-muted)] resize-none select-text"
          />
          <button
            disabled={loading || !symptom.trim()}
            onClick={() => void fetchStep([])}
            className="w-full inline-flex items-center justify-center gap-2 rounded-[5px] bg-[var(--rom-accent)] hover:brightness-110 disabled:opacity-45 text-[var(--rom-accent-fg)] font-semibold py-2.5 text-xs transition cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {loading ? "Thinking like Tier 3..." : "Give Me Step 1"}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Compact issue header + reset */}
          <div className="flex items-center justify-between gap-2 rounded-[5px] bg-[var(--rom-bg-panel)] border border-[var(--rom-border-strong)] px-3 py-2">
            <p className="text-[11px] text-[var(--rom-text-sec)] truncate">{symptom}</p>
            <button
              onClick={resetSession}
              className="inline-flex items-center gap-1 shrink-0 text-[11px] text-[var(--rom-text-muted)] hover:text-[var(--rom-text)] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              New
            </button>
          </div>

          {solved ? (
            <div className="rounded-[5px] border border-emerald-400/45 bg-emerald-500/12 p-4 text-center space-y-2.5">
              <div className="text-sm font-bold text-emerald-300">
                Nice work! Issue resolved on Step {currentStep.stepNumber}.
              </div>
              <p className="text-xs text-[var(--rom-text-sec)]">
                Save this fix to your local Fix Vault so Rom surfaces it automatically next time!
              </p>
              <div className="flex items-center justify-center gap-2">
                <button
                  disabled={vaulted}
                  onClick={async () => {
                    await saveFixVaultEntry({
                      title: currentStep.title,
                      symptom,
                      rootCause: currentStep.whyThisStep,
                      resolution: [currentStep.instruction, currentStep.command]
                        .filter(Boolean)
                        .join("\n\n"),
                      errorCodes: "",
                      tags: "troubleshooter",
                    });
                    setVaulted(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] disabled:opacity-60 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  {vaulted ? "Saved to Fix Vault!" : "Remember This Fix"}
                </button>
                <button
                  onClick={() => {
                    setVaulted(false);
                    resetSession();
                  }}
                  className="rounded-[4px] bg-slate-800 hover:bg-slate-700 border border-[var(--rom-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--rom-text)] cursor-pointer"
                >
                  New Ticket
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-[5px] border border-emerald-400/30 bg-[var(--rom-bg-panel)] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center rounded-[4px] bg-emerald-400/20 border border-emerald-400/40 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                    STEP {currentStep.stepNumber}
                  </span>
                  <h3 className="text-sm font-semibold text-[var(--rom-text)]">
                    {currentStep.title}
                  </h3>
                </div>
                <button
                  onClick={() =>
                    void speakText(
                      `Step ${currentStep.stepNumber}: ${currentStep.title}. ${currentStep.instruction}`
                    )
                  }
                  title="Read step aloud"
                  className="rounded-[4px] p-1 text-[var(--rom-text-muted)] hover:text-emerald-300 cursor-pointer"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-[var(--rom-text)] leading-relaxed select-text">
                {currentStep.instruction}
              </p>

              {currentStep.command && (
                <BlastRadiusCommandCard
                  command={currentStep.command}
                  explanation={currentStep.commandExplanation}
                  blastRadius={currentStep.blastRadius}
                  undoCommand={currentStep.undoCommand}
                />
              )}

              <p className="text-[11px] text-[var(--rom-text-muted)]">
                <span className="text-cyan-300/90 font-medium">Why: </span>
                {currentStep.whyThisStep}
              </p>

              {/* Optional 1-line observation before clicking Didn't work */}
              <input
                type="text"
                value={followUpNote}
                onChange={(e) => setFollowUpNote(e.target.value)}
                placeholder="Optional: what happened? (e.g., returned 'Access Denied')"
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] focus:border-cyan-400/60 focus:outline-none px-2.5 py-1.5 text-xs text-[var(--rom-text)] placeholder:text-[var(--rom-text-muted)] select-text"
              />

              {/* 3-button quick outcome bar */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  disabled={loading}
                  onClick={() => void handleWorked()}
                  className="inline-flex items-center justify-center gap-1 rounded-[4px] bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 py-2 text-xs font-semibold text-emerald-200 transition cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Worked
                </button>
                <button
                  disabled={loading}
                  onClick={() => void handleDidntWork()}
                  className="inline-flex items-center justify-center gap-1 rounded-[4px] bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 py-2 text-xs font-semibold text-rose-200 transition cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  {loading ? "..." : "Didn't work"}
                </button>
                <button
                  disabled={loading}
                  onClick={() => void handleExplainSimply()}
                  className="inline-flex items-center justify-center gap-1 rounded-[4px] bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 py-2 text-xs font-semibold text-cyan-200 transition cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  Explain
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-[5px] border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}
    </div>
  );
};
