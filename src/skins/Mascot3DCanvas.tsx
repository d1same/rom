import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import type { MascotState, OrbColorPreset } from "../types/rom";
import { createKiboPebble } from "./mascot3d/kiboPebble";

export type MascotTrick = "spin360" | "flip360" | "stretch" | "peek" | "dance";

interface Mascot3DCanvasProps {
  state: MascotState;
  orbColor?: OrbColorPreset;
  size?: number;
  lookX: number;
  lookY: number;
  audioLevel?: number;
  trickSignal?: { trick: MascotTrick; nonce: number } | null;
  squishNonce?: number;
  orbitDrag?: boolean;
  onWebGlError?: () => void;
}

export const Mascot3DCanvas: React.FC<Mascot3DCanvasProps> = ({
  state,
  orbColor = "cyan",
  size = 136,
  lookX,
  lookY,
  audioLevel = 0,
  trickSignal,
  squishNonce = 0,
  orbitDrag = false,
  onWebGlError,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const initialSizeRef = useRef(size);
  const propsRef = useRef({ state, orbColor, lookX, lookY, audioLevel });
  propsRef.current = { state, orbColor, lookX, lookY, audioLevel };

  const trickRef = useRef<{ trick: MascotTrick; start: number } | null>(null);
  const squishStartRef = useRef<number>(0);
  const userOrbitYawRef = useRef<number>(0);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const trickNonce = trickSignal?.nonce ?? null;

  useEffect(() => {
    if (trickSignal && trickNonce !== null) {
      trickRef.current = { trick: trickSignal.trick, start: performance.now() };
    }
  }, [trickNonce, trickSignal]);

  useEffect(() => {
    if (squishNonce > 0) {
      squishStartRef.current = performance.now();
    }
  }, [squishNonce]);

  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.setSize(size, size);
    }
  }, [size]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
    } catch {
      onWebGlError?.();
      return;
    }

    rendererRef.current = renderer;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(initialSizeRef.current, initialSizeRef.current);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.NoToneMapping;
    container.replaceChildren(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      onWebGlError?.();
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0, 0.02, 4.25);
    camera.lookAt(0, 0, 0);

    const pivot = new THREE.Group();
    const pebble = createKiboPebble();
    pivot.add(pebble.group);
    scene.add(pivot);

    let smoothYaw = 0;
    let smoothPitch = 0;
    let smoothEyeX = 0;
    let smoothEyeY = 0;
    let lastFrameMs = performance.now();
    let rafId = 0;
    const t0 = performance.now();
    const reducedMotionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let prefersReduced = reducedMotionQuery?.matches ?? false;
    let paused = document.hidden;

    const renderFrame = (now: number) => {
      const dt = Math.min((now - lastFrameMs) * 0.001, 0.08);
      lastFrameMs = now;
      const t = prefersReduced ? 0 : (now - t0) * 0.001;
      const { state: st, orbColor: colorPreset, lookX: lx, lookY: ly, audioLevel: liveAudio } =
        propsRef.current;

      const targetYaw = (st === "sleeping" ? 0 : lx * 0.18) + userOrbitYawRef.current;
      const targetPitch = st === "sleeping" ? 0.04 : ly * 0.10;
      smoothYaw += (targetYaw - smoothYaw) * 0.12;
      smoothPitch += (targetPitch - smoothPitch) * 0.12;
      smoothEyeX += (lx - smoothEyeX) * 0.16;
      smoothEyeY += (ly - smoothEyeY) * 0.16;

      let posY = 0;
      let extraPitch = 0;
      let scale = 1;

      if (!prefersReduced) {
        if (st === "alert") {
          posY = Math.abs(Math.sin(t * 5.2)) * 0.10;
        } else if (st === "celebrate") {
          posY = Math.abs(Math.sin(t * 4.5)) * 0.14;
        } else if (st === "sleeping") {
          posY = -0.05;
        }
      } else if (st === "sleeping") {
        posY = -0.05;
      }

      let activeTrick: { trick: MascotTrick; progress: number } | null = null;
      if (trickRef.current && !prefersReduced) {
        const elapsed = (now - trickRef.current.start) * 0.001;
        const tr = trickRef.current.trick;
        const dur = tr === "dance" ? 1.4 : 1.05;
        if (elapsed >= dur) {
          trickRef.current = null;
        } else {
          const p = elapsed / dur;
          activeTrick = { trick: tr, progress: p };
          const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          if (tr === "flip360") extraPitch -= ease * Math.PI * 2;
        }
      }

      if (squishStartRef.current > 0 && !prefersReduced) {
        const se = (now - squishStartRef.current) * 0.001;
        if (se < 0.34) {
          scale *= 1 + Math.exp(-se * 11) * Math.sin(se * 24) * 0.09;
        } else {
          squishStartRef.current = 0;
        }
      }

      pivot.position.set(0, posY, 0);
      pivot.rotation.set(smoothPitch + extraPitch, smoothYaw, 0);
      pivot.scale.setScalar(scale);

      pebble.update(dt, t, st, liveAudio, colorPreset, smoothEyeX, smoothEyeY, activeTrick);
      renderer.render(scene, camera);
    };

    const animate = (now: number) => {
      if (paused) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(animate);
      renderFrame(now);
    };

    const startLoop = () => {
      if (!paused && rafId === 0) {
        lastFrameMs = performance.now();
        rafId = window.requestAnimationFrame(animate);
      }
    };

    const onVisibility = () => {
      paused = document.hidden;
      if (paused && rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else {
        startLoop();
      }
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      prefersReduced = ev.matches;
    };

    document.addEventListener("visibilitychange", onVisibility);
    reducedMotionQuery?.addEventListener("change", onMotionChange);
    renderFrame(performance.now());
    startLoop();

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      reducedMotionQuery?.removeEventListener("change", onMotionChange);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      rendererRef.current = null;
      pebble.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [onWebGlError]);

  return (
    <div
      ref={hostRef}
      style={{ width: size, height: size }}
      onPointerDown={(e) => {
        if (!orbitDrag) return;
        dragRef.current = { active: true, lastX: e.clientX };
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!orbitDrag || !dragRef.current.active) return;
        const dx = e.clientX - dragRef.current.lastX;
        dragRef.current.lastX = e.clientX;
        userOrbitYawRef.current += dx * 0.015;
      }}
      onPointerUp={() => {
        dragRef.current.active = false;
      }}
      onDoubleClick={() => {
        if (orbitDrag) userOrbitYawRef.current = 0;
      }}
      className={`flex items-center justify-center ${orbitDrag ? "cursor-grab active:cursor-grabbing" : ""}`}
    />
  );
};
