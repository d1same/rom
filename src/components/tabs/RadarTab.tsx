import React, { useCallback, useEffect, useState } from "react";
import {
  Anchor,
  CheckCircle2,
  Compass,
  Mic,
  MicOff,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Play,
  Plus,
  Square,
  Timer,
  Trash2,
} from "lucide-react";
import type {
  ActiveWindowContext,
  AudioStreamTelemetry,
  ContextAnchor,
  FocusRadarItem,
  RomSettings,
  TeamsLiveState,
} from "../../types/rom";
import {
  addRadarItem,
  captureVoiceBrainDump,
  clearContextAnchor,
  completeRadarItem,
  controlTeamsCall,
  deleteRadarItem,
  focusWindowBeacon,
  listRadarItems,
  onRomEvent,
  setFocusSprintActive,
  setMascotState,
  setRamCallMonitor,
} from "../../lib/tauriApi";

interface Props {
  settings: RomSettings;
  activeContext: ActiveWindowContext | null;
  contextAnchor: ContextAnchor | null;
  teamsState: TeamsLiveState | null;
  onClearAnchor: () => void;
  onJumpToCalls: () => void;
}

export const RadarTab: React.FC<Props> = ({
  settings,
  activeContext,
  contextAnchor,
  teamsState,
  onClearAnchor,
  onJumpToCalls,
}) => {
  const [items, setItems] = useState<FocusRadarItem[]>([]);
  const [showAllQueued, setShowAllQueued] = useState(false);
  const [newTask, setNewTask] = useState("");
  const [urgency, setUrgency] = useState<"urgent" | "normal" | "promise">("normal");
  const [listeningDump, setListeningDump] = useState(false);
  const [dumpFeedback, setDumpFeedback] = useState<string | null>(null);

  // Focus Sprint ("Body-Double" Timer)
  const [sprintRunning, setSprintRunning] = useState(false);
  const [sprintSecondsLeft, setSprintSecondsLeft] = useState(
    (settings.focusSprintMinutes || 25) * 60
  );
  const [audioTel, setAudioTel] = useState<AudioStreamTelemetry | null>(null);

  const refreshItems = useCallback(async () => {
    const list = await listRadarItems(false);
    setItems(list);
  }, []);

  const triggerVoiceDump = useCallback(async () => {
    setListeningDump(true);
    setDumpFeedback("Listening locally (up to 6s) — say your quick reminder...");
    await setMascotState("scanning");
    try {
      const spoken = await captureVoiceBrainDump();
      await addRadarItem({
        title: spoken,
        urgency: "promise",
        source: "voice",
        client: activeContext?.detectedClient ?? undefined,
        ticketId: activeContext?.detectedTicket ?? undefined,
      });
      setDumpFeedback(`Captured: "${spoken}"`);
      await refreshItems();
      await setMascotState("celebrate");
      setTimeout(() => void setMascotState("idle"), 1800);
    } catch (e) {
      setDumpFeedback(String(e));
      await setMascotState("idle");
    } finally {
      setListeningDump(false);
    }
  }, [activeContext, refreshItems]);

  useEffect(() => {
    let disposed = false;
    void refreshItems();
    const unlisteners: Array<() => void> = [];
    const register = (p: Promise<() => void>) => {
      void p.then((u) => {
        if (disposed) u();
        else unlisteners.push(u);
      });
    };
    register(
      onRomEvent<number>("rom://radar-updated", () => {
        void refreshItems();
      })
    );
    register(
      onRomEvent<boolean>("rom://trigger-brain-dump", () => {
        void triggerVoiceDump();
      })
    );
    register(onRomEvent<AudioStreamTelemetry>("rom://audio-telemetry", setAudioTel));
    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  }, [refreshItems, triggerVoiceDump]);

  // Countdown tick for Focus Sprint Timer
  useEffect(() => {
    if (!sprintRunning) return;
    const t = window.setInterval(() => {
      setSprintSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [sprintRunning]);

  useEffect(() => {
    if (!sprintRunning || sprintSecondsLeft > 0) return;
    setSprintRunning(false);
    setSprintSecondsLeft((settings.focusSprintMinutes || 25) * 60);
    void setFocusSprintActive(false);
    void setMascotState("celebrate");
    const resetTimer = window.setTimeout(() => void setMascotState("idle"), 3500);
    return () => window.clearTimeout(resetTimer);
  }, [sprintRunning, sprintSecondsLeft, settings.focusSprintMinutes]);

  const startSprint = async (mins: number) => {
    setSprintSecondsLeft(mins * 60);
    setSprintRunning(true);
    await setFocusSprintActive(true);
  };

  const stopSprint = async () => {
    setSprintRunning(false);
    await setFocusSprintActive(false);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTask.trim()) return;
    await addRadarItem({
      title: newTask.trim(),
      urgency,
      source: "manual",
      client: activeContext?.detectedClient ?? undefined,
      ticketId: activeContext?.detectedTicket ?? undefined,
      windowHint: activeContext?.windowTitle ?? undefined,
    });
    setNewTask("");
    await refreshItems();
  };

  const handleComplete = async (id: number) => {
    await completeRadarItem(id, true);
    await refreshItems();
    await setMascotState("celebrate");
    setTimeout(() => {
      void setMascotState(sprintRunning ? "focus_sprint" : "idle");
    }, 2000);
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const topThree = items.slice(0, 3);
  const overflow = items.slice(3);

  return (
    <div className="space-y-3">
      {/* === LIVE CONTEXT-SWITCH ANCHOR === */}
      {contextAnchor && (
        <div
          style={{
            borderColor: "var(--rom-info)",
            backgroundColor: "var(--rom-info-bg)",
          }}
          className="rounded-[5px] border p-2.5 flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <div
              style={{ color: "var(--rom-info)" }}
              className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider"
            >
              <Anchor className="w-3 h-3" />
              Before that switch ({contextAnchor.savedAt})
            </div>
            <div className="text-xs text-[var(--rom-text)] truncate">
              {contextAnchor.ticketId ? `${contextAnchor.ticketId} · ` : ""}
              {contextAnchor.client ? `${contextAnchor.client} — ` : ""}
              {contextAnchor.windowTitle}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void focusWindowBeacon(contextAnchor.windowTitle)}
              style={{
                borderColor: "var(--rom-info)",
                color: "var(--rom-info)",
              }}
              className="rounded-[4px] border px-2 py-1 text-[11px] font-semibold hover:opacity-85 cursor-pointer"
              title="Jump back & flash window across your monitors"
            >
              Jump Back
            </button>
            <button
              type="button"
              aria-label="Dismiss context anchor"
              onClick={async () => {
                await clearContextAnchor();
                onClearAnchor();
              }}
              className="text-[var(--rom-text-muted)] hover:text-[var(--rom-text)] text-xs px-1 cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* === LIVE TEAMS CALL / HOLD BANNER === */}
      {teamsState?.inCall && (
        <div
          style={{
            borderColor: teamsState.onHold ? "var(--rom-warning)" : "var(--rom-success)",
            backgroundColor: teamsState.onHold ? "var(--rom-warning-bg)" : "var(--rom-success-bg)",
          }}
          className="rounded-[5px] border p-2.5 flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
              <PhoneCall
                className="w-3.5 h-3.5"
                style={{ color: teamsState.onHold ? "var(--rom-warning)" : "var(--rom-success)" }}
              />
              <span style={{ color: teamsState.onHold ? "var(--rom-warning)" : "var(--rom-success)" }}>
                {teamsState.onHold
                  ? "Teams Call ON HOLD"
                  : teamsState.isMeeting
                    ? "Teams Meeting Active"
                    : "1-on-1 Teams Call Active"}
              </span>
              {audioTel?.active && (
                <span className="text-[9px] text-[var(--rom-text-sec)] font-mono">
                  RAM {audioTel.ramOnlyBufferKb}KB (0 disk)
                </span>
              )}
            </div>
            <div className="text-xs text-[var(--rom-text)] truncate">
              {teamsState.activeCaller || "Active Caller"}
              {teamsState.heldCallers.length > 0 &&
                ` · On Hold: ${teamsState.heldCallers.join(", ")}`}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label="Answer Teams call"
              onClick={() => void controlTeamsCall("answer")}
              title="Answer Teams Call (Ctrl+Shift+S)"
              className="rom-btn-primary px-1.5 py-1 text-[10px] inline-flex items-center cursor-pointer"
            >
              <PhoneIncoming className="w-3 h-3" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label="Toggle Teams mute"
              onClick={() => void controlTeamsCall("mute")}
              title="Toggle Mute (Ctrl+Shift+M)"
              className="rom-btn px-1.5 py-1 text-[10px] inline-flex items-center cursor-pointer"
            >
              <MicOff className="w-3 h-3" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label="Hang up Teams call"
              onClick={() => void controlTeamsCall("hangup")}
              title="Hang Up (Ctrl+Shift+H)"
              style={{
                backgroundColor: "var(--rom-danger-bg)",
                borderColor: "var(--rom-danger)",
                color: "var(--rom-danger)",
              }}
              className="rounded-[4px] border px-1.5 py-1 text-[10px] inline-flex items-center cursor-pointer"
            >
              <PhoneOff className="w-3 h-3" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => void setRamCallMonitor(!audioTel?.active)}
              className="rom-btn px-1.5 py-1 text-[10px] cursor-pointer"
              title="Toggle RAM-only WASAPI dual-stream monitor (zero disk audio)"
            >
              {audioTel?.active ? "RAM ON" : "RAM"}
            </button>
            <button
              type="button"
              onClick={onJumpToCalls}
              className="rom-btn px-2 py-1 text-[10px] font-semibold cursor-pointer"
            >
              Notes
            </button>
          </div>
        </div>
      )}

      {/* === QUICK ADD + ZERO-ALT-TAB VOICE BRAIN-DUMP === */}
      <form onSubmit={(e) => void handleAdd(e)} className="space-y-1.5">
        <div className="flex gap-1.5">
          <input
            type="text"
            aria-label="Quick next action or promise"
            value={newTask}
            onChange={(e) => setNewTask(e.target.value)}
            placeholder="Drop a quick next action or promise..."
            className="flex-1 rounded-[5px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] focus:border-[var(--rom-accent)] focus:outline-none px-3 py-2 text-xs text-[var(--rom-text)] placeholder:text-[var(--rom-text-muted)] select-text"
          />
          <button
            type="button"
            aria-label="Voice brain-dump"
            disabled={listeningDump}
            onClick={() => void triggerVoiceDump()}
            title="Local Voice Brain-Dump (Ctrl+Alt+V)"
            style={
              listeningDump
                ? {
                    backgroundColor: "var(--rom-warning-bg)",
                    borderColor: "var(--rom-warning)",
                    color: "var(--rom-warning)",
                  }
                : {
                    backgroundColor: "var(--rom-bg-panel)",
                    borderColor: "var(--rom-border-strong)",
                    color: "var(--rom-accent)",
                  }
            }
            className={`rounded-[5px] px-2.5 border transition cursor-pointer hover:bg-[var(--rom-bg-hover)] ${
              listeningDump ? "animate-pulse" : ""
            }`}
          >
            <Mic className="w-4 h-4" />
          </button>
          <button
            type="submit"
            aria-label="Add radar item"
            className="rounded-[5px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] font-semibold px-3 text-xs hover:brightness-110 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between text-[10px]">
          <div className="flex items-center gap-1">
            {(["urgent", "promise", "normal"] as const).map((u) => {
              const selected = urgency === u;
              const style = selected
                ? u === "urgent"
                  ? { backgroundColor: "var(--rom-danger-bg)", borderColor: "var(--rom-danger)", color: "var(--rom-danger)" }
                  : u === "promise"
                    ? { backgroundColor: "var(--rom-warning-bg)", borderColor: "var(--rom-warning)", color: "var(--rom-warning)" }
                    : { backgroundColor: "var(--rom-success-bg)", borderColor: "var(--rom-success)", color: "var(--rom-success)" }
                : { backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)", color: "var(--rom-text-muted)" };
              return (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUrgency(u)}
                  style={style}
                  className="px-2 py-0.5 rounded-[3px] border capitalize cursor-pointer"
                >
                  {u}
                </button>
              );
            })}
          </div>
          {activeContext?.detectedClient && (
            <span className="text-[var(--rom-text-muted)] truncate max-w-[170px]">
              Active: <strong className="text-[var(--rom-text)]">{activeContext.detectedClient}</strong>
              {activeContext.detectedTicket ? ` ${activeContext.detectedTicket}` : ""}
            </span>
          )}
        </div>
      </form>

      {dumpFeedback && (
        <div
          style={{
            backgroundColor: "var(--rom-info-bg)",
            borderColor: "var(--rom-info)",
            color: "var(--rom-info)",
          }}
          className="rounded-[4px] border px-2.5 py-1.5 text-[11px] flex items-center justify-between"
        >
          <span className="truncate">{dumpFeedback}</span>
          <button
            type="button"
            aria-label="Dismiss voice capture message"
            onClick={() => setDumpFeedback(null)}
            className="ml-2 cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {/* === CALM "TOP-3" FOCUS RADAR === */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-[var(--rom-text-sec)] flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-[var(--rom-accent)]" />
            Calm Top-3 Next Actions
          </h3>
          {overflow.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAllQueued((v) => !v)}
              className="text-[10px] text-[var(--rom-text-muted)] hover:text-[var(--rom-text)] cursor-pointer"
            >
              {showAllQueued ? "Hide overflow" : `+${overflow.length} batched quietly`}
            </button>
          )}
        </div>

        {topThree.length === 0 ? (
          <div className="rounded-[5px] border border-dashed border-[var(--rom-border-strong)] bg-[var(--rom-bg-panel)] p-4 text-center space-y-1">
            <div className="text-xs font-semibold text-[var(--rom-text)]">Radar is calm and clear.</div>
            <div className="text-[11px] text-[var(--rom-text-muted)]">
              Urgent Halo pings, Teams promises, or Voice Brain-Dumps (<kbd className="font-mono">Ctrl+Alt+V</kbd>) land here — max 3 shown at once.
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {(showAllQueued ? items : topThree).map((item, idx) => {
              const cardStyle =
                item.urgency === "urgent"
                  ? { borderColor: "var(--rom-danger)", backgroundColor: "var(--rom-danger-bg)" }
                  : item.urgency === "promise"
                    ? { borderColor: "var(--rom-warning)", backgroundColor: "var(--rom-warning-bg)" }
                    : { borderColor: "var(--rom-border-strong)", backgroundColor: "var(--rom-bg-panel)" };
              const dotColor =
                item.urgency === "urgent"
                  ? "var(--rom-danger)"
                  : item.urgency === "promise"
                    ? "var(--rom-warning)"
                    : "var(--rom-success)";

              return (
                <div
                  key={item.id}
                  style={cardStyle}
                  className="rounded-[5px] border p-2.5 flex items-start justify-between gap-2 transition"
                >
                  <button
                    type="button"
                    aria-label={`Mark "${item.title}" complete`}
                    onClick={() => void handleComplete(item.id)}
                    title="Mark done (celebrate!)"
                    className="mt-0.5 text-[var(--rom-text-muted)] hover:text-[var(--rom-success)] transition cursor-pointer shrink-0"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const target = item.windowHint || item.ticketId || item.client;
                      if (target) void focusWindowBeacon(target);
                    }}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                    title="Click to flash & jump to matching window across your monitors"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        style={{ backgroundColor: dotColor }}
                        className="w-1.5 h-1.5 rounded-[3px] shrink-0"
                      />
                      <span className="text-xs font-semibold text-[var(--rom-text)] truncate">
                        {idx < 3 ? `${idx + 1}. ` : ""}
                        {item.title}
                      </span>
                    </div>
                    {(item.detail || item.client || item.ticketId) && (
                      <div className="text-[10px] text-[var(--rom-text-muted)] truncate mt-0.5">
                        {item.source.toUpperCase()}
                        {item.client ? ` · ${item.client}` : ""}
                        {item.ticketId ? ` · ${item.ticketId}` : ""}
                        {item.detail ? ` — ${item.detail}` : ""}
                      </div>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label={`Delete "${item.title}"`}
                    onClick={async () => {
                      await deleteRadarItem(item.id);
                      await refreshItems();
                    }}
                    className="text-[var(--rom-text-muted)] hover:text-[var(--rom-danger)] p-0.5 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* === FOCUS SPRINT TIMER === */}
      <section className="rom-panel p-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            style={{
              backgroundColor: sprintRunning ? "var(--rom-accent-soft)" : "var(--rom-bg-input)",
              borderColor: sprintRunning ? "var(--rom-accent)" : "var(--rom-border-strong)",
              color: sprintRunning ? "var(--rom-accent)" : "var(--rom-text-sec)",
            }}
            className="w-8 h-8 rounded-[4px] flex items-center justify-center border"
          >
            <Timer className="w-4 h-4" strokeWidth={1.75} />
          </div>
          <div>
            <div className="text-xs font-semibold">
              {sprintRunning ? `Focus Sprint · ${formatTimer(sprintSecondsLeft)}` : "Focus Sprint Timer"}
            </div>
            <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
              {sprintRunning
                ? "Batches non-urgent pings quietly until timer completes"
                : "Dedicated focus block for one ticket"}
            </div>
          </div>
        </div>

        {sprintRunning ? (
          <button
            type="button"
            onClick={() => void stopSprint()}
            style={{
              backgroundColor: "var(--rom-danger-bg)",
              borderColor: "var(--rom-danger)",
              color: "var(--rom-danger)",
            }}
            className="inline-flex items-center gap-1 rounded-[4px] border px-2.5 py-1.5 text-xs font-semibold hover:opacity-85 cursor-pointer"
          >
            <Square className="w-3 h-3" strokeWidth={1.75} />
            Stop
          </button>
        ) : (
          <div className="flex items-center gap-1">
            {[15, 25].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => void startSprint(m)}
                className="rom-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold cursor-pointer"
              >
                <Play className="w-2.5 h-2.5" style={{ color: "var(--rom-accent)" }} />
                {m}m
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
