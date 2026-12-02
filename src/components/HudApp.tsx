import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  Pin,
  PinOff,
  RotateCcw,
  Settings,
  X,
} from "lucide-react";
import type {
  ActiveWindowContext,
  ModelProgressEvent,
  MonitorInfo,
  OllamaStatus,
  PopupStyle,
  RomSettings,
  UpdateInfo,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  autoSetupLocalAi,
  checkOllamaStatus,
  getActiveContext,
  getModelProgress,
  getSettings,
  hideHud,
  listMonitors,
  moveRomToMonitor,
  onRomEvent,
  openSettingsWindow,
  resizeHudWindow,
  setHudPinned,
} from "../lib/tauriApi";
import { getThemeMeta, themeCssVars } from "../lib/themes";
import { ChatTab, type ChatMode } from "./tabs/ChatTab";
import { SecretBanner } from "./ui/SecretBanner";

export const HudApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [hudPinned, setHudPinnedState] = useState(false);

  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveWindowContext | null>(null);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [selectedMonitorIdx, setSelectedMonitorIdx] = useState<number | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [modelProgress, setModelProgress] = useState<ModelProgressEvent | null>(null);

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

  const refreshDiagnostics = useCallback(async () => {
    const [ol, ctx, mons] = await Promise.all([
      checkOllamaStatus(),
      getActiveContext(),
      listMonitors(),
    ]);
    setOllama(ol);
    if (ctx) setActiveContext(ctx);
    setMonitors(mons);
  }, []);

  // Dynamically size the compact translucent window based on style + whether chatting
  useEffect(() => {
    const hasBanner = showSecretBanner || Boolean(modelProgress);
    let w = 368;
    let h = 102;

    if (popupStyle === "spotlight") {
      w = 368;
      if (chatExpanded) {
        h = 368;
      } else if (hasBanner) {
        h = 158;
      } else {
        h = 102;
      }
    } else if (popupStyle === "whisper") {
      w = 340;
      h = chatExpanded ? 372 : 244;
    } else {
      // "card" — Slim Companion Card
      w = 348;
      h = 348;
    }

    const key = `${w}x${h}`;
    if (lastSizeRef.current !== key) {
      lastSizeRef.current = key;
      void resizeHudWindow(w, h);
    }
  }, [popupStyle, chatExpanded, showSecretBanner, modelProgress]);

  useEffect(() => {
    void getSettings().then(setSettings);
    void refreshDiagnostics();
    void getModelProgress().then((p) => {
      if (p && (!p.done || p.error)) setModelProgress(p);
    });

    const unlisteners: Array<() => void> = [];

    void onRomEvent<RomSettings>("rom://settings-updated", setSettings).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<ActiveWindowContext>("rom://active-context", setActiveContext).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<MonitorInfo[]>("rom://monitors-updated", (list) => {
      setMonitors(list);
      setSelectedMonitorIdx(null);
    }).then((u) => unlisteners.push(u));
    void onRomEvent<UpdateInfo>("rom://update-available", setUpdateInfo).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<ModelProgressEvent>("rom://model-progress", (ev) => {
      setModelProgress(ev);
      if (ev.done && !ev.error) {
        void refreshDiagnostics();
        setTimeout(() => setModelProgress(null), 3500);
      }
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{ text: string; mode?: string }>("rom://double-copy", ({ text, mode }) => {
      const m: ChatMode = mode === "reply" ? "reply" : mode === "fix" ? "fix" : "shrink";
      setIncomingMode(m);
      setIncomingText(text);
      setBlackFrameWarn(false);
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{
      imageBase64: string;
      blackFrameDetected: boolean;
    }>("rom://snip-captured", (cap) => {
      setBlackFrameWarn(cap.blackFrameDetected);
      setIncomingImage(cap.blackFrameDetected ? undefined : cap.imageBase64);
    }).then((u) => unlisteners.push(u));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideHud();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      for (const fn of unlisteners) fn();
    };
  }, [refreshDiagnostics]);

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

  const vars = themeCssVars(theme) as React.CSSProperties;
  const frostedBg = theme.isLight
    ? "rgba(247, 248, 250, 0.90)"
    : "rgba(15, 19, 24, 0.86)";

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
        {/* === ULTRA-SLIM TOP WHISPER BAR (ZERO TABS, ZERO CLUTTER) === */}
        <header
          data-tauri-drag-region
          className="flex items-center justify-between gap-2 px-2.5 pt-2 pb-1 shrink-0 cursor-move"
        >
          <div data-tauri-drag-region className="flex items-center gap-1.5 min-w-0">
            <span
              title={
                ollama?.activeModelInstalled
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
                      onDoubleClick={async () => {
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
                : activeContext?.detectedClient || activeContext?.windowTitle || "Local · Ready"}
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
            {messageCount > 0 && (
              <button
                type="button"
                onClick={() => setClearSignal((n) => n + 1)}
                title="New chat (collapse bar)"
                style={{ color: "var(--rom-text-muted)" }}
                className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                const next = !hudPinned;
                setHudPinnedState(next);
                await setHudPinned(next);
              }}
              title={hudPinned ? "Pinned open — click to auto-hide on click away" : "Pin open"}
              style={{
                color: hudPinned ? "var(--rom-accent)" : "var(--rom-text-muted)",
              }}
              className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              {hudPinned ? (
                <Pin className="w-3 h-3" strokeWidth={1.75} />
              ) : (
                <PinOff className="w-3 h-3" strokeWidth={1.75} />
              )}
            </button>
            <button
              type="button"
              onClick={() => void openSettingsWindow("appearance")}
              title="Open Rom Settings & Hub (separate window)"
              style={{ color: "var(--rom-text-muted)" }}
              className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
            >
              <Settings className="w-3 h-3" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => void hideHud()}
              title="Close (Esc)"
              style={{ color: "var(--rom-text-muted)" }}
              className="rounded-[4px] p-1 hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
            >
              <X className="w-3 h-3" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* === COMPACT INTERACTION WORKSPACE === */}
        <main className="flex-1 min-h-0 flex flex-col px-2.5 pb-2.5 pt-1 gap-2 overflow-hidden">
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
                <span className={`truncate ${modelProgress.error ? "text-rose-300" : ""}`}>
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

          <ChatTab
            settings={settings}
            popupStyle={popupStyle}
            activeContext={activeContext}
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
          />
        </main>
      </div>

      {/* Whisper Bubble trailing thought dots pointing cleanly down to Rom */}
      {popupStyle === "whisper" && (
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
