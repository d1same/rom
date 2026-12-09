import React, { useEffect, useState } from "react";
import { cancelRegionSnip, completeRegionSnip, onRomEvent } from "../lib/tauriApi";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const SnipApp: React.FC = () => {
  const [virtualBounds, setVirtualBounds] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [current, setCurrent] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void onRomEvent<[number, number, number, number]>(
      "rom://snip-started",
      ([vx, vy, vw, vh]) => {
        setVirtualBounds({ x: vx, y: vy, w: vw, h: vh });
        setStart(null);
        setCurrent(null);
      }
    ).then((u) => {
      if (disposed) u();
      else unlisten = u;
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setStart(null);
        setCurrent(null);
        void cancelRegionSnip();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKey);
      unlisten?.();
    };
  }, []);

  const rect: Rect | null =
    start && current
      ? {
          x: Math.min(start.x, current.x),
          y: Math.min(start.y, current.y),
          w: Math.abs(current.x - start.x),
          h: Math.abs(current.y - start.y),
        }
      : null;

  const handleMouseUp = async (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (!rect || rect.w < 16 || rect.h < 16) {
      setStart(null);
      setCurrent(null);
      await cancelRegionSnip();
      return;
    }

    // Use true physical virtual-desktop dimensions so mixed-DPI monitors never drift!
    const dpr = window.devicePixelRatio || 1;
    const scaleX = virtualBounds.w > 0 && window.innerWidth > 0 ? virtualBounds.w / window.innerWidth : dpr;
    const scaleY = virtualBounds.h > 0 && window.innerHeight > 0 ? virtualBounds.h / window.innerHeight : dpr;
    const physX = Math.round(virtualBounds.x + rect.x * scaleX);
    const physY = Math.round(virtualBounds.y + rect.y * scaleY);
    const physW = Math.round(rect.w * scaleX);
    const physH = Math.round(rect.h * scaleY);

    setStart(null);
    setCurrent(null);
    await completeRegionSnip(physX, physY, physW, physH);
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.button !== 0) {
          setStart(null);
          setCurrent(null);
          void cancelRegionSnip();
          return;
        }
        setStart({ x: e.clientX, y: e.clientY });
        setCurrent({ x: e.clientX, y: e.clientY });
      }}
      onMouseMove={(e) => {
        if (start) setCurrent({ x: e.clientX, y: e.clientY });
      }}
      onMouseUp={(e) => void handleMouseUp(e)}
      className="w-screen h-screen bg-slate-950/35 cursor-crosshair relative select-none"
    >
      <div className="fixed top-5 left-1/2 -translate-x-1/2 rounded-[3px] bg-[var(--rom-bg-panel)]/95 border border-emerald-400/40 px-4 py-1.5 text-xs font-medium text-emerald-200 shadow-lg pointer-events-none">
        Drag to snip any error, RDP window, or ticket for Rom Vision · Press{" "}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-800 font-mono">Esc</kbd> to cancel
      </div>

      {rect && (
        <div
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
          }}
          className="fixed border-2 border-emerald-400 bg-emerald-400/10 shadow-[0_0_24px_rgba(107,245,197,0.35)] pointer-events-none"
        >
          <span className="absolute -bottom-6 right-0 rounded bg-[var(--rom-bg-panel)] px-1.5 py-0.5 text-[10px] font-mono text-emerald-300 border border-emerald-400/30">
            {Math.round(rect.w)} × {Math.round(rect.h)}
          </span>
        </div>
      )}
    </div>
  );
};
