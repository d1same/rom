import React from "react";
import type { MascotState } from "../types/rom";
import { StateFxOverlay } from "./StateFxOverlay";

interface Props {
  state: MascotState;
  alertCount: number;
  lookX?: number;
  lookY?: number;
}

export const StealthOrbSvg: React.FC<Props> = ({
  state,
  alertCount,
  lookX = 0,
  lookY = 0,
}) => {
  const isHold = state === "on_hold";
  const isCall = state === "on_call" || isHold;
  const isAlert = state === "alert";
  const isScan = state === "scanning";
  const isSpeak = state === "speaking";
  const isFocus = state === "focus_sprint";
  const isThink = state === "thinking";
  const isSleep = state === "sleeping";

  const coreColor = isAlert || isHold ? "#ffb347" : isThink ? "#5ce1e6" : "#6bf5c5";
  const ringColor = isAlert || isHold ? "#ffb347" : "#5ce1e6";
  const badgeText = alertCount > 9 ? "9+" : String(Math.max(1, alertCount));
  const ex = (lookX * 5).toFixed(1);
  const ey = (lookY * 5).toFixed(1);

  return (
    <svg viewBox="-24 -24 268 258" className="w-full h-full">
      <defs>
        <filter id="orb-glow" x="-45%" y="-45%" width="190%" height="190%">
          <feGaussianBlur stdDeviation="4.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id="orb-shell" cx="42%" cy="38%" r="68%">
          <stop offset="0%" stopColor="#465460" />
          <stop offset="65%" stopColor="#2e3942" />
          <stop offset="100%" stopColor="#1e262d" />
        </radialGradient>
        <radialGradient id="orb-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={coreColor} stopOpacity="0.82" />
          <stop offset="55%" stopColor={coreColor} stopOpacity="0.45" />
          <stop offset="100%" stopColor={coreColor} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Shadow */}
      <ellipse cx="110" cy="188" rx="44" ry="7" fill="#090d11" opacity="0.55" />

      {/* Hairline orbital arcs */}
      <g stroke={ringColor} fill="none" opacity="0.35" strokeWidth="1.2">
        <path d="M 52 74 A 66 66 0 0 1 142 46" />
        <path d="M 168 144 A 66 66 0 0 1 78 172" />
      </g>

      {/* Soundwaves on Call */}
      {isCall && (
        <g filter="url(#orb-glow)" stroke={coreColor} fill="none" strokeLinecap="round">
          <path d="M 42 88 Q 30 110 42 132" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 28 76 Q 12 110 28 144" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <path d="M 178 88 Q 190 110 178 132" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 192 76 Q 208 110 192 144" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <g transform="translate(158, 52)">
            <rect x="0" y="0" width="8" height="12" rx="4" fill={coreColor} stroke="none" />
            <path d="M -3 7 A 7 7 0 0 0 11 7 M 4 14 L 4 18 M 1 18 L 7 18" strokeWidth="2" />
          </g>
        </g>
      )}

      {/* Outer frosted-slate glass ring */}
      <circle cx="110" cy="110" r="56" fill="url(#orb-shell)" stroke="#1b2329" strokeWidth="3" />
      <circle cx="110" cy="110" r="41" fill="#182028" stroke="#627382" strokeOpacity="0.45" strokeWidth="1.5" />

      {/* Center lens */}
      {isCall ? (
        <g filter="url(#orb-glow)">
          <circle cx="110" cy="110" r="32" fill="none" stroke={ringColor} strokeWidth="2.4" />
          {isHold ? (
            <g fill="#ffb347">
              <rect x="100" y="98" width="6" height="24" rx="2" />
              <rect x="114" y="98" width="6" height="24" rx="2" />
            </g>
          ) : (
            <path
              d="M 84 110 L 94 110 L 99 101 L 105 122 L 111 96 L 117 118 L 122 106 L 126 110 L 136 110"
              fill="none"
              stroke={ringColor}
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="anim-wave"
            />
          )}
        </g>
      ) : isSpeak ? (
        <g filter="url(#orb-glow)" fill={coreColor}>
          <circle cx="110" cy="110" r="32" fill="none" stroke={ringColor} strokeWidth="2" opacity="0.6" />
          <rect x="93" y="102" width="5" height="16" rx="2.5" className="anim-speak-1" />
          <rect x="103" y="94" width="5" height="32" rx="2.5" className="anim-speak-2" />
          <rect x="113" y="98" width="5" height="24" rx="2.5" className="anim-speak-3" />
          <rect x="123" y="103" width="5" height="14" rx="2.5" className="anim-speak-1" />
        </g>
      ) : (
        <g
          filter="url(#orb-glow)"
          style={{
            transform: `translate(${ex}px, ${ey}px)`,
            transition: "transform 160ms ease-out",
          }}
        >
          {/* Glowing pulse ring + core */}
          <circle cx="110" cy="110" r="31" fill="none" stroke={coreColor} strokeWidth={isAlert ? "3.2" : "1.8"} opacity={isSleep ? 0.25 : isAlert ? 0.95 : 0.45} />
          <circle cx="110" cy="110" r={isSleep ? 18 : 26} fill="url(#orb-core)" className={isSleep ? "" : "anim-wave"} />
          <circle cx="110" cy="110" r={isSleep ? 8 : 13} fill={coreColor} opacity={isSleep ? 0.55 : 1} />
        </g>
      )}

      {/* Focus Sprint Progress Ring */}
      {isFocus && (
        <circle
          cx="110"
          cy="110"
          r="59"
          fill="none"
          stroke="#6bf5c5"
          strokeWidth="3.5"
          strokeDasharray="260 120"
          strokeLinecap="round"
          filter="url(#orb-glow)"
          className="anim-radar-spin"
        />
      )}

      {/* Scanning Precision Radar */}
      {isScan && (
        <g filter="url(#orb-glow)" className="anim-radar-spin">
          <circle cx="110" cy="110" r="58" fill="#5ce1e6" fillOpacity="0.1" stroke="#5ce1e6" strokeWidth="1.8" />
          <circle cx="110" cy="110" r="40" fill="none" stroke="#5ce1e6" strokeWidth="1.2" opacity="0.65" />
          <line x1="52" y1="110" x2="168" y2="110" stroke="#5ce1e6" strokeWidth="1" opacity="0.45" />
          <line x1="110" y1="52" x2="110" y2="168" stroke="#5ce1e6" strokeWidth="1" opacity="0.45" />
          <path d="M 110 110 L 110 52 A 58 58 0 0 1 160 81 Z" fill="#5ce1e6" fillOpacity="0.34" />
        </g>
      )}

      {/* Alert Speech Bubble + Bell */}
      {isAlert && (
        <g filter="url(#orb-glow)" transform="translate(144, 46)" className="anim-pop-in">
          <rect x="0" y="8" width="36" height="32" rx="9" fill="#ffb347" stroke="#ffd28a" strokeWidth="1.5" />
          <polygon points="8,38 14,38 5,46" fill="#ffb347" />
          <text
            x="18"
            y="30"
            textAnchor="middle"
            fill="#1b2329"
            fontSize="17"
            fontWeight="800"
            fontFamily="Segoe UI, system-ui, sans-serif"
          >
            {badgeText}
          </text>
          <g transform="translate(24, -4)">
            <g className="anim-bell">
              <path d="M 8 2 C 4 2 2.5 5.5 2.5 9.5 L 1 12 L 15 12 L 13.5 9.5 C 13.5 5.5 12 2 8 2 Z" fill="#ffb347" />
              <circle cx="8" cy="13.8" r="1.8" fill="#ffb347" />
            </g>
          </g>
        </g>
      )}

      <StateFxOverlay state={state} />
    </svg>
  );
};
