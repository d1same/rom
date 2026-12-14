import * as THREE from "three";
import type { OrbColorPreset } from "../../types/rom";
import { kiboFinish, type KiboState } from "../registry";
import type { MascotTrick } from "../Mascot3DCanvas";

export interface KiboPebbleHandle {
  group: THREE.Group;
  update: (
    dt: number,
    timeSec: number,
    state: KiboState,
    audioLevel: number,
    palette: OrbColorPreset,
    lookX: number,
    lookY: number,
    activeTrick: { trick: MascotTrick; progress: number } | null,
    reducedMotion: boolean,
  ) => void;
  dispose: () => void;
}

const PEBBLE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PEBBLE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColorCrown;
  uniform vec3 uColorMid;
  uniform vec3 uColorBase;
  uniform vec3 uColorHalo;
  uniform vec3 uEyeGlowColor;
  uniform vec2 uEyeOffset;
  uniform float uHaloEnergy;
  uniform float uEyeGlowStrength;
  uniform float uBlush;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec3 vLocalPos;

  // Smooth continuous stoneware micro-grain (tactile bead-blasted matte ceramic)
  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float ceramicGrain(vec3 p) {
    vec3 q = p * 52.0;
    vec3 i = floor(q);
    vec3 f = fract(q);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);
    float nxy0 = mix(nx00, nx10, f.y);
    float nxy1 = mix(nx01, nx11, f.y);
    return mix(nxy0, nxy1, f.z) - 0.5;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPos);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);

    // 3-stop sculpted ceramic tonal gradient (warm sunlit top crown -> rich taupe mid -> grounded dark underside)
    float yNorm = clamp((vLocalPos.y + 0.72) / 1.44, 0.0, 1.0);
    vec3 baseCol = mix(uColorBase, uColorMid, smoothstep(0.0, 0.52, yNorm));
    baseCol = mix(baseCol, uColorCrown, smoothstep(0.45, 0.96, yNorm));

    // Overhead studio softbox key light + gentle warm fill (real 3D weight & velvet depth)
    vec3 keyDir = normalize(vec3(-0.20, 0.84, 0.50));
    vec3 fillDir = normalize(vec3(0.55, 0.15, 0.65));
    float keyWrap = clamp((dot(N, keyDir) + 0.45) / 1.45, 0.0, 1.0);
    float keyDiff = mix(0.48, 1.14, pow(keyWrap, 1.15));
    float fillDiff = clamp(dot(N, fillDir), 0.0, 1.0) * 0.14;

    // Broad velvety satin ceramic top sheen (soft stoneware reflection, never glossy plastic)
    vec3 H = normalize(keyDir + V);
    float satinDome = pow(max(dot(N, H), 0.0), 5.5) * 0.13 * smoothstep(-0.1, 0.75, N.y);

    // Grounded underside ambient occlusion
    float bottomAO = mix(0.66, 1.02, smoothstep(-0.88, 0.18, N.y));

    vec3 col = baseCol * (keyDiff + fillDiff) * bottomAO + uColorCrown * satinDome;

    // Soft warm sage/halo rim bounce wrapping around the matte silhouette
    float rim = pow(1.0 - ndotv, 2.35) * (0.26 + uHaloEnergy * 0.18);
    float rimUp = mix(0.65, 1.05, smoothstep(-0.6, 0.7, N.y));
    col = mix(col, uColorHalo, clamp(rim * rimUp, 0.0, 0.52));

    // Delicate warm ceramic light bounce on the stone face right around the glowing cream eyes
    if (vLocalPos.z > 0.2) {
      vec2 faceXY = vLocalPos.xy - uEyeOffset;
      float dLeft = length((faceXY - vec2(-0.205, 0.01)) * vec2(1.15, 0.85));
      float dRight = length((faceXY - vec2(0.205, 0.01)) * vec2(1.15, 0.85));
      float eyeBounce = (exp(-dLeft * 7.2) + exp(-dRight * 7.2)) * 0.16 * uEyeGlowStrength;
      col += uEyeGlowColor * eyeBounce;

      // Soft rose inlays follow the face on the curved surface, even in profile.
      vec2 cheek = (vec2(abs(faceXY.x), faceXY.y) - vec2(0.357, -0.124)) / vec2(0.092, 0.05);
      float rosy = 0.32 * exp(-0.55 * dot(cheek, cheek))
        + 0.68 * (1.0 - smoothstep(0.65, 1.15, length(cheek)));
      col += vec3(0.62, 0.185, 0.125) * rosy * uBlush;
    }

    // Ultra-fine matte ceramic stoneware texture
    float g = ceramicGrain(vLocalPos) * 0.016 + ceramicGrain(vLocalPos * 2.1 + 3.7) * 0.008;
    col += g;

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const EYE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPos;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const EYE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uCoreColor;
  uniform vec3 uEdgeColor;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vViewPos;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPos);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    // Warm butter-cream luminous center fading gently into warm toasted-ivory pill bevel
    vec3 col = mix(uEdgeColor, uCoreColor, pow(ndotv, 0.52));
    // Subtle top softbox highlight on the smooth ceramic eye inlay
    float topLift = clamp(N.y * 0.5 + 0.5, 0.0, 1.0) * 0.06;
    col += topLift;
    gl_FragColor = vec4(col, uOpacity);
    #include <colorspace_fragment>
  }
