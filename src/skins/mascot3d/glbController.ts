import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { MascotState, SkinId } from "../../types/rom";
import type { MascotTrick } from "../Mascot3DCanvas";

/**
 * Maps each built-in skin (except standing chrome Neo-Clip) to a real artist-sculpted,
 * skeletally animated CC0 `.glb` model bundled offline in `public/models/`.
 */
export const BUILTIN_GLB_URLS: Partial<Record<SkinId, string>> = {
  rom_classic: "/models/rom_classic.glb",
  cyber_rover: "/models/cyber_rover.glb",
  stealth_orb: "/models/stealth_orb.glb",
  rack_mate: "/models/rack_mate.glb",
  cyber_wizard: "/models/cyber_wizard.glb",
};

export interface LoadedGlbCharacter {
  group: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  clips: THREE.AnimationClip[];
  activeAction: THREE.AnimationAction | null;
  activeClipName: string;
  setTargetState: (state: MascotState) => void;
  playTrickAnimation: (trick: MascotTrick) => void;
  update: (deltaSec: number) => void;
  dispose: () => void;
}

/** Finds the best matching skeletal clip name from any rigged `.glb` animation list. */
function findClipByKeywords(
  clips: THREE.AnimationClip[],
  keywords: string[]
): THREE.AnimationClip | null {
  for (const kw of keywords) {
    const exact = clips.find((c) => c.name.toLowerCase() === kw);
    if (exact) return exact;
    // Match after pipe separator (e.g., "AnimalArmature|Idle" or "CharacterArmature|Run")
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
        findClipByKeywords(clips, ["dance", "thumbsup", "wave", "jump_toidle", "jump", "gallop", "run", "idle"]) ??
        clips[0]
      );
    case "alert":
      return (
        findClipByKeywords(clips, ["jump", "gallop_jump", "attack", "shoot", "wave", "run", "idle"]) ??
        clips[0]
      );
    case "speaking":
    case "on_call":
      return (
        findClipByKeywords(clips, ["yes", "wave", "idle_2", "idle_swordright", "walk", "idle"]) ??
        clips[0]
      );
    case "thinking":
      return (
        findClipByKeywords(clips, ["idle_2", "idle_swordleft", "walking", "walk", "idle"]) ??
        clips[0]
      );
    case "scanning":
      return (
        findClipByKeywords(clips, ["walking", "walk", "run", "idle_2", "idle"]) ?? clips[0]
      );
    case "focus_sprint":
      return (
        findClipByKeywords(clips, ["running", "run", "gallop", "walking", "walk", "idle"]) ??
        clips[0]
      );
    case "sleeping":
      return (
        findClipByKeywords(clips, ["sitting", "idle_2_headlow", "eating", "idle"]) ?? clips[0]
      );
    case "on_hold":
      return (
        findClipByKeywords(clips, ["standing", "idle_2", "idle"]) ?? clips[0]
      );
    case "idle":
    default:
      return findClipByKeywords(clips, ["idle", "standing", "idle_2"]) ?? clips[0];
  }
}

function pickClipForTrick(
  clips: THREE.AnimationClip[],
  trick: MascotTrick
): THREE.AnimationClip | null {
  if (clips.length === 0) return null;
  switch (trick) {
    case "dance":
      return findClipByKeywords(clips, ["dance", "thumbsup", "gallop", "run", "jump"]);
    case "spin360":
      return findClipByKeywords(clips, ["wave", "thumbsup", "roll", "jump", "idle_2"]);
    case "flip360":
      return findClipByKeywords(clips, ["jump", "gallop_jump", "roll", "walkjump"]);
    case "stretch":
      return findClipByKeywords(clips, ["thumbsup", "standing", "yes", "wave", "idle_2"]);
    case "peek":
      return findClipByKeywords(clips, ["wave", "yes", "idle_2", "walk"]);
    default:
      return null;
  }
}

function buildControllerFromGltf(gltf: GLTF, targetHeight = 2.22): LoadedGlbCharacter {
  const model = gltf.scene;
  const wrapper = new THREE.Group();

  // Enhance materials so embedded painted textures receive full 3D studio lighting & glossy highlights!
  model.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
          // MakeIt3D models often store their painted color texture in `emissiveMap` with black `color`;
          // promote it to `map` + gentle emissive fill so real 3D studio light & glossy reflections pop!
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

  // Auto-scale and center ANY `.glb` cleanly inside our 3D stage frame!
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetHeight / maxDim;

  model.scale.setScalar(scale);
  model.position.set(
    -center.x * scale,
    -center.y * scale - 0.04,
    -center.z * scale
  );
  wrapper.add(model);

  const clips = gltf.animations ?? [];
  const mixer = clips.length > 0 ? new THREE.AnimationMixer(model) : null;

  let activeAction: THREE.AnimationAction | null = null;
  let activeClipName = "";
  let trickOverrideUntil = 0;

  const crossFadeTo = (clip: THREE.AnimationClip | null, fadeSec = 0.28, loopOnce = false) => {
    if (!mixer || !clip) return;
    if (clip.name === activeClipName && !loopOnce) return;

    const next = mixer.clipAction(clip);
    next.reset();
    next.setLoop(loopOnce ? THREE.LoopOnce : THREE.LoopRepeat, loopOnce ? 1 : Infinity);
    next.clampWhenFinished = false;
    next.enabled = true;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    next.play();

    if (activeAction && activeAction !== next) {
      activeAction.crossFadeTo(next, fadeSec, true);
    }
    activeAction = next;
    activeClipName = clip.name;
  };

  // Start immediately in idle
  crossFadeTo(pickClipForState(clips, "idle"), 0.05);

  const controller: LoadedGlbCharacter = {
    group: wrapper,
    mixer,
    clips,
    activeAction,
    activeClipName,
    setTargetState(state: MascotState) {
      if (performance.now() < trickOverrideUntil) return;
      const clip = pickClipForState(clips, state);
      crossFadeTo(clip, 0.28, false);
    },
    playTrickAnimation(trick: MascotTrick) {
      const clip = pickClipForTrick(clips, trick);
      if (!clip) return;
      trickOverrideUntil = performance.now() + 1450;
      crossFadeTo(clip, 0.18, false);
    },
    update(deltaSec: number) {
      if (mixer) {
        mixer.update(Math.min(deltaSec, 0.08));
      }
    },
    dispose() {
      if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(model);
      }
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m) continue;
            for (const key of Object.keys(m)) {
              const val = (m as unknown as Record<string, unknown>)[key];
              if (val instanceof THREE.Texture) {
                val.dispose();
              }
            }
            m.dispose();
          }
        }
      });
    },
  };

  return controller;
}

export async function loadGlbFromUrl(url: string): Promise<LoadedGlbCharacter> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  return buildControllerFromGltf(gltf);
}

export async function loadGlbFromArrayBuffer(buffer: ArrayBuffer): Promise<LoadedGlbCharacter> {
  const loader = new GLTFLoader();
  const gltf = await new Promise<GLTF>((resolve, reject) => {
    loader.parse(buffer.slice(0), "", resolve, reject);
  });
  return buildControllerFromGltf(gltf);
}
