import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRM, VRMLoaderPlugin, VRMUtils, type VRMHumanBoneName } from "@pixiv/three-vrm";
import type { MascotState, SkinId } from "../../types/rom";
import type { MascotTrick } from "../Mascot3DCanvas";

/**
 * Maps built-in skins (except standing liquid-chrome Neo-Clip) to verified CC0 1.0
 * fully rigged humanoid `.vrm` characters bundled offline in `public/models/`.
 */
export const BUILTIN_MODEL_URLS: Partial<Record<SkinId, string>> = {
  rom_classic: "/models/rom_classic.vrm",   // Polybot (31 bones)
  cyber_rover: "/models/cyber_rover.vrm",   // CuteSaurus (40 bones + SpringBones)
  stealth_orb: "/models/stealth_orb.vrm",   // BotBunny (52 bones + SpringBones)
  cyber_wizard: "/models/cyber_wizard.vrm", // Two-Tails (22 bones + 2 SpringBones)
  rack_mate: "/models/rack_mate.vrm",       // SportTV (52 bones + SpringBones)
};

export interface LoadedCharacterController {
  group: THREE.Group;
  isVrm: boolean;
  hasBuiltInAnimations: boolean;
  setTargetState: (state: MascotState) => void;
  playTrickAnimation: (trick: MascotTrick) => void;
  update: (
    deltaSec: number,
    timeSec: number,
    state: MascotState,
    lookX: number,
    lookY: number,
    activeTrick: { trick: MascotTrick; progress: number } | null
  ) => void;
  dispose: () => void;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.min(1, Math.max(0, t));
}

function setBoneRotSmooth(
  vrm: VRM,
  boneName: VRMHumanBoneName,
  rx: number,
  ry: number,
  rz: number,
  blend: number
) {
  const node = vrm.humanoid?.getNormalizedBoneNode(boneName);
  if (!node) return;
  node.rotation.x = lerp(node.rotation.x, rx, blend);
  node.rotation.y = lerp(node.rotation.y, ry, blend);
  node.rotation.z = lerp(node.rotation.z, rz, blend);
}

function setExprSafe(vrm: VRM, name: string, value: number) {
  try {
    vrm.expressionManager?.setValue(name, Math.max(0, Math.min(1, value)));
  } catch {
    // Some VRM avatars omit optional presets like `happy` or `surprised`
  }
}

/** Finds the best matching skeletal clip name from any rigged `.glb` animation list. */
function findClipByKeywords(
  clips: THREE.AnimationClip[],
  keywords: string[]
): THREE.AnimationClip | null {
  for (const kw of keywords) {
    const exact = clips.find((c) => c.name.toLowerCase() === kw);
    if (exact) return exact;
    const suffix = clips.find((c) => {
      const lower = c.name.toLowerCase();
      const tail = lower.includes("|") ? lower.split("|").pop() ?? lower : lower;
      return tail === kw;
    });
    if (suffix) return suffix;
    const partial = clips.find((c) => c.name.toLowerCase().includes(kw));
    if (partial) return partial;
  }
  return null;
}

function pickClipForState(
  clips: THREE.AnimationClip[],
  state: MascotState
): THREE.AnimationClip | null {
  if (clips.length === 0) return null;
  switch (state) {
    case "celebrate":
      return (
        findClipByKeywords(clips, ["dance", "thumbsup", "wave", "jump", "run", "idle"]) ?? clips[0]
      );
    case "alert":
      return findClipByKeywords(clips, ["jump", "wave", "attack", "run", "idle"]) ?? clips[0];
    case "speaking":
    case "on_call":
      return findClipByKeywords(clips, ["yes", "wave", "talk", "idle_2", "idle"]) ?? clips[0];
    case "thinking":
    case "scanning":
      return findClipByKeywords(clips, ["walk", "idle_2", "idle"]) ?? clips[0];
    case "focus_sprint":
      return findClipByKeywords(clips, ["run", "walk", "idle"]) ?? clips[0];
    case "sleeping":
      return findClipByKeywords(clips, ["sit", "sleep", "idle"]) ?? clips[0];
    default:
      return findClipByKeywords(clips, ["idle", "standing"]) ?? clips[0];
  }
}

