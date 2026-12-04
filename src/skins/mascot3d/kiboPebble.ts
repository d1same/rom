import * as THREE from "three";
import type { MascotState } from "../../types/rom";
import type { MascotTrick } from "../Mascot3DCanvas";

export type OrbColorPreset = "cyan" | "mint" | "gold" | "violet";

export interface KiboPebbleHandle {
  group: THREE.Group;
  update: (
    dt: number,
    timeSec: number,
    state: MascotState,
    audioLevel: number,
    palette: OrbColorPreset,
    lookX: number,
    lookY: number,
    activeTrick: { trick: MascotTrick; progress: number } | null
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
  uniform vec3 uColorTop;
  uniform vec3 uColorBottom;
  uniform vec3 uColorRim;
  uniform float uAudio;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec3 vLocalPos;

  // Ultra-subtle tactile matte ceramic grain (no gloss, no plastic shine)
  float grain(vec3 p) {
    return fract(sin(dot(floor(p * 85.0), vec3(12.9898, 78.233, 45.164))) * 43758.5453) - 0.5;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPos);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);

    // Soft wrap-diffused daylight (velvety matte clay/ceramic — zero specular hotspot)
    vec3 keyDir = normalize(vec3(-0.32, 0.78, 0.54));
    vec3 fillDir = normalize(vec3(0.55, -0.25, 0.45));
    float keyLight = clamp(dot(N, keyDir) * 0.34 + 0.66, 0.32, 1.0);
    float fillLight = clamp(dot(N, fillDir) * 0.14 + 0.14, 0.0, 0.25);

    // Gentle organic two-tone ceramic glaze gradient (warm charcoal top -> muted sage/stone base)
    float h = smoothstep(-0.72, 0.62, vLocalPos.y);
    vec3 baseCol = mix(uColorBottom, uColorTop, h);

    // Subtle matte edge lift (ceramic silhouette separation without glass glare)
    float softEdge = pow(1.0 - ndotv, 2.8) * (0.20 + uAudio * 0.12);
    vec3 col = baseCol * (keyLight + fillLight * 0.45);
    col = mix(col, uColorRim, softEdge);

