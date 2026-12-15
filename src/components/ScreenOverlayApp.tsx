import React, { useEffect, useState } from "react";
import type { OverlayAnnotation, OverlayPayload } from "../types/rom";
import { onRomEvent } from "../lib/tauriApi";

/** Converts normalized (0..1) or pixel coordinates to viewport pixels cleanly. */
function toPx(val: number, maxDim: number): number {
  if (val >= 0 && val <= 1) return val * maxDim;
  return val;
}

export const ScreenOverlayApp: React.FC = () => {
  const [annotations, setAnnotations] = useState<OverlayAnnotation[]>([]);
  const [fading, setFading] = useState(false);
  const [vp, setVp] = useState({ w: window.innerWidth || 1920, h: window.innerHeight || 1080 });

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth || 1920, h: window.innerHeight || 1080 });
    window.addEventListener("resize", onResize);

    let disposed = false;
    let fadeTimer: number | null = null;
    let clearTimer: number | null = null;
    const unlisteners: Array<() => void> = [];

    void onRomEvent<OverlayPayload>("rom://overlay-annotations", (payload) => {
      if (fadeTimer) window.clearTimeout(fadeTimer);
      if (clearTimer) window.clearTimeout(clearTimer);

      if (!payload || !payload.items || payload.items.length === 0) {
        setAnnotations([]);
        setFading(false);
        return;
      }

      setFading(false);
      setAnnotations(payload.items);

      const dur = Math.max(1800, Math.min(30000, payload.durationMs || 7500));
      fadeTimer = window.setTimeout(() => setFading(true), dur - 550);
      clearTimer = window.setTimeout(() => {
        setAnnotations([]);
        setFading(false);
      }, dur);
    }).then((u) => {
      if (disposed) u();
      else unlisteners.push(u);
    });

    return () => {
      disposed = true;
      window.removeEventListener("resize", onResize);
      if (fadeTimer) window.clearTimeout(fadeTimer);
      if (clearTimer) window.clearTimeout(clearTimer);
      for (const u of unlisteners) u();
    };
  }, []);

  if (annotations.length === 0) {
    return <div className="w-screen h-screen bg-transparent pointer-events-none" />;
  }

  return (
    <div
      className={`w-screen h-screen bg-transparent pointer-events-none transition-opacity duration-500 ${
        fading ? "opacity-0" : "opacity-100"
      }`}
    >
      <svg
        width={vp.w}
        height={vp.h}
        viewBox={`0 0 ${vp.w} ${vp.h}`}
        className="w-full h-full overflow-visible"
      >
        <defs>
          <filter id="jarvisGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <marker
            id="jarvisArrowHead"
            markerWidth="10"
            markerHeight="10"
            refX="7"
            refY="3.5"
            orient="auto"
          >
            <polygon points="0 0, 9 3.5, 0 7" fill="#3ce8ff" />
          </marker>
          <marker
            id="jarvisArrowHeadAmber"
            markerWidth="10"
            markerHeight="10"
            refX="7"
            refY="3.5"
            orient="auto"
          >
            <polygon points="0 0, 9 3.5, 0 7" fill="#ffb84d" />
          </marker>
        </defs>

        {annotations.map((item, idx) => {
          const color = item.color || "#3ce8ff";
          const isAmber = color.toLowerCase().includes("ffb") || color.toLowerCase().includes("amber");

          if (item.kind === "ring") {
            const cx = toPx(item.x, vp.w);
            const cy = toPx(item.y, vp.h);
            const r = item.radius && item.radius > 4 ? item.radius : 44;
            const labelWidth = Math.min(vp.w - 16, Math.max(108, (item.label?.length ?? 0) * 7.6 + 24));
            const labelX = cx + r + 14 + labelWidth <= vp.w - 8
              ? cx + r + 14 : Math.max(8, cx - r - 14 - labelWidth);
            const labelY = Math.max(8, Math.min(vp.h - 38, cy - 14));

            return (
              <g key={idx} filter="url(#jarvisGlow)">
                {/* Expanding outer sonar pulse */}
                <circle cx={cx} cy={cy} r={r} fill="none" stroke={color} strokeWidth="2" opacity="0.55">
                  <animate attributeName="r" from={r * 0.85} to={r * 1.65} dur="1.7s" repeatCount="indefinite" />
                  <animate attributeName="opacity" from="0.7" to="0" dur="1.7s" repeatCount="indefinite" />
                </circle>
                {/* Rotating HUD dashed outer reticle */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke={color}
                  strokeWidth="3"
                  strokeDasharray="16 9"
                >
                  <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from={`0 ${cx} ${cy}`}
                    to={`360 ${cx} ${cy}`}
                    dur="7s"
                    repeatCount="indefinite"
                  />
                </circle>
                {/* Inner crisp glowing ring */}
                <circle cx={cx} cy={cy} r={r * 0.72} fill="none" stroke="#ffffff" strokeWidth="1.5" opacity="0.85" />
                {item.label && (
                  <g transform={`translate(${labelX}, ${labelY})`}>
                    <rect
                      x="0"
                      y="0"
                      rx="7"
                      ry="7"
                      width={labelWidth}
                      height="30"
                      fill="rgba(10, 18, 28, 0.88)"
                      stroke={color}
                      strokeWidth="1.4"
                    />
                    <text
                      x="12"
                      y="19"
                      fill="#e8fbff"
                      fontSize="13"
                      fontWeight="600"
                      fontFamily="Segoe UI, system-ui, sans-serif"
                    >
                      {item.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          if (item.kind === "arrow") {
            const x1 = toPx(item.x, vp.w);
            const y1 = toPx(item.y, vp.h);
            const x2 = toPx(item.x2 ?? item.x + 0.08, vp.w);
            const y2 = toPx(item.y2 ?? item.y + 0.06, vp.h);
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2 - 28;
            return (
              <g key={idx} filter="url(#jarvisGlow)">
                <path
                  d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
                  fill="none"
                  stroke={color}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  markerEnd={isAmber ? "url(#jarvisArrowHeadAmber)" : "url(#jarvisArrowHead)"}
                />
                {item.label && (
                  <g transform={`translate(${x1 - 12}, ${y1 - 38})`}>
                    <rect
                      x="0"
                      y="0"
                      rx="7"
                      ry="7"
                      width={Math.max(104, item.label.length * 7.5 + 24)}
                      height="28"
                      fill="rgba(10, 18, 28, 0.88)"
                      stroke={color}
                      strokeWidth="1.3"
                    />
                    <text
                      x="12"
                      y="18"
                      fill="#e8fbff"
                      fontSize="12.5"
                      fontWeight="600"
                      fontFamily="Segoe UI, system-ui, sans-serif"
                    >
                      {item.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          if (item.kind === "box") {
            const bx = toPx(item.x, vp.w);
            const by = toPx(item.y, vp.h);
            const bw = toPx(item.width ?? 0.16, vp.w);
            const bh = toPx(item.height ?? 0.09, vp.h);
            const c = 16;
            return (
              <g key={idx} filter="url(#jarvisGlow)">
                <rect
                  x={bx}
                  y={by}
                  width={bw}
                  height={bh}
                  rx="8"
                  fill="rgba(60, 232, 255, 0.08)"
                  stroke={color}
                  strokeWidth="1.5"
                  strokeDasharray="6 6"
                />
                {/* Sci-fi glowing corner brackets */}
                <path
                  d={`M ${bx} ${by + c} L ${bx} ${by} L ${bx + c} ${by}
                      M ${bx + bw - c} ${by} L ${bx + bw} ${by} L ${bx + bw} ${by + c}
                      M ${bx} ${by + bh - c} L ${bx} ${by + bh} L ${bx + c} ${by + bh}
                      M ${bx + bw - c} ${by + bh} L ${bx + bw} ${by + bh} L ${bx + bw} ${by + bh - c}`}
                  fill="none"
                  stroke={color}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
                {item.label && (
                  <g transform={`translate(${bx}, ${Math.max(8, by - 36)})`}>
                    <rect
                      x="0"
                      y="0"
                      rx="6"
                      ry="6"
                      width={Math.max(104, item.label.length * 7.5 + 22)}
                      height="28"
                      fill="rgba(10, 18, 28, 0.9)"
                      stroke={color}
                      strokeWidth="1.3"
                    />
                    <text
                      x="11"
                      y="18"
                      fill="#e8fbff"
                      fontSize="12.5"
                      fontWeight="600"
                      fontFamily="Segoe UI, system-ui, sans-serif"
                    >
                      {item.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          // Callout card
          const cx = toPx(item.x, vp.w);
          const cy = toPx(item.y, vp.h);
          const txt = item.label || "Rom HUD";
          return (
            <g key={idx} filter="url(#jarvisGlow)" transform={`translate(${cx}, ${cy})`}>
              <rect
                x="0"
                y="0"
                rx="9"
                ry="9"
                width={Math.max(140, txt.length * 7.8 + 28)}
                height="36"
                fill="rgba(10, 18, 28, 0.92)"
                stroke={color}
                strokeWidth="1.6"
              />
              <circle cx="15" cy="18" r="4.5" fill={color} />
              <text
                x="28"
                y="22"
                fill="#ecfcff"
                fontSize="13"
                fontWeight="600"
                fontFamily="Segoe UI, system-ui, sans-serif"
              >
                {txt}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
