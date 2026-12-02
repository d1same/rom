import React, { useEffect, useState } from "react";
import {
  ChevronRight,
  Compass,
  EyeOff,
  Layers,
  MessageSquare,
  MicOff,
  Monitor,
  PhoneIncoming,
  Settings,
  Timer,
  Wrench,
} from "lucide-react";
import type { RomSettings, SkinId, ThemeId } from "../types/rom";
import {
  DEFAULT_SETTINGS,
  controlTeamsCall,
  getSettings,
  hideAllToTray,
  hideQuickMenu,
  onRomEvent,
  setFocusSprintActive,
  startRegionSnip,
  toggleHud,
  updateSettings,
} from "../lib/tauriApi";
import { ROM_THEMES, getThemeMeta, themeCssVars } from "../lib/themes";
import { SKIN_REGISTRY } from "../skins/registry";
import { MascotRenderer } from "../skins/MascotRenderer";

export const QuickMenuApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    void getSettings().then(setSettings);
    const unlisten = onRomEvent<RomSettings>("rom://settings-updated", setSettings);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideQuickMenu();
    };
    const onBlur = () => {
      void hideQuickMenu();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
      void unlisten.then((u) => u());
    };
  }, []);

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;

  const runAction = async (fn: () => Promise<unknown>) => {
    await hideQuickMenu();
    await fn();
  };

  const cycleSkin = async () => {
    const core = SKIN_REGISTRY.filter((s) => s.packGroup === "core");
    const idx = core.findIndex((s) => s.id === settings.skin);
    const next = core[(idx + 1) % core.length];
    const saved = await updateSettings({ ...settings, skin: next.id as SkinId });
    setSettings(saved);
  };

  const pickTheme = async (id: ThemeId) => {
    const saved = await updateSettings({ ...settings, theme: id });
    setSettings(saved);
  };

  const activeSkinName =
    SKIN_REGISTRY.find((s) => s.id === settings.skin)?.name ?? "Rom Classic";

  return (
    <div style={vars} className="w-full h-full p-1.5 bg-transparent">
      <div
        style={{
          backgroundColor: "var(--rom-bg-window)",
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
        }}
        className="w-full h-full flex flex-col rounded-[6px] border shadow-[0_14px_36px_rgba(0,0,0,0.52)] overflow-hidden"
      >
        {/* Friendly Greeting Header with Live Mini Mascot */}
        <div
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="px-3 py-2 border-b flex items-center gap-2.5 shrink-0"
        >
          <MascotRenderer skin={settings.skin} state="idle" size={30} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-xs font-semibold">Hi! How can I help?</div>
            <div
              style={{ color: "var(--rom-text-muted)" }}
              className="text-[10px] truncate"
            >
              {activeSkinName} · Click outside to close
            </div>
          </div>
        </div>

        {/* Scroll-safe Body */}
        <div className="flex-1 overflow-y-auto rom-scroll p-2 space-y-2.5">
          {/* 3 Friendly Primary Action Cards */}
          <div className="space-y-1.5">
            {[
              {
                title: "Chat with Rom",
                desc: "Ask anything, search web, or open apps",
                icon: <MessageSquare className="w-4 h-4" strokeWidth={1.75} />,
                onClick: () => runAction(() => toggleHud("chat")),
              },
              {
                title: "Look at My Screen",
                desc: "Snip an error or window for instant help",
                icon: <Monitor className="w-4 h-4" strokeWidth={1.75} />,
                onClick: () => runAction(() => startRegionSnip("vision")),
              },
              {
                title: "Today & Priorities",
                desc: "Top 3 tasks, calls, Fix Vault & recap",
                icon: <Compass className="w-4 h-4" strokeWidth={1.75} />,
                onClick: () => runAction(() => toggleHud("today")),
              },
            ].map((item) => (
              <button
                key={item.title}
                onClick={() => void item.onClick()}
                style={{
                  backgroundColor: "var(--rom-bg-panel)",
                  borderColor: "var(--rom-border)",
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[5px] border text-left hover:bg-[var(--rom-bg-hover)] transition cursor-pointer group"
              >
                <span
                  style={{
                    backgroundColor: "var(--rom-accent-soft)",
                    color: "var(--rom-accent)",
                  }}
                  className="p-1.5 rounded-[4px] shrink-0"
                >
                  {item.icon}
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="text-[11px] font-semibold truncate">{item.title}</div>
                  <div
                    style={{ color: "var(--rom-text-muted)" }}
                    className="text-[10px] truncate"
                  >
                    {item.desc}
                  </div>
                </div>
                <ChevronRight
                  className="w-3.5 h-3.5 shrink-0 opacity-50 group-hover:opacity-100 transition"
                  strokeWidth={1.75}
                />
              </button>
            ))}
          </div>

          {/* 2x2 Quick Controls Grid */}
          <div className="space-y-1">
            <div
              style={{ color: "var(--rom-text-muted)" }}
              className="px-0.5 text-[10px] font-semibold uppercase tracking-wider"
            >
              Quick Controls
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                {
                  label: "Answer Call",
                  icon: <PhoneIncoming className="w-3.5 h-3.5" strokeWidth={1.75} />,
                  onClick: () => runAction(() => controlTeamsCall("answer")),
                },
                {
                  label: "Mute Mic",
                  icon: <MicOff className="w-3.5 h-3.5" strokeWidth={1.75} />,
                  onClick: () => runAction(() => controlTeamsCall("mute")),
                },
                {
                  label: "1-Step Fix",
                  icon: <Wrench className="w-3.5 h-3.5" strokeWidth={1.75} />,
                  onClick: () => runAction(() => toggleHud("fix")),
                },
                {
                  label: "25m Focus",
                  icon: <Timer className="w-3.5 h-3.5" strokeWidth={1.75} />,
                  onClick: () => runAction(() => setFocusSprintActive(true)),
                },
              ].map((btn) => (
                <button
                  key={btn.label}
                  onClick={() => void btn.onClick()}
                  style={{
                    backgroundColor: "var(--rom-bg-panel)",
                    borderColor: "var(--rom-border)",
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1.5 text-[11px] font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
                >
                  <span style={{ color: "var(--rom-accent)" }}>{btn.icon}</span>
                  <span className="truncate">{btn.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Friendly Theme Bar + Bottom Actions */}
        <div
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="px-2.5 py-2 border-t space-y-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              style={{ color: "var(--rom-text-muted)" }}
              className="text-[10px] font-medium truncate"
            >
              Theme: <strong style={{ color: "var(--rom-text)" }}>{theme.name}</strong>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {ROM_THEMES.map((t) => {
                const active = theme.id === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => void pickTheme(t.id)}
                    title={t.name}
                    style={{
                      backgroundColor: t.swatch,
                      outline: active ? "2px solid var(--rom-text)" : "none",
                      outlineOffset: "1px",
                    }}
                    className="w-3.5 h-3.5 rounded-[3px] cursor-pointer transition-transform hover:scale-110"
                  />
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={() => void cycleSkin()}
              style={{
                backgroundColor: "var(--rom-bg-panel)",
                borderColor: "var(--rom-border)",
              }}
              className="inline-flex items-center justify-center gap-1 rounded-[4px] border px-1.5 py-1.5 text-[10px] font-semibold hover:bg-[var(--rom-bg-hover)] cursor-pointer"
            >
              <Layers className="w-3 h-3" style={{ color: "var(--rom-accent)" }} />
              Skin
            </button>
            <button
              onClick={() => void runAction(() => toggleHud("settings"))}
              style={{
                backgroundColor: "var(--rom-bg-panel)",
                borderColor: "var(--rom-border)",
              }}
              className="inline-flex items-center justify-center gap-1 rounded-[4px] border px-1.5 py-1.5 text-[10px] font-semibold hover:bg-[var(--rom-bg-hover)] cursor-pointer"
            >
              <Settings className="w-3 h-3" style={{ color: "var(--rom-accent)" }} />
              Settings
            </button>
            <button
              onClick={() => void hideAllToTray()}
              style={{
                backgroundColor: "var(--rom-bg-panel)",
                borderColor: "var(--rom-border)",
              }}
              className="inline-flex items-center justify-center gap-1 rounded-[4px] border px-1.5 py-1.5 text-[10px] font-semibold hover:bg-[var(--rom-bg-hover)] cursor-pointer"
            >
              <EyeOff className="w-3 h-3" style={{ color: "var(--rom-text-muted)" }} />
              Hide
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
