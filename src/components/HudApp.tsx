import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  Check,
  CheckCheck,
  Download,
  ExternalLink,
  Maximize2,
  MessageSquare,
  Minimize2,
  RotateCcw,
  Settings,
  Volume2,
  X,
} from "lucide-react";
import type {
  ActiveWindowContext,
  FocusRadarItem,
  ModelProgressEvent,
  MonitorInfo,
  OllamaStatus,
  PopupStyle,
  RecentActivityItem,
  RomSettings,
  UpdateInfo,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  autoSetupLocalAi,
  checkOllamaStatus,
  completeAllRadarItems,
  completeRadarItem,
  getActiveContext,
  getModelProgress,
  getRecentActivity,
  getSettings,
  hideHud,
  listMonitors,
  listRadarItems,
  moveRomToMonitor,
  onRomEvent,
  openNotificationApp,
  openSettingsWindow,
  resizeHudWindow,
  setHudFullView,
  speakText,
} from "../lib/tauriApi";
import { applyDocumentTheme, getThemeMeta, themeCssVars } from "../lib/themes";
import { notifyHudClosing } from "../lib/microphoneWindow";
import { ChatTab, type ChatMode } from "./tabs/ChatTab";
import { SecretBanner } from "./ui/SecretBanner";

export const HudApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [fullView, setFullView] = useState(false);

  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveWindowContext | null>(null);
  const [recentActivity, setRecentActivity] = useState<RecentActivityItem[]>([]);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [selectedMonitorIdx, setSelectedMonitorIdx] = useState<number | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [modelProgress, setModelProgress] = useState<ModelProgressEvent | null>(null);

  // Live Interactive Notifications Inbox
  const [notifications, setNotifications] = useState<FocusRadarItem[]>([]);
  const [showNotifs, setShowNotifs] = useState(false);

  const [incomingText, setIncomingText] = useState<string | undefined>();
  const [incomingMode, setIncomingMode] = useState<ChatMode>("shrink");
  const [incomingImage, setIncomingImage] = useState<string | undefined>();
  const [blackFrameWarn, setBlackFrameWarn] = useState(false);
  const [secretAlertKind, setSecretAlertKind] = useState<string | null>(null);
  const [showSecretBanner, setShowSecretBanner] = useState(false);

  const [chatExpanded, setChatExpanded] = useState(false);
  const [messageCount, setMessageCount] = useState(0);
  const [clearSignal, setClearSignal] = useState(0);
  const lastSizeRef = useRef<string>("");

  const popupStyle: PopupStyle = (settings.popupStyle as PopupStyle) || "spotlight";
  const theme = getThemeMeta(settings.theme);

  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);

  const refreshNotifications = useCallback(async () => {
    const items = await listRadarItems(false);
    setNotifications(items);
  }, []);

  const refreshDiagnostics = useCallback(async () => {
    const [ol, ctx, mons, recent, items] = await Promise.all([
      checkOllamaStatus(),
      getActiveContext(),
      listMonitors(),
      getRecentActivity(),
      listRadarItems(false),
    ]);
    setOllama(ol);
    setActiveContext(ctx);
    setMonitors(mons);
    setRecentActivity(recent);
    setNotifications(items);
  }, []);

  // Dynamically size the compact translucent window based on style + whether chatting/viewing notifications
  useEffect(() => {
    if (fullView) return;
    const hasBanner = showSecretBanner || Boolean(modelProgress);
    const expanded = chatExpanded || showNotifs;
    let w = 408;
    let h: number;
    if (popupStyle === "spotlight") {
      h = expanded ? 432 : hasBanner ? 204 : 148;
    } else if (popupStyle === "whisper") {
      w = 360;
      h = (expanded ? 418 : 282) + (hasBanner ? 52 : 0);
    } else {
      w = 376;
      h = 400 + (hasBanner ? 52 : 0);
    }

    const key = `${w}x${h}`;
    if (lastSizeRef.current !== key) {
      lastSizeRef.current = key;
      void resizeHudWindow(w, h);
    }
  }, [popupStyle, chatExpanded, showNotifs, showSecretBanner, modelProgress, fullView]);

  const toggleFullView = useCallback(async (next?: boolean) => {
    const target = next !== undefined ? next : !fullView;
    await setHudFullView(target);
    if (!target) {
      lastSizeRef.current = "";
    }
    setFullView(target);
  }, [fullView]);

  useEffect(() => {
    let disposed = false;
    let progressClearTimer: number | null = null;
    void getSettings().then((s) => {
      if (!disposed) setSettings(s);
    });
    void refreshDiagnostics();
    void getModelProgress().then((p) => {
      if (!disposed && p && (!p.done || p.error)) setModelProgress(p);
    });

    const unlisteners: Array<() => void> = [];
    const sub = <T,>(ev: string, cb: (payload: T) => void) => {
      void onRomEvent<T>(ev, cb).then((u) => {
        if (disposed) u();
        else unlisteners.push(u);
      });
    };

    sub<RomSettings>("rom://settings-updated", setSettings);
    sub<ActiveWindowContext | null>("rom://active-context", setActiveContext);
    sub<RecentActivityItem[]>("rom://recent-activity", setRecentActivity);
    sub<number>("rom://radar-updated", () => {
      void refreshNotifications();
    });
    sub<string>("rom://switch-tab", (tab) => {
      if (tab === "notifications") {
        void refreshNotifications();
        setShowNotifs(true);
      } else {
        setShowNotifs(false);
      }
    });
    sub<MonitorInfo[]>("rom://monitors-updated", (list) => {
      setMonitors(list);
      setSelectedMonitorIdx(null);
    });
    sub<UpdateInfo>("rom://update-available", setUpdateInfo);
    sub<ModelProgressEvent>("rom://model-progress", (ev) => {
      setModelProgress(ev);
      if (ev.done && !ev.error) {
        void refreshDiagnostics();
        if (progressClearTimer !== null) window.clearTimeout(progressClearTimer);
        progressClearTimer = window.setTimeout(() => setModelProgress(null), 3500);
      }
    });

    sub<{ text: string; mode?: string }>("rom://double-copy", ({ text, mode }) => {
      const m: ChatMode =
        mode === "reply"
          ? "reply"
          : mode === "fix"
            ? "fix"
            : mode === "ask"
              ? "ask"
              : "shrink";
      setShowNotifs(false);
      setIncomingMode(m);
      setIncomingText(text);
      setBlackFrameWarn(false);
    });

    sub<{ imageBase64: string; blackFrameDetected: boolean }>("rom://snip-captured", (cap) => {
      setShowNotifs(false);
      setBlackFrameWarn(cap.blackFrameDetected);
      setIncomingImage(cap.blackFrameDetected ? undefined : cap.imageBase64);
    });

    return () => {
      disposed = true;
      if (progressClearTimer !== null) window.clearTimeout(progressClearTimer);
      for (const fn of unlisteners) fn();
    };
  }, [refreshDiagnostics, refreshNotifications]);

  // Separate Escape keydown effect so toggling Notifications / Full View never tears down Tauri listeners!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (fullView) {
          void toggleFullView(false);
        } else if (showNotifs) {
          setShowNotifs(false);
        } else {
          notifyHudClosing();
          void hideHud();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showNotifs, fullView, toggleFullView]);

  const handleSecretDetected = useCallback((kind: string | null) => {
    setSecretAlertKind(kind);
    setShowSecretBanner(true);
  }, []);

  const clearIncoming = useCallback(() => {
    setIncomingText(undefined);
    setIncomingImage(undefined);
  }, []);

  const handleExpandedChange = useCallback((expanded: boolean, count: number) => {
    setChatExpanded(expanded);
    setMessageCount(count);
  }, []);

  const handleAskAboutNotif = (item: FocusRadarItem) => {
    setShowNotifs(false);
    const full = item.detail ? `${item.title}: ${item.detail}` : item.title;
    setIncomingMode("ask");
    setIncomingText(`Help me with this ${item.source} notification: ${full}`);
  };

  const handleOpenNotifApp = async (item: FocusRadarItem) => {
    const hint = item.windowHint || item.source || "";
    await openNotificationApp(hint, item.title, item.detail).catch(() => {});
  };

  const handleMarkDone = async (id: number) => {
    await completeRadarItem(id, true);
    await refreshNotifications();
  };

  const handleMarkAllDone = async () => {
    await completeAllRadarItems();
    await refreshNotifications();
    setShowNotifs(false);
  };

  const vars = themeCssVars(theme) as React.CSSProperties;
  const frostedBg = theme.isLight
    ? "rgba(247, 248, 250, 0.91)"
    : "rgba(15, 19, 24, 0.88)";

  const watchedMonitor =
    (selectedMonitorIdx
      ? monitors.find((m) => m.index === selectedMonitorIdx)
      : monitors.find((m) => m.hasRom)) ?? null;

  return (
    <div style={vars} className="w-full h-full p-1.5 flex flex-col bg-transparent">
      <div
        style={{
          backgroundColor: frostedBg,
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
          backdropFilter: "blur(20px)",
        }}
        className={`w-full flex-1 min-h-0 flex flex-col border shadow-[0_12px_34px_rgba(0,0,0,0.42)] overflow-hidden ${
          popupStyle === "whisper" ? "rounded-[14px]" : "rounded-[10px]"
        }`}
      >
        {/* === ULTRA-SLIM TOP WHISPER BAR === */}
        <header
          data-tauri-drag-region
          onDoubleClick={() => void toggleFullView()}
          className={`flex items-center justify-between gap-2 shrink-0 cursor-move ${
            fullView ? "px-5 pt-3 pb-2 border-b border-[var(--rom-border)]" : "px-2.5 pt-2 pb-1"
          }`}
        >
          <div data-tauri-drag-region className="flex items-center gap-1.5 min-w-0">
            <span
              title={
                settings.cloudProvider === "lan_server"
                  ? ollama?.activeModelInstalled
                    ? `Home GPU Server ready (${settings.lanServerModel || "LAN GPU"})`
                    : "Configure your Home GPU Server URL in Settings"
                  : settings.cloudProvider === "gemini"
                    ? ollama?.activeModelInstalled
                      ? `Google Gemini ready (${settings.geminiModel || "gemini-2.5-flash"})`
                      : "Paste your Google AI Studio API key in Settings"
                    : ollama?.activeModelInstalled
                      ? `Local AI ready (${settings.ollamaModel})`
                      : "Setting up local model..."
              }
              style={{
                backgroundColor: ollama?.activeModelInstalled
                  ? "var(--rom-accent)"
                  : "#e59a3c",
              }}
              className="w-1.5 h-1.5 rounded-full shrink-0"
            />
            {monitors.length > 1 ? (
              <div className="flex items-center gap-0.5 shrink-0">
                {monitors.map((m) => {
                  const active = selectedMonitorIdx ? selectedMonitorIdx === m.index : m.hasRom;
                  return (
                    <button
                      key={m.index}
                      type="button"
                      title={`${m.label}${m.topWindow ? ` — ${m.topWindow}` : ""} (Click to watch · Double-click to move Rom)`}
                      onClick={() => setSelectedMonitorIdx(m.hasRom ? null : m.index)}
                      onDoubleClick={async (e) => {
                        e.stopPropagation();
                        await moveRomToMonitor(m.index);
                        setSelectedMonitorIdx(null);
                        setMonitors(await listMonitors());
                      }}
                      style={{
                        backgroundColor: active ? "var(--rom-accent-soft)" : "transparent",
                        borderColor: active ? "var(--rom-accent)" : "transparent",
                        color: active ? "var(--rom-accent)" : "var(--rom-text-muted)",
                      }}
                      className="inline-flex items-center gap-0.5 rounded-[3px] border px-1 py-0 text-[9px] font-mono font-semibold cursor-pointer hover:text-[var(--rom-text)]"
                    >
                      M{m.index}
                      {m.hasRom && (
                        <span
                          style={{ backgroundColor: "var(--rom-accent)" }}
                          className="w-1 h-1 rounded-full"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span
                data-tauri-drag-region
                style={{ color: "var(--rom-text-sec)" }}
                className="text-[11px] font-semibold tracking-tight"
              >
                Rom
              </span>
            )}
            <span
              data-tauri-drag-region
              style={{ color: "var(--rom-text-muted)" }}
              className="text-[10px] truncate"
            >
              {watchedMonitor?.topWindow
                ? watchedMonitor.topWindow
                : activeContext?.detectedClient || activeContext?.windowTitle ||
                  ((settings.cloudProvider === "local" ? "Local" : settings.cloudProvider === "gemini" ? "Gemini" : "LAN") +
                    (!ollama ? " · Checking" : ollama.activeModelInstalled && ollama.reachable ? " · Ready" : " · Setup"))}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {updateInfo?.updateAvailable && (
              <button
                type="button"
                onClick={() => void openSettingsWindow("updates")}
                title={`Update v${updateInfo.latestVersion} available`}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] px-1.5 py-0.5 text-[9px] font-semibold cursor-pointer mr-0.5"
              >
                <Download className="w-2.5 h-2.5" strokeWidth={2} />
                v{updateInfo.latestVersion}
              </button>
            )}

            {/* Live Notifications Bell with unread count */}
            <button
              type="button"
              aria-label="Toggle Notifications Inbox"
              onClick={() => {
                void refreshNotifications();
                setShowNotifs((v) => !v);
              }}
              title={
                notifications.length > 0
                  ? `${notifications.length} active notification${notifications.length === 1 ? "" : "s"} — click to view, open app, or mark done`
                  : "Notifications Inbox (0 unread)"
              }
              style={{
                color:
                  showNotifs || notifications.length > 0
                    ? "var(--rom-accent)"
                    : "var(--rom-text-muted)",
                backgroundColor: showNotifs ? "var(--rom-accent-soft)" : "transparent",
              }}
              className="relative inline-flex items-center gap-0.5 rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <Bell className="w-3 h-3" strokeWidth={1.75} />
              {notifications.length > 0 && (
                <span
                  style={{
                    backgroundColor: "var(--rom-accent)",
                    color: "var(--rom-accent-fg)",
                  }}
                  className="rounded-full px-1 text-[8px] font-bold leading-tight"
                >
                  {notifications.length > 9 ? "9+" : notifications.length}
                </span>
              )}
            </button>

            {messageCount > 0 && !showNotifs && (
              <button
                type="button"
                aria-label="New chat"
                onClick={() => setClearSignal((n) => n + 1)}
                title="New chat (collapse bar)"
                style={{ color: "var(--rom-text-muted)" }}
                className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
              </button>
            )}
            {(messageCount > 0 || fullView) && (
              <button
                type="button"
                aria-label={fullView ? "Exit full view" : "Expand full view"}
                onClick={() => void toggleFullView()}
                title={
                  fullView
                    ? "Compact view (Esc)"
                    : "Expand full view"
                }
                style={{
                  color: fullView ? "var(--rom-accent)" : "var(--rom-text-muted)",
                  backgroundColor: fullView ? "var(--rom-accent-soft)" : "transparent",
                }}
                className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
              >
                {fullView ? (
                  <Minimize2 className="w-3 h-3" strokeWidth={1.75} />
                ) : (
                  <Maximize2 className="w-3 h-3" strokeWidth={1.75} />
                )}
              </button>
            )}
            <button
              type="button"
              aria-label="Open Settings"
              onClick={() => void openSettingsWindow("appearance")}
              title="Settings"
              style={{ color: "var(--rom-text-muted)" }}
              className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
            >
              <Settings className="w-3 h-3" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label="Close Ask Bar"
              onClick={async () => {
                notifyHudClosing();
                if (fullView) {
                  await toggleFullView(false);
                }
                await hideHud();
              }}
              title="Close (Esc)"
              style={{ color: "var(--rom-text-muted)" }}
              className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
            >
              <X className="w-3 h-3" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* === COMPACT INTERACTION WORKSPACE OR INLINE NOTIFICATIONS INBOX === */}
        <main
          className={`flex-1 min-h-0 flex flex-col gap-2 overflow-hidden ${
            fullView ? "px-6 py-4 max-w-[840px] mx-auto w-full" : "px-2.5 pb-2.5 pt-1"
          }`}
        >
          {showSecretBanner && (
            <SecretBanner
              kind={secretAlertKind}
              autoClearSeconds={settings.clipboardSecretAutoClearSec}
              onDismiss={() => setShowSecretBanner(false)}
            />
          )}

          {modelProgress && (
            <div className="rounded-[6px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] px-2.5 py-1.5 space-y-1 text-[10px] shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span
                  style={modelProgress.error ? { color: "var(--rom-danger)" } : undefined}
                  className="truncate"
                >
                  {modelProgress.error
                    ? `Setup error: ${modelProgress.error}`
                    : `${modelProgress.model} — ${modelProgress.status}`}
                </span>
                {modelProgress.error ? (
                  <button
                    type="button"
                    onClick={() => void autoSetupLocalAi(settings.ollamaModel)}
                    className="rom-btn-primary px-1.5 py-0.5 text-[9px] shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                ) : (
                  <span style={{ color: "var(--rom-accent)" }} className="font-mono shrink-0">
                    {modelProgress.percent}%
                  </span>
                )}
              </div>
              {!modelProgress.error && (
                <div className="h-1 w-full rounded-full bg-[var(--rom-bg-input)] overflow-hidden">
                  <div
                    style={{
                      width: `${modelProgress.percent}%`,
                      backgroundColor: "var(--rom-accent)",
                    }}
                    className="h-full transition-all duration-200"
                  />
                </div>
              )}
            </div>
          )}

          {showNotifs ? (
            <div className="flex-1 min-h-0 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 px-0.5 shrink-0">
                <span className="text-[11px] font-semibold flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5" style={{ color: "var(--rom-accent)" }} />
                  Notifications ({notifications.length})
                </span>
                <div className="flex items-center gap-1.5">
                  {notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleMarkAllDone()}
                      className="rom-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
                    >
                      <CheckCheck className="w-3 h-3" style={{ color: "var(--rom-accent)" }} />
                      All Done
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowNotifs(false)}
                    className="rom-btn px-2 py-0.5 text-[10px] cursor-pointer"
                  >
                    Back
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto rom-scroll space-y-1.5 pr-0.5">
                {notifications.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center py-8 gap-1">
                    <div className="text-xs font-medium">All caught up!</div>
                    <p style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                      New Teams, Outlook, Halo, RMM &amp; Windows alerts appear right here.
                    </p>
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      style={{
                        backgroundColor: "var(--rom-surface-subtle)",
                        borderColor:
                          n.urgency === "urgent" ? "var(--rom-warning)" : "var(--rom-border)",
                      }}
                      className="rounded-[7px] border p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          style={{
                            backgroundColor: "var(--rom-accent-soft)",
                            color: "var(--rom-accent)",
                          }}
                          className="rounded-[3px] px-1.5 py-0.5 text-[9px] font-bold uppercase"
                        >
                          {n.source === "outlook_classic"
                            ? "Outlook Classic"
                            : n.source === "outlook_new"
                              ? "Outlook New"
                              : n.source}
                        </span>
                        <span style={{ color: "var(--rom-text-muted)" }} className="text-[9px] font-mono">
                          {n.createdAt.slice(11, 16) || n.createdAt}
                        </span>
                      </div>

                      <div className="text-[11px] font-semibold leading-snug select-text">
                        {n.title}
                      </div>

                      {n.detail && (
                        <p
                          style={{ color: "var(--rom-text-sec)" }}
                          className="text-[10px] leading-relaxed select-text whitespace-pre-wrap"
                        >
                          {n.detail}
                        </p>
                      )}

                      <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => void handleOpenNotifApp(n)}
                          className="rom-btn-primary inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
                        >
                          <ExternalLink className="w-2.5 h-2.5" strokeWidth={2} />
                          {n.source.startsWith("outlook") ? "Open Email" : "Open App"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAskAboutNotif(n)}
                          className="rom-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
                        >
                          <MessageSquare className="w-2.5 h-2.5" strokeWidth={1.75} />
                          Ask Rom
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void speakText(n.detail ? `${n.title}. ${n.detail}` : n.title)
                          }
                          title="Read aloud"
                          className="rom-btn inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] cursor-pointer"
                        >
                          <Volume2 className="w-2.5 h-2.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMarkDone(n.id)}
                          className="rom-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer ml-auto"
                        >
                          <Check className="w-2.5 h-2.5" strokeWidth={2} />
                          Done
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <ChatTab
              settings={settings}
              popupStyle={popupStyle}
              fullView={fullView}
              onToggleFullView={() => void toggleFullView()}
              activeContext={activeContext}
              recentActivity={recentActivity}
              monitors={monitors}
              selectedMonitorIdx={selectedMonitorIdx}
              onMonitorsChange={setMonitors}
              onSelectMonitor={setSelectedMonitorIdx}
              incomingText={incomingText}
              incomingMode={incomingMode}
              incomingImage={incomingImage}
              blackFrameWarning={blackFrameWarn}
              clearSignal={clearSignal}
              onSecretDetected={handleSecretDetected}
              onClearIncoming={clearIncoming}
              onExpandedChange={handleExpandedChange}
              onOpenNotifications={() => {
                void refreshNotifications();
                setShowNotifs(true);
              }}
            />
          )}
        </main>
      </div>

      {/* Whisper Bubble trailing thought dots pointing cleanly down to Rom */}
      {popupStyle === "whisper" && !fullView && (
        <div className="flex flex-col items-center gap-0.5 pt-1 pointer-events-none shrink-0">
          <span
            style={{
              backgroundColor: frostedBg,
              borderColor: "var(--rom-border-strong)",
            }}
            className="w-2.5 h-2.5 rounded-full border"
          />
          <span
            style={{
              backgroundColor: frostedBg,
              borderColor: "var(--rom-border-strong)",
            }}
            className="w-1.5 h-1.5 rounded-full border"
          />
        </div>
      )}
    </div>
  );
};
