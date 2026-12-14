import React, { useId } from "react";
import type { OrbColorPreset } from "../types/rom";
import { kiboFinish, type KiboState } from "./registry";
import "./kibo.css";

interface Props {
  state: KiboState;
  orbColor?: OrbColorPreset;
  lookX?: number;
  lookY?: number;
  audioLevel?: number;
}

export const KiboPebbleSvg: React.FC<Props> = ({
  state,
  orbColor = "cyan",
  lookX = 0,
  lookY = 0,
  audioLevel = 0,
}) => {
  const uid = useId().replace(/:/g, "");
  const auraId = `kibo-aura-${uid}`;
  const matteId = `kibo-matte-${uid}`;
  const eyeId = `kibo-eye-${uid}`;
  const cheekId = `kibo-cheek-${uid}`;
  const pal = kiboFinish(state, orbColor);
  const sleeping = state === "sleeping";
  const speaking = state === "speaking" || state === "on_call";
  const thinking = state === "thinking" || state === "scanning";
  const confirming = state === "confirming";
  const listening = confirming || state === "listening";
  const active = speaking || listening || thinking;
  const tilt = confirming ? 12 : thinking ? -6 : lookX * 3;
  const eyeHeight = sleeping ? 4 : listening ? 33 : 29;
  const ex = lookX * 13;
  const ey = thinking ? -6 : lookY * 9;

  return (
    <svg viewBox="0 0 220 220" className="w-full h-full" aria-hidden="true">
      <defs>
        <radialGradient id={auraId}>
          <stop offset="0%" stopColor={pal.halo} stopOpacity="0.62" />
          <stop offset="56%" stopColor={pal.halo} stopOpacity="0.24" />
          <stop offset="100%" stopColor={pal.halo} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={matteId} cx="42%" cy="12%" r="90%">
          <stop offset="0%" stopColor={pal.crown} />
          <stop offset="55%" stopColor={pal.mid} />
          <stop offset="100%" stopColor={pal.base} />
        </radialGradient>
        <linearGradient id={eyeId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#fff9eb" />
          <stop offset="100%" stopColor="#fbe8bf" />
        </linearGradient>
        <radialGradient id={cheekId}>
          <stop offset="0%" stopColor="#ffab94" stopOpacity="0.78" />
          <stop offset="42%" stopColor="#ff997e" stopOpacity="0.59" />
          <stop offset="100%" stopColor="#ff997e" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="110" cy="108" r="108" fill={`url(#${auraId})`} />
      <g
        className={active ? "kibo-pulse" : undefined}
        stroke={pal.halo}
        fill="none"
        strokeWidth="1.5"
        opacity={active ? 0.65 : sleeping ? 0.12 : 0.28}
      >
        <circle cx="110" cy="108" r="78" />
        <circle cx="110" cy="108" r={88 + 3 * audioLevel} opacity="0.73" />
        <circle cx="110" cy="108" r={98 + 5 * audioLevel} opacity="0.42" />
      </g>
      <ellipse cx="110" cy="174" rx="55" ry="9" fill="#09090a" opacity="0.35" />

      <g transform={`rotate(${tilt} 110 110)`}>
        <path
          d="M110 44 C160 44 183 73 185 118 S155 175 110 175 S33 163 35 118 S60 44 110 44Z"
          fill={`url(#${matteId})`}
          stroke={pal.halo}
          strokeOpacity="0.4"
          strokeWidth="1.7"
        />
        <g style={{ transform: `translate(${ex}px, ${ey}px)`, transition: "transform 160ms ease-out" }}>
          <g opacity={sleeping ? 0.35 : 1}>
            <ellipse cx="73" cy="123" rx="16" ry="10" fill={`url(#${cheekId})`} />
            <ellipse cx="147" cy="123" rx="16" ry="10" fill={`url(#${cheekId})`} />
          </g>
          <g className={sleeping ? undefined : "kibo-blink"} opacity={sleeping ? 0.65 : 1}>
            {state === "celebrate" ? (
              <path
                d="M79 111 Q88 95 97 111 M123 111 Q132 95 141 111"
                stroke={`url(#${eyeId})`}
                strokeWidth="7"
                strokeLinecap="round"
                fill="none"
              />
            ) : [-1, 1].map((side) => {
              const h = confirming && side === 1 ? eyeHeight * 0.79 : eyeHeight;
              const x = 110 + 22 * side;
              return (
                <g key={side} transform={`translate(${x} ${107 - h / 2})`}>
                  <rect x="-8" y="2" width="16" height={h} rx="8" fill="#14110f" opacity="0.38" />
                  <rect x="-8" width="16" height={h} rx="8" fill={`url(#${eyeId})`} />
                </g>
              );
            })}
          </g>
          {speaking && (
            <ellipse
              className="kibo-talk"
              cx="110"
              cy="131"
              rx="8"
              ry={4 + audioLevel * 3}
              fill={`url(#${eyeId})`}
            />
          )}
        </g>
      </g>
    </svg>
  );
};
