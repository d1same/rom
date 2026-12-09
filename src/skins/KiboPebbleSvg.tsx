import React, { useId } from "react";
import type { MascotState, OrbColorPreset } from "../types/rom";

interface Props {
  state: MascotState;
  orbColor?: OrbColorPreset;
  lookX?: number;
  lookY?: number;
}

const PALETTES: Record<
  OrbColorPreset,
  { crown: string; mid: string; base: string; halo: string }
> = {
  cyan: { crown: "#78736b", mid: "#4c4842", base: "#2b2825", halo: "#c9d6be" },
  mint: { crown: "#5d726a", mid: "#3b4d47", base: "#222e2a", halo: "#bcded1" },
  gold: { crown: "#826a59", mid: "#574539", base: "#342821", halo: "#e8d4b2" },
  violet: { crown: "#686178", mid: "#454054", base: "#292634", halo: "#d0caea" },
};

export const KiboPebbleSvg: React.FC<Props> = ({
  state,
  orbColor = "cyan",
  lookX = 0,
  lookY = 0,
}) => {
  const uid = useId().replace(/:/g, "");
  const auraId = `kibo-aura-${uid}`;
  const matteId = `kibo-matte-${uid}`;
  const eyeId = `kibo-eye-${uid}`;
  const pal = PALETTES[orbColor] ?? PALETTES.cyan;
  const ex = (lookX * 5).toFixed(1);
  const ey = (lookY * 4).toFixed(1);
  const isSleep = state === "sleeping";
  const isSpeak = state === "speaking" || state === "on_call";

  return (
    <svg viewBox="0 0 220 220" className="w-full h-full" aria-hidden="true">
      <defs>
        <radialGradient id={auraId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={pal.halo} stopOpacity="0.62" />
          <stop offset="56%" stopColor={pal.halo} stopOpacity="0.24" />
          <stop offset="100%" stopColor={pal.halo} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={matteId} x1="35%" y1="0%" x2="55%" y2="100%">
          <stop offset="0%" stopColor={pal.crown} />
          <stop offset="52%" stopColor={pal.mid} />
          <stop offset="100%" stopColor={pal.base} />
        </linearGradient>
        <linearGradient id={eyeId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#fff6de" />
          <stop offset="100%" stopColor="#e8cc9e" />
        </linearGradient>
      </defs>

      {/* Soft luminous ceramic radial halo */}
      <circle cx="110" cy="108" r="98" fill={`url(#${auraId})`} />

      {/* Delicate concentric studio acoustic rings */}
      <circle
        cx="110"
        cy="108"
        r="92"
        fill="none"
        stroke={pal.halo}
        strokeWidth="1.1"
        opacity={isSpeak ? 0.38 : 0.16}
      />
      <circle
        cx="110"
        cy="108"
        r="80"
        fill="none"
        stroke={pal.halo}
        strokeWidth="1.2"
        opacity={isSpeak ? 0.48 : 0.24}
      />
      <circle
        cx="110"
        cy="108"
        r="69"
        fill="none"
        stroke={pal.halo}
        strokeWidth="1.3"
        opacity={isSpeak ? 0.56 : 0.30}
      />

      {/* Soft grounded studio shadow */}
      <ellipse cx="110" cy="166" rx="48" ry="11" fill="#09090a" opacity="0.52" />

      {/* Sculpted matte stoneware ceramic pebble silhouette */}
      <path
        d="M 110 54 C 145 54, 168 74, 170 112 C 172 146, 150 162, 110 162 C 70 162, 48 146, 50 112 C 52 74, 75 54, 110 54 Z"
        fill={`url(#${matteId})`}
        stroke={pal.halo}
        strokeOpacity="0.16"
        strokeWidth="1.2"
      />

      {/* Luminous warm-cream matte pill eyes with subtle recessed shadows */}
      <g
        style={{
          transform: `translate(${ex}px, ${ey}px)`,
          transition: "transform 160ms ease-out",
        }}
      >
        {isSleep ? (
          <>
            <rect x="78" y="107" width="18" height="4" rx="2" fill="#fff2d2" opacity="0.65" />
            <rect x="124" y="107" width="18" height="4" rx="2" fill="#fff2d2" opacity="0.65" />
          </>
        ) : (
          <>
            <rect x="81" y="96" width="14" height="27" rx="7" fill="#14110f" opacity="0.38" />
            <rect x="125" y="96" width="14" height="27" rx="7" fill="#14110f" opacity="0.38" />
            <rect x="81" y="94" width="14" height="27" rx="7" fill={`url(#${eyeId})`} />
            <rect x="125" y="94" width="14" height="27" rx="7" fill={`url(#${eyeId})`} />
          </>
        )}
        {isSpeak && (
          <>
            <rect x="100" y="131" width="20" height="6" rx="3" fill="#14110f" opacity="0.34" />
            <rect x="100" y="130" width="20" height="6" rx="3" fill={`url(#${eyeId})`} opacity="0.95" />
          </>
        )}
      </g>
    </svg>
  );
};
