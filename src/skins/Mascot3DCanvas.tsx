import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import type { MascotState, OrbColorPreset } from "../types/rom";
import { createJarvisOrb } from "./mascot3d/jarvisOrb";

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
  const propsRef = useRef({ state, orbColor, lookX, lookY, audioLevel });
  propsRef.current = { state, orbColor, lookX, lookY, audioLevel };

  const trickRef = useRef<{ trick: MascotTrick; start: number } | null>(null);
  const squishStartRef = useRef<number>(0);
  const userOrbitYawRef = useRef<number>(0);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });

  useEffect(() => {
    if (trickSignal) {
      trickRef.current = { trick: trickSignal.trick, start: performance.now() };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trickSignal?.nonce]);

  useEffect(() => {
    if (squishNonce > 0) {
      squishStartRef.current = performance.now();
    }
  }, [squishNonce]);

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

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(size, size);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    camera.position.set(0, 0.08, 4.75);
    camera.lookAt(0, 0, 0);

    const pivot = new THREE.Group();
    const orb = createJarvisOrb();
    pivot.add(orb.group);
    scene.add(pivot);

    let smoothYaw = 0;
    let smoothPitch = 0;
    let smoothEyeX = 0;
    let smoothEyeY = 0;
    let lastFrameMs = performance.now();
    let rafId = 0;
    const t0 = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min((now - lastFrameMs) * 0.001, 0.08);
      lastFrameMs = now;
      const t = (now - t0) * 0.001;
      const { state: st, orbColor: colorPreset, lookX: lx, lookY: ly, audioLevel: liveAudio } =
        propsRef.current;

      const targetYaw = (st === "sleeping" ? 0 : lx * 0.78) + userOrbitYawRef.current;
      const targetPitch = st === "sleeping" ? 0.08 : ly * 0.28;
      smoothYaw += (targetYaw - smoothYaw) * 0.12;
      smoothPitch += (targetPitch - smoothPitch) * 0.12;
      smoothEyeX += (lx - smoothEyeX) * 0.16;
      smoothEyeY += (ly - smoothEyeY) * 0.16;

      let posY = Math.sin(t * 2.1) * 0.07;
      let extraYaw = 0;
      let extraPitch = 0;
      let scale = 1;

      if (st === "alert") {
        posY = Math.abs(Math.sin(t * 5.6)) * 0.18;
      } else if (st === "celebrate") {
        extraYaw = (t * 3.4) % (Math.PI * 2);
        posY = Math.abs(Math.sin(t * 4.2)) * 0.16;
      } else if (st === "sleeping") {
        posY = -0.06 + Math.sin(t * 1.2) * 0.025;
      }

      let activeTrick: { trick: MascotTrick; progress: number } | null = null;
      if (trickRef.current) {
        const elapsed = (now - trickRef.current.start) * 0.001;
        const tr = trickRef.current.trick;
        const dur = tr === "dance" ? 1.5 : 1.1;
        if (elapsed >= dur) {
          trickRef.current = null;
        } else {
          const p = elapsed / dur;
          activeTrick = { trick: tr, progress: p };
          const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          if (tr === "spin360") extraYaw += ease * Math.PI * 2;
          else if (tr === "flip360") extraPitch -= ease * Math.PI * 2;
          else if (tr === "stretch") scale *= 1 + Math.sin(p * Math.PI) * 0.16;
          else if (tr === "dance") posY += Math.abs(Math.sin(p * Math.PI * 4)) * 0.18;
        }
      }

      if (squishStartRef.current > 0) {
        const se = (now - squishStartRef.current) * 0.001;
        if (se < 0.36) {
          scale *= 1 + Math.exp(-se * 10) * Math.sin(se * 26) * 0.12;
        } else {
          squishStartRef.current = 0;
        }
      }

      pivot.position.set(0, posY, 0);
      pivot.rotation.set(smoothPitch + extraPitch, smoothYaw + extraYaw, 0);
      pivot.scale.setScalar(scale);

      orb.update(dt, t, st, liveAudio, colorPreset, smoothEyeX, smoothEyeY, activeTrick);
      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      orb.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [size, onWebGlError]);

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
