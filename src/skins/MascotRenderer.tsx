import React, { useEffect, useRef, useState } from "react";
import type { MascotState, SkinId } from "../types/rom";
import { RomClassicSvg } from "./RomClassicSvg";
import { CyberWizardSvg } from "./CyberWizardSvg";
import { NeoClipSvg } from "./NeoClipSvg";
import { StealthOrbSvg } from "./StealthOrbSvg";
import { CyberRoverSvg } from "./CyberRoverSvg";
import { RackMateSvg } from "./RackMateSvg";

interface MascotRendererProps {
  skin: SkinId;
  state: MascotState;
  alertCount?: number;
  size?: number;
  interactive?: boolean;
  externalGaze?: { x: number; y: number } | null;
  className?: string;
}

export const MascotRenderer: React.FC<MascotRendererProps> = ({
  skin,
  state,
  alertCount = 0,
  size,
  interactive = false,
  externalGaze = null,
  className = "",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [localLook, setLocalLook] = useState({ x: 0, y: 0 });
  const [squishKey, setSquishKey] = useState(0);
  const [hovering, setHovering] = useState(false);

  // Subtle ambient glances only when no global cursor gaze is supplied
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
      { x: 0.6, y: -0.2 },
      { x: 0, y: 0 },
      { x: -0.55, y: 0.15 },
      { x: 0.25, y: -0.35 },
      { x: 0, y: 0 },
    ];
    let idx = 0;
    const timer = setInterval(() => {
      idx = (idx + 1) % glancePoints.length;
      setLocalLook(glancePoints[idx]);
    }, 2900);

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

  // Prefer live global multi-monitor cursor gaze when available!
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
          : state === "on_call"
            ? "anim-call"
            : state === "on_hold"
              ? "anim-hold"
              : state === "sleeping"
                ? "anim-sleep"
                : "anim-float";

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

  // Smooth head-turn & parallax lean following your cursor across all monitors (bounded to avoid clipping)
  const tiltStyle: React.CSSProperties =
    interactive || externalGaze
      ? {
          transform: `rotate(${(look.x * 5.2).toFixed(2)}deg) translate(${(look.x * 3.2).toFixed(1)}px, ${(look.y * 2.4).toFixed(1)}px)`,
          transition: "transform 130ms ease-out",
        }
      : {};

  return (
    <div
      ref={containerRef}
      style={size ? { width: size, height: size } : undefined}
      onMouseEnter={() => setHovering(true)}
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
          className="pointer-events-none absolute inset-4 rounded-full border-2 border-emerald-300/75 anim-spark-burst"
        />
      )}

      <div
        key={`squish-${squishKey}`}
        className={`w-full h-full flex items-center justify-center ${squishKey > 0 ? "anim-squish" : ""}`}
      >
        <div
          style={tiltStyle}
          className={`w-full h-full flex items-center justify-center ${motionClass}`}
        >
          {renderSkin()}
        </div>
      </div>
    </div>
  );
};
