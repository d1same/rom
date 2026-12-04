import React from "react";
import type { MascotState, OrbColorPreset } from "../types/rom";

interface Props {
  state: MascotState;
  orbColor?: OrbColorPreset;
  lookX?: number;
  lookY?: number;
}

const PALETTES: Record<OrbColorPreset, { top: string; bottom: string; ring: string }> = {
  cyan: { top: "#566368", bottom: "#7ca396", ring: "#b5d6ca" },
  mint: { top: "#4d6962", bottom: "#84b8a5", ring: "#bce0d2" },
  gold: { top: "#6e6054", bottom: "#b39778", ring: "#e6d3b3" },
  violet: { top: "#5d586e", bottom: "#8e85ab", ring: "#c7c0e0" },
};

export const KiboPebbleSvg: React.FC<Props> = ({
  state,
  orbColor = "cyan",
  lookX = 0,
  lookY = 0,
}) => {
  const pal = PALETTES[orbColor] ?? PALETTES.cyan;
  const ex = (lookX * 5).toFixed(1);
  const ey = (lookY * 4).toFixed(1);
  const isSleep = state === "sleeping";
  const isSpeak = state === "speaking" || state === "on_call";

  return (
    <svg viewBox="0 0 220 220" className="w-full h-full">
      <defs>
        <linearGradient id="kibo-matte" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={pal.top} />
          <stop offset="100%" stopColor={pal.bottom} />
        </linearGradient>
      </defs>

      {/* Subtle matte soundwave rings */}
      <circle
        cx="110"
        cy="108"
        r="86"
        fill="none"
        stroke={pal.ring}
        strokeWidth="1.6"
        opacity={isSpeak ? 0.36 : 0.14}
      />
      <circle
        cx="110"
        cy="108"
        r="74"
        fill="none"
        stroke={pal.ring}
        strokeWidth="1.4"
        opacity={isSpeak ? 0.45 : 0.18}
      />

      {/* Soft ground shadow */}
      <ellipse cx="110" cy="176" rx="46" ry="8" fill="#0d1114" opacity="0.42" />

      {/* Matte ceramic pebble silhouette */}
      <rect
        x="46"
        y="52"
        width="128"
        height="112"
        rx="54"
        fill="url(#kibo-matte)"
        stroke="#272e31"
        strokeWidth="1.5"
      />

      {/* Warm-cream matte pill eyes */}
      <g
        style={{
          transform: `translate(${ex}px, ${ey}px)`,
          transition: "transform 160ms ease-out",
        }}
      >
        {isSleep ? (
          <>
            <rect x="78" y="106" width="18" height="4" rx="2" fill="#f4eee0" opacity="0.7" />
            <rect x="124" y="106" width="18" height="4" rx="2" fill="#f4eee0" opacity="0.7" />
          </>
        ) : (
          <>
            <rect x="82" y="94" width="12" height="26" rx="6" fill="#f4eee0" />
            <rect x="126" y="94" width="12" height="26" rx="6" fill="#f4eee0" />
          </>
        )}
        {isSpeak && (
          <rect x="100" y="129" width="20" height="5" rx="2.5" fill="#ede6d5" opacity="0.82" />
        )}
      </g>
    </svg>
  );
};
