import React from "react";
import type { MascotState } from "../types/rom";

interface Props {
  state: MascotState;
  alertCount: number;
}

export const NeoClipSvg: React.FC<Props> = ({ state, alertCount }) => {
  const isHold = state === "on_hold";
  const isCall = state === "on_call" || isHold;
  const isAlert = state === "alert";
  const isScan = state === "scanning";
  const isSpeak = state === "speaking";
  const isFocus = state === "focus_sprint";
  const isCelebrate = state === "celebrate";

  const glowColor = isHold ? "#ffb347" : "#5ce1e6";
  const badgeText = alertCount > 9 ? "9+" : String(Math.max(1, alertCount));

  return (
    <svg viewBox="0 0 220 210" className="w-full h-full overflow-visible">
      <defs>
        <filter id="clip-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="clip-chrome" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#f0f5f4" />
          <stop offset="50%" stopColor="#cfdcd9" />
          <stop offset="100%" stopColor="#9eb8b2" />
        </linearGradient>
      </defs>

      {/* Shadow */}
      <ellipse cx="110" cy="186" rx={isAlert ? "30" : "58"} ry="7" fill="#090d11" opacity="0.55" />

      {/* Soundwaves on Call */}
      {isCall && (
        <g filter="url(#clip-glow)" stroke={glowColor} fill="none" strokeLinecap="round">
          <path d="M 30 92 Q 20 112 30 132" strokeWidth="3.2" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 18 82 Q 6 112 18 142" strokeWidth="2.8" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <path d="M 190 92 Q 200 112 190 132" strokeWidth="3.2" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 202 82 Q 214 112 202 142" strokeWidth="2.8" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          {/* Tiny mic */}
          <g transform="translate(166, 106)">
            <rect x="0" y="0" width="6" height="10" rx="3" fill={glowColor} stroke="none" />
            <path d="M -2 6 A 5 5 0 0 0 8 6 M 3 11 L 3 14" strokeWidth="1.8" />
          </g>
        </g>
      )}

      {/* === ALERT STATE: Flips Upright Vertically! === */}
      {isAlert ? (
        <g>
          <g transform="translate(94, 114) rotate(-80) translate(-110, -112)">
            {/* Outer neon glow */}
            <path
              d="M 150 90 L 76 90 A 22 22 0 1 0 76 134 L 154 134 A 14 14 0 1 0 154 106 L 84 106"
              fill="none"
              stroke="#5ce1e6"
              strokeWidth="15"
              strokeLinecap="round"
              opacity="0.28"
              filter="url(#clip-glow)"
            />
            {/* Sleek frosted-chrome paperclip wire */}
            <path
              d="M 150 90 L 76 90 A 22 22 0 1 0 76 134 L 154 134 A 14 14 0 1 0 154 106 L 84 106"
              fill="none"
              stroke="#1b2329"
              strokeWidth="13"
              strokeLinecap="round"
            />
            <path
              d="M 150 90 L 76 90 A 22 22 0 1 0 76 134 L 154 134 A 14 14 0 1 0 154 106 L 84 106"
              fill="none"
              stroke="url(#clip-chrome)"
              strokeWidth="9"
              strokeLinecap="round"
            />
            <line x1="84" y1="106" x2="108" y2="106" stroke="#5ce1e6" strokeWidth="4" strokeLinecap="round" filter="url(#clip-glow)" />
          </g>

          {/* Amber Alert Bubble + Bell */}
          <g filter="url(#clip-glow)" transform="translate(132, 54)">
            <rect x="0" y="10" width="38" height="34" rx="9" fill="#ffb347" stroke="#ffd28a" strokeWidth="1.5" />
            <polygon points="8,42 14,42 5,50" fill="#ffb347" />
            <text
              x="19"
              y="33"
              textAnchor="middle"
              fill="#1b2329"
              fontSize="18"
              fontWeight="800"
              fontFamily="Segoe UI, system-ui, sans-serif"
            >
              {badgeText}
            </text>
            {/* Bell on corner */}
            <g transform="translate(27, -2)">
              <path d="M 8 2 C 4 2 2.5 5.5 2.5 9.5 L 1 12 L 15 12 L 13.5 9.5 C 13.5 5.5 12 2 8 2 Z" fill="#ffb347" />
              <circle cx="8" cy="13.8" r="1.8" fill="#ffb347" />
            </g>
          </g>
        </g>
      ) : (
        /* === HORIZONTAL SLEEK PAPERCLIP BODY === */
        <g>
          {/* Ambient neon halo */}
          <path
            d="M 152 88 L 68 88 A 24 24 0 1 0 68 136 L 154 136 A 16 16 0 1 0 154 104 L 84 104"
            fill="none"
            stroke={glowColor}
            strokeWidth="16"
            strokeLinecap="round"
            opacity="0.28"
            filter="url(#clip-glow)"
          />
          {/* Dark outline */}
          <path
            d="M 152 88 L 68 88 A 24 24 0 1 0 68 136 L 154 136 A 16 16 0 1 0 154 104 L 84 104"
            fill="none"
            stroke="#1b2329"
            strokeWidth="13"
            strokeLinecap="round"
          />
          {/* Frosted silver-mint tube */}
          <path
            d="M 152 88 L 68 88 A 24 24 0 1 0 68 136 L 154 136 A 16 16 0 1 0 154 104 L 84 104"
            fill="none"
            stroke="url(#clip-chrome)"
            strokeWidth="9"
            strokeLinecap="round"
          />

          {/* Expressions nestled inside the loop */}
          <g filter="url(#clip-glow)">
            {(state === "idle" || isCelebrate) && (
              <g className="anim-blink" stroke={glowColor} strokeWidth="3.5" fill="none" strokeLinecap="round">
                <path d="M 88 115 Q 94 107 100 115" />
                <path d="M 120 115 Q 126 107 132 115" />
                <path d="M 105 117 Q 110 123 115 117" />
              </g>
            )}

            {(isScan || state === "on_call") && (
              <g>
                <circle cx="96" cy="113" r="8" fill={glowColor} />
                <circle cx="98" cy="113" r="3.6" fill="#182229" />
                <circle cx="124" cy="113" r="8" fill={glowColor} />
                <circle cx="122" cy="113" r="3.6" fill="#182229" />
              </g>
            )}

            {isHold && (
              <g fill="#ffb347">
                <rect x="101" y="106" width="5" height="15" rx="2" />
                <rect x="114" y="106" width="5" height="15" rx="2" />
              </g>
            )}

            {isSpeak && (
              <g fill={glowColor}>
                <rect x="94" y="108" width="4" height="12" rx="2" className="anim-speak-1" />
                <rect x="103" y="104" width="4" height="19" rx="2" className="anim-speak-2" />
                <rect x="112" y="107" width="4" height="14" rx="2" className="anim-speak-3" />
                <rect x="121" y="109" width="4" height="10" rx="2" className="anim-speak-1" />
              </g>
            )}

            {isFocus && (
              <g stroke="#6bf5c5" strokeWidth="2.5" fill="none">
                <circle cx="97" cy="113" r="8" />
                <circle cx="123" cy="113" r="8" />
                <line x1="105" y1="113" x2="115" y2="113" />
              </g>
            )}
          </g>

          {/* Neon Headphones on Call */}
          {isCall && (
            <g filter="url(#clip-glow)">
              <path d="M 68 112 C 68 58 152 58 152 112" fill="none" stroke={glowColor} strokeWidth="6" strokeLinecap="round" />
              <rect x="59" y="100" width="13" height="26" rx="6.5" fill={glowColor} />
              <rect x="148" y="100" width="13" height="26" rx="6.5" fill={glowColor} />
            </g>
          )}

          {/* Circular Holo-Radar on SCANNING */}
          {isScan && (
            <g filter="url(#clip-glow)" className="anim-radar-spin">
              <circle cx="110" cy="106" r="46" fill="#5ce1e6" fillOpacity="0.1" stroke="#5ce1e6" strokeWidth="1.8" />
              <circle cx="110" cy="106" r="30" fill="none" stroke="#5ce1e6" strokeWidth="1.2" opacity="0.65" />
              <circle cx="110" cy="106" r="14" fill="none" stroke="#5ce1e6" strokeWidth="1.2" opacity="0.65" />
              <line x1="64" y1="106" x2="156" y2="106" stroke="#5ce1e6" strokeWidth="1" opacity="0.5" />
              <line x1="110" y1="60" x2="110" y2="152" stroke="#5ce1e6" strokeWidth="1" opacity="0.5" />
              <path d="M 110 106 L 110 60 A 46 46 0 0 1 151 86 Z" fill="#5ce1e6" fillOpacity="0.32" />
            </g>
          )}
        </g>
      )}
    </svg>
  );
};
