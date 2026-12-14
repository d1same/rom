import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { OrbColorPreset, SkinId } from "../types/rom";
import type { KiboState } from "./registry";
import { KiboPebbleSvg } from "./KiboPebbleSvg";
import type { MascotTrick } from "./Mascot3DCanvas";

const LazyMascot3DCanvas = lazy(() =>
  import("./Mascot3DCanvas").then((mod) => ({ default: mod.Mascot3DCanvas })),
);

export type { MascotTrick };

interface MascotRendererProps {
  skin?: SkinId;
  orbColor?: OrbColorPreset;
  state: KiboState;
  alertCount?: number;
  size?: number;
  interactive?: boolean;
  onAlertBadgeClick?: () => void;
  render3d?: boolean;
  orbitDrag?: boolean;
  audioLevel?: number;
  externalGaze?: { x: number; y: number } | null;
  trickSignal?: { trick: MascotTrick; nonce: number } | null;
  enableIdleTricks?: boolean;
  className?: string;
}

function KiboReaction({ state, size }: { state: KiboState; size: number }) {
  const confirming = state === "confirming";
  const thinking = state === "thinking" || state === "scanning";
  if (!confirming && !thinking && state !== "listening") return null;
  const diameter = Math.max(19, size * 0.222);

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      width={diameter}
      height={diameter}
      className={`absolute pointer-events-none ${size < 92 ? "left-0 top-0" : "left-[6%] top-[6%]"}`}
      style={{ filter: "drop-shadow(0px 2px 2px rgba(13, 19, 21, .4))" }}
    >
      <path
        fill={confirming ? "#ffda9f" : thinking ? "#d0e7ff" : "#9ef4d4"}
        stroke="#202a2a"
        strokeWidth="1.2"
        strokeLinejoin="round"
        d="M16 1.5a14 14 0 1 0 5.4 26.9l7 1.9-1.8-6A14 14 0 0 0 16 1.5Z"
      />
      {confirming ? (
        <g stroke="#482f20" strokeWidth="3" strokeLinecap="round" fill="none">
          <path d="M11.8 11.8a4.3 4.3 0 0 1 8.6.2c0 3.4-4.4 3.1-4.4 6.1" />
          <path d="M16 23h.05" strokeWidth="3.8" />
        </g>
      ) : thinking ? (
        <g fill="#233b53">
          <circle cx="9.5" cy="16" r="2" />
          <circle cx="16" cy="16" r="2" />
          <circle cx="22.5" cy="16" r="2" />
        </g>
      ) : (
        <path
          d="M8 14v3m4-7v11m4-14v17m4-12v7m4-6v5"
          stroke="#123c36"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export const MascotRenderer: React.FC<MascotRendererProps> = ({
  orbColor = "cyan",
  state,
  alertCount = 0,
  size = 136,
  interactive = false,
  onAlertBadgeClick,
  render3d = true,
  orbitDrag = false,
  audioLevel = 0,
  externalGaze = null,
  trickSignal = null,
  enableIdleTricks = false,
  className = "",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [localLook, setLocalLook] = useState({ x: 0, y: 0 });
  const [squishKey, setSquishKey] = useState(0);
  const [webglFailed, setWebglFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(
    () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    const update = () => setReducedMotion(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const handleWebGlError = useCallback(() => {
    setWebglFailed(true);
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || reducedMotion || externalGaze || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setLocalLook({
      x: Math.max(-1, Math.min(1, nx)),
      y: Math.max(-1, Math.min(1, ny)),
    });
  };

  useEffect(() => {
    if (!interactive) setLocalLook({ x: 0, y: 0 });
  }, [interactive]);

  const look = reducedMotion || state === "sleeping" ? { x: 0, y: 0 } : externalGaze ?? localLook;
  const level = reducedMotion ? 0 : Math.max(0, Math.min(1, audioLevel));
  const use3D = render3d && !webglFailed;
  const badgePosition = size < 92 ? "top-0 right-0" : "top-1.5 right-1.5";
  const fallback = (
    <KiboPebbleSvg
      state={state}
      orbColor={orbColor}
      lookX={look.x}
      lookY={look.y}
      audioLevel={level}
    />
  );

  return (
    <div
      ref={containerRef}
      style={{ width: size, height: size }}
      onMouseLeave={() => setLocalLook({ x: 0, y: 0 })}
      onMouseMove={handleMouseMove}
      onMouseDown={() => {
        if (interactive) setSquishKey((k) => k + 1);
      }}
      className={`relative flex items-center justify-center ${className}`}
    >
      {use3D ? (
        <Suspense fallback={fallback}>
          <LazyMascot3DCanvas
            state={state}
            orbColor={orbColor}
            size={size}
            lookX={look.x}
            lookY={look.y}
            audioLevel={level}
            reducedMotion={reducedMotion}
            trickSignal={trickSignal}
            squishNonce={squishKey}
            orbitDrag={orbitDrag}
            onWebGlError={handleWebGlError}
          />
        </Suspense>
      ) : fallback}

      <KiboReaction state={state} size={size} />

      {alertCount > 0 && (state === "alert" || enableIdleTricks) && (
        onAlertBadgeClick ? (
          <button
            type="button"
            aria-label={`${alertCount} notification${alertCount === 1 ? "" : "s"}, open inbox`}
            title={`${alertCount} notification${alertCount === 1 ? "" : "s"} — click to open inbox`}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              onAlertBadgeClick();
            }}
            style={{
              backgroundColor: "#ffb347",
              color: "#161209",
              boxShadow: "0 2px 10px rgba(0,0,0,0.48)",
            }}
            className={`absolute ${badgePosition} min-w-[22px] h-[22px] px-1.5 rounded-full flex items-center justify-center text-[10px] font-bold border border-black/30 cursor-pointer hover:scale-110 active:scale-95 transition-transform z-10`}
          >
            {alertCount > 9 ? "9+" : alertCount}
          </button>
        ) : (
          <span
            style={{
              backgroundColor: "#ffb347",
              color: "#161209",
              boxShadow: "0 2px 8px rgba(0,0,0,0.45)",
            }}
            className={`pointer-events-none absolute ${badgePosition} min-w-[20px] h-[20px] px-1 rounded-full flex items-center justify-center text-[10px] font-bold border border-black/30`}
          >
            {alertCount > 9 ? "9+" : alertCount}
          </span>
        )
      )}
    </div>
  );
};