`;

function createPebbleGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.82, 72, 56);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;

    // Concept B sculpted river-stone pebble: gently tapered dome crown, fuller cozy grounded bottom
    const p = 2.55;
    const denom = Math.pow(
      Math.pow(Math.abs(nx), p) + Math.pow(Math.abs(ny), p) + Math.pow(Math.abs(nz), p),
      1 / p
    );
    const s = 0.77 / (denom || 1);
    const organicTaper = 1.0 + Math.max(0, -ny) * 0.115 - Math.max(0, ny) * 0.065;

    x = nx * s * 1.07 * organicTaper;
    y = ny * s * 0.92;
    z = nz * s * 0.75;

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

function createRadialAuraTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(128, 128, 22, 128, 128, 124);
    g.addColorStop(0.0, "rgba(255, 255, 255, 0.72)");
    g.addColorStop(0.42, "rgba(255, 255, 255, 0.42)");
    g.addColorStop(0.68, "rgba(255, 255, 255, 0.14)");
    g.addColorStop(0.88, "rgba(255, 255, 255, 0.03)");
    g.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 96;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(64, 48, 6, 64, 48, 56);
    g.addColorStop(0.0, "rgba(8, 8, 9, 0.62)");
    g.addColorStop(0.5, "rgba(8, 8, 9, 0.28)");
    g.addColorStop(0.82, "rgba(8, 8, 9, 0.06)");
    g.addColorStop(1.0, "rgba(8, 8, 9, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 96);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createEyeShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 96;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 50, 4, 32, 50, 30);
    g.addColorStop(0.0, "rgba(12, 10, 9, 0.58)");
    g.addColorStop(0.55, "rgba(12, 10, 9, 0.22)");
    g.addColorStop(1.0, "rgba(12, 10, 9, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 96);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createKiboPebble(): KiboPebbleHandle {
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const textures: THREE.Texture[] = [];
  const auraTex = createRadialAuraTexture();
  const shadowTex = createSoftShadowTexture();
  const eyeShadowTex = createEyeShadowTexture();
  textures.push(auraTex, shadowTex, eyeShadowTex);

  // 1. Soft Luminous Warm Sage/Ceramic Radial Halo behind Kibo (matches Concept B studio bloom!)
  const auraMat = new THREE.SpriteMaterial({
    map: auraTex,
    color: 0xc9d6be,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const auraSprite = new THREE.Sprite(auraMat);
  auraSprite.position.set(0, 0.02, -0.42);
  auraSprite.scale.set(2.42, 2.42, 1);
  group.add(auraSprite);

  // 2. Crisp Delicate Concentric Acoustic Halo Rings (calm studio presence + ripple on speech/listen)
  const waveRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; baseScale: number; phase: number }[] = [];
  const ringConfigs = [
    { baseScale: 0.94, tube: 0.0082, phase: 0.0 },
    { baseScale: 1.07, tube: 0.0068, phase: 0.33 },
    { baseScale: 1.20, tube: 0.0056, phase: 0.66 },
  ];
  for (let i = 0; i < ringConfigs.length; i++) {
    const cfg = ringConfigs[i];
    const mat = new THREE.MeshBasicMaterial({
      color: 0xd9e3ce,
      transparent: true,
      opacity: 0.18,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(0.86, cfg.tube, 10, 96), mat);
    mesh.position.set(0, 0.02, -0.34 - i * 0.03);
    group.add(mesh);
    waveRings.push({ mesh, mat, baseScale: cfg.baseScale, phase: cfg.phase });
  }

  // 3. Soft Grounded Studio Contact Shadow cradling Kibo's lower edge
  const shadowMat = new THREE.SpriteMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
  });
  const shadowSprite = new THREE.Sprite(shadowMat);
  shadowSprite.position.set(0, -0.78, -0.10);
  shadowSprite.scale.set(1.78, 0.62, 1);
  group.add(shadowSprite);

  // 4. Sculpted Matte Ceramic Pebble Body (warm espresso-taupe stoneware default matching Concept B)
  const pebbleUniforms = {
    uColorCrown: { value: new THREE.Color(0x78736b) },
    uColorMid: { value: new THREE.Color(0x4c4842) },
    uColorBase: { value: new THREE.Color(0x2b2825) },
    uColorHalo: { value: new THREE.Color(0xc9d6be) },
    uEyeGlowColor: { value: new THREE.Color(0xfff1d2) },
    uEyeOffset: { value: new THREE.Vector2(0, 0) },
    uHaloEnergy: { value: 0 },
    uEyeGlowStrength: { value: 1.0 },
    uBlush: { value: 0.6 },
  };
  const pebbleMat = new THREE.ShaderMaterial({
    vertexShader: PEBBLE_VERTEX_SHADER,
    fragmentShader: PEBBLE_FRAGMENT_SHADER,
    uniforms: pebbleUniforms,
  });
  const pebbleMesh = new THREE.Mesh(createPebbleGeometry(), pebbleMat);
  bodyPivot.add(pebbleMesh);

  // 5. Luminous Warm-Cream Pill Eyes with 3D Bevel Shading & Subtle Recessed Drop Shadows
  const faceGroup = new THREE.Group();
  faceGroup.position.set(0, 0.015, 0.615);
  bodyPivot.add(faceGroup);

  const eyeUniforms = {
    uCoreColor: { value: new THREE.Color(0xfff5db) },
    uEdgeColor: { value: new THREE.Color(0xe6ca9c) },
    uOpacity: { value: 0.99 },
  };
  const eyeMat = new THREE.ShaderMaterial({
    vertexShader: EYE_VERTEX_SHADER,
    fragmentShader: EYE_FRAGMENT_SHADER,
    uniforms: eyeUniforms,
    transparent: true,
  });
  const eyeGeo = new THREE.CapsuleGeometry(0.072, 0.145, 14, 24);

  const leftEyeShadowMat = new THREE.SpriteMaterial({
    map: eyeShadowTex,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const leftEyeShadow = new THREE.Sprite(leftEyeShadowMat);
  leftEyeShadow.position.set(-0.205, -0.014, -0.032);
  leftEyeShadow.scale.set(0.24, 0.36, 1);

  const rightEyeShadowMat = new THREE.SpriteMaterial({
    map: eyeShadowTex,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const rightEyeShadow = new THREE.Sprite(rightEyeShadowMat);
  rightEyeShadow.position.set(0.205, -0.014, -0.032);
  rightEyeShadow.scale.set(0.24, 0.36, 1);

  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(-0.205, 0.01, -0.008);
  leftEye.rotation.y = -0.14;
  leftEye.scale.set(1, 1, 0.44);

  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(0.205, 0.01, -0.008);
  rightEye.rotation.y = 0.14;
  rightEye.scale.set(1, 1, 0.44);

  // Curve the pill into a happy crescent for a dance or a completed task.
  const crescent = eyeGeo.clone().rotateZ(Math.PI / 2).scale(0.8, 0.46, 0.4);
  const points = crescent.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    points.setY(i, points.getY(i) + 0.04 - 7 * points.getX(i) ** 2);
  }
  crescent.computeVertexNormals();
  const happyEyes = new THREE.Group();
  for (const eye of [leftEye, rightEye]) {
    const arc = new THREE.Mesh(crescent, eyeMat);
    arc.position.copy(eye.position);
    happyEyes.add(arc);
  }
  faceGroup.add(happyEyes);

  // 6. Warm-Cream Expressive Mouth Pill (STRICTLY ONLY visible when ROM speaks — never when user talks!)
  const mouthUniforms = {
    uCoreColor: { value: new THREE.Color(0xfff2d2) },
    uEdgeColor: { value: new THREE.Color(0xe0c191) },
    uOpacity: { value: 0.0 },
  };
  const mouthMat = new THREE.ShaderMaterial({
    vertexShader: EYE_VERTEX_SHADER,
    fragmentShader: EYE_FRAGMENT_SHADER,
    uniforms: mouthUniforms,
    transparent: true,
  });
  const voiceMouth = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.072, 10, 18), mouthMat);
  voiceMouth.rotation.z = Math.PI / 2;
  voiceMouth.position.set(0, -0.21, -0.005);
  voiceMouth.scale.set(1, 1, 0.42);

  const mouthShadowMat = new THREE.SpriteMaterial({
    map: eyeShadowTex,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const mouthShadow = new THREE.Sprite(mouthShadowMat);
  mouthShadow.position.set(0, -0.222, -0.028);
  mouthShadow.scale.set(0.22, 0.14, 1);

  faceGroup.add(leftEyeShadow, rightEyeShadow, leftEye, rightEye, mouthShadow, voiceMouth);

  // Animation state
  const targetCrown = new THREE.Color();
  const targetMid = new THREE.Color();
  const targetBase = new THREE.Color();
  const targetHalo = new THREE.Color();
  let smoothRomSpeech = 0;
  let smoothUserListen = 0;
  let smoothLookX = 0;
  let smoothLookY = 0;
  let attentive = 0;
  let curious = 0;
  let nextBlinkAt = 2.6;
  let blinkPhase = 0;
  let ringClock = 0;

  return {
    group,
    update(dt, t, state, audioLevel, palette, lookX, lookY, activeTrick, reducedMotion) {
      const clampedInputAudio = Math.max(0, Math.min(1, audioLevel));
      const isRomSpeaking = state === "speaking" || state === "on_call";
      const isThinking = state === "thinking" || state === "scanning";
      const isSleeping = state === "sleeping";
      const isListening = state === "listening" || state === "confirming";
      const ease = Math.min(1, dt * 9);
      attentive += ((isListening ? 1 : 0) - attentive) * ease;
      curious += ((state === "confirming" ? 1 : 0) - curious) * ease;

      // STRICT SEPARATION:
      // - `romSpeechTarget` drives Kibo's MOUTH and speaking bounce ONLY when Rom is talking!
      // - `userListenTarget` drives attentive halo pulse & eye perk when the USER is talking (mouth stays closed!).
      let romSpeechTarget = 0;
      let userListenTarget = 0;

      if (isRomSpeaking) {
        // Use real Piper RMS envelope when present, seamlessly supplemented by natural syllable rhythm
        const syllableWave =
          0.22 +
          0.34 * Math.abs(Math.sin(t * 9.8)) * (0.62 + 0.38 * Math.sin(t * 4.3 + 0.7)) +
          0.14 * Math.abs(Math.sin(t * 15.6 + 1.4));
        romSpeechTarget =
          clampedInputAudio >= 0.07
            ? Math.min(1, clampedInputAudio * 0.85 + syllableWave * 0.25)
            : syllableWave;
      } else if (!isSleeping) {
        userListenTarget = clampedInputAudio;
        if (isListening) {
          userListenTarget = Math.max(userListenTarget, 0.28 + 0.10 * Math.sin(t * 2.8));
        } else if (state === "alert") {
          userListenTarget = Math.max(userListenTarget, 0.42 + 0.24 * Math.abs(Math.sin(t * 6.0)));
        } else if (state === "celebrate") {
          userListenTarget = Math.max(userListenTarget, 0.48 + 0.22 * Math.sin(t * 9.0));
        } else if (isThinking) {
          userListenTarget = Math.max(userListenTarget, 0.22 + 0.10 * Math.sin(t * 4.2));
        }
      }

      smoothRomSpeech += (romSpeechTarget - smoothRomSpeech) * Math.min(1, dt * 16);
      smoothUserListen += (userListenTarget - smoothUserListen) * Math.min(1, dt * 11);
      const totalEnergy = Math.max(smoothRomSpeech, smoothUserListen);

      smoothLookX += (lookX - smoothLookX) * Math.min(1, dt * 7);
      smoothLookY += (lookY - smoothLookY) * Math.min(1, dt * 7);

      const finish = kiboFinish(state, palette);
      targetCrown.set(finish.crown);
      targetMid.set(finish.mid);
      targetBase.set(finish.base);
      targetHalo.set(finish.halo);

      const cLerp = Math.min(1, dt * 5.0);
      pebbleUniforms.uColorCrown.value.lerp(targetCrown, cLerp);
      pebbleUniforms.uColorMid.value.lerp(targetMid, cLerp);
      pebbleUniforms.uColorBase.value.lerp(targetBase, cLerp);
      pebbleUniforms.uColorHalo.value.lerp(targetHalo, cLerp);
      pebbleUniforms.uHaloEnergy.value = totalEnergy;
      pebbleUniforms.uEyeGlowStrength.value = isSleeping ? 0.35 : 0.95 + totalEnergy * 0.25;
      pebbleUniforms.uBlush.value = isSleeping ? 0.22 : 0.58 + 0.25 * totalEnergy;

      // Calm breathing bob & subtle conversational bounce ONLY when Rom talks
      const breathFreq = isSleeping ? 1.15 : 2.0;
      const breathY = Math.sin(t * breathFreq) * (isSleeping ? 0.022 : 0.036);
      const talkBounce =
        isRomSpeaking || state === "celebrate"
          ? Math.abs(Math.sin(t * 7.6)) * smoothRomSpeech * 0.048
          : 0;
      const trickHop =
        activeTrick?.trick === "dance"
          ? Math.abs(Math.sin(activeTrick.progress * Math.PI * 3)) * 0.13
          : activeTrick?.trick === "stretch"
            ? Math.sin(activeTrick.progress * Math.PI) * 0.07
            : 0;

      const peek = activeTrick?.trick === "peek" ? Math.sin(activeTrick.progress * Math.PI) : 0;
      bodyPivot.position.set(0.13 * peek, breathY + talkBounce + trickHop + 0.04 * attentive, 0);

      // Subtle squash & stretch
      let sx = 1.0;
      let sy = 1.0;
      if (activeTrick?.trick === "stretch") {
        const p = Math.sin(activeTrick.progress * Math.PI);
        sx = 1.0 - p * 0.09;
        sy = 1.0 + p * 0.13;
      } else {
        const pulse = smoothRomSpeech * 0.038 + smoothUserListen * 0.015;
        sx = 1.0 + pulse * 0.6;
        sy = 1.0 + pulse * 0.35 + Math.sin(t * breathFreq) * 0.012;
      }
      bodyPivot.scale.set(sx, sy, 1.0);

      // Attentive head tilt when user talks or Rom thinks; gentle nod while Rom talks
      const listenTilt = smoothUserListen > 0.08 ? 0.075 * smoothUserListen : 0;
      const baseTiltZ = isThinking
        ? 0.11 + Math.sin(t * 2.0) * 0.035
        : activeTrick?.trick === "dance"
          ? Math.sin(activeTrick.progress * Math.PI * 4) * 0.20
          : -smoothLookX * 0.07 + listenTilt;
      const spinY =
        activeTrick?.trick === "spin360"
          ? activeTrick.progress * Math.PI * 2
          : 0;
      const talkNodX = isRomSpeaking ? Math.sin(t * 6.8) * smoothRomSpeech * 0.065 : 0;

      bodyPivot.rotation.y = smoothLookX * 0.30 + spinY;
      bodyPivot.rotation.x = smoothLookY * 0.20 + talkNodX;
      bodyPivot.rotation.z = baseTiltZ - 0.23 * curious - 0.21 * peek;

      // Shadow follows bob height
      const shadowScale = 1.78 - bodyPivot.position.y * 0.55;
      shadowSprite.scale.set(shadowScale, shadowScale * 0.35, 1);

      // Natural randomized blinking
      if (t >= nextBlinkAt && !isSleeping) {
        blinkPhase = 1.0;
        const doubleBlink = Math.random() < 0.18;
        nextBlinkAt = t + (doubleBlink ? 0.28 : 2.8 + Math.random() * 2.8);
      }
      if (blinkPhase > 0) {
        blinkPhase = Math.max(0, blinkPhase - dt * 6.8);
      }
      const blinkSquash = blinkPhase > 0 ? 1.0 - Math.sin(blinkPhase * Math.PI) * 0.90 : 1.0;

      // Eye tracking position + synced ceramic face glow bounce
      const eyeOffsetX = isThinking
        ? Math.sin(t * 1.9) * 0.05
        : smoothLookX * 0.075;
      const eyeOffsetY = isThinking
        ? 0.045
        : -smoothLookY * 0.048;

      faceGroup.position.set(eyeOffsetX, 0.015 + eyeOffsetY, 0.615);
      pebbleUniforms.uEyeOffset.value.set(eyeOffsetX, eyeOffsetY);

      const eyePerk = smoothUserListen * 0.12 + smoothRomSpeech * 0.08 + attentive * 0.1;
      happyEyes.visible = state === "celebrate" || (!isSleeping && activeTrick?.trick === "dance");
      leftEye.visible = rightEye.visible = !happyEyes.visible;
      const eyeScaleY = isSleeping ? 0.14 : (1.0 + eyePerk) * blinkSquash;
      const eyeScaleX = isSleeping ? 1.24 : 1.0 + (1.0 - blinkSquash) * 0.15;

      leftEye.scale.set(eyeScaleX, Math.max(0.1, eyeScaleY), 0.44);
      rightEye.scale.set(eyeScaleX, Math.max(0.1, eyeScaleY * (1 - 0.21 * curious)), 0.44);
      leftEyeShadow.scale.set(0.24 * eyeScaleX, 0.36 * Math.max(0.2, eyeScaleY), 1);
      rightEyeShadow.scale.set(0.24 * eyeScaleX, 0.36 * Math.max(0.2, eyeScaleY), 1);
      eyeUniforms.uOpacity.value = isSleeping ? 0.62 : 0.99;
      leftEyeShadowMat.opacity = isSleeping ? 0.22 : 0.55;
      rightEyeShadowMat.opacity = isSleeping ? 0.22 : 0.55;

      // MOUTH: STRICTLY ONLY animates when ROM IS SPEAKING (`isRomSpeaking`)!
      // Stays completely closed (opacity = 0) while idle or while the USER is talking!
      const targetMouthOpacity = isRomSpeaking && !isSleeping ? 0.95 : 0.0;
      mouthUniforms.uOpacity.value +=
        (targetMouthOpacity - mouthUniforms.uOpacity.value) * Math.min(1, dt * 15);
      mouthShadowMat.opacity = mouthUniforms.uOpacity.value * 0.45;

      // Capsule is rotated 90° around Z: local X = vertical mouth opening, local Y = horizontal mouth width
      const mouthOpen = 0.55 + smoothRomSpeech * 1.35;
      const mouthWide = 0.72 + smoothRomSpeech * 0.68 + Math.sin(t * 11.4) * 0.12 * smoothRomSpeech;
      voiceMouth.scale.set(mouthOpen, Math.max(0.55, mouthWide), 0.42);
      mouthShadow.scale.set(0.22 * mouthWide, 0.11 * mouthOpen, 1);

      // Soft radial sage/ceramic aura bloom behind Kibo
      auraMat.color.copy(pebbleUniforms.uColorHalo.value);
      const auraBreath = Math.sin(t * 1.8) * 0.035;
      const auraScale = 2.38 + auraBreath + totalEnergy * 0.16;
      auraSprite.scale.set(auraScale, auraScale, 1);
      auraMat.opacity = isSleeping ? 0.36 : Math.min(0.90, 0.68 + totalEnergy * 0.22);

      // Delicate concentric acoustic rings behind Kibo (calm studio rings at idle, expanding ripples when active)
      const isActiveWave = isRomSpeaking || smoothUserListen > 0.06 || isThinking || state === "alert";
      const ringSpeed = isRomSpeaking
        ? 0.52 + smoothRomSpeech * 0.58
        : smoothUserListen > 0.06
          ? 0.38 + smoothUserListen * 0.36
          : 0.12;
      ringClock = reducedMotion ? 0.17 : ringClock + dt * ringSpeed;

      for (let i = 0; i < waveRings.length; i++) {
        const ring = waveRings[i];
        ring.mat.color.copy(pebbleUniforms.uColorHalo.value);

        if (isActiveWave) {
          const p = (ringClock + ring.phase) % 1.0;
          const radiusScale = 0.88 + p * (0.44 + totalEnergy * 0.08);
          ring.mesh.scale.setScalar(radiusScale);
          // Smooth bell fade so rings vanish cleanly well before canvas border (zero edge clipping)
          const env = Math.sin(p * Math.PI);
          const peak = Math.min(0.52, 0.22 + totalEnergy * 0.32);
          ring.mat.opacity = env * peak;
        } else {
          // Calm concentric studio rings matching Concept B aesthetic
          const gentleBreath = Math.sin(t * 1.4 - i * 0.9) * 0.018;
          ring.mesh.scale.setScalar(ring.baseScale + gentleBreath);
          const idleAlpha = isSleeping ? [0.10, 0.06, 0.03][i] : [0.30, 0.19, 0.10][i];
          ring.mat.opacity = idleAlpha;
        }
      }
    },
    dispose() {
      for (const tex of textures) tex.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m.dispose());
        } else if (obj instanceof THREE.Sprite) {
          obj.material.dispose();
        }
      });
    },
  };
}
