import React, { useEffect, useRef, useState } from "react";
import {
  Bell,
  Check,
  Clock,
  Cloud,
  ExternalLink,
  FileText,
  MessageSquare,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import type { RomSettings } from "../types/rom";
import {
  DEFAULT_SETTINGS,
  acceptThoughtCloud,
  completeRadarItem,
  completeReminder,
  getSettings,
  hideThoughtCloud,
  onRomEvent,
  openNotificationApp,
  snoozeReminder,
  speakText,
} from "../lib/tauriApi";
import { getThemeMeta, themeCssVars } from "../lib/themes";

interface ThoughtCloudPayload {
  kind: string; // "clipboard" | "notification" | "reminder" | "download" | "monitor" | "hint" | "update"
  title: string;
  preview: string;
  fullText: string;
  radarId?: number | null;
  reminderId?: number | null;
  appHint?: string | null;
  source?: string | null;
}

export const ThoughtCloudApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [cloud, setCloud] = useState<ThoughtCloudPayload | null>(null);
  const [hovering, setHovering] = useState(false);
  const timerRef = useRef<number | null>(null);

  const dismissCloud = () => {
    setHovering(false);
    setCloud(null);
  };

  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    void getSettings().then((s) => {
      if (!disposed) setSettings(s);
    });
    const sub = <T,>(ev: string, cb: (p: T) => void) => {
      void onRomEvent<T>(ev, cb).then((u) => {
        if (disposed) u();
        else unlisteners.push(u);
      });
    };
    sub<RomSettings>("rom://settings-updated", setSettings);
    sub<ThoughtCloudPayload>("rom://thought-cloud", (payload) => {
      setHovering(false);
      setCloud(payload);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dismissCloud();
        void hideThoughtCloud();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKey);
      unlisteners.forEach((u) => u());
    };
  }, []);

  // Quietly auto-dismiss unless hovered (notification stays 10s, clipboard 7s, monitor 3.5s)
  useEffect(() => {
    if (!cloud || hovering) {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    const ms =
      cloud.kind === "monitor"
        ? 3500
        : cloud.kind === "reminder"
          ? 20000
          : cloud.kind === "notification"
            ? 10000
            : 7000;
    timerRef.current = window.setTimeout(() => {
      dismissCloud();
      void hideThoughtCloud();
    }, ms);
    return () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [cloud, hovering]);

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;

  if (!cloud) {
    return <div className="w-full h-full bg-transparent" />;
  }

  return (
    <div
      style={vars}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      className="w-full h-full flex flex-col items-center justify-end pb-1 px-2 bg-transparent"
    >
      {/* Translucent Frosted Thought-Cloud Bubble */}
      <div
        style={{
          backgroundColor: theme.isLight
            ? "rgba(247, 248, 250, 0.90)"
            : "rgba(16, 20, 26, 0.88)",
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
          backdropFilter: "blur(14px)",
        }}
        className="w-full rounded-[12px] border px-3 py-2 shadow-[0_10px_28px_rgba(0,0,0,0.38)] space-y-1.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {cloud.kind === "notification" ? (
              <Bell
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: "var(--rom-accent)" }}
                strokeWidth={1.75}
              />
            ) : cloud.kind === "reminder" ? (
              <Clock
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: "var(--rom-accent)" }}
                strokeWidth={1.75}
              />
            ) : cloud.kind === "download" ? (
              <FileText
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: "var(--rom-accent)" }}
                strokeWidth={1.75}
              />
            ) : (
              <Cloud
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: "var(--rom-accent)" }}
                strokeWidth={1.75}
              />
            )}
            <span className="text-[11px] font-semibold truncate">{cloud.title}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              dismissCloud();
              void hideThoughtCloud();
            }}
            title="Dismiss"
            aria-label="Dismiss notification"
            style={{ color: "var(--rom-text-muted)" }}
            className="p-0.5 hover:opacity-80 cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>

        {cloud.preview && (
          <div
            style={{ color: "var(--rom-text-sec)" }}
            className="text-[10px] line-clamp-2 leading-snug"
          >
            {cloud.kind === "notification" ? cloud.preview : `“${cloud.preview}”`}
          </div>
        )}

        {cloud.kind === "notification" && (
          <div className="flex items-center gap-1 pt-0.5 flex-wrap">
            {cloud.appHint && (
              <button
                type="button"
                onClick={async () => {
                  const hint = cloud.appHint ?? "";
                  const t = cloud.title;
                  const d = cloud.preview || cloud.fullText;
                  dismissCloud();
                  await hideThoughtCloud();
                  await openNotificationApp(hint, t, d).catch(() => {});
                }}
                className="rom-btn-primary inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
              >
                <ExternalLink className="w-2.5 h-2.5" strokeWidth={2} />
                {cloud.appHint.startsWith("outlook") ? "Open Email" : "Open"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const txt = `Help me with this notification: ${cloud.fullText}`;
                dismissCloud();
                void acceptThoughtCloud("ask", txt);
              }}
              className="rom-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
            >
              <MessageSquare className="w-2.5 h-2.5" strokeWidth={1.75} />
              Ask Rom
            </button>
            <button
              type="button"
              onClick={() => void speakText(cloud.fullText)}
              title="Read aloud"
              aria-label="Read notification aloud"
              className="rom-btn inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] cursor-pointer"
            >
              <Volume2 className="w-2.5 h-2.5" strokeWidth={1.75} />
            </button>
            {cloud.radarId != null && (
              <button
                type="button"
                onClick={async () => {
                  const id = cloud.radarId!;
                  dismissCloud();
                  try {
                    await completeRadarItem(id, true);
                  } finally {
                    await hideThoughtCloud();
                  }
                }}
                className="rom-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer ml-auto"
              >
                <Check className="w-2.5 h-2.5" strokeWidth={2} />
                Done
              </button>
            )}
          </div>
        )}

        {cloud.kind === "reminder" && (
          <div className="flex items-center gap-1 pt-0.5 flex-wrap">
            {cloud.reminderId != null && (
              <button
                type="button"
                onClick={async () => {
                  const id = cloud.reminderId!;
                  dismissCloud();
                  try {
                    await completeReminder(id, true);
                  } finally {
                    await hideThoughtCloud();
                  }
                }}
                className="rom-btn-primary inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
              >
                <Check className="w-2.5 h-2.5" strokeWidth={2} />
                Done
              </button>
            )}
            {cloud.reminderId != null && (
              <button
                type="button"
                onClick={async () => {
                  const id = cloud.reminderId!;
                  dismissCloud();
                  try {
                    await snoozeReminder(id, 15);
                  } finally {
                    await hideThoughtCloud();
                  }
                }}
                className="rom-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
              >
                <Clock className="w-2.5 h-2.5" strokeWidth={1.75} />
                Snooze 15m
              </button>
            )}
            <button
              type="button"
              onClick={() => void speakText(`Reminder: ${cloud.fullText}`)}
              title="Read aloud"
              aria-label="Read reminder aloud"
              className="rom-btn inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] cursor-pointer"
            >
              <Volume2 className="w-2.5 h-2.5" strokeWidth={1.75} />
            </button>
          </div>
        )}

        {cloud.kind === "download" && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => {
                const txt = cloud.fullText;
                dismissCloud();
                void acceptThoughtCloud("ask", txt);
              }}
              className="rom-btn-primary inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
            >
              <Sparkles className="w-2.5 h-2.5" strokeWidth={1.75} />
              Summarize
            </button>
            <button
              type="button"
              onClick={() => {
                dismissCloud();
                void hideThoughtCloud();
              }}
              className="rom-btn px-2 py-0.5 text-[10px] cursor-pointer"
            >
              Later
            </button>
          </div>
        )}

        {cloud.kind === "clipboard" && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => {
                const txt = cloud.fullText;
                dismissCloud();
                void acceptThoughtCloud("shrink", txt);
              }}
              className="rom-btn-primary inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
            >
              <Sparkles className="w-2.5 h-2.5" strokeWidth={1.75} />
              Explain
            </button>
            <button
              type="button"
              onClick={() => {
                const txt = cloud.fullText;
                dismissCloud();
                void acceptThoughtCloud("reply", txt);
              }}
              className="rom-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] cursor-pointer"
            >
              <MessageSquare className="w-2.5 h-2.5" strokeWidth={1.75} />
              Reply
            </button>
            <span
              style={{ color: "var(--rom-text-muted)" }}
              className="ml-auto text-[9px]"
            >
              {hovering ? "paused" : "fades in 7s"}
            </span>
          </div>
        )}
      </div>

      {/* Tiny trailing thought-cloud dots pointing down to Rom */}
      <div className="flex flex-col items-center gap-0.5 pt-1 pointer-events-none">
        <span
          style={{
            backgroundColor: theme.isLight
              ? "rgba(247, 248, 250, 0.85)"
              : "rgba(16, 20, 26, 0.85)",
            borderColor: "var(--rom-border-strong)",
          }}
          className="w-2.5 h-2.5 rounded-full border"
        />
        <span
          style={{
            backgroundColor: theme.isLight
              ? "rgba(247, 248, 250, 0.78)"
              : "rgba(16, 20, 26, 0.76)",
            borderColor: "var(--rom-border-strong)",
          }}
          className="w-1.5 h-1.5 rounded-full border"
        />
      </div>
    </div>
  );
};
