import React from "react";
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
  className?: string;
}

export const MascotRenderer: React.FC<MascotRendererProps> = ({
  skin,
  state,
  alertCount = 0,
  size,
  className = "",
}) => {
  const motionClass =
    state === "alert" ? "anim-alert" : "anim-float";

  const renderSkin = () => {
    switch (skin) {
      case "cyber_wizard":
        return <CyberWizardSvg state={state} alertCount={alertCount} />;
      case "neo_clip":
        return <NeoClipSvg state={state} alertCount={alertCount} />;
      case "stealth_orb":
        return <StealthOrbSvg state={state} alertCount={alertCount} />;
      case "cyber_rover":
        return <CyberRoverSvg state={state} alertCount={alertCount} />;
      case "rack_mate":
        return <RackMateSvg state={state} alertCount={alertCount} />;
      case "rom_classic":
      default:
        return <RomClassicSvg state={state} alertCount={alertCount} />;
    }
  };

  return (
    <div
      style={size ? { width: size, height: size } : undefined}
      className={`relative flex items-center justify-center ${motionClass} ${className}`}
    >
      {renderSkin()}
    </div>
  );
};
