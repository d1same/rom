import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { MascotState, SkinId } from "../types/rom";
import { buildHeroMascotRig, type HeroRigRefs } from "./mascot3d/rigs";
import { createJarvisOrb, type JarvisOrbHandle } from "./mascot3d/jarvisOrb";
import { createSoftShadowTexture, createStudioEnvironment } from "./mascot3d/textures";
import {
  BUILTIN_MODEL_URLS,
  loadCharacterFromArrayBuffer,
  loadCharacterFromUrl,
  type LoadedCharacterController,
} from "./mascot3d/glbController";
import {
  getCustomGlbMeta,
  loadCustomGlbBuffer,
  subscribeCustomGlbChanges,
} from "./mascot3d/customModelStore";

export type MascotTrick = "spin360" | "flip360" | "stretch" | "peek" | "dance";

interface Mascot3DCanvasProps {
  skin: SkinId;
  state: MascotState;
  alertCount?: number;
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
  skin,
  state,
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
  const propsRef = useRef({ state, lookX, lookY, audioLevel });
  propsRef.current = { state, lookX, lookY, audioLevel };

  const [customModelRevision, setCustomModelRevision] = useState<number>(
    () => getCustomGlbMeta()?.updatedAt ?? 0
  );

  const trickRef = useRef<{ trick: MascotTrick; start: number } | null>(null);
  const charControllerRef = useRef<LoadedCharacterController | null>(null);
  const squishStartRef = useRef<number>(0);
  const userOrbitYawRef = useRef<number>(0);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });

  useEffect(() => {
    return subscribeCustomGlbChanges(() => {
      setCustomModelRevision(getCustomGlbMeta()?.updatedAt ?? 0);
    });
  }, []);

  useEffect(() => {
    if (trickSignal) {
      trickRef.current = { trick: trickSignal.trick, start: performance.now() };
      charControllerRef.current?.playTrickAnimation(trickSignal.trick);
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
    renderer.toneMappingExposure = 1.08;
    container.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    const studioEnv = createStudioEnvironment(renderer);
    scene.environment = studioEnv.envMap;
    scene.environmentIntensity = 0.85;

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    camera.position.set(0, 0.24, 5.15);
    camera.lookAt(0, -0.02, 0);

    // Balanced 3-Point Studio Lighting (tuned for both MToon VRM & PBR GLB characters!)
    const hemi = new THREE.HemisphereLight(0xf8fffd, 0x202938, 1.0);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
    keyLight.position.set(2.8, 4.4, 4.8);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x6bf5c5, 0.85);
    rimLight.position.set(-3.2, 2.4, -2.6);
    scene.add(rimLight);

    const warmFill = new THREE.DirectionalLight(0xffebd6, 0.45);
    warmFill.position.set(2.4, -1.4, 2.4);
    scene.add(warmFill);

    const stageRoot = new THREE.Group();
    const bodyPivot = new THREE.Group();
    stageRoot.add(bodyPivot);
    scene.add(stageRoot);

    const shadowTex = createSoftShadowTexture();
    const shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.3, 2.3),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.82,
      })
    );
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -1.24;
    stageRoot.add(shadowMesh);

    const alertRingMat = new THREE.MeshStandardMaterial({
      color: 0x5ef2c0,
      emissive: new THREE.Color(0x5ef2c0),
      emissiveIntensity: 1.5,
      roughness: 0.2,
      metalness: 0.1,
      transparent: true,
      opacity: 0,
    });
    const alertRing = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.026, 12, 56), alertRingMat);
    alertRing.rotation.x = Math.PI / 2;
    alertRing.position.y = -1.14;
    stageRoot.add(alertRing);

    let proceduralRig: HeroRigRefs | null = null;
    let jarvisOrb: JarvisOrbHandle | null = null;
    let charCtrl: LoadedCharacterController | null = null;
    let disposed = false;

    const mountProceduralFallback = () => {
      if (disposed || proceduralRig || charCtrl || jarvisOrb) return;
      if (skin === "jarvis_orb") {
        const orb = createJarvisOrb();
        bodyPivot.add(orb.group);
        jarvisOrb = orb;
        return;
      }
      const rig = buildHeroMascotRig(skin);
      rig.shadowMesh.visible = false;
      rig.alertRing.visible = false;
      bodyPivot.add(rig.root);
      proceduralRig = rig;
    };

    const loadActiveCharacter = async () => {
      try {
        if (customModelRevision > 0) {
          const customBuf = await loadCustomGlbBuffer();
          if (customBuf && !disposed) {
            const loaded = await loadCharacterFromArrayBuffer(customBuf);
            if (disposed) {
              loaded.dispose();
              return;
            }
            charCtrl = loaded;
            charControllerRef.current = loaded;
            bodyPivot.add(loaded.group);
            loaded.setTargetState(propsRef.current.state);
            return;
          }
        }

        const builtinUrl = BUILTIN_MODEL_URLS[skin];
        if (builtinUrl && !disposed) {
          const loaded = await loadCharacterFromUrl(builtinUrl);
          if (disposed) {
            loaded.dispose();
            return;
          }
          charCtrl = loaded;
          charControllerRef.current = loaded;
          bodyPivot.add(loaded.group);
          loaded.setTargetState(propsRef.current.state);
          return;
        }
      } catch (err) {
        console.warn("3D VRM/GLB load failed; falling back to sculpted 3D rig:", err);
      }
      mountProceduralFallback();
    };

    void loadActiveCharacter();

    let smoothYaw = 0;
    let smoothPitch = 0;
    let smoothEyeX = 0;
    let smoothEyeY = 0;
    let lastFrameMs = performance.now();
    let lastFaceDrawMs = 0;
    let rafId = 0;
    const t0 = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min((now - lastFrameMs) * 0.001, 0.08);
      lastFrameMs = now;
      const t = (now - t0) * 0.001;
      const { state: st, lookX: lx, lookY: ly, audioLevel: liveAudio } = propsRef.current;

      const glowHex =
        st === "alert" || st === "on_hold"
          ? 0xffb84d
          : st === "focus_sprint"
            ? 0x6bc4ff
            : st === "sleeping"
              ? 0x45605a
              : 0x5ef2c0;

      const showRing =
        st === "alert" ||
        st === "scanning" ||
        st === "focus_sprint" ||
        st === "on_call" ||
        st === "celebrate";
      alertRingMat.opacity += ((showRing ? 0.72 : 0) - alertRingMat.opacity) * 0.12;
      alertRingMat.color.setHex(glowHex);
      alertRingMat.emissive.setHex(glowHex);
      alertRing.rotation.z = t * 1.4;

      const isVrm = charCtrl?.isVrm ?? false;

      // Full-body 3D cursor yaw & pitch across ALL monitors!
      // For VRM characters, the head/neck/chest ALSO turn independently inside `vrmController`
      // so bodyYaw + headYaw add up naturally to a super lifelike full-body turn!
      const bodyYawScale = isVrm ? 0.62 : 1.05;
      const bodyPitchScale = isVrm ? 0.14 : 0.34;
      const targetYaw = (st === "sleeping" ? 0 : lx * bodyYawScale) + userOrbitYawRef.current;
      const targetPitch = st === "sleeping" ? 0.10 : ly * bodyPitchScale;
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

      const hasSkeletal = charCtrl?.hasBuiltInAnimations ?? false;

      if (!isVrm) {
        if (st === "alert") {
          const hop = Math.abs(Math.sin(t * 5.2));
          posY = hop * (hasSkeletal ? 0.16 : 0.34);
          extraYaw = Math.sin(t * 2.6) * 0.35;
          extraRoll = Math.sin(t * 5.2) * 0.08;
        } else if (st === "celebrate") {
          const jump = Math.abs(Math.sin(t * 4.4));
          posY = jump * (hasSkeletal ? 0.18 : 0.44);
          extraYaw = (t * 3.8) % (Math.PI * 2);
        } else if (st === "thinking") {
          posY = Math.sin(t * 2.4) * 0.06;
          extraYaw = Math.sin(t * 1.4) * 0.34;
          extraRoll = Math.sin(t * 1.4) * 0.07;
        } else if (st === "scanning") {
          posY = Math.sin(t * 3.0) * 0.05;
          extraYaw = Math.sin(t * 2.1) * 0.72;
          extraPitch = 0.08;
        } else if (st === "speaking") {
          posY = Math.abs(Math.sin(t * 7.2)) * (hasSkeletal ? 0.06 : 0.14);
          extraRoll = Math.sin(t * 3.6) * 0.05;
        } else if (st === "sleeping") {
          posY = -0.10 + Math.sin(t * 1.4) * 0.03;
        } else {
          posY = Math.sin(t * 2.0) * (hasSkeletal ? 0.04 : 0.10);
          posX = Math.sin(t * 1.0) * 0.03;
          extraRoll = Math.sin(t * 1.0) * 0.03;
        }
      } else {
        // For rigged VRM characters, skeletal bones handle arms/legs/knees/head/hips;
        // add crisp world-space victory spin on celebrate and light hop lift on alert!
        if (st === "celebrate") {
          extraYaw = (t * 2.6) % (Math.PI * 2);
        } else if (st === "alert") {
          posY = Math.abs(Math.sin(t * 6.0)) * 0.12;
        } else if (st === "idle") {
          posX = Math.sin(t * 0.9) * 0.025;
        }
      }

      // Active full-body 3D tricks
      let activeTrick: { trick: MascotTrick; progress: number } | null = null;
      if (trickRef.current) {
        const elapsed = (now - trickRef.current.start) * 0.001;
        const tr = trickRef.current.trick;
        const dur =
          tr === "peek" ? 1.8 : tr === "dance" ? 1.7 : tr === "stretch" ? 1.45 : 1.15;
        if (elapsed >= dur) {
          trickRef.current = null;
        } else {
          const p = elapsed / dur;
          activeTrick = { trick: tr, progress: p };
          const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          if (tr === "spin360") {
            extraYaw += ease * Math.PI * 2;
            posY += Math.sin(p * Math.PI) * 0.24;
          } else if (tr === "flip360") {
            extraPitch -= ease * Math.PI * 2;
            posY += Math.sin(p * Math.PI) * 0.34;
          } else if (tr === "stretch" && !isVrm) {
            const wave = Math.sin(p * Math.PI);
            sy *= 1 + wave * 0.18;
            sx *= 1 - wave * 0.09;
            sz *= 1 - wave * 0.09;
            posY += wave * 0.12;
          } else if (tr === "peek") {
            const sweep = Math.sin(p * Math.PI * 2);
            extraYaw += sweep * (isVrm ? 0.52 : 0.96);
            posX += sweep * 0.12;
          } else if (tr === "dance" && !isVrm) {
            const groove = Math.sin(p * Math.PI * 4);
            extraYaw += groove * 0.45;
            extraRoll += groove * 0.14;
            posY += Math.abs(groove) * 0.16;
          }
        }
      }

      // Click spring-squish feedback
      if (squishStartRef.current > 0) {
        const se = (now - squishStartRef.current) * 0.001;
        if (se < 0.42) {
          const damp = Math.exp(-se * 9) * Math.sin(se * 28);
          sx *= 1 + damp * 0.12;
          sy *= 1 - damp * 0.12;
          sz *= 1 + damp * 0.09;
        } else {
          squishStartRef.current = 0;
        }
      }

      bodyPivot.position.set(posX, posY, 0);
      bodyPivot.rotation.set(smoothPitch + extraPitch, smoothYaw + extraYaw, extraRoll);
      bodyPivot.scale.set(sx, sy, sz);

      // Step Holographic Audio-Reactive JARVIS 3D Energy Orb!
      if (jarvisOrb) {
        jarvisOrb.update(dt, t, st, liveAudio, smoothEyeX, smoothEyeY, activeTrick);
      }

      // Step VRM skeletal rig + facial expressions + SpringBone physics (or GLB AnimationMixer)
      if (charCtrl) {
        charCtrl.update(dt, t, st, smoothEyeX, smoothEyeY, activeTrick);
      }

      // Step standing Pixar Neo-Clip (or procedural fallback)
      if (proceduralRig) {
        const glowIntensity = st === "sleeping" ? 0.4 : st === "celebrate" ? 2.3 : 1.75;
        for (const m of proceduralRig.emissiveMats) {
          m.color.setHex(glowHex);
          m.emissive.setHex(glowHex);
          m.emissiveIntensity = glowIntensity;
        }

        const blinkCycle = t % 4.3;
        const blinkAmt =
          st === "sleeping"
            ? 0.92
            : blinkCycle > 4.12
              ? Math.sin(((blinkCycle - 4.12) / 0.18) * Math.PI)
              : 0;

        if (proceduralRig.faceScreen && now - lastFaceDrawMs > 40) {
          lastFaceDrawMs = now;
          proceduralRig.faceScreen.update(st, smoothEyeX, smoothEyeY, blinkAmt, t);
        }
        if (proceduralRig.leftEyelid && proceduralRig.rightEyelid) {
          const lidAngle = -0.68 + blinkAmt * 0.92;
          proceduralRig.leftEyelid.rotation.x = lidAngle;
          proceduralRig.rightEyelid.rotation.x = lidAngle;
        }
        if (proceduralRig.leftBrow && proceduralRig.rightBrow) {
          const browRaise =
            st === "celebrate" ? 0.06 : st === "alert" ? 0.05 : st === "sleeping" ? -0.05 : 0;
          const browAngle =
            st === "focus_sprint"
              ? 0.34
              : st === "thinking"
                ? -0.22
                : st === "alert"
                  ? -0.26
                  : -0.14;
          proceduralRig.leftBrow.position.y = 0.32 + browRaise;
          proceduralRig.rightBrow.position.y = 0.32 + browRaise + (st === "thinking" ? 0.04 : 0);
          proceduralRig.leftBrow.rotation.z = browAngle;
          proceduralRig.rightBrow.rotation.z = st === "thinking" ? 0.26 : -browAngle;
        }
        if (proceduralRig.eyesGroup) {
          const baseX = proceduralRig.eyesBaseX ?? 0;
          proceduralRig.eyesGroup.position.x = baseX + smoothEyeX * 0.06;
        }
        if (proceduralRig.leftArm) {
          proceduralRig.leftArm.rotation.z =
            st === "celebrate"
              ? -1.6 + Math.sin(t * 11) * 0.36
              : Math.sin(t * 2.5) * 0.16;
        }
        if (proceduralRig.rightArm) {
          proceduralRig.rightArm.rotation.z =
            st === "alert" || st === "celebrate"
              ? 1.6 + Math.sin(t * 12) * 0.40
              : -Math.sin(t * 2.5) * 0.16;
        }
      }

      const shadowScale = Math.max(0.62, 1 - posY * 0.42);
      shadowMesh.scale.set(shadowScale, shadowScale, 1);

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      charControllerRef.current = null;
      charCtrl?.dispose();
      jarvisOrb?.dispose();
      if (proceduralRig) {
        proceduralRig.faceScreen?.dispose();
        for (const tex of proceduralRig.extraTextures) {
          tex.dispose();
        }
        proceduralRig.root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) {
              obj.material.forEach((m) => m.dispose());
            } else {
              obj.material.dispose();
            }
          }
        });
      }
      shadowTex.dispose();
      shadowMesh.geometry.dispose();
      (shadowMesh.material as THREE.Material).dispose();
      alertRing.geometry.dispose();
      alertRingMat.dispose();
      studioEnv.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [skin, size, customModelRevision, onWebGlError]);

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
