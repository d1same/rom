import React from "react";
import type { MascotState } from "../types/rom";

interface Props {
  state: MascotState;
  alertCount: number;
}

export const RomClassicSvg: React.FC<Props> = ({ state, alertCount }) => {
  const isHold = state === "on_hold";
  const isCall = state === "on_call" || isHold;
  const isAlert = state === "alert";
  const isScan = state === "scanning";
  const isSpeak = state === "speaking";
  const isFocus = state === "focus_sprint";
  const isCelebrate = state === "celebrate";

  const glowColor = isHold || isAlert ? "#ffb347" : "#6bf5c5";
  const badgeText = alertCount > 9 ? "9+" : String(Math.max(1, alertCount));

  return (
    <svg viewBox="0 0 220 210" className="w-full h-full overflow-visible">
      <defs>
        <filter id="rom-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="rom-screen" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#1c272c" />
          <stop offset="100%" stopColor="#263b3a" />
        </linearGradient>
        <linearGradient id="rom-radar-cone" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stopColor="#6bf5c5" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#6bf5c5" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      {/* Floating ground shadow */}
      <ellipse cx="110" cy="192" rx="46" ry="7" fill="#090d11" opacity="0.55" />

      {/* Soundwaves on Call / Hold */}
      {isCall && (
        <g filter="url(#rom-glow)" stroke={isHold ? "#ffb347" : "#6bf5c5"} fill="none" strokeLinecap="round">
          <path d="M 38 106 Q 28 122 38 138" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 25 97 Q 11 122 25 147" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <path d="M 182 106 Q 192 122 182 138" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 195 97 Q 209 122 195 147" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          {/* Floating mic icon */}
          <g transform="translate(154, 48)">
            <rect x="0" y="0" width="8" height="13" rx="4" fill={isHold ? "#ffb347" : "#6bf5c5"} stroke="none" />
            <path d="M -3 8 A 7 7 0 0 0 11 8 M 4 15 L 4 19 M 1 19 L 7 19" strokeWidth="2" />
          </g>
        </g>
      )}

      {/* Wi-Fi Antenna */}
      {!isCall && (
        <g>
          <path d="M 102 68 L 104 54" stroke="#8fa89b" strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="104" cy="52" r="3.5" fill="#9bc2b1" stroke="#1b2329" strokeWidth="1.5" />
          <path d="M 96 44 Q 104 37 112 44" fill="none" stroke="#9bc2b1" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M 90 36 Q 104 25 118 36" fill="none" stroke="#9bc2b1" strokeWidth="2.5" strokeLinecap="round" opacity="0.85" />
        </g>
      )}

      {/* Left stubby hand */}
      <path
        d="M 59 135 C 45 142 42 158 52 162 C 60 165 65 153 67 144 Z"
        fill="#e8eee6"
        stroke="#1b2329"
        strokeWidth="3"
        strokeLinejoin="round"
      />

      {/* Right stubby hand (raised on ALERT) */}
      {isAlert ? (
        <path
          d="M 155 130 C 168 124 178 112 171 104 C 165 98 156 108 152 118 Z"
          fill="#e8eee6"
          stroke="#1b2329"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M 155 136 C 169 142 174 156 164 161 C 156 164 151 153 150 144 Z"
          fill="#e8eee6"
          stroke="#1b2329"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      )}

      {/* Retro Mini-PC Shell (sage side depth) */}
      <rect
        x="58"
        y="66"
        width="96"
        height="100"
        rx="22"
        fill="#8ba89a"
        stroke="#1b2329"
        strokeWidth="3.5"
      />
      {/* Side cooling vents */}
      <line x1="65" y1="98" x2="73" y2="96" stroke="#425852" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="65" y1="106" x2="73" y2="104" stroke="#425852" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="65" y1="114" x2="73" y2="112" stroke="#425852" strokeWidth="2.5" strokeLinecap="round" />

      {/* Warm off-white front bezel */}
      <rect
        x="76"
        y="66"
        width="82"
        height="100"
        rx="20"
        fill="#e9efe7"
        stroke="#1b2329"
        strokeWidth="3.5"
      />

      {/* Dark glass CRT screen */}
      <rect
        x="85"
        y="76"
        width="64"
        height="60"
        rx="13"
        fill="url(#rom-screen)"
        stroke="#1b2329"
        strokeWidth="3"
      />
      {/* Subtle CRT glass reflection */}
      <path d="M 93 83 Q 112 80 137 83" stroke="#6bf5c5" strokeOpacity="0.16" strokeWidth="2" fill="none" strokeLinecap="round" />

      {/* Bottom floppy slot + power button */}
      <rect x="92" y="146" width="34" height="7" rx="3.5" fill="#9fb7aa" stroke="#1b2329" strokeWidth="2" />
      <circle cx="138" cy="149.5" r="4.5" fill="#9fb7aa" stroke="#1b2329" strokeWidth="2" />

      {/* === EXPRESSIONS ON CRT === */}
      <g filter="url(#rom-glow)" fill={glowColor}>
        {(state === "idle" || isCelebrate) && (
          <g className="anim-blink">
            <rect x="97" y="98" width="9" height="9" rx="2" />
            <rect x="128" y="98" width="9" height="9" rx="2" />
            <path d="M 109 112 Q 117 120 125 112" fill="none" stroke={glowColor} strokeWidth="3.5" strokeLinecap="round" />
          </g>
        )}

        {isScan && (
          <g>
            <rect x="98" y="100" width="8" height="6" rx="1.5" />
            <rect x="127" y="100" width="8" height="6" rx="1.5" />
            <rect x="111" y="114" width="12" height="3.5" rx="1.5" />
          </g>
        )}

        {isAlert && (
          <g>
            {/* Attentive eyebrows + wide pixel eyes + "o" mouth */}
            <path d="M 95 89 L 103 86" stroke="#6bf5c5" strokeWidth="2.8" strokeLinecap="round" />
            <path d="M 139 89 L 131 86" stroke="#6bf5c5" strokeWidth="2.8" strokeLinecap="round" />
            <rect x="97" y="94" width="10" height="14" rx="3" fill="#6bf5c5" />
            <rect x="127" y="94" width="10" height="14" rx="3" fill="#6bf5c5" />
            <rect x="113" y="113" width="8" height="9" rx="3.5" fill="#6bf5c5" />
          </g>
        )}

        {state === "on_call" && (
          <g>
            <rect x="97" y="100" width="9" height="9" rx="2" />
            <rect x="128" y="100" width="9" height="9" rx="2" />
            <rect x="111" y="114" width="12" height="3.5" rx="1.5" />
          </g>
        )}

        {isHold && (
          <g>
            {/* Amber pause bars */}
            <rect x="108" y="95" width="6" height="20" rx="2" fill="#ffb347" />
            <rect x="121" y="95" width="6" height="20" rx="2" fill="#ffb347" />
          </g>
        )}

        {isSpeak && (
          <g>
            <rect x="98" y="94" width="8" height="8" rx="2" />
            <rect x="128" y="94" width="8" height="8" rx="2" />
            {/* Live speaking equalizer mouth */}
            <rect x="106" y="109" width="4" height="12" rx="2" className="anim-speak-1" />
            <rect x="114" y="106" width="4" height="17" rx="2" className="anim-speak-2" />
            <rect x="122" y="109" width="4" height="12" rx="2" className="anim-speak-3" />
          </g>
        )}

        {isFocus && (
          <g>
            {/* Cute pixel focus glasses */}
            <rect x="92" y="94" width="21" height="15" rx="4" fill="none" stroke="#6bf5c5" strokeWidth="2.8" />
            <rect x="121" y="94" width="21" height="15" rx="4" fill="none" stroke="#6bf5c5" strokeWidth="2.8" />
            <line x1="113" y1="101" x2="121" y2="101" stroke="#6bf5c5" strokeWidth="2.8" />
            <rect x="100" y="99" width="5" height="5" rx="1" />
            <rect x="129" y="99" width="5" height="5" rx="1" />
            <path d="M 111 118 Q 117 122 123 118" fill="none" stroke="#6bf5c5" strokeWidth="2.6" strokeLinecap="round" />
          </g>
        )}
      </g>

      {/* Retro Headphones on Call / Hold */}
      {isCall && (
        <g>
          <path
            d="M 65 112 C 62 52 162 52 160 112"
            fill="none"
            stroke="#8ba89a"
            strokeWidth="8"
            strokeLinecap="round"
          />
          <path
            d="M 65 112 C 62 52 162 52 160 112"
            fill="none"
            stroke="#1b2329"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          {/* Left earcup */}
          <rect x="52" y="96" width="17" height="36" rx="8" fill="#526560" stroke="#1b2329" strokeWidth="3" />
          <ellipse cx="59" cy="114" rx="4.5" ry="10" fill={isHold ? "#ffb347" : "#6bf5c5"} filter="url(#rom-glow)" />
          {/* Right earcup */}
          <rect x="152" y="96" width="17" height="36" rx="8" fill="#526560" stroke="#1b2329" strokeWidth="3" />
          <ellipse cx="162" cy="114" rx="4.5" ry="10" fill={isHold ? "#ffb347" : "#6bf5c5"} filter="url(#rom-glow)" />
        </g>
      )}

      {/* Magnifying Holo-Radar Overlay on SCANNING */}
      {isScan && (
        <g>
          <g className="anim-radar-sweep">
            <polygon points="122,108 198,64 198,152" fill="url(#rom-radar-cone)" />
            <path d="M 145 96 Q 152 108 145 120" fill="none" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.6" />
            <path d="M 164 84 Q 174 108 164 132" fill="none" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.6" />
            <path d="M 182 72 Q 194 108 182 144" fill="none" stroke="#6bf5c5" strokeWidth="1.4" opacity="0.7" />
            <line x1="126" y1="108" x2="196" y2="108" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.65" />
            <line x1="126" y1="108" x2="194" y2="85" stroke="#6bf5c5" strokeWidth="1" opacity="0.45" />
            <line x1="126" y1="108" x2="194" y2="131" stroke="#6bf5c5" strokeWidth="1" opacity="0.45" />
          </g>
          {/* Magnifying glass */}
          <line x1="112" y1="120" x2="96" y2="139" stroke="#1b2329" strokeWidth="7" strokeLinecap="round" />
          <line x1="112" y1="120" x2="96" y2="139" stroke="#9ab0a7" strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="123" cy="106" r="19" fill="#6bf5c5" fillOpacity="0.22" stroke="#1b2329" strokeWidth="4.5" />
          <circle cx="123" cy="106" r="17" fill="none" stroke="#c8dad2" strokeWidth="2" />
        </g>
      )}

      {/* Alert Badge + Bell */}
      {isAlert && (
        <g filter="url(#rom-glow)">
          {/* Tiny amber bell */}
          <g transform="translate(132, 34)">
            <path d="M 10 4 C 5 4 3 8 3 13 L 1 16 L 19 16 L 17 13 C 17 8 15 4 10 4 Z" fill="#ffb347" />
            <circle cx="10" cy="18" r="2.2" fill="#ffb347" />
          </g>
          {/* Numbered amber speech bubble */}
          <g transform="translate(154, 62)">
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
        </g>
      )}

      {/* Celebrate pixel sparkles */}
      {isCelebrate && (
        <g filter="url(#rom-glow)" fill="#6bf5c5">
          <rect x="44" y="54" width="7" height="7" rx="1.5" />
          <rect x="172" y="48" width="8" height="8" rx="1.5" fill="#ffb347" />
          <rect x="180" y="82" width="6" height="6" rx="1.5" />
          <rect x="38" y="86" width="6" height="6" rx="1.5" fill="#5ce1e6" />
        </g>
      )}
    </svg>
  );
};
