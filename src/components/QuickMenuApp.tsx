import React, { useEffect, useState } from "react";
import { Bell, Camera, EyeOff, MessageSquare, Mic, Settings } from "lucide-react";
import type { OrbColorPreset, RomSettings } from "../types/rom";
import {
  DEFAULT_SETTINGS,
  getActiveAlertCount,
  getSettings,
  hideAllToTray,
  hideQuickMenu,
  onRomEvent,
  openSettingsWindow,
  startRegionSnip,
  toggleDirectVoice,
  toggleHud,
  updateSettings,
} from "../lib/tauriApi";
import { getThemeMeta, themeCssVars } from "../lib/themes";
import { ORB_COLOR_PRESETS } from "../skins/registry";

export const QuickMenuApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [alertCount, setAlertCount] = useState<number>(0);

  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    void getSettings().then((s) => {
      if (!disposed) setSettings(s);
    });
    void getActiveAlertCount().then((c) => {
      if (!disposed) setAlertCount(c);
    });
    const sub = <T,>(ev: string, cb: (p: T) => void) => {
      void onRomEvent<T>(ev, cb).then((u) => {
        if (disposed) u();
        else unlisteners.push(u);
      });
    };
    sub<RomSettings>("rom://settings-updated", setSettings);
    sub<number>("rom://alert-count", setAlertCount);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideQuickMenu();
    };
    // Focus-loss dismissal is owned by Rust (`lib.rs` with 220ms anti-bounce guard)
    window.addEventListener("keydown", onKey);
    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKey);
      unlisteners.forEach((u) => u());
    };
  }, []);

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;
  const frostedBg = theme.isLight
    ? "rgba(247, 248, 250, 0.93)"
    : "rgba(15, 19, 24, 0.92)";

  const runAction = async (fn: () => Promise<unknown>) => {
    await hideQuickMenu();
    await fn();
  };

  const pickOrbColor = async (orbColor: OrbColorPreset) => {
    const latest = await getSettings();
    const saved = await updateSettings({ ...latest, orbColor });
    setSettings(saved);
  };

  const items = [
    {
      label: "Talk to Rom",
      icon: <Mic className="w-3.5 h-3.5" strokeWidth={1.75} />,
      badge: 0,
      onClick: () => runAction(() => toggleDirectVoice()),
    },
    {
      label: "Type / Chat",
      icon: <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.75} />,
      badge: 0,
      onClick: () => runAction(() => toggleHud("chat")),
    },
    {
      label: "Notifications",
      icon: <Bell className="w-3.5 h-3.5" strokeWidth={1.75} />,
      badge: alertCount,
      onClick: () => runAction(() => toggleHud("notifications")),
    },
    {
      label: "Snip Screen",
      icon: <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />,
      badge: 0,
      onClick: () => runAction(() => startRegionSnip("vision")),
    },
    {
      label: "Settings",
      icon: <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />,
      badge: 0,
      onClick: () => runAction(() => openSettingsWindow("appearance")),
    },
  ];

  return (
    <div style={vars} className="w-full h-full p-1.5 bg-transparent">
      <div
        style={{
          backgroundColor: frostedBg,
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
          backdropFilter: "blur(18px)",
        }}
        className="w-full h-full flex flex-col rounded-[10px] border shadow-[0_12px_32px_rgba(0,0,0,0.45)] overflow-hidden"
      >
        <div className="flex-1 p-1.5 space-y-0.5">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => void item.onClick()}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-left text-xs font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <span style={{ color: "var(--rom-accent)" }}>{item.icon}</span>
              <span className="truncate flex-1">{item.label}</span>
              {item.badge > 0 && (
                <span
                  style={{
                    backgroundColor: "#ffb347",
                    color: "#161209",
                  }}
                  className="rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-none"
                >
                  {item.badge > 9 ? "9+" : item.badge}
                </span>
              )}
            </button>
          ))}

          <div className="my-1 border-t border-[var(--rom-border)]" />

          <button
            type="button"
            onClick={() => void hideAllToTray()}
            style={{ color: "var(--rom-text-muted)" }}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[6px] text-left text-xs hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Hide to Tray</span>
          </button>
        </div>

        {/* Clean Orb Color Swatch Footer */}
        <div
          style={{ borderColor: "var(--rom-border)" }}
          className="px-3 py-2 border-t flex items-center justify-between gap-2 shrink-0"
        >
          <span style={{ color: "var(--rom-text-muted)" }} className="text-[10px] truncate">
            Finish
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {ORB_COLOR_PRESETS.map((preset) => {
              const active = (settings.orbColor || "cyan") === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => void pickOrbColor(preset.id)}
                  title={preset.name}
                  style={{
                    backgroundColor: preset.swatch,
                    outline: active ? "2px solid var(--rom-text)" : "none",
                    outlineOffset: "1.5px",
                  }}
                  className="w-3.5 h-3.5 rounded-full cursor-pointer transition-transform hover:scale-110"
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
