import React from "react";
import type { MascotState } from "../types/rom";

interface Props {
  state: MascotState;
}

/**
 * Shared choreographed particle effects (thinking neural orbits, sleeping Zzzs,
 * celebrate pixel confetti) rendered cleanly on top of any mascot skin.
 */
export const StateFxOverlay: React.FC<Props> = ({ state }) => {
  if (state === "thinking") {
    return (
      <g transform="translate(110, 42)" filter="drop-shadow(0 0 5px #5ce1e6)">
        <g className="anim-orbit-1">
          <circle cx="0" cy="0" r="4.2" fill="#6bf5c5" />
        </g>
        <g className="anim-orbit-2">
          <circle cx="0" cy="0" r="3.4" fill="#5ce1e6" />
        </g>
        <g className="anim-orbit-3">
          <circle cx="0" cy="0" r="2.8" fill="#eafff7" />
        </g>
      </g>
    );
  }

  if (state === "sleeping") {
    return (
      <g fill="#5ce1e6" fontFamily="Segoe UI, system-ui, sans-serif" fontWeight="800">
        <text x="148" y="76" fontSize="14" className="anim-zzz-1" opacity="0.9">
          z
        </text>
        <text x="158" y="64" fontSize="18" className="anim-zzz-2" opacity="0.9">
          Z
        </text>
        <text x="166" y="54" fontSize="22" className="anim-zzz-3" opacity="0.9">
          Z
        </text>
      </g>
    );
  }

  if (state === "celebrate") {
    return (
      <g transform="translate(110, 74)">
        <rect
          x="-4"
          y="-4"
          width="8"
          height="8"
          rx="2"
          fill="#6bf5c5"
          className="anim-confetti"
          style={{ ["--tx" as string]: "-48px", ["--ty" as string]: "-44px" }}
        />
        <rect
          x="-4"
          y="-4"
          width="7"
          height="7"
          rx="2"
          fill="#ffb347"
          className="anim-confetti"
          style={{ ["--tx" as string]: "52px", ["--ty" as string]: "-40px", animationDelay: "0.12s" }}
        />
        <circle
          cx="0"
          cy="0"
          r="4"
          fill="#5ce1e6"
          className="anim-confetti"
          style={{ ["--tx" as string]: "0px", ["--ty" as string]: "-58px", animationDelay: "0.22s" }}
        />
        <rect
          x="-3"
          y="-3"
          width="6"
          height="6"
          rx="1.5"
          fill="#a78bfa"
          className="anim-confetti"
          style={{ ["--tx" as string]: "-58px", ["--ty" as string]: "-10px", animationDelay: "0.3s" }}
        />
        <rect
          x="-3"
          y="-3"
          width="6"
          height="6"
          rx="1.5"
          fill="#6bf5c5"
          className="anim-confetti"
          style={{ ["--tx" as string]: "58px", ["--ty" as string]: "-8px", animationDelay: "0.4s" }}
        />
        <circle
          cx="0"
          cy="0"
          r="3.5"
          fill="#ffb347"
          className="anim-confetti"
          style={{ ["--tx" as string]: "-26px", ["--ty" as string]: "-52px", animationDelay: "0.52s" }}
        />
      </g>
    );
  }

  if (state === "on_hold") {
    return (
      <g transform="translate(110, 32)" className="anim-pop-in">
        <rect
          x="-28"
          y="-11"
          width="56"
          height="20"
          rx="10"
          fill="#ffb347"
          fillOpacity="0.2"
          stroke="#ffb347"
          strokeWidth="1.6"
        />
        <text
          x="0"
          y="3"
          textAnchor="middle"
          fill="#ffd28a"
          fontSize="10.5"
          fontWeight="800"
          letterSpacing="1.2"
          fontFamily="Segoe UI, system-ui, sans-serif"
        >
          HOLD
        </text>
      </g>
    );
  }

  return null;
};
