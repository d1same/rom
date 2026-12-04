import React, { useCallback, useEffect, useRef, useState } from "react";
import type { MascotState, SkinId } from "../types/rom";
import { RomClassicSvg } from "./RomClassicSvg";
import { CyberWizardSvg } from "./CyberWizardSvg";
import { NeoClipSvg } from "./NeoClipSvg";
import { StealthOrbSvg } from "./StealthOrbSvg";
import { CyberRoverSvg } from "./CyberRoverSvg";
import { RackMateSvg } from "./RackMateSvg";
import { Mascot3DCanvas, type MascotTrick } from "./Mascot3DCanvas";

export type { MascotTrick };

const IDLE_TRICKS: MascotTrick[] = ["spin360", "peek", "stretch", "dance", "flip360"];

interface MascotRendererProps {
  skin: SkinId;
  state: MascotState;
  alertCount?: number;
  size?: number;
  interactive?: boolean;
  render3d?: boolean;
  orbitDrag?: boolean;
  audioLevel?: number;
  externalGaze?: { x: number; y: number } | null;
  trickSignal?: { trick: MascotTrick; nonce: number } | null;
  enableIdleTricks?: boolean;
  className?: string;
}

export const MascotRenderer: React.FC<MascotRendererProps> = ({
  skin,
  state,
  alertCount = 0,
  size = 136,
  interactive = false,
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
  const [hovering, setHovering] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [internalTrick, setInternalTrick] = useState<{ trick: MascotTrick; nonce: number } | null>(null);
  const trickIdxRef = useRef(0);

  const handleWebGlError = useCallback(() => {
    setWebglFailed(true);
  }, []);

  // Forward external trick signals cleanly
  useEffect(() => {
    if (trickSignal) {
      setInternalTrick(trickSignal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trickSignal?.nonce]);

  // Spontaneous playful 3D idle tricks every ~16s when happily idle on the desktop
  useEffect(() => {
    if (!enableIdleTricks || state !== "idle") return;
    const interval = window.setInterval(() => {
      const next = IDLE_TRICKS[trickIdxRef.current % IDLE_TRICKS.length];
      trickIdxRef.current += 1;
      setInternalTrick({ trick: next, nonce: Date.now() });
    }, 16000);
    return () => window.clearInterval(interval);
  }, [enableIdleTricks, state]);

  // Subtle ambient glances when no global cursor gaze is supplied
  useEffect(() => {
    if (externalGaze) return;
    if (!interactive || hovering || state !== "idle") {
      if (state === "thinking") setLocalLook({ x: 0.55, y: -0.35 });
      else if (state === "scanning") setLocalLook({ x: 0.5, y: 0 });
      else if (!hovering) setLocalLook({ x: 0, y: 0 });
      return;
    }

    const glancePoints = [
      { x: 0, y: 0 },
      { x: 0.55, y: -0.15 },
      { x: 0, y: 0 },
      { x: -0.55, y: 0.1 },
      { x: 0.25, y: -0.25 },
      { x: 0, y: 0 },
    ];
    let idx = 0;
    const timer = setInterval(() => {
      idx = (idx + 1) % glancePoints.length;
      setLocalLook(glancePoints[idx]);
    }, 3000);

    return () => clearInterval(timer);
  }, [externalGaze, interactive, hovering, state]);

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

  const handleClickFeedback = () => {
    if (!interactive) return;
    setSquishKey((k) => k + 1);
  };

  const look =
    state === "sleeping"
      ? { x: 0, y: 0.25 }
      : externalGaze ?? localLook;

  const use3D = render3d && !webglFailed;

  const renderFallbackSvg = () => {
    const sharedProps = {
      state,
      alertCount,
      lookX: look.x,
      lookY: look.y,
    };
    switch (skin) {
      case "cyber_wizard":
        return <CyberWizardSvg {...sharedProps} />;
      case "neo_clip":
        return <NeoClipSvg {...sharedProps} />;
      case "jarvis_orb":
      case "stealth_orb":
        return <StealthOrbSvg {...sharedProps} />;
      case "cyber_rover":
        return <CyberRoverSvg {...sharedProps} />;
      case "rack_mate":
        return <RackMateSvg {...sharedProps} />;
      case "rom_classic":
      default:
        return <RomClassicSvg {...sharedProps} />;
    }
  };

  return (
    <div
      ref={containerRef}
      style={{ width: size, height: size }}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => {
        setHovering(false);
        setLocalLook({ x: 0, y: 0 });
      }}
      onMouseMove={handleMouseMove}
      onMouseDown={handleClickFeedback}
      className={`relative flex items-center justify-center ${className}`}
    >
      {use3D ? (
        <Mascot3DCanvas
          skin={skin}
          state={state}
          alertCount={alertCount}
          size={size}
          lookX={look.x}
          lookY={look.y}
          audioLevel={audioLevel}
          trickSignal={internalTrick}
          squishNonce={squishKey}
          orbitDrag={orbitDrag}
          onWebGlError={handleWebGlError}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          {renderFallbackSvg()}
        </div>
      )}

      {/* Clean floating alert badge pill on top of 3D mascot when unread alerts exist */}
      {use3D && alertCount > 0 && (state === "alert" || enableIdleTricks) && (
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
      )}
    </div>
  );
};
