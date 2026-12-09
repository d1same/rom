import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { MascotState, OrbColorPreset, SkinId } from "../types/rom";
import { KiboPebbleSvg } from "./KiboPebbleSvg";
import type { MascotTrick } from "./Mascot3DCanvas";

const LazyMascot3DCanvas = lazy(() =>
  import("./Mascot3DCanvas").then((mod) => ({ default: mod.Mascot3DCanvas })),
);

export type { MascotTrick };

interface MascotRendererProps {
  skin?: SkinId;
  orbColor?: OrbColorPreset;
  state: MascotState;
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

  const handleWebGlError = useCallback(() => {
    setWebglFailed(true);
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || !containerRef.current) return;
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

  const look = state === "sleeping" ? { x: 0, y: 0.2 } : externalGaze ?? localLook;
  const use3D = render3d && !webglFailed;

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
        <Suspense
          fallback={
            <div className="w-full h-full flex items-center justify-center">
              <KiboPebbleSvg state={state} orbColor={orbColor} lookX={look.x} lookY={look.y} />
            </div>
          }
        >
          <LazyMascot3DCanvas
            state={state}
            orbColor={orbColor}
            size={size}
            lookX={look.x}
            lookY={look.y}
            audioLevel={audioLevel}
            trickSignal={trickSignal}
            squishNonce={squishKey}
            orbitDrag={orbitDrag}
            onWebGlError={handleWebGlError}
          />
        </Suspense>
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <KiboPebbleSvg state={state} orbColor={orbColor} lookX={look.x} lookY={look.y} />
        </div>
      )}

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
            className="absolute top-1.5 right-1.5 min-w-[22px] h-[22px] px-1.5 rounded-full flex items-center justify-center text-[10px] font-bold border border-black/30 cursor-pointer hover:scale-110 active:scale-95 transition-transform z-10"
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
            className="pointer-events-none absolute top-1.5 right-1.5 min-w-[20px] h-[20px] px-1 rounded-full flex items-center justify-center text-[10px] font-bold border border-black/30"
          >
            {alertCount > 9 ? "9+" : alertCount}
          </span>
        )
      )}
    </div>
  );
};