function createVrmController(vrm: VRM, targetHeight = 2.26): LoadedCharacterController {
  // Orient VRM 0.x characters to face +Z (toward our camera!)
  VRMUtils.rotateVRM0(vrm);

  const isVrm0 = vrm.meta?.metaVersion === "0";
  // Verified normalized-bone axis signs:
  // In VRM0 (rotated 180° around Y), leftUpperArm extends along -X and face is -Z;
  // In VRM1, leftUpperArm extends along +X and face is +Z.
  const armSign = isVrm0 ? 1 : -1;
  const pitchSign = isVrm0 ? -1 : 1;

  const wrapper = new THREE.Group();
  const model = vrm.scene;

  // Disable frustum culling on skinned meshes so limbs never pop out during jumps/spins
  model.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.frustumCulled = false;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
          m.envMapIntensity = 0.9;
          m.needsUpdate = true;
        }
      }
    }
  });

  // Apply relaxed standing pose once BEFORE computing bounding box so arms don't widen the box!
  setBoneRotSmooth(vrm, "leftUpperArm", 0, 0, armSign * 1.15, 1);
  setBoneRotSmooth(vrm, "rightUpperArm", 0, 0, -armSign * 1.15, 1);
  vrm.update(0.016);

  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const heightDim = Math.max(size.y, size.x * 0.85, 0.001);
  const scale = targetHeight / heightDim;

  model.scale.setScalar(scale);
  model.position.set(
    -center.x * scale,
    -box.min.y * scale - 1.16, // Feet sit cleanly right on our floating contact shadow!
    -center.z * scale
  );
  wrapper.add(model);

  const hipsBaseY = vrm.humanoid?.getNormalizedBoneNode("hips")?.position.y ?? 0;

  return {
    group: wrapper,
    isVrm: true,
    hasBuiltInAnimations: true,
    setTargetState() {
      // Driven smoothly per-frame inside `update`
    },
    playTrickAnimation() {
      // Driven smoothly per-frame via `activeTrick` inside `update`
    },
    update(deltaSec, t, state, lookX, lookY, activeTrick) {
      const dt = Math.min(deltaSec, 0.06);
      const blend = Math.min(1, dt * 10.5);

      // Default relaxed natural pose (ZERO T-pose!)
      let spineX = Math.sin(t * 2.1) * 0.03;
      let spineY = lookX * 0.16;
      let spineZ = Math.sin(t * 1.1) * 0.035;

      let chestX = Math.sin(t * 2.1 - 0.3) * 0.035;
      let chestY = lookX * 0.18;
      let chestZ = 0;

      let neckY = lookX * 0.24;
      let neckX = pitchSign * (lookY * 0.14);

      let headY = lookX * 0.34;
      let headX = pitchSign * (lookY * 0.22) + Math.sin(t * 1.7) * 0.03;
      let headZ = -lookX * 0.06 + Math.sin(t * 1.1) * 0.04;

      // Arms relaxed comfortably down by sides with slight forward elbow curve
      let lArmZ = armSign * (1.12 + Math.sin(t * 2.1) * 0.04);
      let lArmY = -0.14 + Math.sin(t * 1.4) * 0.06;
      let lArmX = 0.08;
      let lElbowY = -0.32;
      let lElbowZ = 0;

      let rArmZ = -armSign * (1.12 + Math.sin(t * 2.1) * 0.04);
      let rArmY = 0.14 - Math.sin(t * 1.4) * 0.06;
      let rArmX = 0.08;
      let rElbowY = 0.32;
      let rElbowZ = 0;

      // Legs natural balanced stance with subtle knee life
      let lLegX = 0;
      let lLegZ = armSign * 0.04;
      let lKneeX = pitchSign * 0.05;

      let rLegX = 0;
      let rLegZ = -armSign * 0.04;
      let rKneeX = pitchSign * 0.05;

      let hipsDipY = 0;
      let hipsYaw = lookX * 0.12;

      // Facial expressions
      const blinkCycle = t % 3.9;
      let blinkVal =
        blinkCycle > 3.74 ? Math.sin(((blinkCycle - 3.74) / 0.16) * Math.PI) : 0;
      let happyVal = 0.15;
      let surprisedVal = 0;
      let relaxedVal = 0;
      let aaVal = 0;
      let ohVal = 0;
      let ihVal = 0;

      // Occasional friendly spontaneous wave during idle (every ~12s for 1.8s)
      const idleWavePhase = t % 12.5;
      if (state === "idle" && !activeTrick && idleWavePhase > 10.6) {
        const wp = (idleWavePhase - 10.6) / 1.9;
        const env = Math.sin(wp * Math.PI);
        rArmZ = lerp(rArmZ, -armSign * (-0.78), env);
        rArmY = lerp(rArmY, 0.35, env);
        rElbowZ = lerp(rElbowZ, -armSign * (-0.55 + Math.sin(t * 14) * 0.38), env);
        headZ += 0.12 * env;
        happyVal = Math.max(happyVal, 0.75 * env);
      }

      // === FULL-BODY SKELETAL STATE CHOREOGRAPHY ===
      if (state === "speaking" || state === "on_call") {
        // Expressive conversational gestures + head nods + real mouth lip-sync!
        const talk = Math.sin(t * 6.5);
        const talk2 = Math.cos(t * 4.3);
        lArmZ = armSign * (0.72 + talk * 0.18);
        lArmY = -0.45 + talk2 * 0.16;
        lElbowY = -0.95 - Math.abs(talk) * 0.25;

        rArmZ = -armSign * (0.68 - talk * 0.22);
        rArmY = 0.48 - talk2 * 0.18;
        rElbowY = 0.95 + Math.abs(talk2) * 0.25;

        headX += pitchSign * Math.sin(t * 5.2) * 0.08;
        spineZ = Math.sin(t * 3.1) * 0.06;

        // Animated vowel lip-sync!
        aaVal = Math.max(0, Math.sin(t * 15) * 0.65);
        ohVal = Math.max(0, Math.sin(t * 11 + 1.8) * 0.45);
        ihVal = Math.max(0, Math.sin(t * 18 + 3.2) * 0.35);
        happyVal = 0.45;
      } else if (state === "thinking") {
        // Classic thinking pose: right hand raised near chin, head tilted curiously!
        rArmZ = -armSign * 0.32;
        rArmY = 0.78;
        rElbowY = 1.65;
        rElbowZ = -armSign * (-0.35);

        lArmZ = armSign * 1.05;
        lElbowY = -0.65;

        headZ = 0.18 + Math.sin(t * 1.8) * 0.05;
        headY = Math.sin(t * 1.1) * 0.28;
        headX = pitchSign * (-0.12);
        spineZ = 0.07;
        happyVal = 0;
        relaxedVal = 0.35;
      } else if (state === "scanning") {
        // Leaning forward curiously, sweeping head & torso left-to-right scanning!
        const sweep = Math.sin(t * 2.2);
        spineX = pitchSign * 0.14;
        headY = sweep * 0.58;
        chestY = sweep * 0.32;
        lArmZ = armSign * 0.85;
        rArmZ = -armSign * 0.85;
        lElbowY = -0.7;
        rElbowY = 0.7;
        lKneeX = pitchSign * 0.18;
        rKneeX = pitchSign * 0.18;
        hipsDipY = -0.05;
        surprisedVal = 0.35;
      } else if (state === "alert") {
        // Excited jumping with BOTH arms waving high overhead!
        const hop = Math.abs(Math.sin(t * 6.0));
        hipsDipY = hop * 0.16 - 0.05;
        lArmZ = armSign * (-0.82 + Math.sin(t * 14) * 0.26);
        rArmZ = -armSign * (-0.82 - Math.sin(t * 14) * 0.26);
        lElbowZ = armSign * (-0.35);
        rElbowZ = -armSign * (-0.35);

        lLegX = -pitchSign * (0.24 * (1 - hop));
        rLegX = -pitchSign * (0.24 * (1 - hop));
        lKneeX = pitchSign * (0.42 * (1 - hop) + 0.12);
        rKneeX = pitchSign * (0.42 * (1 - hop) + 0.12);

        surprisedVal = 0.75;
        happyVal = 0.2;
      } else if (state === "celebrate") {
        // Joyful full-body disco dance + kicking legs + cheering arms!
        const beat = Math.sin(t * 8.0);
        const bounce = Math.abs(beat);
        hipsDipY = bounce * 0.12 - 0.04;
        hipsYaw = beat * 0.32;
        spineZ = beat * 0.14;

        lArmZ = armSign * (-0.75 + beat * 0.42);
        rArmZ = -armSign * (-0.75 - beat * 0.42);
        lElbowY = -0.65;
        rElbowY = 0.65;

        lLegX = -pitchSign * Math.max(0, beat) * 0.45;
        lKneeX = pitchSign * (Math.max(0, beat) * 0.55 + 0.12);
        rLegX = -pitchSign * Math.max(0, -beat) * 0.45;
        rKneeX = pitchSign * (Math.max(0, -beat) * 0.55 + 0.12);

        happyVal = 1.0;
        aaVal = 0.25 + bounce * 0.25;
      } else if (state === "focus_sprint") {
        // Energetic running/sprinting stride & arm pump!
        const run = Math.sin(t * 10.0);
        spineX = pitchSign * 0.18;
        hipsDipY = Math.abs(run) * 0.07 - 0.04;

        lArmZ = armSign * 0.92;
        lArmY = -0.15 + run * 0.55;
        lElbowY = -1.15;

        rArmZ = -armSign * 0.92;
        rArmY = 0.15 + run * 0.55;
        rElbowY = 1.15;

        lLegX = -pitchSign * (run * 0.52);
        lKneeX = pitchSign * (Math.max(0, -run) * 0.78 + 0.16);
        rLegX = -pitchSign * (-run * 0.52);
        rKneeX = pitchSign * (Math.max(0, run) * 0.78 + 0.16);
      } else if (state === "sleeping") {
        // Cozy crouched sleepy posture, eyes shut, slow breathing nods!
        const breath = Math.sin(t * 1.4);
        hipsDipY = -0.22;
        spineX = pitchSign * (0.24 + breath * 0.04);
        headX = pitchSign * (0.34 + breath * 0.06);
        headY = 0;
        lArmZ = armSign * 1.24;
        rArmZ = -armSign * 1.24;
        lArmY = -0.35;
        rArmY = 0.35;
        lElbowY = -0.75;
        rElbowY = 0.75;
        lLegX = -pitchSign * 0.48;
        rLegX = -pitchSign * 0.48;
        lKneeX = pitchSign * 0.85;
        rKneeX = pitchSign * 0.85;
        blinkVal = 1.0;
        relaxedVal = 0.7;
        happyVal = 0;
      } else if (state === "on_hold") {
        // Swaying impatiently waiting, hands on hips!
        const sway = Math.sin(t * 2.4);
        spineZ = sway * 0.10;
        hipsYaw = sway * 0.18;
        lArmZ = armSign * 0.75;
        lElbowY = -1.25;
        rArmZ = -armSign * 0.75;
        rElbowY = 1.25;
        relaxedVal = 0.4;
      }

      // === ACTIVE FULL-BODY SKELETAL TRICK OVERRIDES ===
      if (activeTrick) {
        const p = activeTrick.progress;
        const env = Math.sin(p * Math.PI);
        if (activeTrick.trick === "spin360") {
          // Big cheerful wave while spinning 360°!
          rArmZ = lerp(rArmZ, -armSign * (-0.85), env);
          rElbowZ = lerp(rElbowZ, -armSign * (-0.4 + Math.sin(t * 16) * 0.3), env);
          lArmZ = lerp(lArmZ, armSign * 0.65, env);
          happyVal = 1.0;
        } else if (activeTrick.trick === "flip360") {
          // Tuck knees & arms cleanly during mid-air somersault!
          lLegX = lerp(lLegX, -pitchSign * 0.95, env);
          rLegX = lerp(rLegX, -pitchSign * 0.95, env);
          lKneeX = lerp(lKneeX, pitchSign * 1.35, env);
          rKneeX = lerp(rKneeX, pitchSign * 1.35, env);
          lArmZ = lerp(lArmZ, armSign * 0.65, env);
          rArmZ = lerp(rArmZ, -armSign * 0.65, env);
          lElbowY = lerp(lElbowY, -1.2, env);
          rElbowY = lerp(rElbowY, 1.2, env);
          surprisedVal = env * 0.7;
        } else if (activeTrick.trick === "dance") {
          // Full groovy arm-pump & alternating knee dance!
          const g = Math.sin(p * Math.PI * 6);
          lArmZ = armSign * (-0.65 + g * 0.65);
          rArmZ = -armSign * (-0.65 - g * 0.65);
          lElbowY = -0.8;
          rElbowY = 0.8;
          spineZ = g * 0.18;
          hipsYaw = g * 0.35;
          lLegX = -pitchSign * Math.max(0, g) * 0.48;
          lKneeX = pitchSign * (Math.max(0, g) * 0.62 + 0.1);
          rLegX = -pitchSign * Math.max(0, -g) * 0.48;
          rKneeX = pitchSign * (Math.max(0, -g) * 0.62 + 0.1);
          happyVal = 1.0;
        } else if (activeTrick.trick === "stretch") {
          // Big overhead morning stretch + cute yawn!
          lArmZ = lerp(lArmZ, armSign * (-1.28), env);
          rArmZ = lerp(rArmZ, -armSign * (-1.28), env);
          lElbowY = lerp(lElbowY, -0.18, env);
          rElbowY = lerp(rElbowY, 0.18, env);
          spineX = lerp(spineX, -pitchSign * 0.16, env);
          headX = lerp(headX, -pitchSign * 0.18, env);
          ohVal = env * 0.75;
          blinkVal = Math.max(blinkVal, env * 0.7);
        } else if (activeTrick.trick === "peek") {
          // Hand raised near brow peering left and right!
          const sw = Math.sin(p * Math.PI * 2);
          rArmZ = lerp(rArmZ, -armSign * (-0.35), env);
          rArmY = lerp(rArmY, 0.65, env);
          rElbowY = lerp(rElbowY, 1.45, env);
          headY = sw * 0.65;
          chestY = sw * 0.28;
        }
      }

      // Apply smooth normalized skeletal bone rotations
      const hipsNode = vrm.humanoid?.getNormalizedBoneNode("hips");
      if (hipsNode) {
        hipsNode.position.y = lerp(hipsNode.position.y, hipsBaseY + hipsDipY, blend);
        hipsNode.rotation.y = lerp(hipsNode.rotation.y, hipsYaw, blend);
      }

      setBoneRotSmooth(vrm, "spine", spineX, spineY, spineZ, blend);
      setBoneRotSmooth(vrm, "chest", chestX, chestY, chestZ, blend);
      setBoneRotSmooth(vrm, "neck", neckX, neckY, 0, blend);
      setBoneRotSmooth(vrm, "head", headX, headY, headZ, blend);

      setBoneRotSmooth(vrm, "leftUpperArm", lArmX, lArmY, lArmZ, blend);
      setBoneRotSmooth(vrm, "leftLowerArm", 0, lElbowY, lElbowZ, blend);
      setBoneRotSmooth(vrm, "rightUpperArm", rArmX, rArmY, rArmZ, blend);
      setBoneRotSmooth(vrm, "rightLowerArm", 0, rElbowY, rElbowZ, blend);

      setBoneRotSmooth(vrm, "leftUpperLeg", lLegX, 0, lLegZ, blend);
      setBoneRotSmooth(vrm, "leftLowerLeg", lKneeX, 0, 0, blend);
      setBoneRotSmooth(vrm, "rightUpperLeg", rLegX, 0, rLegZ, blend);
      setBoneRotSmooth(vrm, "rightLowerLeg", rKneeX, 0, 0, blend);

      // Apply facial blendshapes (blinking, smile, surprise, lip-sync!)
      setExprSafe(vrm, "blink", blinkVal);
      setExprSafe(vrm, "happy", happyVal);
      setExprSafe(vrm, "surprised", surprisedVal);
      setExprSafe(vrm, "relaxed", relaxedVal);
      setExprSafe(vrm, "aa", aaVal);
      setExprSafe(vrm, "oh", ohVal);
      setExprSafe(vrm, "ih", ihVal);

      // Step VRM humanoid -> skeleton + SpringBone hair/ears/tails/clothes physics!
      vrm.update(dt);
    },
    dispose() {
      VRMUtils.deepDispose(vrm.scene);
    },
  };
}

