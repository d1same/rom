import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import type { MascotState, SkinId } from "../types/rom";
import { buildHeroMascotRig } from "./mascot3d/rigs";
import { createStudioEnvironment } from "./mascot3d/textures";

export type MascotTrick = "spin360" | "flip360" | "stretch" | "peek" | "dance";

interface Mascot3DCanvasProps {
  skin: SkinId;
  state: MascotState;
  alertCount?: number;
  size?: number;
  lookX: number;
  lookY: number;
  trickSignal?: { trick: MascotTrick; nonce: number } | null;
  squishNonce?: number;
  orbitDrag?: boolean;
  onWebGlError?: () => void;
}

export const Mascot3DCanvas: React.FC<Mascot3DCanvasProps> = ({
  skin,
  state,
  size = 136,
  lookX,
  lookY,
  trickSignal,
  squishNonce = 0,
  orbitDrag = false,
  onWebGlError,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef({ state, lookX, lookY });
  propsRef.current = { state, lookX, lookY };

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
    renderer.toneMappingExposure = 1.12;
    container.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    // Real PMREM Studio Softbox reflections for chrome, brushed titanium, gold & curved glass!
    const studioEnv = createStudioEnvironment(renderer);
    scene.environment = studioEnv.envMap;
    scene.environmentIntensity = 0.88;

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    camera.position.set(0, 0.14, 5.25);
    camera.lookAt(0, -0.04, 0);

    // Sculpted 3-Point + Rim Studio Lighting
    const hemi = new THREE.HemisphereLight(0xf6fffc, 0x1a2230, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.55);
    keyLight.position.set(2.8, 4.4, 4.6);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x6bf5c5, 1.15);
    rimLight.position.set(-3.4, 2.4, -2.8);
    scene.add(rimLight);

    const warmFill = new THREE.DirectionalLight(0xffdcb8, 0.45);
    warmFill.position.set(2.6, -1.8, 2.2);
    scene.add(warmFill);

    const rig = buildHeroMascotRig(skin);
    scene.add(rig.root);

    let smoothYaw = 0;
    let smoothPitch = 0;
    let smoothEyeX = 0;
    let smoothEyeY = 0;
    let lastFaceDrawMs = 0;
    let rafId = 0;
    const t0 = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const t = (now - t0) * 0.001;
      const { state: st, lookX: lx, lookY: ly } = propsRef.current;

      // Dynamic emissive accent per mascot state
      const glowHex =
        st === "alert" || st === "on_hold"
          ? 0xffb84d
          : st === "focus_sprint"
            ? 0x6bc4ff
            : st === "sleeping"
              ? 0x45605a
              : 0x5ef2c0;
      const glowIntensity = st === "sleeping" ? 0.4 : st === "celebrate" ? 2.3 : 1.75;
      for (const m of rig.emissiveMats) {
        m.color.setHex(glowHex);
        m.emissive.setHex(glowHex);
        m.emissiveIntensity = glowIntensity;
      }

      // Holographic status ring
      const ringMat = rig.alertRing.material as THREE.MeshStandardMaterial;
      const showRing =
        st === "alert" ||
        st === "scanning" ||
        st === "focus_sprint" ||
        st === "on_call" ||
        st === "celebrate";
      ringMat.opacity += ((showRing ? 0.72 : 0) - ringMat.opacity) * 0.12;
      ringMat.color.setHex(glowHex);
      ringMat.emissive.setHex(glowHex);
      rig.alertRing.rotation.z = t * 1.4;

      // Full-body 3D cursor yaw & pitch across ALL monitors!
      // Mouse left -> whole 3D body turns LEFT (~58°); Mouse right -> whole 3D body turns RIGHT!
      const targetYaw = (st === "sleeping" ? 0 : lx * 1.02) + userOrbitYawRef.current;
      const targetPitch = st === "sleeping" ? 0.22 : ly * 0.36;
      smoothYaw += (targetYaw - smoothYaw) * 0.12;
      smoothPitch += (targetPitch - smoothPitch) * 0.12;
      smoothEyeX += (lx - smoothEyeX) * 0.18;
      smoothEyeY += (ly - smoothEyeY) * 0.18;

      let posY = 0;
      let posX = 0;
      let extraYaw = 0;
      let extraPitch = 0;
      let extraRoll = 0;
      let sx = 1;
      let sy = 1;
      let sz = 1;

      // Continuous full-body state choreography
      if (st === "alert") {
        const hop = Math.abs(Math.sin(t * 5.2));
        posY = hop * 0.34;
        extraYaw = Math.sin(t * 2.6) * 0.42;
        extraRoll = Math.sin(t * 5.2) * 0.12;
        sy = 0.94 + hop * 0.12;
        sx = 1.04 - hop * 0.06;
        sz = sx;
      } else if (st === "celebrate") {
        const jump = Math.abs(Math.sin(t * 4.4));
        posY = jump * 0.44;
        extraYaw = (t * 4.2) % (Math.PI * 2);
        sy = 0.92 + jump * 0.14;
        sx = 1.05 - jump * 0.07;
        sz = sx;
      } else if (st === "thinking") {
        posY = Math.sin(t * 2.4) * 0.10;
        extraYaw = Math.sin(t * 1.4) * 0.38;
        extraRoll = Math.sin(t * 1.4) * 0.10;
      } else if (st === "scanning") {
        posY = Math.sin(t * 3.0) * 0.08;
        extraYaw = Math.sin(t * 2.1) * 0.72;
        extraPitch = 0.10;
      } else if (st === "speaking") {
        const bounce = Math.abs(Math.sin(t * 7.5));
        posY = bounce * 0.14;
        extraRoll = Math.sin(t * 3.8) * 0.07;
      } else if (st === "focus_sprint") {
        posY = 0.08 + Math.sin(t * 3.2) * 0.08;
        extraPitch = 0.14;
      } else if (st === "on_call") {
        posY = Math.sin(t * 2.6) * 0.07;
        extraPitch = Math.sin(t * 3.2) * 0.12;
      } else if (st === "on_hold") {
        posX = Math.sin(t * 1.8) * 0.12;
        extraRoll = Math.sin(t * 1.8) * 0.12;
        extraYaw = Math.sin(t * 1.8) * 0.20;
      } else if (st === "sleeping") {
        posY = -0.14 + Math.sin(t * 1.4) * 0.04;
        sy = 0.93 + Math.sin(t * 1.4) * 0.035;
        sx = 1.05 - Math.sin(t * 1.4) * 0.025;
        sz = sx;
      } else {
        // Organic lively idle hover + gentle breathing sway
        posY = Math.sin(t * 2.1) * 0.10;
        posX = Math.sin(t * 1.05) * 0.05;
        extraRoll = Math.sin(t * 1.05) * 0.045;
        sy = 1 + Math.sin(t * 2.1) * 0.022;
        sx = 1 - Math.sin(t * 2.1) * 0.012;
        sz = sx;
      }

      // Full-body 3D Tricks (real 360° spin, 360° flip, dance, stretch, peek!)
      if (trickRef.current) {
        const elapsed = (now - trickRef.current.start) * 0.001;
        const tr = trickRef.current.trick;
        const dur =
          tr === "peek" ? 1.8 : tr === "dance" ? 1.5 : tr === "stretch" ? 1.25 : 1.1;
        if (elapsed >= dur) {
          trickRef.current = null;
        } else {
          const p = elapsed / dur;
          const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          if (tr === "spin360") {
            extraYaw += ease * Math.PI * 2;
            posY += Math.sin(p * Math.PI) * 0.32;
          } else if (tr === "flip360") {
            extraPitch -= ease * Math.PI * 2;
            posY += Math.sin(p * Math.PI) * 0.40;
          } else if (tr === "stretch") {
            const wave = Math.sin(p * Math.PI);
            sy *= 1 + wave * 0.22;
            sx *= 1 - wave * 0.11;
            sz *= 1 - wave * 0.11;
            posY += wave * 0.16;
          } else if (tr === "peek") {
            const sweep = Math.sin(p * Math.PI * 2);
            extraYaw += sweep * 0.96;
            posX += sweep * 0.16;
            extraRoll += -sweep * 0.11;
          } else if (tr === "dance") {
            const groove = Math.sin(p * Math.PI * 4);
            extraYaw += groove * 0.52;
            extraRoll += groove * 0.18;
            posY += Math.abs(groove) * 0.22;
          }
        }
      }

      // Click spring-squish feedback
      if (squishStartRef.current > 0) {
        const se = (now - squishStartRef.current) * 0.001;
        if (se < 0.42) {
          const damp = Math.exp(-se * 9) * Math.sin(se * 28);
          sx *= 1 + damp * 0.16;
          sy *= 1 - damp * 0.16;
          sz *= 1 + damp * 0.11;
        } else {
          squishStartRef.current = 0;
        }
      }

      rig.body.position.set(posX, posY, 0);
      rig.body.rotation.set(smoothPitch + extraPitch, smoothYaw + extraYaw, extraRoll);
      rig.body.scale.set(sx, sy, sz);

      // Head secondary lead (Cyber Rover & SysWizard)
      if (rig.head) {
        rig.head.rotation.y = smoothEyeX * 0.24;
        rig.head.rotation.x = smoothEyeY * 0.14;
      }

      // Smooth natural blinking curve (0 = open, 1 = closed)
      const blinkCycle = t % 4.3;
      const blinkAmt =
        st === "sleeping"
          ? 0.92
          : blinkCycle > 4.12
            ? Math.sin(((blinkCycle - 4.12) / 0.18) * Math.PI)
            : 0;

      // Update live animated OLED/CRT face screen (~24 FPS for whisper-quiet CPU)
      if (rig.faceScreen && now - lastFaceDrawMs > 40) {
        lastFaceDrawMs = now;
        rig.faceScreen.update(st, smoothEyeX, smoothEyeY, blinkAmt, t);
      }

      // Neo-Clip articulated 3D eyelids & expressive eyebrows
      if (rig.leftEyelid && rig.rightEyelid) {
        const lidAngle = -0.68 + blinkAmt * 0.92;
        rig.leftEyelid.rotation.x = lidAngle;
        rig.rightEyelid.rotation.x = lidAngle;
      }
      if (rig.leftBrow && rig.rightBrow) {
        const browRaise =
          st === "celebrate" ? 0.06 : st === "alert" ? 0.05 : st === "sleeping" ? -0.05 : 0;
        const browAngle =
          st === "focus_sprint" ? 0.34 : st === "thinking" ? -0.22 : st === "alert" ? -0.26 : -0.14;
        rig.leftBrow.position.y = 0.32 + browRaise;
        rig.rightBrow.position.y = 0.32 + browRaise + (st === "thinking" ? 0.04 : 0);
        rig.leftBrow.rotation.z = browAngle;
        rig.rightBrow.rotation.z = st === "thinking" ? 0.26 : -browAngle;
      }

      // 3D eye tracking for Neo-Clip & SysWizard
      if (rig.eyesGroup) {
        const baseX = rig.eyesBaseX ?? 0;
        rig.eyesGroup.position.x = baseX + smoothEyeX * 0.06;
      }
      if (!rig.leftEyelid && rig.leftEye && rig.rightEye) {
        const eyeScaleY = Math.max(0.14, 1 - blinkAmt * 0.86);
        rig.leftEye.scale.y = eyeScaleY;
        rig.rightEye.scale.y = eyeScaleY;
      }

      // Articulated arms
      if (rig.leftArm) {
        rig.leftArm.rotation.z =
          st === "celebrate"
            ? -2.0 + Math.sin(t * 11) * 0.36
            : Math.sin(t * 2.5) * 0.14;
        rig.leftArm.rotation.x = Math.sin(t * 2.0) * 0.10;
      }
      if (rig.rightArm) {
        rig.rightArm.rotation.z =
          st === "alert" || st === "celebrate"
            ? 2.0 + Math.sin(t * 12) * 0.40
            : -Math.sin(t * 2.5) * 0.14;
        rig.rightArm.rotation.x = -Math.sin(t * 2.0) * 0.10;
      }

      // Springy antenna sway
      if (rig.antenna) {
        rig.antenna.rotation.z = Math.sin(t * 3.1) * 0.12 - smoothEyeX * 0.16;
        rig.antenna.rotation.x = Math.cos(t * 2.3) * 0.08;
      }

      // Cyber Rover multi-segment wagging energy tail!
      if (rig.tailSegments && rig.tailSegments.length > 0) {
        const wagSpeed =
          st === "alert" || st === "celebrate" ? 16 : st === "sleeping" ? 0 : 7.5;
        rig.tailSegments.forEach((seg, idx) => {
          seg.rotation.z =
            wagSpeed > 0 ? Math.sin(t * wagSpeed - idx * 0.7) * (0.38 + idx * 0.16) : 0;
        });
      }

      // Cyber Rover articulated ears
      if (rig.leftEar && rig.rightEar) {
        const perk =
          st === "alert" || st === "celebrate"
            ? 0.34
            : st === "sleeping"
              ? -0.45
              : st === "thinking"
                ? 0.18
                : 0;
        rig.leftEar.rotation.z = perk + Math.sin(t * 2.2) * 0.05;
        rig.rightEar.rotation.z = -perk - Math.sin(t * 2.2) * 0.05;
      }

      // Stealth Orb breathing armor petals, rotating HUD optic, and 3 counter-rotating gyro rings!
      if (rig.armorPetals) {
        const spread =
          st === "scanning" || st === "alert" || st === "speaking"
            ? 0.065 + Math.sin(t * 6) * 0.02
            : 0.018 + Math.sin(t * 2.2) * 0.01;
        for (const p of rig.armorPetals) {
          p.mesh.position.copy(p.base).addScaledVector(p.dir, spread);
        }
      }
      if (rig.opticDisc) {
        rig.opticDisc.rotation.z =
          t * (st === "scanning" ? 1.8 : st === "thinking" ? 1.1 : 0.32);
      }
      if (rig.ringA && rig.ringB) {
        rig.ringA.rotation.z = t * 1.1;
        rig.ringA.rotation.x = 0.55 + Math.sin(t * 0.9) * 0.24;
        rig.ringB.rotation.y = -t * 1.45;
        rig.ringB.rotation.z = 0.40 + Math.cos(t * 0.8) * 0.24;
      }
      if (rig.ringC) {
        rig.ringC.rotation.x = 1.15 + t * 0.9;
        rig.ringC.rotation.y = -t * 0.8;
      }

      // SysWizard orbiting arcane stars + spinning levitating crystal
      if (rig.orbiters) {
        rig.orbiters.rotation.y = t * 1.35;
        rig.orbiters.position.y = 0.72 + Math.sin(t * 2.4) * 0.05;
      }
      if (rig.crystal) {
        rig.crystal.rotation.y = t * 2.2;
        rig.crystal.position.y = 0.84 + Math.sin(t * 3.4) * 0.04;
      }

      // Rom Classic, Stealth Orb & RackMate spinning rear cooling fans!
      if (rig.spinFans) {
        const fanSpeed = st === "sleeping" ? 1.2 : st === "thinking" || st === "scanning" ? 14 : 6.5;
        for (const fan of rig.spinFans) {
          fan.rotation.z = t * fanSpeed;
        }
      }

      // RackMate independently flickering NVMe drive-bay activity LEDs!
      if (rig.blinkLeds) {
        rig.blinkLeds.forEach((ledMat, idx) => {
          const pulse = Math.sin(t * (5.5 + idx * 2.7) + idx * 1.9);
          ledMat.emissiveIntensity = st === "sleeping" ? 0.2 : pulse > -0.15 ? 2.1 : 0.35;
        });
      }

      // Soft contact shadow shrinks gracefully as mascot hops higher
      const shadowScale = Math.max(0.62, 1 - posY * 0.42);
      rig.shadowMesh.scale.set(shadowScale, shadowScale, 1);

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      rig.faceScreen?.dispose();
      for (const tex of rig.extraTextures) {
        tex.dispose();
      }
      studioEnv.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [skin, size, onWebGlError]);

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
