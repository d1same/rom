import React from "react";
import type { MascotState } from "../types/rom";
import { StateFxOverlay } from "./StateFxOverlay";

interface Props {
  state: MascotState;
  alertCount: number;
  lookX?: number;
  lookY?: number;
}

export const CyberWizardSvg: React.FC<Props> = ({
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
  const isCelebrate = state === "celebrate";
  const isThink = state === "thinking";
  const isSleep = state === "sleeping";

  const glowColor = isHold ? "#ffb347" : "#6bf5c5";
  const badgeText = alertCount > 9 ? "9+" : String(Math.max(1, alertCount));
  const ex = (lookX * 4).toFixed(1);
  const ey = (lookY * 2.5).toFixed(1);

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

      <ellipse cx="110" cy="193" rx="40" ry="6.5" fill="#090d11" className="anim-shadow" />

      {/* Soundwaves on Call */}
      {isCall && (
        <g filter="url(#wiz-glow)" stroke={isHold ? "#ffb347" : "#6bf5c5"} fill="none" strokeLinecap="round">
          <path d="M 42 110 Q 32 126 42 142" strokeWidth="3.5" className={isHold ? "opacity-35" : "anim-wave"} />
          <path d="M 29 102 Q 16 126 29 150" strokeWidth="3" className={isHold ? "opacity-20" : "anim-wave-delay"} />
          <path d="M 178 110 Q 188 126 178 142" strokeWidth="3.5" className={isHold ? "opacity-35" : "anim-wave"} />
          <path d="M 191 102 Q 204 126 191 150" strokeWidth="3" className={isHold ? "opacity-20" : "anim-wave-delay"} />
          <g transform="translate(152, 134)" className="anim-pop-in">
            <rect x="0" y="0" width="8" height="12" rx="4" fill={isHold ? "#ffb347" : "#6bf5c5"} stroke="none" />
            <path d="M -3 7 A 7 7 0 0 0 11 7 M 4 14 L 4 18 M 1 18 L 7 18" strokeWidth="2" />
          </g>
        </g>
      )}

      {/* Sleeves */}
      <path d="M 74 126 C 60 132 58 148 68 152 C 74 154 78 144 79 136 Z" fill="#525d72" stroke="#1b2329" strokeWidth="3" />
      <g className={isAlert || isCelebrate ? "anim-hand-wave" : "rom-spring"}>
        <path
          d={
            isAlert || isCelebrate
              ? "M 146 124 C 160 118 172 106 165 98 C 158 93 149 105 145 115 Z"
              : "M 146 126 C 160 132 162 148 152 152 C 146 154 142 144 141 136 Z"
          }
          fill="#525d72"
          stroke="#1b2329"
          strokeWidth="3"
        />
      </g>

      {/* Floating Magic Wand with pulsing glowing orb */}
      {!isCall && (
        <g
          className={isScan || isThink || isCelebrate ? "anim-hand-wave" : "anim-antenna"}
          transform={isAlert || isScan ? "translate(48, 128) rotate(-32)" : "translate(158, 130) rotate(30)"}
        >
          <line x1="0" y1="22" x2="0" y2="-10" stroke="#455066" strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="0" cy="-14" r="12" fill="url(#wiz-orb)" className="anim-wave" />
          <circle cx="0" cy="-14" r="5" fill="#e6fff6" stroke="#1b2329" strokeWidth="1.5" />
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

      {/* Dark visor */}
      <rect x="82" y="96" width="56" height="28" rx="14" fill="#232c35" stroke="#1b2329" strokeWidth="3" />

      {/* Live Eye-Tracked Expressions */}
      <g
        filter="url(#wiz-glow)"
        style={{
          transform: `translate(${ex}px, ${ey}px)`,
          transition: "transform 160ms ease-out",
        }}
      >
        {(state === "idle" || state === "on_call") && (
          <g className="anim-blink" stroke={glowColor} strokeWidth="3.5" fill="none" strokeLinecap="round">
            <path d="M 92 112 Q 98 104 104 112" />
            <path d="M 116 112 Q 122 104 128 112" />
            <path d="M 103 130 Q 110 135 117 130" stroke="#1b2329" strokeWidth="2.8" />
          </g>
        )}

        {isThink && (
          <g fill="#5ce1e6">
            <circle cx="99" cy="108" r="4.5" />
            <circle cx="123" cy="108" r="4.5" />
            <path d="M 104 132 Q 110 129 116 132" fill="none" stroke="#1b2329" strokeWidth="2.6" strokeLinecap="round" />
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
            <rect x="101" y="102" width="5" height="16" rx="2" className="anim-wave" />
            <rect x="114" y="102" width="5" height="16" rx="2" className="anim-wave-delay" />
          </g>
        )}

        {isSpeak && (
          <g fill="#6bf5c5">
            <circle cx="98" cy="108" r="4.2" />
            <circle cx="122" cy="108" r="4.2" />
            <rect x="100" y="128" width="3.5" height="10" rx="1.5" fill="#1b2329" className="anim-speak-1" />
            <rect x="106" y="125" width="3.5" height="15" rx="1.5" fill="#1b2329" className="anim-speak-2" />
            <rect x="112" y="127" width="3.5" height="12" rx="1.5" fill="#1b2329" className="anim-speak-3" />
            <rect x="118" y="128" width="3.5" height="10" rx="1.5" fill="#1b2329" className="anim-speak-4" />
          </g>
        )}

        {isFocus && (
          <g stroke="#6bf5c5" strokeWidth="2.6" fill="none" className="anim-pop-in">
            <circle cx="98" cy="110" r="8" />
            <circle cx="122" cy="110" r="8" />
            <line x1="106" y1="110" x2="114" y2="110" />
            <circle cx="98" cy="110" r="2.2" fill="#6bf5c5" />
            <circle cx="122" cy="110" r="2.2" fill="#6bf5c5" />
          </g>
        )}

        {isCelebrate && (
          <g stroke="#6bf5c5" strokeWidth="3.4" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d="M 91 113 L 98 104 L 105 113" />
            <path d="M 115 113 L 122 104 L 129 113" />
            <path d="M 102 128 Q 110 138 118 128" stroke="#1b2329" strokeWidth="3" />
          </g>
        )}

        {isSleep && (
          <g stroke="#5ce1e6" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.72">
            <path d="M 92 111 Q 98 115 104 111" />
            <path d="M 116 111 Q 122 115 128 111" />
          </g>
        )}
      </g>

      {/* Pointy Slate-Indigo Wizard Hat with Twinkling Constellation Stars */}
      <g>
        <path d="M 52 104 Q 110 82 168 104 Q 110 92 52 104 Z" fill="#4a556a" stroke="#1b2329" strokeWidth="3.5" strokeLinejoin="round" />
        <path
          d="M 74 96 C 78 66 86 42 110 30 C 122 25 130 35 124 44 C 134 58 142 76 146 96 Q 110 86 74 96 Z"
          fill="#556178"
          stroke="#1b2329"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        <g filter="url(#wiz-glow)" stroke="#6bf5c5" fill="#6bf5c5" strokeWidth="1.2">
          <line x1="96" y1="68" x2="110" y2="58" opacity="0.55" />
          <line x1="110" y1="58" x2="122" y2="68" opacity="0.55" />
          <line x1="122" y1="68" x2="116" y2="78" opacity="0.55" />
          <circle cx="96" cy="68" r="2.2" className="anim-twinkle-1" />
          <circle cx="110" cy="58" r="2.5" className="anim-twinkle-2" />
          <circle cx="122" cy="68" r="2" className="anim-twinkle-3" />
          <circle cx="116" cy="78" r="2" className="anim-twinkle-1" />
        </g>
      </g>

      {/* Glowing Cyan Headphones on Call */}
      {isCall && (
        <g filter="url(#wiz-glow)" className="anim-pop-in">
          <path d="M 67 115 C 66 64 154 64 153 115" fill="none" stroke={isHold ? "#ffb347" : "#5ce1e6"} strokeWidth="6" strokeLinecap="round" />
          <rect x="57" y="102" width="14" height="28" rx="7" fill={isHold ? "#ffb347" : "#5ce1e6"} stroke="#1b2329" strokeWidth="2.5" />
          <rect x="149" y="102" width="14" height="28" rx="7" fill={isHold ? "#ffb347" : "#5ce1e6"} stroke="#1b2329" strokeWidth="2.5" />
        </g>
      )}

      {/* Spinning Arcane Holo-Radar Ring on SCANNING */}
      {isScan && (
        <g filter="url(#wiz-glow)">
          <g className="anim-wave">
            <ellipse cx="110" cy="148" rx="70" ry="19" fill="#6bf5c5" fillOpacity="0.14" stroke="#6bf5c5" strokeWidth="2" />
            <ellipse cx="110" cy="148" rx="45" ry="11.5" fill="none" stroke="#6bf5c5" strokeWidth="1.4" opacity="0.75" />
            <line x1="42" y1="148" x2="178" y2="148" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.6" />
            <line x1="110" y1="129" x2="110" y2="167" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.6" />
          </g>
        </g>
      )}

      {/* Alert Badge */}
      {isAlert && (
        <g filter="url(#wiz-glow)" transform="translate(148, 52)" className="anim-pop-in">
          <rect x="0" y="0" width="36" height="32" rx="9" fill="#ffb347" stroke="#ffd28a" strokeWidth="1.5" />
          <polygon points="8,30 14,30 6,38" fill="#ffb347" />
          <text x="18" y="22" textAnchor="middle" fill="#1b2329" fontSize="17" fontWeight="800" fontFamily="Segoe UI, system-ui, sans-serif">
            {badgeText}
          </text>
        </g>
      )}

      <StateFxOverlay state={state} />
    </svg>
  );
};
