import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { MascotState, RomSettings } from "../types/rom";
import {
  DEFAULT_SETTINGS,
  getActiveAlertCount,
  getSettings,
  hideQuickMenu,
  isTauriRuntime,
  onRomEvent,
  saveMascotPosition,
  startRegionSnip,
  toggleHud,
  toggleQuickMenu,
} from "../lib/tauriApi";
import { MascotRenderer, type MascotTrick } from "../skins/MascotRenderer";

export const MascotApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [mascotState, setMascotState] = useState<MascotState>("idle");
  const [alertCount, setAlertCount] = useState<number>(0);
  const [cursorGaze, setCursorGaze] = useState<{ x: number; y: number } | null>(null);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [trickSignal, setTrickSignal] = useState<{ trick: MascotTrick; nonce: number } | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);

  useEffect(() => {
    void getSettings().then(setSettings);
    void getActiveAlertCount().then(setAlertCount);

    const unlisteners: Array<() => void> = [];
    void onRomEvent<RomSettings>("rom://settings-updated", setSettings).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<MascotState>("rom://mascot-state", setMascotState).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<number>("rom://alert-count", setAlertCount).then((u) =>
      unlisteners.push(u)
    );
    // Live global multi-monitor mouse gaze tracking (left/right/up/down across all 3-5 monitors!)
    void onRomEvent<{ x: number; y: number }>("rom://cursor-gaze", setCursorGaze).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<MascotTrick>("rom://mascot-trick", (trick) => {
      setTrickSignal({ trick, nonce: Date.now() });
    }).then((u) => unlisteners.push(u));
    void onRomEvent<number>("rom://audio-level", setAudioLevel).then((u) => unlisteners.push(u));

    return () => {
      for (const fn of unlisteners) fn();
    };
  }, []);

  const handleMouseDown = async (e: React.MouseEvent) => {
    if (e.button === 2) {
      e.preventDefault();
      await toggleQuickMenu();
      return;
    }
    if (e.button !== 0) return;

    await hideQuickMenu();
    pointerDownRef.current = { x: e.screenX, y: e.screenY, time: Date.now() };

    if (isTauriRuntime()) {
      const win = getCurrentWindow();
      const startPos = await win.outerPosition();
      await win.startDragging();
      const endPos = await win.outerPosition();

      const dx = Math.abs(endPos.x - startPos.x);
      const dy = Math.abs(endPos.y - startPos.y);
      if (dx > 5 || dy > 5) {
        await saveMascotPosition();
      } else {
        await toggleHud("chat");
      }
    } else {
      await toggleHud("chat");
    }
  };

  const handleDoubleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    await hideQuickMenu();
    await startRegionSnip("vision");
  };

  return (
    <div
      onMouseDown={(e) => void handleMouseDown(e)}
      onDoubleClick={(e) => void handleDoubleClick(e)}
      onContextMenu={(e) => e.preventDefault()}
      title="Left-Click: Talk to Rom · Right-Click: Quick Menu · Drag: Move Across Monitors · Double-Click: Snip Screen"
      className="w-full h-full flex items-center justify-center bg-transparent cursor-grab active:cursor-grabbing group p-3 overflow-visible"
    >
      <div className="transition-transform duration-150 group-hover:scale-[1.03]">
        <MascotRenderer
          skin="jarvis_orb"
          orbColor={settings.orbColor}
          state={mascotState}
          alertCount={alertCount}
          size={settings.mascotSize}
          audioLevel={audioLevel}
          externalGaze={cursorGaze}
          trickSignal={trickSignal}
          enableIdleTricks
          interactive
        />
      </div>
    </div>
  );
};
