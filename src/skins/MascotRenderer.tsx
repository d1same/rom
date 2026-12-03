import React, { useEffect, useRef, useState } from "react";
import type { MascotState, SkinId } from "../types/rom";
import { RomClassicSvg } from "./RomClassicSvg";
import { CyberWizardSvg } from "./CyberWizardSvg";
import { NeoClipSvg } from "./NeoClipSvg";
import { StealthOrbSvg } from "./StealthOrbSvg";
import { CyberRoverSvg } from "./CyberRoverSvg";
import { RackMateSvg } from "./RackMateSvg";

export type MascotTrick = "spin360" | "flip360" | "stretch" | "peek" | "dance";

const IDLE_TRICKS: MascotTrick[] = ["spin360", "peek", "stretch", "dance", "flip360"];

interface MascotRendererProps {
  skin: SkinId;
  state: MascotState;
  alertCount?: number;
  size?: number;
  interactive?: boolean;
  externalGaze?: { x: number; y: number } | null;
  trickSignal?: { trick: MascotTrick; nonce: number } | null;
  enableIdleTricks?: boolean;
  className?: string;
}

export const MascotRenderer: React.FC<MascotRendererProps> = ({
  skin,
  state,
  alertCount = 0,
  size,
  interactive = false,
  externalGaze = null,
  trickSignal = null,
  enableIdleTricks = false,
  className = "",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [localLook, setLocalLook] = useState({ x: 0, y: 0 });
  const [squishKey, setSquishKey] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [activeTrick, setActiveTrick] = useState<{ trick: MascotTrick; key: number } | null>(null);
  const trickTimerRef = useRef<number | null>(null);
  const trickIdxRef = useRef(0);

  const triggerTrick = (trick: MascotTrick) => {
    if (trickTimerRef.current) {
      window.clearTimeout(trickTimerRef.current);
    }
    setActiveTrick({ trick, key: Date.now() + Math.random() });
    const dur =
      trick === "peek" ? 1800 : trick === "dance" ? 1400 : trick === "stretch" ? 1300 : 1100;
    trickTimerRef.current = window.setTimeout(() => {
      setActiveTrick(null);
      trickTimerRef.current = null;
    }, dur);
  };

  // External on-demand trick trigger (e.g. "do a 360", "do a flip", Settings preview buttons)
  useEffect(() => {
    if (trickSignal) {
      triggerTrick(trickSignal.trick);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trickSignal?.nonce]);

  // Spontaneous playful full-body idle tricks every ~13s when sitting happily on your desktop
  useEffect(() => {
    if (!enableIdleTricks || state !== "idle") return;
    const interval = window.setInterval(() => {
      const next = IDLE_TRICKS[trickIdxRef.current % IDLE_TRICKS.length];
      trickIdxRef.current += 1;
      triggerTrick(next);
    }, 13500);
    return () => window.clearInterval(interval);
  }, [enableIdleTricks, state]);

  useEffect(() => {
    return () => {
      if (trickTimerRef.current) window.clearTimeout(trickTimerRef.current);
    };
  }, []);

  // Subtle ambient glances when no global cursor gaze is supplied
  useEffect(() => {
    if (externalGaze) return;
    if (!interactive || hovering || state !== "idle") {
      if (state === "thinking") setLocalLook({ x: 0.75, y: -0.65 });
      else if (state === "scanning") setLocalLook({ x: 0.65, y: 0 });
      else if (!hovering) setLocalLook({ x: 0, y: 0 });
      return;
    }

    const glancePoints = [
      { x: 0, y: 0 },
      { x: 0.65, y: -0.25 },
      { x: 0, y: 0 },
      { x: -0.65, y: 0.2 },
      { x: 0.35, y: -0.4 },
      { x: 0, y: 0 },
    ];
    let idx = 0;
    const timer = setInterval(() => {
      idx = (idx + 1) % glancePoints.length;
      setLocalLook(glancePoints[idx]);
    }, 2600);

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

  const motionClass =
    state === "alert"
      ? "anim-alert"
      : state === "celebrate"
        ? "anim-celebrate"
        : state === "thinking"
          ? "anim-thinking"
          : state === "scanning"
            ? "anim-scanning"
            : state === "speaking"
              ? "anim-speaking"
              : state === "focus_sprint"
                ? "anim-focus"
                : state === "on_call"
                  ? "anim-call"
                  : state === "on_hold"
                    ? "anim-hold"
                    : state === "sleeping"
                      ? "anim-sleep"
                      : "anim-float";

  const trickClass = activeTrick ? `anim-trick-${activeTrick.trick}` : "";

  const sharedProps = {
    state,
    alertCount,
    lookX: look.x,
    lookY: look.y,
  };

  const renderSkin = () => {
    switch (skin) {
      case "cyber_wizard":
        return <CyberWizardSvg {...sharedProps} />;
      case "neo_clip":
        return <NeoClipSvg {...sharedProps} />;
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

  // True 3D full-body torso turn & lean following your mouse across all monitors
  // Placed on its OWN wrapper div so it NEVER overrides CSS @keyframes body animations!
  const body3dTiltStyle: React.CSSProperties =
    interactive || externalGaze
      ? {
          transform: `rotateY(${(look.x * 22).toFixed(1)}deg) rotateX(${(-look.y * 13).toFixed(1)}deg) rotateZ(${(look.x * 6.5).toFixed(1)}deg) translate(${(look.x * 4.5).toFixed(1)}px, ${(look.y * 3.5).toFixed(1)}px)`,
          transition: "transform 130ms ease-out",
          transformStyle: "preserve-3d",
        }
      : { transformStyle: "preserve-3d" };

  return (
    <div
      ref={containerRef}
      style={{
        ...(size ? { width: size, height: size } : {}),
        perspective: "520px",
      }}
      onMouseEnter={() => {
        setHovering(true);
        if (interactive && state === "idle" && !activeTrick) {
          setSquishKey((k) => k + 1);
        }
      }}
      onMouseLeave={() => {
        setHovering(false);
        setLocalLook({ x: 0, y: 0 });
      }}
      onMouseMove={handleMouseMove}
      onMouseDown={handleClickFeedback}
      className={`relative flex items-center justify-center ${className}`}
    >
      {squishKey > 0 && interactive && (
        <div
          key={`spark-${squishKey}`}
          className="pointer-events-none absolute inset-4 rounded-full border-2 border-emerald-300/70 anim-spark-burst"
        />
      )}

      {/* Layer 1: Click/hover spring squish */}
      <div
        key={`squish-${squishKey}`}
        style={{ transformStyle: "preserve-3d" }}
        className={`w-full h-full flex items-center justify-center ${squishKey > 0 ? "anim-squish" : ""}`}
      >
        {/* Layer 2: Spontaneous & on-demand full-body tricks (360° spin, 360° flip, stretch, peek, dance) */}
        <div
          key={activeTrick ? `trick-${activeTrick.key}` : "trick-idle"}
          style={{ transformStyle: "preserve-3d" }}
          className={`w-full h-full flex items-center justify-center ${trickClass}`}
        >
          {/* Layer 3: Continuous 3D cursor body-turn & parallax lean */}
          <div style={body3dTiltStyle} className="w-full h-full flex items-center justify-center">
            {/* Layer 4: Continuous state-driven body choreography (NEVER overridden by tilt!) */}
            <div className={`w-full h-full flex items-center justify-center ${motionClass}`}>
              {renderSkin()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
