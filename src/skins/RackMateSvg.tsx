import React from "react";
import type { MascotState } from "../types/rom";
import { StateFxOverlay } from "./StateFxOverlay";

interface Props {
  state: MascotState;
  alertCount: number;
  lookX?: number;
  lookY?: number;
}

export const RackMateSvg: React.FC<Props> = ({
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
        <filter id="rack-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="rack-cone" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stopColor="#6bf5c5" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#6bf5c5" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      {/* Shadow */}
      <ellipse cx="110" cy="186" rx="54" ry="7" fill="#090d11" opacity="0.55" />

      {/* Soundwaves on Call */}
      {isCall && (
        <g filter="url(#rack-glow)" stroke={glowColor} fill="none" strokeLinecap="round">
          <path d="M 32 100 Q 22 118 32 136" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 19 90 Q 7 118 19 146" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <path d="M 188 100 Q 198 118 188 136" strokeWidth="3.5" className={isHold ? "opacity-40" : "anim-wave"} />
          <path d="M 201 90 Q 213 118 201 146" strokeWidth="3" className={isHold ? "opacity-25" : "anim-wave-delay"} />
          <g transform="translate(160, 52)">
            <rect x="0" y="0" width="8" height="12" rx="4" fill={glowColor} stroke="none" />
            <path d="M -3 7 A 7 7 0 0 0 11 7 M 4 14 L 4 18 M 1 18 L 7 18" strokeWidth="2" />
          </g>
        </g>
      )}

      {/* Little RJ45 Ethernet-plug Tail */}
      <g>
        <path d="M 54 116 C 36 116 32 104 34 88" fill="none" stroke="#4c5b67" strokeWidth="4.5" strokeLinecap="round" />
        <rect x="27" y="76" width="13" height="14" rx="2.5" fill="#8ba89a" stroke="#1b2329" strokeWidth="2.5" />
        <line x1="30" y1="79" x2="30" y2="83" stroke="#1b2329" strokeWidth="1.5" />
        <line x1="33.5" y1="79" x2="33.5" y2="83" stroke="#1b2329" strokeWidth="1.5" />
        <line x1="37" y1="79" x2="37" y2="83" stroke="#1b2329" strokeWidth="1.5" />
      </g>

      {/* Top Amber Fault Beacon on ALERT */}
      {isAlert && (
        <g filter="url(#rack-glow)" transform="translate(101, 56)">
          <rect x="1" y="16" width="16" height="5" rx="2" fill="#4c5b67" stroke="#1b2329" strokeWidth="2" />
          <path d="M 3 16 L 3 9 A 6 6 0 0 1 15 9 L 15 16 Z" fill="#ffb347" stroke="#ffd28a" strokeWidth="1.5" />
          <line x1="9" y1="-2" x2="9" y2="2" stroke="#ffb347" strokeWidth="2" strokeLinecap="round" />
          <line x1="-2" y1="4" x2="1" y2="6" stroke="#ffb347" strokeWidth="2" strokeLinecap="round" />
          <line x1="20" y1="4" x2="17" y2="6" stroke="#ffb347" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}

      {/* 3D Top Chassis Depth */}
      <polygon
        points="48,88 64,76 156,76 172,88"
        fill="#465460"
        stroke="#1b2329"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />

      {/* Left & Right 1U Rack Ears with mounting holes */}
      <rect x="44" y="88" width="14" height="58" rx="4" fill="#5e6f7d" stroke="#1b2329" strokeWidth="3" />
      <circle cx="51" cy="100" r="2.5" fill="#1b2329" />
      <circle cx="51" cy="134" r="2.5" fill="#1b2329" />

      <rect x="162" y="88" width="14" height="58" rx="4" fill="#5e6f7d" stroke="#1b2329" strokeWidth="3" />
      <circle cx="169" cy="100" r="2.5" fill="#1b2329" />
      <circle cx="169" cy="134" r="2.5" fill="#1b2329" />

      {/* Main 1U Faceplate */}
      <rect x="56" y="86" width="108" height="62" rx="8" fill="#3a4752" stroke="#1b2329" strokeWidth="3.5" />

      {/* Dark OLED Front Screen */}
      <rect x="65" y="94" width="90" height="39" rx="6" fill="#182228" stroke="#1b2329" strokeWidth="2.5" />

      {/* Bottom Sage Accent Bezel + Blinking Status LED Strip */}
      <rect x="65" y="138" width="54" height="5" rx="2.5" fill="#8ba89a" />
      <g filter="url(#rack-glow)">
        <circle cx="131" cy="140.5" r="2.6" fill={isAlert || isHold ? "#ffb347" : "#6bf5c5"} />
        <circle cx="140" cy="140.5" r="2.6" fill={isScan ? "#5ce1e6" : "#6bf5c5"} className="anim-wave" />
        <circle cx="149" cy="140.5" r="2.6" fill={isAlert ? "#ffb347" : "#8ba89a"} />
      </g>

      {/* OLED Pixel Expressions */}
      <g
        filter="url(#rack-glow)"
        style={{
          transform: `translate(${ex}px, ${ey}px)`,
          transition: "transform 160ms ease-out",
        }}
      >
        {(state === "idle" || state === "on_call" || isCelebrate) && (
          <g className="anim-blink" stroke={glowColor} strokeWidth="3.2" fill="none" strokeLinecap="round">
            <path d="M 84 115 L 90 108 L 96 115" />
            <path d="M 124 115 L 130 108 L 136 115" />
            <path d="M 103 119 Q 110 125 117 119" />
          </g>
        )}

        {isThink && (
          <g fill="#5ce1e6">
            <rect x="87" y="106" width="10" height="10" rx="2.5" />
            <rect x="123" y="106" width="10" height="10" rx="2.5" />
          </g>
        )}

        {isSleep && (
          <g stroke="#5ce1e6" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.7">
            <path d="M 84 114 Q 90 118 96 114" />
            <path d="M 124 114 Q 130 118 136 114" />
          </g>
        )}

        {isScan && (
          <g fill="#6bf5c5">
            <rect x="85" y="106" width="12" height="12" rx="3" />
            <rect x="123" y="106" width="12" height="12" rx="3" />
          </g>
        )}

        {isAlert && (
          <g fill="#6bf5c5">
            <rect x="84" y="104" width="13" height="14" rx="3" />
            <rect x="123" y="104" width="13" height="14" rx="3" />
            <rect x="106" y="119" width="8" height="8" rx="3" />
          </g>
        )}

        {isHold && (
          <g fill="#ffb347">
            <rect x="101" y="104" width="5.5" height="19" rx="2" />
            <rect x="114" y="104" width="5.5" height="19" rx="2" />
          </g>
        )}

        {isSpeak && (
          <g fill="#6bf5c5">
            <rect x="92" y="107" width="4.5" height="14" rx="2" className="anim-speak-1" />
            <rect x="102" y="101" width="4.5" height="25" rx="2" className="anim-speak-2" />
            <rect x="112" y="104" width="4.5" height="19" rx="2" className="anim-speak-3" />
            <rect x="122" y="108" width="4.5" height="12" rx="2" className="anim-speak-1" />
          </g>
        )}

        {isFocus && (
          <g>
            <text
              x="110"
              y="118"
              textAnchor="middle"
              fill="#6bf5c5"
              fontSize="12"
              fontWeight="700"
              fontFamily="Consolas, monospace"
              letterSpacing="1.5"
            >
              MAINT
            </text>
          </g>
        )}
      </g>

      {/* Cute white floating gloved hands */}
      <path d="M 48 148 C 36 154 36 168 46 168 C 54 168 57 158 56 150 Z" fill="#eef3ee" stroke="#1b2329" strokeWidth="3" />
      <path
        d={
          isAlert
            ? "M 164 134 C 178 128 186 116 178 109 C 172 104 164 114 162 124 Z"
            : "M 172 148 C 184 154 184 168 174 168 C 166 168 163 158 164 150 Z"
        }
        fill="#eef3ee"
        stroke="#1b2329"
        strokeWidth="3"
      />

      {/* Headphones on Call */}
      {isCall && (
        <g>
          <path d="M 54 114 C 54 58 166 58 166 114" fill="none" stroke="#8ba89a" strokeWidth="7" strokeLinecap="round" />
          <rect x="43" y="98" width="16" height="34" rx="8" fill="#526560" stroke="#1b2329" strokeWidth="3" />
          <ellipse cx="50" cy="115" rx="4" ry="10" fill={glowColor} filter="url(#rack-glow)" />
          <rect x="161" y="98" width="16" height="34" rx="8" fill="#526560" stroke="#1b2329" strokeWidth="3" />
          <ellipse cx="170" cy="115" rx="4" ry="10" fill={glowColor} filter="url(#rack-glow)" />
        </g>
      )}

      {/* Holo-Radar Beam on SCANNING */}
      {isScan && (
        <g filter="url(#rack-glow)" className="anim-radar-sweep">
          <polygon points="128,112 204,70 204,154" fill="url(#rack-cone)" />
          <path d="M 152 99 Q 160 112 152 125" fill="none" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.65" />
          <path d="M 176 85 Q 186 112 176 139" fill="none" stroke="#6bf5c5" strokeWidth="1.3" opacity="0.7" />
          <line x1="130" y1="112" x2="202" y2="112" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.6" />
        </g>
      )}

      {/* Alert Badge */}
      {isAlert && (
        <g filter="url(#rack-glow)" transform="translate(154, 52)" className="anim-pop-in">
          <rect x="0" y="0" width="40" height="32" rx="9" fill="#ffb347" stroke="#ffd28a" strokeWidth="1.5" />
          <polygon points="8,30 14,30 5,38" fill="#ffb347" />
          <text
            x="20"
            y="22"
            textAnchor="middle"
            fill="#1b2329"
            fontSize="16"
            fontWeight="800"
            fontFamily="Segoe UI, system-ui, sans-serif"
          >
            {badgeText}
          </text>
        </g>
      )}

      <StateFxOverlay state={state} />
    </svg>
  );
};
