import React from "react";
import type { MascotState } from "../types/rom";
import { StateFxOverlay } from "./StateFxOverlay";

interface Props {
  state: MascotState;
  alertCount: number;
  lookX?: number;
  lookY?: number;
}

export const CyberRoverSvg: React.FC<Props> = ({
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
  const ex = (lookX * 4.5).toFixed(1);
  const ey = (lookY * 3).toFixed(1);

  return (
    <svg viewBox="0 0 220 210" className="w-full h-full overflow-visible">
      <defs>
        <filter id="rov-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="rov-cone" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stopColor="#6bf5c5" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#6bf5c5" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      <ellipse cx="110" cy="190" rx="44" ry="7" fill="#090d11" className="anim-shadow" />

      {/* Soundwaves on Call */}
      {isCall && (
        <g filter="url(#rov-glow)" stroke={glowColor} fill="none" strokeLinecap="round">
          <path d="M 42 98 Q 32 114 42 130" strokeWidth="3.5" className={isHold ? "opacity-35" : "anim-wave"} />
          <path d="M 29 88 Q 16 114 29 140" strokeWidth="3" className={isHold ? "opacity-20" : "anim-wave-delay"} />
          <path d="M 178 98 Q 188 114 178 130" strokeWidth="3.5" className={isHold ? "opacity-35" : "anim-wave"} />
          <path d="M 191 88 Q 204 114 191 140" strokeWidth="3" className={isHold ? "opacity-20" : "anim-wave-delay"} />
          <g transform="translate(154, 146)" className="anim-pop-in">
            <rect x="0" y="0" width="8" height="12" rx="4" fill={glowColor} stroke="none" />
            <path d="M -3 7 A 7 7 0 0 0 11 7 M 4 14 L 4 18 M 1 18 L 7 18" strokeWidth="2" />
          </g>
        </g>
      )}

      {/* Living Wagging Tail (fast on celebrate/alert, happy medium on idle, still on sleep) */}
      <g
        className={
          isCelebrate || isAlert
            ? "anim-wag-fast"
            : isSleep
              ? ""
              : "anim-wag"
        }
      >
        <path d="M 76 154 Q 58 148 56 136" fill="none" stroke="#8ba89a" strokeWidth="7.5" strokeLinecap="round" />
        <path d="M 76 154 Q 58 148 56 136" fill="none" stroke="#1b2329" strokeWidth="2.5" strokeLinecap="round" />
      </g>

      {/* Puppy Bot Body */}
      <rect x="82" y="132" width="56" height="44" rx="22" fill="#e8eee6" stroke="#1b2329" strokeWidth="3.5" />
      <ellipse cx="110" cy="146" rx="16" ry="12" fill="#8ba89a" stroke="#1b2329" strokeWidth="2.5" />

      {/* Paws */}
      <ellipse cx="92" cy="174" rx="10" ry="8" fill="#8ba89a" stroke="#1b2329" strokeWidth="3" />
      <ellipse cx="128" cy="174" rx="10" ry="8" fill="#8ba89a" stroke="#1b2329" strokeWidth="3" />

      {/* Waving raised paw on ALERT / CELEBRATE */}
      {(isAlert || isCelebrate) && (
        <g className="anim-hand-wave">
          <path
            d="M 136 142 C 152 134 164 120 156 112 C 149 106 140 118 134 128 Z"
            fill="#8ba89a"
            stroke="#1b2329"
            strokeWidth="3"
          />
        </g>
      )}

      {/* Smoothly Spring-Perking Ears */}
      <g
        style={{
          transformOrigin: "78px 82px",
          transform: isAlert || isCelebrate ? "rotate(46deg) translate(2px, -12px)" : isThink ? "rotate(18deg)" : "rotate(0deg)",
          transition: "transform 380ms cubic-bezier(0.34, 1.56, 0.64, 1)",
        }}
      >
        <path d="M 74 82 C 56 84 52 114 66 118 C 76 121 80 104 80 92 Z" fill="#8ba89a" stroke="#1b2329" strokeWidth="3.5" />
        {(isAlert || isCelebrate) && (
          <ellipse cx="68" cy="99" rx="5" ry="10" fill="#6bf5c5" opacity="0.6" />
        )}
      </g>

      <g
        style={{
          transformOrigin: "142px 82px",
          transform:
            isAlert || isCelebrate || isScan
              ? "rotate(-48deg) translate(-2px, -12px)"
              : isThink
                ? "rotate(-26deg)"
                : "rotate(0deg)",
          transition: "transform 380ms cubic-bezier(0.34, 1.56, 0.64, 1)",
        }}
      >
        <path d="M 146 82 C 164 84 168 114 154 118 C 144 121 140 104 140 92 Z" fill="#8ba89a" stroke="#1b2329" strokeWidth="3.5" />
        {(isAlert || isScan || isCelebrate) && (
          <ellipse cx="152" cy="99" rx="5" ry="10" fill="#6bf5c5" opacity="0.6" />
        )}
      </g>

      {/* Rounded Head */}
      <rect x="70" y="64" width="80" height="72" rx="30" fill="#e8eee6" stroke="#1b2329" strokeWidth="3.5" />
      <path d="M 94 64 L 126 64 L 122 78 L 98 78 Z" fill="#8ba89a" stroke="#1b2329" strokeWidth="2.5" />

      {/* Dark Glass Visor */}
      <rect x="80" y="80" width="60" height="44" rx="18" fill="#1e292e" stroke="#1b2329" strokeWidth="3" />

      {/* Live Eye-Tracked Visor Expressions */}
      <g
        filter="url(#rov-glow)"
        style={{
          transform: `translate(${ex}px, ${ey}px)`,
          transition: "transform 160ms ease-out",
        }}
      >
        {(state === "idle" || state === "on_call") && (
          <g className="anim-blink" stroke={glowColor} strokeWidth="3.2" fill="none" strokeLinecap="round">
            <path d="M 91 102 Q 97 94 103 102" />
            <path d="M 117 102 Q 123 94 129 102" />
            <path d="M 104 110 Q 107 115 110 110 Q 113 115 116 110" strokeWidth="2.5" />
            <circle cx="110" cy="107" r="2.2" fill={glowColor} stroke="none" />
          </g>
        )}

        {isThink && (
          <g fill="#5ce1e6">
            <circle cx="98" cy="99" r="4.5" />
            <circle cx="122" cy="99" r="4.5" />
            <circle cx="110" cy="108" r="2.2" />
            <path d="M 105 113 Q 110 111 115 113" fill="none" stroke="#5ce1e6" strokeWidth="2.4" strokeLinecap="round" />
          </g>
        )}

        {isScan && (
          <g fill="#6bf5c5">
            <path d="M 90 96 L 105 101 Q 100 110 91 106 Z" />
            <path d="M 130 96 L 115 101 Q 120 110 129 106 Z" />
          </g>
        )}

        {isAlert && (
          <g fill="#6bf5c5">
            <ellipse cx="97" cy="99" rx="5.5" ry="7" />
            <ellipse cx="123" cy="99" rx="5.5" ry="7" />
            <ellipse cx="110" cy="113" rx="3.8" ry="5" />
          </g>
        )}

        {isHold && (
          <g fill="#ffb347">
            <rect x="101" y="93" width="5.5" height="18" rx="2" className="anim-wave" />
            <rect x="114" y="93" width="5.5" height="18" rx="2" className="anim-wave-delay" />
          </g>
        )}

        {isSpeak && (
          <g fill="#6bf5c5">
            <circle cx="97" cy="94" r="4" />
            <circle cx="123" cy="94" r="4" />
            <rect x="97" y="106" width="3.5" height="10" rx="1.5" className="anim-speak-1" />
            <rect x="104" y="103" width="3.5" height="15" rx="1.5" className="anim-speak-2" />
            <rect x="111" y="105" width="3.5" height="12" rx="1.5" className="anim-speak-3" />
            <rect x="118" y="106" width="3.5" height="10" rx="1.5" className="anim-speak-4" />
          </g>
        )}

        {isFocus && (
          <g stroke="#6bf5c5" strokeWidth="2.5" fill="none" className="anim-pop-in">
            <circle cx="97" cy="101" r="8" />
            <circle cx="123" cy="101" r="8" />
            <line x1="105" y1="101" x2="115" y2="101" />
          </g>
        )}

        {isCelebrate && (
          <g stroke="#6bf5c5" strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d="M 90 103 L 97 95 L 104 103" />
            <path d="M 116 103 L 123 95 L 130 103" />
            <path d="M 103 109 Q 110 119 117 109 Z" fill="#6bf5c5" />
          </g>
        )}

        {isSleep && (
          <g stroke="#5ce1e6" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.72">
            <path d="M 91 102 Q 97 106 103 102" />
            <path d="M 117 102 Q 123 106 129 102" />
          </g>
        )}
      </g>

      {/* Headphones pop-in on Call */}
      {isCall && (
        <g className="anim-pop-in">
          <path d="M 68 104 C 66 52 154 52 152 104" fill="none" stroke="#8ba89a" strokeWidth="7" strokeLinecap="round" />
          <rect x="57" y="90" width="15" height="30" rx="7.5" fill={glowColor} stroke="#1b2329" strokeWidth="2.8" filter="url(#rov-glow)" />
          <rect x="148" y="90" width="15" height="30" rx="7.5" fill={glowColor} stroke="#1b2329" strokeWidth="2.8" filter="url(#rov-glow)" />
        </g>
      )}

      {/* Sweeping Visor Holo-Radar Cone on SCANNING */}
      {isScan && (
        <g filter="url(#rov-glow)" className="anim-radar-sweep">
          <polygon points="124,102 198,64 198,142" fill="url(#rov-cone)" />
          <ellipse cx="192" cy="103" rx="14" ry="38" fill="#6bf5c5" fillOpacity="0.16" stroke="#6bf5c5" strokeWidth="1.8" />
          <ellipse cx="192" cy="103" rx="8" ry="22" fill="none" stroke="#6bf5c5" strokeWidth="1.2" opacity="0.7" />
        </g>
      )}

      {/* Alert Badge + Ringing Bell */}
      {isAlert && (
        <g filter="url(#rov-glow)" transform="translate(148, 52)" className="anim-pop-in">
          <rect x="0" y="8" width="36" height="32" rx="9" fill="#ffb347" stroke="#ffd28a" strokeWidth="1.5" />
          <polygon points="8,38 14,38 5,46" fill="#ffb347" />
          <text x="18" y="30" textAnchor="middle" fill="#1b2329" fontSize="17" fontWeight="800" fontFamily="Segoe UI, system-ui, sans-serif">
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
