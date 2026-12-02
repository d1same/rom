import React from "react";
import type { MascotState } from "../types/rom";

interface Props {
  state: MascotState;
  alertCount: number;
}

export const CyberWizardSvg: React.FC<Props> = ({ state, alertCount }) => {
  const isHold = state === "on_hold";
  const isCall = state === "on_call" || isHold;
  const isAlert = state === "alert";
  const isScan = state === "scanning";
  const isSpeak = state === "speaking";
  const isFocus = state === "focus_sprint";
  const isCelebrate = state === "celebrate";

  const glowColor = isHold ? "#ffb347" : "#6bf5c5";
  const badgeText = alertCount > 9 ? "9+" : String(Math.max(1, alertCount));

  return (
    <svg viewBox="0 0 220 210" className="w-full h-full overflow-visible">
      <defs>
        <filter id="wiz-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id="wiz-orb" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#eafff7" />
          <stop offset="55%" stopColor={glowColor} />
          <stop offset="100%" stopColor={glowColor} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Shadow */}
      <ellipse cx="110" cy="192" rx="40" ry="6.5" fill="#090d11" opacity="0.55" />

      {/* Soundwaves on Call */}
      {isCall && (
        <g filter="url(#wiz-glow)" stroke={isHold ? "#ffb347" : "#6bf5c5"} fill="none" strokeLinecap="round">
          <path d="M 42 110 Q 32 126 42 142" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 29 102 Q 16 126 29 150" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <path d="M 178 110 Q 188 126 178 142" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 191 102 Q 204 126 191 150" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <g transform="translate(152, 134)">
            <rect x="0" y="0" width="8" height="12" rx="4" fill={isHold ? "#ffb347" : "#6bf5c5"} stroke="none" />
            <path d="M -3 7 A 7 7 0 0 0 11 7 M 4 14 L 4 18 M 1 18 L 7 18" strokeWidth="2" />
          </g>
        </g>
      )}

      {/* Little robe sleeves */}
      <path d="M 74 126 C 60 132 58 148 68 152 C 74 154 78 144 79 136 Z" fill="#525d72" stroke="#1b2329" strokeWidth="3" />
      <path
        d={
          isAlert
            ? "M 146 124 C 160 118 170 108 164 100 C 158 95 149 105 145 115 Z"
            : "M 146 126 C 160 132 162 148 152 152 C 146 154 142 144 141 136 Z"
        }
        fill="#525d72"
        stroke="#1b2329"
        strokeWidth="3"
      />

      {/* Magic Wand (left on alert/scan, right on idle) */}
      {!isCall && (
        <g transform={isAlert || isScan ? "translate(46, 128) rotate(-32)" : "translate(158, 130) rotate(32)"}>
          <line x1="0" y1="22" x2="0" y2="-10" stroke="#455066" strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="0" cy="-14" r="11" fill="url(#wiz-orb)" />
          <circle cx="0" cy="-14" r="5" fill="#d9fff2" stroke="#1b2329" strokeWidth="1.5" />
        </g>
      )}

      {/* Fluffy cream beard */}
      <path
        d="M 73 102 C 68 134 78 164 112 174 C 138 166 152 140 147 102 Z"
        fill="#eceee3"
        stroke="#1b2329"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />

      {/* Dark visor face under hat */}
      <rect x="82" y="96" width="56" height="28" rx="14" fill="#232c35" stroke="#1b2329" strokeWidth="3" />

      {/* Expressions */}
      <g filter="url(#wiz-glow)">
        {(state === "idle" || state === "on_call" || isCelebrate) && (
          <g className="anim-blink" stroke={glowColor} strokeWidth="3.5" fill="none" strokeLinecap="round">
            <path d="M 92 112 Q 98 104 104 112" />
            <path d="M 116 112 Q 122 104 128 112" />
            <path d="M 103 130 Q 110 135 117 130" stroke="#1b2329" strokeWidth="2.8" />
          </g>
        )}

        {isScan && (
          <g fill="#6bf5c5">
            <path d="M 90 104 L 105 109 Q 100 118 91 114 Z" />
            <path d="M 130 104 L 115 109 Q 120 118 129 114 Z" />
            <path d="M 104 132 Q 110 128 116 132" fill="none" stroke="#1b2329" strokeWidth="2.6" strokeLinecap="round" />
          </g>
        )}

        {isAlert && (
          <g>
            <ellipse cx="98" cy="110" rx="5.5" ry="7" fill="#6bf5c5" />
            <ellipse cx="122" cy="110" rx="5.5" ry="7" fill="#6bf5c5" />
            <ellipse cx="110" cy="136" rx="5" ry="7" fill="#1b2329" />
          </g>
        )}

        {isHold && (
          <g fill="#ffb347">
            <rect x="101" y="102" width="5" height="16" rx="2" />
            <rect x="114" y="102" width="5" height="16" rx="2" />
          </g>
        )}

        {isSpeak && (
          <g fill="#6bf5c5">
            <circle cx="98" cy="109" r="4" />
            <circle cx="122" cy="109" r="4" />
            <rect x="101" y="128" width="3.5" height="10" rx="1.5" fill="#1b2329" className="anim-speak-1" />
            <rect x="108" y="125" width="3.5" height="14" rx="1.5" fill="#1b2329" className="anim-speak-2" />
            <rect x="115" y="128" width="3.5" height="10" rx="1.5" fill="#1b2329" className="anim-speak-3" />
          </g>
        )}

        {isFocus && (
          <g stroke="#6bf5c5" strokeWidth="2.6" fill="none">
            <circle cx="98" cy="110" r="8" />
            <circle cx="122" cy="110" r="8" />
            <line x1="106" y1="110" x2="114" y2="110" />
            <circle cx="98" cy="110" r="2.2" fill="#6bf5c5" />
            <circle cx="122" cy="110" r="2.2" fill="#6bf5c5" />
          </g>
        )}
      </g>

      {/* Pointy Slate-Indigo Wizard Hat */}
      <g>
        {/* Brim */}
        <path
          d="M 52 104 Q 110 82 168 104 Q 110 92 52 104 Z"
          fill="#4a556a"
          stroke="#1b2329"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        {/* Cone */}
        <path
          d="M 74 96 C 78 66 86 42 110 30 C 122 25 130 35 124 44 C 134 58 142 76 146 96 Q 110 86 74 96 Z"
          fill="#556178"
          stroke="#1b2329"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        {/* Glowing Constellation Pattern on Hat */}
        <g filter="url(#wiz-glow)" stroke="#6bf5c5" fill="#6bf5c5" strokeWidth="1.2">
          <circle cx="96" cy="68" r="2" />
          <circle cx="110" cy="58" r="2.3" />
          <circle cx="122" cy="68" r="1.8" />
          <circle cx="116" cy="78" r="1.8" />
          <line x1="96" y1="68" x2="110" y2="58" opacity="0.7" />
          <line x1="110" y1="58" x2="122" y2="68" opacity="0.7" />
          <line x1="122" y1="68" x2="116" y2="78" opacity="0.7" />
        </g>
      </g>

      {/* Glowing Cyan Headphones on Call */}
      {isCall && (
        <g filter="url(#wiz-glow)">
          <path d="M 67 115 C 66 64 154 64 153 115" fill="none" stroke={isHold ? "#ffb347" : "#5ce1e6"} strokeWidth="6" strokeLinecap="round" />
          <rect x="57" y="102" width="14" height="28" rx="7" fill={isHold ? "#ffb347" : "#5ce1e6"} stroke="#1b2329" strokeWidth="2.5" />
          <rect x="149" y="102" width="14" height="28" rx="7" fill={isHold ? "#ffb347" : "#5ce1e6"} stroke="#1b2329" strokeWidth="2.5" />
        </g>
      )}

      {/* Arcane Holo-Radar Ring on SCANNING */}
      {isScan && (
        <g filter="url(#wiz-glow)" className="anim-radar-sweep">
          <ellipse cx="110" cy="148" rx="68" ry="18" fill="#6bf5c5" fillOpacity="0.14" stroke="#6bf5c5" strokeWidth="2" />
          <ellipse cx="110" cy="148" rx="44" ry="11" fill="none" stroke="#6bf5c5" strokeWidth="1.4" opacity="0.75" />
          <line x1="44" y1="148" x2="176" y2="148" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.6" />
          <line x1="110" y1="130" x2="110" y2="166" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.6" />
        </g>
      )}

      {/* Alert Badge */}
      {isAlert && (
        <g filter="url(#wiz-glow)" transform="translate(148, 52)">
          <rect x="0" y="0" width="36" height="32" rx="9" fill="#ffb347" stroke="#ffd28a" strokeWidth="1.5" />
          <polygon points="8,30 14,30 6,38" fill="#ffb347" />
          <text
            x="18"
            y="22"
            textAnchor="middle"
            fill="#1b2329"
            fontSize="17"
            fontWeight="800"
            fontFamily="Segoe UI, system-ui, sans-serif"
          >
            {badgeText}
          </text>
        </g>
      )}
    </svg>
  );
};
