import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { MascotState, RomSettings } from "../types/rom";
import {
  DEFAULT_SETTINGS,
  getSettings,
  isTauriRuntime,
  onRomEvent,
  saveMascotPosition,
  startRegionSnip,
  toggleHud,
} from "../lib/tauriApi";
import { MascotRenderer } from "../skins/MascotRenderer";

export const MascotApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [mascotState, setMascotState] = useState<MascotState>("idle");
  const [alertCount, setAlertCount] = useState<number>(0);
  const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);

  useEffect(() => {
    void getSettings().then(setSettings);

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

    return () => {
      for (const fn of unlisteners) fn();
    };
  }, []);

  const handleMouseDown = async (e: React.MouseEvent) => {
    if (e.button === 2) {
      // Right-click opens Settings or Snip directly
      e.preventDefault();
      await toggleHud("settings");
      return;
    }
    if (e.button !== 0) return;

    pointerDownRef.current = { x: e.screenX, y: e.screenY, time: Date.now() };

    if (isTauriRuntime()) {
      const win = getCurrentWindow();
      const startPos = await win.outerPosition();
      await win.startDragging();
      const endPos = await win.outerPosition();

      const dx = Math.abs(endPos.x - startPos.x);
      const dy = Math.abs(endPos.y - startPos.y);
      if (dx > 5 || dy > 5) {
        // Persist normalized monitor position after dragging across 3-5 monitors
        await saveMascotPosition();
      } else {
        // Pure click -> toggle anchored Command HUD on the current monitor
        await toggleHud();
      }
    } else {
      await toggleHud();
    }
  };

  const handleDoubleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    await startRegionSnip();
  };

  return (
    <div
      onMouseDown={(e) => void handleMouseDown(e)}
      onDoubleClick={(e) => void handleDoubleClick(e)}
      onContextMenu={(e) => e.preventDefault()}
      title="Click: Open Rom HUD • Drag: Move across monitors • Right-Click: Settings • Double-Click: Region Snip"
      className="w-full h-full flex items-center justify-center bg-transparent cursor-grab active:cursor-grabbing group p-2"
    >
      <div className="transition-transform duration-150 group-hover:scale-[1.04]">
        <MascotRenderer
          skin={settings.skin}
          state={mascotState}
          alertCount={alertCount}
          size={settings.mascotSize}
          interactive
        />
      </div>
    </div>
  );
};