function createStandardGlbController(gltf: GLTF, targetHeight = 2.22): LoadedCharacterController {
  const model = gltf.scene;
  const wrapper = new THREE.Group();

  model.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
          if (m.emissiveMap && !m.map) {
            m.map = m.emissiveMap;
            m.color.setHex(0xffffff);
            m.emissive.setHex(0xffffff);
            m.emissiveIntensity = 0.24;
            m.roughness = 0.38;
            m.metalness = 0.12;
          } else {
            if (m.roughness > 0.78) m.roughness = 0.44;
            if (m.metalness < 0.05) m.metalness = 0.10;
          }
          m.envMapIntensity = 1.05;
          m.needsUpdate = true;
        }
      }
    }
  });

  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetHeight / maxDim;

  model.scale.setScalar(scale);
  model.position.set(-center.x * scale, -center.y * scale - 0.04, -center.z * scale);
  wrapper.add(model);

  const clips = gltf.animations ?? [];
  const mixer = clips.length > 0 ? new THREE.AnimationMixer(model) : null;
  let activeAction: THREE.AnimationAction | null = null;
  let activeClipName = "";
  let trickOverrideUntil = 0;

  const crossFadeTo = (clip: THREE.AnimationClip | null, fadeSec = 0.28) => {
    if (!mixer || !clip || clip.name === activeClipName) return;
    const next = mixer.clipAction(clip);
    next.reset();
    next.setLoop(THREE.LoopRepeat, Infinity);
    next.enabled = true;
    next.play();
    if (activeAction && activeAction !== next) {
      activeAction.crossFadeTo(next, fadeSec, true);
    }
    activeAction = next;
    activeClipName = clip.name;
  };

  crossFadeTo(pickClipForState(clips, "idle"), 0.05);

  return {
    group: wrapper,
    isVrm: false,
    hasBuiltInAnimations: clips.length > 0,
    setTargetState(state: MascotState) {
      if (performance.now() < trickOverrideUntil) return;
      crossFadeTo(pickClipForState(clips, state), 0.28);
    },
    playTrickAnimation(trick: MascotTrick) {
      const clip = findClipByKeywords(
        clips,
        trick === "dance"
          ? ["dance", "thumbsup", "jump"]
          : trick === "flip360"
            ? ["jump", "roll"]
            : ["wave", "yes", "idle_2"]
      );
      if (!clip) return;
      trickOverrideUntil = performance.now() + 1450;
      crossFadeTo(clip, 0.18);
    },
    update(deltaSec, _timeSec, state) {
      if (performance.now() >= trickOverrideUntil) {
        crossFadeTo(pickClipForState(clips, state), 0.28);
      }
      if (mixer) mixer.update(Math.min(deltaSec, 0.08));
    },
    dispose() {
      if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(model);
      }
      VRMUtils.deepDispose(model);
    },
  };
}

function makeConfiguredLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  return loader;
}

function buildFromGltf(gltf: GLTF): LoadedCharacterController {
  const vrm = gltf.userData?.vrm as VRM | undefined;
  if (vrm) {
    return createVrmController(vrm);
  }
  return createStandardGlbController(gltf);
}

export async function loadCharacterFromUrl(url: string): Promise<LoadedCharacterController> {
  const loader = makeConfiguredLoader();
  const gltf = await loader.loadAsync(url);
  return buildFromGltf(gltf);
}

export async function loadCharacterFromArrayBuffer(
  buffer: ArrayBuffer
): Promise<LoadedCharacterController> {
  const loader = makeConfiguredLoader();
  const gltf = await new Promise<GLTF>((resolve, reject) => {
    loader.parse(buffer.slice(0), "", resolve, reject);
  });
  return buildFromGltf(gltf);
}
