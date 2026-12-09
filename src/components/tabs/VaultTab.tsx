import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  Check,
  Clock,
  Copy,
  PauseCircle,
  PhoneCall,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Trophy,
} from "lucide-react";
import type {
  CallThreadRecord,
  DailyRecap,
  FixVaultEntry,
  VaultSubTab,
} from "../../types/rom";
import {
  addRadarItem,
  askOllamaStream,
  copyToClipboard,
  deleteFixVaultEntry,
  getDailyRecap,
  incrementFixReused,
  listCallThreads,
  saveFixVaultEntry,
  searchFixVault,
  setCallThreadStatus,
  startManualCallThread,
} from "../../lib/tauriApi";
import { buildCallPromiseSystemPrompt, parseCallSummaryJson } from "../../lib/prompts";

interface Props {
  initialSubTab?: VaultSubTab;
}

export const VaultTab: React.FC<Props> = ({ initialSubTab = "fixes" }) => {
  const [subTab, setSubTab] = useState<VaultSubTab>(initialSubTab);

  // Fix Vault
  const [query, setQuery] = useState("");
  const [fixes, setFixes] = useState<FixVaultEntry[]>([]);
  const [showAddFix, setShowAddFix] = useState(false);
  const [fixForm, setFixForm] = useState({
    title: "",
    symptom: "",
    rootCause: "",
    resolution: "",
    errorCodes: "",
    tags: "",
  });
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // EOD Recap
  const [recap, setRecap] = useState<DailyRecap | null>(null);
  const [recapLoading, setRecapLoading] = useState(false);
  const [recapError, setRecapError] = useState<string | null>(null);
  const [copiedRecap, setCopiedRecap] = useState(false);

  // Call Threads
  const [calls, setCalls] = useState<CallThreadRecord[]>([]);
  const [newCaller, setNewCaller] = useState("");
  const [newIsMeeting, setNewIsMeeting] = useState(false);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);
  const selectedCallIdRef = useRef<number | null>(null);
  selectedCallIdRef.current = selectedCallId;
  const [draftNotes, setDraftNotes] = useState("");
  const [summarizing, setSummarizing] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [copiedCallNote, setCopiedCallNote] = useState(false);
  const fixSearchGenRef = useRef(0);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const loadFixes = useCallback(async (q: string) => {
    const gen = ++fixSearchGenRef.current;
    const res = await searchFixVault(q, 20);
    if (gen === fixSearchGenRef.current) {
      setFixes(res);
    }
  }, []);

  const loadRecap = useCallback(async () => {
    setRecapLoading(true);
    setRecapError(null);
    try {
      const r = await getDailyRecap();
      setRecap(r);
    } catch (e) {
      setRecapError(String(e));
    } finally {
      setRecapLoading(false);
    }
  }, []);

  const loadCalls = useCallback(async () => {
    const c = await listCallThreads();
    setCalls(c);
    if (c.length > 0 && selectedCallIdRef.current === null) {
      setSelectedCallId(c[0].id);
      setDraftNotes(c[0].transcriptNotes);
    }
  }, []);

  useEffect(() => {
    if (subTab === "fixes") {
      const t = window.setTimeout(() => void loadFixes(query), query ? 180 : 0);
      return () => window.clearTimeout(t);
    }
    if (subTab === "recap") void loadRecap();
    if (subTab === "calls") void loadCalls();
  }, [subTab, query, loadFixes, loadRecap, loadCalls]);

  const activeCall = calls.find((c) => c.id === selectedCallId) ?? null;

  const handleSaveFix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fixForm.title.trim() || !fixForm.resolution.trim()) return;
    await saveFixVaultEntry(fixForm);
    setFixForm({ title: "", symptom: "", rootCause: "", resolution: "", errorCodes: "", tags: "" });
    setShowAddFix(false);
    await loadFixes(query);
  };

  const handleStartCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCaller.trim()) return;
    // If another call is active, automatically put it ON HOLD (Hold-Switch isolation!)
    for (const c of calls.filter((x) => x.status === "active")) {
      await setCallThreadStatus({
        id: c.id,
        transcriptNotes: c.transcriptNotes,
        summary: c.summary,
        promises: c.promises,
        haloNote: c.haloNote,
        durationSec: c.durationSec,
        status: "on_hold",
      });
    }
    const created = await startManualCallThread(newCaller.trim(), newIsMeeting);
    setNewCaller("");
    setSelectedCallId(created.id);
    setDraftNotes("");
    await loadCalls();
  };

  const handleSummarizeCall = async () => {
    if (!activeCall || !draftNotes.trim()) return;
    setSummarizing(true);
    setCallError(null);
    try {
      const raw = await askOllamaStream({
        requestId: `call-${Date.now()}`,
        systemPrompt: buildCallPromiseSystemPrompt(),
        userPrompt: `Call with: ${activeCall.callerLabel} (${activeCall.isMeeting ? "Meeting" : "1-on-1 Call"})\n\nNotes / Transcript:\n${draftNotes}`,
      });
      const parsed = parseCallSummaryJson(raw);
      await setCallThreadStatus({
        id: activeCall.id,
        transcriptNotes: draftNotes,
        summary: parsed.summary,
        promises: parsed.promises,
        haloNote: parsed.haloNote,
        durationSec: activeCall.durationSec,
      });

      // Automatically drop verbal promises straight into Calm Focus Radar!
      for (const promise of parsed.promises) {
        await addRadarItem({
          title: promise,
          detail: `Promised on call with ${activeCall.callerLabel}`,
          urgency: "promise",
          source: "teams",
          client: activeCall.client ?? undefined,
        });
      }
      await loadCalls();
    } catch (e) {
      setCallError(String(e));
    } finally {
      setSummarizing(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Sub-tab Pills */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { id: "fixes", label: "Fix Vault", icon: <Archive className="w-3.5 h-3.5" /> },
            { id: "recap", label: "EOD Halo Recap", icon: <Clock className="w-3.5 h-3.5" /> },
            { id: "calls", label: "Call Threads", icon: <PhoneCall className="w-3.5 h-3.5" /> },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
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

      {/* === 1. PERSONAL FIX VAULT === */}
      {subTab === "fixes" && (
        <div className="space-y-2.5">
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--rom-text-muted)] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search past fixes, Event IDs, 0x8007..., tags..."
                className="w-full rounded-[5px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] focus:border-[var(--rom-accent)] focus:outline-none pl-8 pr-3 py-1.5 text-xs text-[var(--rom-text)] select-text"
              />
            </div>
            <button
              onClick={() => setShowAddFix((v) => !v)}
              className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] font-semibold px-2.5 text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Fix
            </button>
          </div>

          {showAddFix && (
            <form onSubmit={(e) => void handleSaveFix(e)} className="rounded-[5px] border border-[var(--rom-border-strong)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
              <input
                value={fixForm.title}
                onChange={(e) => setFixForm({ ...fixForm, title: e.target.value })}
                placeholder="Short title (e.g. SonicWall NetExtender cert error after 24H2)"
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] px-2.5 py-1.5 text-xs text-[var(--rom-text)] select-text"
                required
              />
              <input
                value={fixForm.errorCodes}
                onChange={(e) => setFixForm({ ...fixForm, errorCodes: e.target.value })}
                placeholder="Error codes / Event IDs (e.g. Event 4625, 0x80070005)"
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] px-2.5 py-1.5 text-xs font-mono text-[var(--rom-text)] select-text"
              />
              <textarea
                value={fixForm.symptom}
                onChange={(e) => setFixForm({ ...fixForm, symptom: e.target.value })}
                rows={2}
                placeholder="Symptom..."
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] px-2.5 py-1.5 text-xs text-[var(--rom-text)] resize-none select-text"
              />
              <textarea
                value={fixForm.resolution}
                onChange={(e) => setFixForm({ ...fixForm, resolution: e.target.value })}
                rows={2}
                placeholder="Exact resolution / PowerShell fix that worked..."
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] px-2.5 py-1.5 text-xs text-[var(--rom-text)] resize-none select-text"
                required
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowAddFix(false)} className="text-xs text-[var(--rom-text-muted)] px-2 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="rounded-[4px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] font-semibold px-3 py-1 text-xs cursor-pointer">
                  Save to Local Vault
                </button>
              </div>
            </form>
          )}

          {fixes.length === 0 ? (
            <div className="rounded-[5px] border border-dashed border-[var(--rom-border)] p-4 text-center text-xs text-[var(--rom-text-muted)]">
              No saved fixes yet. Save your hard-won fixes here and Rom will proactively resurface them whenever that error shows up again!
            </div>
          ) : (
            <div className="space-y-2">
              {fixes.map((fix) => (
                <div key={fix.id} className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--rom-text)]">{fix.title}</div>
                      {fix.errorCodes && (
                        <div style={{ color: "var(--rom-info)" }} className="text-[10px] font-mono">
                          {fix.errorCodes}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await copyToClipboard(fix.resolution);
                          await incrementFixReused(fix.id);
                          setCopiedId(fix.id);
                          window.setTimeout(() => setCopiedId(null), 1500);
                          await loadFixes(query);
                        }}
                        className="rom-btn inline-flex items-center gap-1 px-2 py-1 text-[10px] cursor-pointer"
                      >
                        {copiedId === fix.id ? (
                          <Check className="w-3 h-3" style={{ color: "var(--rom-success)" }} />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedId === fix.id ? "Copied" : `Copy (${fix.timesReused})`}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete saved fix "${fix.title}"`}
                        onClick={async () => {
                          await deleteFixVaultEntry(fix.id);
                          await loadFixes(query);
                        }}
                        className="text-[var(--rom-text-muted)] hover:text-[var(--rom-danger)] p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-[var(--rom-text-sec)] whitespace-pre-wrap select-text">{fix.resolution}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* === 2. END-OF-DAY HALO RECAP & VICTORY RECEIPT === */}
      {subTab === "recap" && (
        recapLoading && !recap ? (
          <div className="rom-panel p-4 text-center text-xs text-[var(--rom-text-muted)]">
            Building today&apos;s recap...
          </div>
        ) : recapError ? (
          <div
            style={{
              backgroundColor: "var(--rom-danger-bg)",
              borderColor: "var(--rom-danger)",
              color: "var(--rom-danger)",
            }}
            className="rounded-[5px] border p-3 text-xs flex items-center justify-between gap-2"
          >
            <span className="truncate">{recapError}</span>
            <button type="button" onClick={() => void loadRecap()} className="underline shrink-0 cursor-pointer">
              Retry
            </button>
          </div>
        ) : recap ? (
          <div className="space-y-3">
            {/* Daily Wins Victory Receipt */}
            <div
              style={{
                borderColor: "var(--rom-success)",
                backgroundColor: "var(--rom-success-bg)",
              }}
              className="rounded-[5px] border p-3 space-y-2"
            >
              <div
                style={{ color: "var(--rom-success)" }}
                className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider"
              >
                <Trophy className="w-3.5 h-3.5" />
                Today&apos;s Victory Receipt ({recap.date})
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-[4px] bg-[var(--rom-bg-input)] p-2">
                  <div className="text-base font-bold text-[var(--rom-text)]">{recap.ticketsCompleted}</div>
                  <div className="text-[10px] text-[var(--rom-text-muted)]">Radar Wins</div>
                </div>
                <div className="rounded-[4px] bg-[var(--rom-bg-input)] p-2">
                  <div className="text-base font-bold text-[var(--rom-text)]">{recap.callsHandled}</div>
                  <div className="text-[10px] text-[var(--rom-text-muted)]">Calls Logged</div>
                </div>
                <div className="rounded-[4px] bg-[var(--rom-bg-input)] p-2">
                  <div className="text-base font-bold text-[var(--rom-text)]">{recap.fixesVaulted}</div>
                  <div className="text-[10px] text-[var(--rom-text-muted)]">Fixes Vaulted</div>
                </div>
              </div>
            </div>

            <div className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--rom-text)]">
                  Halo Time-Entry Bullets ({recap.totalTrackedMinutes}m tracked)
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await copyToClipboard(recap.haloMarkdown);
                    setCopiedRecap(true);
                    window.setTimeout(() => setCopiedRecap(false), 1600);
                  }}
                  className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-accent-soft)] border border-[var(--rom-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rom-accent)] cursor-pointer"
                >
                  {copiedRecap ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedRecap ? "Copied!" : "Copy for Halo"}
                </button>
              </div>
              <pre className="text-[11px] text-[var(--rom-text)] whitespace-pre-wrap leading-relaxed bg-[var(--rom-bg-input)] border border-[var(--rom-border)] rounded-[4px] p-2.5 select-text">
                {recap.haloMarkdown}
              </pre>
            </div>
          </div>
        ) : null
      )}

      {/* === 3. TEAMS CALL, HOLD-SWITCH & PROMISE THREADS === */}
      {subTab === "calls" && (
        <div className="space-y-2.5">
          <form onSubmit={(e) => void handleStartCall(e)} className="flex gap-1.5">
            <input
              aria-label="New call or switch caller"
              value={newCaller}
              onChange={(e) => setNewCaller(e.target.value)}
              placeholder="New Call / Switch Caller (auto-holds current call)..."
              className="flex-1 rounded-[5px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2.5 py-1.5 text-xs text-[var(--rom-text)] select-text"
            />
            <button
              type="button"
              onClick={() => setNewIsMeeting((v) => !v)}
              style={
                newIsMeeting
                  ? {
                      backgroundColor: "var(--rom-info-bg)",
                      borderColor: "var(--rom-info)",
                      color: "var(--rom-info)",
                    }
                  : {
                      backgroundColor: "var(--rom-bg-panel)",
                      borderColor: "var(--rom-border-strong)",
                      color: "var(--rom-text-muted)",
                    }
              }
              className="rounded-[5px] px-2 text-[10px] border cursor-pointer"
            >
              {newIsMeeting ? "Meeting" : "1-on-1"}
            </button>
            <button
              type="submit"
              className="rounded-[5px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] font-semibold px-2.5 text-xs cursor-pointer"
            >
              Start
            </button>
          </form>

          {/* Isolated Call A / Call B Thread Selector Pills */}
          {calls.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {calls.slice(0, 6).map((c) => {
                const selected = c.id === selectedCallId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCallId(c.id);
                      setDraftNotes(c.transcriptNotes);
                      setCallError(null);
                    }}
                    className={`shrink-0 rounded-[4px] px-2.5 py-1 text-[11px] font-medium border flex items-center gap-1.5 cursor-pointer ${
                      selected
                        ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-text)]"
                        : "bg-[var(--rom-bg-panel)] border-[var(--rom-border)] text-[var(--rom-text-muted)]"
                    }`}
                  >
                    <span
                      style={{
                        backgroundColor:
                          c.status === "active"
                            ? "var(--rom-success)"
                            : c.status === "on_hold"
                              ? "var(--rom-warning)"
                              : "var(--rom-text-muted)",
                      }}
                      className="w-1.5 h-1.5 rounded-[3px]"
                    />
                    <span className="max-w-[110px] truncate">{c.callerLabel}</span>
                    {c.status === "on_hold" && (
                      <span style={{ color: "var(--rom-warning)" }} className="text-[9px] font-bold">
                        HOLD
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {activeCall ? (
            <div className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--rom-text)] truncate">
                    {activeCall.callerLabel}{" "}
                    <span className="text-[10px] font-normal text-[var(--rom-text-muted)]">
                      ({activeCall.isMeeting ? "Meeting" : "1-on-1 Call"} · started {activeCall.startedAt})
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {activeCall.status !== "on_hold" ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await setCallThreadStatus({
                          id: activeCall.id,
                          transcriptNotes: draftNotes,
                          summary: activeCall.summary,
                          promises: activeCall.promises,
                          haloNote: activeCall.haloNote,
                          durationSec: activeCall.durationSec,
                          status: "on_hold",
                        });
                        await loadCalls();
                      }}
                      style={{
                        backgroundColor: "var(--rom-warning-bg)",
                        borderColor: "var(--rom-warning)",
                        color: "var(--rom-warning)",
                      }}
                      className="inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[10px] cursor-pointer"
                    >
                      <PauseCircle className="w-3 h-3" />
                      Hold
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        await setCallThreadStatus({
                          id: activeCall.id,
                          transcriptNotes: draftNotes,
                          summary: activeCall.summary,
                          promises: activeCall.promises,
                          haloNote: activeCall.haloNote,
                          durationSec: activeCall.durationSec,
                          status: "active",
                        });
                        await loadCalls();
                      }}
                      style={{
                        backgroundColor: "var(--rom-success-bg)",
                        borderColor: "var(--rom-success)",
                        color: "var(--rom-success)",
                      }}
                      className="inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[10px] cursor-pointer"
                    >
                      <PlayCircle className="w-3 h-3" />
                      Resume
                    </button>
                  )}
                </div>
              </div>

              <textarea
                aria-label="Call notes and transcript"
                value={draftNotes}
                onChange={(e) => setDraftNotes(e.target.value)}
                rows={4}
                placeholder="Jot messy call notes or paste transcript snippets here (kept isolated per caller, zero audio written to disk)..."
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] p-2.5 text-xs text-[var(--rom-text)] resize-none select-text"
              />

              {callError && (
                <div
                  style={{
                    backgroundColor: "var(--rom-danger-bg)",
                    borderColor: "var(--rom-danger)",
                    color: "var(--rom-danger)",
                  }}
                  className="rounded-[4px] border px-2.5 py-1.5 text-[11px]"
                >
                  Could not summarize call: {callError}
                </div>
              )}

              <button
                type="button"
                disabled={summarizing || !draftNotes.trim()}
                onClick={() => void handleSummarizeCall()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[var(--rom-accent)] hover:brightness-110 disabled:opacity-45 text-[var(--rom-accent-fg)] font-semibold py-2 text-xs cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {summarizing
                  ? "Extracting Promises & Halo Note..."
                  : "Catch Promises → Radar + Draft Halo Note"}
              </button>

              {activeCall.haloNote && (
                <div
                  style={{ borderColor: "var(--rom-success)" }}
                  className="rounded-[4px] bg-[var(--rom-bg-input)] border p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span style={{ color: "var(--rom-success)" }} className="text-[10px] font-bold uppercase">
                      Halo Call Time-Entry Note
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await copyToClipboard(activeCall.haloNote);
                        setCopiedCallNote(true);
                        window.setTimeout(() => setCopiedCallNote(false), 1600);
                      }}
                      style={{ color: "var(--rom-success)" }}
                      className="text-[10px] hover:underline cursor-pointer"
                    >
                      {copiedCallNote ? "Copied!" : "Copy Note"}
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--rom-text)] whitespace-pre-wrap select-text">
                    {activeCall.haloNote}
                  </p>
                  {activeCall.promises.length > 0 && (
                    <div
                      style={{ color: "var(--rom-warning)" }}
                      className="pt-1 border-t border-[var(--rom-border)] text-[10px]"
                    >
                      <strong>Promises added to Radar:</strong> {activeCall.promises.join(" · ")}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-[5px] border border-dashed border-[var(--rom-border)] p-4 text-center text-xs text-[var(--rom-text-muted)]">
              Teams calls are detected automatically, or click <strong>Start</strong> above to open an isolated call thread. Switching callers automatically puts Thread A on hold!
            </div>
          )}
        </div>
      )}
    </div>
  );
};