    // Delicate stone micro-texture
    col += grain(vLocalPos) * 0.012;

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

function createPebbleGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.82, 64, 48);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Normalize onto unit sphere to sculpt a soft organic squircle/river-stone pebble
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;

    // Gentle superellipsoid fullness + slightly broader grounded bottom
    const p = 2.45;
    const denom = Math.pow(
      Math.pow(Math.abs(nx), p) + Math.pow(Math.abs(ny), p) + Math.pow(Math.abs(nz), p),
      1 / p
    );
    const s = 0.80 / (denom || 1);
    const bottomFullness = 1.0 + Math.max(0, -ny) * 0.075 - Math.max(0, ny) * 0.03;

    x = nx * s * 1.12 * bottomFullness;
    y = ny * s * 0.94;
    z = nz * s * 0.78;

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(64, 32, 4, 64, 32, 60);
    g.addColorStop(0, "rgba(10, 14, 16, 0.46)");
    g.addColorStop(0.55, "rgba(10, 14, 16, 0.18)");
    g.addColorStop(1, "rgba(10, 14, 16, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 64);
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
  const shadowTex = createSoftShadowTexture();
  textures.push(shadowTex);

  // Soft grounded contact shadow underneath Kibo
  const shadowMat = new THREE.SpriteMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
  });
  const shadowSprite = new THREE.Sprite(shadowMat);
  shadowSprite.position.set(0, -0.96, -0.05);
  shadowSprite.scale.set(1.75, 0.56, 1);
  group.add(shadowSprite);

  // 3 Soft Matte Concentric Soundwave Rings behind the pebble (zero gloss / non-additive)
  const waveRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x89b5a6,
      transparent: true,
      opacity: 0.0,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.014, 8, 72), mat);
    mesh.position.set(0, 0.02, -0.34 - i * 0.05);
    group.add(mesh);
    waveRings.push({ mesh, mat, phase: i / 3 });
  }

  // Sculpted Matte Ceramic Pebble Body
  const pebbleUniforms = {
    uColorTop: { value: new THREE.Color(0x566368) },
    uColorBottom: { value: new THREE.Color(0x7ca396) },
    uColorRim: { value: new THREE.Color(0xb5d6ca) },
    uAudio: { value: 0 },
  };
  const pebbleMat = new THREE.ShaderMaterial({
    vertexShader: PEBBLE_VERTEX_SHADER,
    fragmentShader: PEBBLE_FRAGMENT_SHADER,
    uniforms: pebbleUniforms,
  });
  const pebbleMesh = new THREE.Mesh(createPebbleGeometry(), pebbleMat);
  bodyPivot.add(pebbleMesh);

  // Minimal Expressive Warm-Cream Pill Eyes (mounted cleanly proud of the matte ceramic face)
  const faceGroup = new THREE.Group();
  faceGroup.position.set(0, 0.03, 0.668);
  bodyPivot.add(faceGroup);

  const eyeMat = new THREE.MeshBasicMaterial({
    color: 0xf7f2e4,
    transparent: true,
    opacity: 0.98,
  });
  const eyeGeo = new THREE.CapsuleGeometry(0.066, 0.14, 10, 16);

  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(-0.215, 0.02, -0.012);
  leftEye.rotation.y = -0.15;
  leftEye.scale.set(1, 1, 0.45);

  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(0.215, 0.02, -0.012);
  rightEye.rotation.y = 0.15;
  rightEye.scale.set(1, 1, 0.45);

  // Subtle matte voice-pulse dot below eyes (appears gently while Rom talks)
  const voiceDotMat = new THREE.MeshBasicMaterial({
    color: 0xf2ebda,
    transparent: true,
    opacity: 0.0,
  });
  const voiceDot = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.055, 8, 12), voiceDotMat);
  voiceDot.rotation.z = Math.PI / 2;
  voiceDot.position.set(0, -0.175, 0.01);
  voiceDot.scale.set(1, 1, 0.45);

  faceGroup.add(leftEye, rightEye, voiceDot);

  // Animation state
  const targetTop = new THREE.Color();
  const targetBottom = new THREE.Color();
  const targetRim = new THREE.Color();
  let smoothAudio = 0;
  let smoothLookX = 0;
  let smoothLookY = 0;
  let nextBlinkAt = 2.6;
  let blinkPhase = 0; // >0 while blinking
  let ringClock = 0;

  return {
    group,
    update(dt, t, state, audioLevel, palette, lookX, lookY, activeTrick) {
      let effectiveAudio = Math.max(0, Math.min(1, audioLevel));
      if (effectiveAudio < 0.04 && (state === "speaking" || state === "on_call")) {
        effectiveAudio =
          0.26 +
          0.26 * Math.abs(Math.sin(t * 8.6)) +
          0.16 * Math.abs(Math.sin(t * 14.3 + 1.1));
      } else if (state === "alert") {
        effectiveAudio = Math.max(effectiveAudio, 0.36 + 0.28 * Math.abs(Math.sin(t * 6.0)));
      } else if (state === "celebrate") {
        effectiveAudio = Math.max(effectiveAudio, 0.44 + 0.24 * Math.sin(t * 9.5));
      } else if (state === "thinking" || state === "scanning") {
        effectiveAudio = Math.max(effectiveAudio, 0.16 + 0.08 * Math.sin(t * 4.5));
      } else if (state === "sleeping") {
        effectiveAudio = 0;
      }

      smoothAudio += (effectiveAudio - smoothAudio) * Math.min(1, dt * 13);
      smoothLookX += (lookX - smoothLookX) * Math.min(1, dt * 7);
      smoothLookY += (lookY - smoothLookY) * Math.min(1, dt * 7);

      // 4 Calm Matte Ceramic Palettes (true sRGB after colorspace_fragment)
      const palettes: Record<OrbColorPreset, [number, number, number]> = {
        cyan: [0x566368, 0x7ca396, 0xb5d6ca],   // Charcoal Sage (Concept B signature)
        mint: [0x4d6962, 0x84b8a5, 0xbce0d2],   // Soft Moss
        gold: [0x6e6054, 0xb39778, 0xe6d3b3],   // Warm Clay
        violet: [0x5d586e, 0x8e85ab, 0xc7c0e0], // Dusk Stone
      };
      const [pTop, pBot, pRim] = palettes[palette] ?? palettes.cyan;

      if (state === "alert" || state === "on_hold") {
        targetTop.setHex(0x6c5945);
        targetBottom.setHex(0xc49558);
        targetRim.setHex(0xf0d29c);
      } else if (state === "thinking" || state === "scanning") {
        targetTop.setHex(0x4e5f73);
        targetBottom.setHex(0x7293b5);
        targetRim.setHex(0xb4cde6);
      } else if (state === "sleeping") {
        targetTop.setHex(0x444e54);
        targetBottom.setHex(0x5a6e6b);
        targetRim.setHex(0x879e99);
      } else {
        targetTop.setHex(pTop);
        targetBottom.setHex(pBot);
        targetRim.setHex(pRim);
      }

      const cLerp = Math.min(1, dt * 5.0);
      pebbleUniforms.uColorTop.value.lerp(targetTop, cLerp);
      pebbleUniforms.uColorBottom.value.lerp(targetBottom, cLerp);
      pebbleUniforms.uColorRim.value.lerp(targetRim, cLerp);
      pebbleUniforms.uAudio.value = smoothAudio;

      // Calm breathing bob & subtle conversational bounce
      const breathFreq = state === "sleeping" ? 1.2 : 2.1;
      const breathY = Math.sin(t * breathFreq) * (state === "sleeping" ? 0.025 : 0.045);
      const talkBounce =
        state === "speaking" || state === "celebrate"
          ? Math.abs(Math.sin(t * 7.2)) * smoothAudio * 0.055
          : 0;
      const trickHop =
        activeTrick?.trick === "dance"
          ? Math.abs(Math.sin(activeTrick.progress * Math.PI * 3)) * 0.14
          : activeTrick?.trick === "stretch"
            ? Math.sin(activeTrick.progress * Math.PI) * 0.08
            : 0;

      bodyPivot.position.y = breathY + talkBounce + trickHop;

      // Subtle squash & stretch
      let sx = 1.0;
      let sy = 1.0;
      if (activeTrick?.trick === "stretch") {
        const p = Math.sin(activeTrick.progress * Math.PI);
        sx = 1.0 - p * 0.10;
        sy = 1.0 + p * 0.14;
      } else {
        const pulse = smoothAudio * 0.045;
        sx = 1.0 + pulse * 0.65;
        sy = 1.0 + pulse * 0.35 + Math.sin(t * breathFreq) * 0.015;
      }
      bodyPivot.scale.set(sx, sy, 1.0);

      // Gentle cursor tracking tilt + thinking curiosity tilt + spin trick
      const baseTiltZ =
        state === "thinking" || state === "scanning"
          ? 0.12 + Math.sin(t * 2.0) * 0.04
          : activeTrick?.trick === "dance"
            ? Math.sin(activeTrick.progress * Math.PI * 4) * 0.22
            : -smoothLookX * 0.08;
      const spinY =
        activeTrick?.trick === "spin360"
          ? activeTrick.progress * Math.PI * 2
          : 0;
      const talkNodX =
        state === "speaking" ? Math.sin(t * 6.5) * smoothAudio * 0.07 : 0;

      bodyPivot.rotation.y = smoothLookX * 0.34 + spinY;
      bodyPivot.rotation.x = smoothLookY * 0.22 + talkNodX;
      bodyPivot.rotation.z = baseTiltZ;

      // Shadow gently follows bob height
      const shadowScale = 1.72 - bodyPivot.position.y * 0.65;
      shadowSprite.scale.set(shadowScale, shadowScale * 0.32, 1);

      // Natural randomized blinking
      if (t >= nextBlinkAt && state !== "sleeping") {
        blinkPhase = 1.0;
        const doubleBlink = Math.random() < 0.18;
        nextBlinkAt = t + (doubleBlink ? 0.28 : 2.8 + Math.random() * 2.8);
      }
      if (blinkPhase > 0) {
        blinkPhase = Math.max(0, blinkPhase - dt * 6.8);
      }
      const blinkSquash = blinkPhase > 0 ? 1.0 - Math.sin(blinkPhase * Math.PI) * 0.90 : 1.0;

      // Eye position & expressive shape per state
      const eyeOffsetX =
        state === "thinking" || state === "scanning"
          ? Math.sin(t * 1.9) * 0.055
          : smoothLookX * 0.085;
      const eyeOffsetY =
        state === "thinking" || state === "scanning"
          ? 0.055
          : -smoothLookY * 0.055;

      faceGroup.position.set(eyeOffsetX, 0.03 + eyeOffsetY, 0.668);

      const eyeScaleY =
        state === "sleeping"
          ? 0.14
          : state === "celebrate"
            ? 0.55
            : (1.0 + smoothAudio * 0.14) * blinkSquash;
      const eyeScaleX = state === "sleeping" ? 1.25 : 1.0 + (1.0 - blinkSquash) * 0.16;

      leftEye.scale.set(eyeScaleX, Math.max(0.1, eyeScaleY), 0.42);
      rightEye.scale.set(eyeScaleX, Math.max(0.1, eyeScaleY), 0.42);
      eyeMat.opacity = state === "sleeping" ? 0.62 : 0.96;

      // Subtle warm-cream voice indicator below eyes while talking
      const speakingVisible = state === "speaking" || state === "on_call" || smoothAudio > 0.14;
      const targetDotOpacity = speakingVisible && state !== "sleeping" ? Math.min(0.85, smoothAudio * 1.2) : 0.0;
      voiceDotMat.opacity += (targetDotOpacity - voiceDotMat.opacity) * Math.min(1, dt * 12);
      const dotW = 0.65 + smoothAudio * 1.15;
      const dotH = 0.75 + smoothAudio * 0.55;
      voiceDot.scale.set(dotH, dotW, 0.45);

      // Matte concentric acoustic rings pulse smoothly outward behind Kibo when active
      const activeRings = smoothAudio > 0.05 || state === "speaking" || state === "thinking" || state === "alert";
      const ringSpeed = state === "speaking" ? 0.55 + smoothAudio * 0.65 : 0.35;
      ringClock += dt * ringSpeed;

      for (const ring of waveRings) {
        const p = (ringClock + ring.phase) % 1.0;
        const radiusScale = 0.86 + p * (0.36 + smoothAudio * 0.20);
        ring.mesh.scale.setScalar(radiusScale);
        ring.mat.color.copy(pebbleUniforms.uColorRim.value);
        const env = Math.sin(p * Math.PI);
        const peakOpacity = activeRings ? Math.min(0.42, 0.14 + smoothAudio * 0.34) : 0.05;
        ring.mat.opacity = env * peakOpacity;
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
