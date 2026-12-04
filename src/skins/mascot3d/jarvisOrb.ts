import * as THREE from "three";
import type { MascotState } from "../../types/rom";
import type { MascotTrick } from "../Mascot3DCanvas";

export type OrbColorPreset = "cyan" | "mint" | "gold" | "violet";

export interface JarvisOrbHandle {
  group: THREE.Group;
  update: (
    dt: number,
    timeSec: number,
    state: MascotState,
    audioLevel: number,
    orbColor: OrbColorPreset,
    lookX: number,
    lookY: number,
    activeTrick: { trick: MascotTrick; progress: number } | null
  ) => void;
  dispose: () => void;
}

const ORB_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAudio;
  uniform float uSpeed;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vNoise;
  varying vec3 vPos;

  // Compact smooth 3D trigonometric-harmonic fbm noise for fluid liquid-plasma ripples
  float waveNoise(vec3 p, float t) {
    float n = 0.0;
    n += sin(p.x * 3.1 + t * 1.9) * cos(p.y * 2.9 - t * 1.4) * sin(p.z * 3.3 + t * 1.6);
    n += 0.55 * sin(p.x * 6.2 - t * 2.7 + p.y * 4.8) * cos(p.z * 5.7 + t * 2.2);
    n += 0.28 * cos(p.y * 10.5 + t * 3.8 - p.z * 8.4);
    return n / 1.83;
  }

  void main() {
    float t = uTime * uSpeed;
    float n = waveNoise(normalize(position), t);
    float rippleAmp = 0.055 + uAudio * 0.24;
    vec3 displaced = position + normal * (n * rippleAmp);

    vNoise = n;
    vPos = displaced;
    vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
    vViewPos = -mvPos.xyz;
    vNormal = normalize(normalMatrix * normal);

    gl_Position = projectionMatrix * mvPos;
  }
`;

const ORB_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAudio;
  uniform vec3 uColorCore;
  uniform vec3 uColorMid;
  uniform vec3 uColorRim;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vNoise;
  varying vec3 vPos;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPos);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);

    // Fresnel edge glow (classic JARVIS holographic orb rim!)
    float fresnel = pow(1.0 - ndotv, 2.35);

    // Swirling plasma filaments across the surface
    float band = 0.5 + 0.5 * sin(vNoise * 5.5 + uTime * 2.4 + length(vPos.xy) * 3.0);
    float filament = smoothstep(0.45, 0.96, band);

    // Blend luminous core -> mid plasma -> electric Fresnel rim
    vec3 col = mix(uColorMid, uColorCore, filament * (0.55 + uAudio * 0.45));
    col = mix(col, uColorRim, fresnel * 0.92);

    // Subtle bright specular plasma highlights
    col += uColorCore * pow(filament, 3.0) * (0.35 + uAudio * 0.75);
    col += uColorRim * fresnel * (0.65 + uAudio * 0.85);

    float alpha = clamp(0.42 + fresnel * 0.56 + filament * 0.22 + uAudio * 0.14, 0.38, 0.96);
    gl_FragColor = vec4(col, alpha);
  }
`;

function createSoftGlowSpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, "rgba(220, 255, 255, 1.0)");
    g.addColorStop(0.28, "rgba(85, 235, 255, 0.52)");
    g.addColorStop(0.62, "rgba(35, 165, 220, 0.16)");
    g.addColorStop(1, "rgba(0, 0, 0, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSegmentedHudRing(
  radius: number,
  tube: number,
  segments: number,
  arcCoverage: number,
  mat: THREE.Material
): THREE.Group {
  const grp = new THREE.Group();
  const step = (Math.PI * 2) / segments;
  const arcLen = step * arcCoverage;
  for (let i = 0; i < segments; i++) {
    const seg = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 20, arcLen), mat);
    seg.rotation.z = i * step;
    grp.add(seg);
  }
  return grp;
}

export function createJarvisOrb(): JarvisOrbHandle {
  const group = new THREE.Group();
  const textures: THREE.Texture[] = [];

  const glowTex = createSoftGlowSpriteTexture();
  textures.push(glowTex);

  // Soft additive outer holographic halo aura
  const auraMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0x3ce8ff,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const auraSprite = new THREE.Sprite(auraMat);
  auraSprite.scale.set(2.95, 2.95, 1);
  group.add(auraSprite);

  // Blazing inner star-core inside the translucent plasma shell
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xd8ffff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.34, 3), coreMat);
  group.add(coreMesh);

  // Wireframe neural geodesic lattice pulsing just beneath the plasma skin
  const latticeMat = new THREE.MeshBasicMaterial({
    color: 0x62f8ff,
    wireframe: true,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const latticeMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 2), latticeMat);
  group.add(latticeMesh);

  // Main Volumetric GLSL Audio-Reactive Plasma Orb!
  const orbUniforms = {
    uTime: { value: 0 },
    uAudio: { value: 0 },
    uSpeed: { value: 1.0 },
    uColorCore: { value: new THREE.Color(0xd0ffff) },
    uColorMid: { value: new THREE.Color(0x1fd8f5) },
    uColorRim: { value: new THREE.Color(0x5ef2c0) },
  };
  const orbMat = new THREE.ShaderMaterial({
    vertexShader: ORB_VERTEX_SHADER,
    fragmentShader: ORB_FRAGMENT_SHADER,
    uniforms: orbUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const orbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.76, 64, 64), orbMat);
  group.add(orbMesh);

  // 3 Precision Counter-Rotating Holographic JARVIS HUD Telemetry Rings!
  const ringMatPrimary = new THREE.MeshBasicMaterial({
    color: 0x5ef2ff,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const ringMatAccent = new THREE.MeshBasicMaterial({
    color: 0x6bf5c5,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const ringOuter = makeSegmentedHudRing(1.06, 0.015, 6, 0.68, ringMatPrimary);
  ringOuter.rotation.set(0.55, 0.25, 0);

  const ringMid = makeSegmentedHudRing(0.95, 0.011, 12, 0.52, ringMatAccent);
  ringMid.rotation.set(-0.78, 0.4, 0.35);

  const ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.008, 8, 64), ringMatPrimary);
  ringInner.rotation.set(1.15, -0.35, 0);

  group.add(ringOuter, ringMid, ringInner);

  // 96 Shimmering Holographic Orbital Stardust Particles
  const particleCount = 96;
  const basePositions = new Float32Array(particleCount * 3);
  const livePositions = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / particleCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const r = 0.92 + (i % 7) * 0.055;
    const x = r * Math.sin(phi) * Math.cos(theta);
    const y = r * Math.cos(phi);
    const z = r * Math.sin(phi) * Math.sin(theta);
    basePositions[i * 3] = x;
    basePositions[i * 3 + 1] = y;
    basePositions[i * 3 + 2] = z;
    livePositions[i * 3] = x;
    livePositions[i * 3 + 1] = y;
    livePositions[i * 3 + 2] = z;
  }
  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute("position", new THREE.BufferAttribute(livePositions, 3));
  const particleMat = new THREE.PointsMaterial({
    map: glowTex,
    color: 0x8efaff,
    size: 0.14,
    transparent: true,
    opacity: 0.75,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const particles = new THREE.Points(particleGeo, particleMat);
  group.add(particles);

  const targetCore = new THREE.Color();
  const targetMid = new THREE.Color();
  const targetRim = new THREE.Color();
  let smoothAudio = 0;

  return {
    group,
    update(dt, t, state, audioLevel, orbColor, lookX, lookY, activeTrick) {
      // Synthesize a subtle organic speech cadence only if real WAV/mic RMS hasn't arrived yet
      let effectiveAudio = Math.max(0, Math.min(1, audioLevel));
      if (effectiveAudio < 0.03 && (state === "speaking" || state === "on_call")) {
        effectiveAudio =
          0.26 +
          0.30 * Math.abs(Math.sin(t * 9.5)) +
          0.18 * Math.abs(Math.sin(t * 16.3 + 1.1));
      } else if (state === "alert") {
        effectiveAudio = Math.max(effectiveAudio, 0.45 + 0.35 * Math.abs(Math.sin(t * 7.0)));
      } else if (state === "celebrate") {
        effectiveAudio = Math.max(effectiveAudio, 0.55 + 0.3 * Math.sin(t * 11.0));
      } else if (state === "thinking" || state === "scanning") {
        effectiveAudio = Math.max(effectiveAudio, 0.24 + 0.14 * Math.sin(t * 5.0));
      } else if (state === "sleeping") {
        effectiveAudio = 0.02;
      }

      smoothAudio += (effectiveAudio - smoothAudio) * Math.min(1, dt * 14);

      // Base palette from chosen Orb color preset
      const presetPalettes: Record<OrbColorPreset, [number, number, number]> = {
        cyan: [0xd8ffff, 0x1fd8f5, 0x5ef2c0],
        mint: [0xe6fff7, 0x3ef0b8, 0x76ffd8],
        gold: [0xfff6d6, 0xffb84d, 0xffe08a],
        violet: [0xf2e8ff, 0x9b6bff, 0x56d8ff],
      };
      const [pCore, pMid, pRim] = presetPalettes[orbColor] ?? presetPalettes.cyan;

      // State color palette choreography
      if (state === "alert" || state === "on_hold") {
        targetCore.setHex(0xfff5d6);
        targetMid.setHex(0xffa938);
        targetRim.setHex(0xffd275);
      } else if (state === "thinking" || state === "scanning") {
        targetCore.setHex(0xe0f2ff);
        targetMid.setHex(0x409cff);
        targetRim.setHex(0x8c7aff);
      } else if (state === "celebrate") {
        targetCore.setHex(0xffffff);
        targetMid.setHex(0x5ef2c0);
        targetRim.setHex(0xffd466);
      } else if (state === "sleeping") {
        targetCore.setHex(0x6ea8b0);
        targetMid.setHex(0x164a56);
        targetRim.setHex(0x286e78);
      } else {
        targetCore.setHex(pCore);
        targetMid.setHex(pMid);
        targetRim.setHex(pRim);
      }

      const colorLerp = Math.min(1, dt * 5.5);
      orbUniforms.uColorCore.value.lerp(targetCore, colorLerp);
      orbUniforms.uColorMid.value.lerp(targetMid, colorLerp);
      orbUniforms.uColorRim.value.lerp(targetRim, colorLerp);
      orbUniforms.uTime.value = t;
      orbUniforms.uAudio.value = smoothAudio;
      orbUniforms.uSpeed.value =
        state === "sleeping"
          ? 0.42
          : state === "thinking" || state === "scanning"
            ? 1.75
            : 1.0 + smoothAudio * 1.1;

      coreMat.color.copy(orbUniforms.uColorCore.value);
      latticeMat.color.copy(orbUniforms.uColorMid.value);
      ringMatPrimary.color.copy(orbUniforms.uColorMid.value);
      ringMatAccent.color.copy(orbUniforms.uColorRim.value);
      auraMat.color.copy(orbUniforms.uColorMid.value);
      particleMat.color.copy(orbUniforms.uColorCore.value);

      // Pulse inner core, wireframe lattice, and outer bloom with audio amplitude
      const coreScale = 0.86 + smoothAudio * 0.42 + Math.sin(t * 3.2) * 0.05;
      coreMesh.scale.setScalar(coreScale);
      coreMesh.rotation.y = t * 0.85;
      coreMesh.rotation.x = t * 0.55;

      const latScale = 1.0 + smoothAudio * 0.16;
      latticeMesh.scale.setScalar(latScale);
      latticeMesh.rotation.y = -t * 0.65;
      latticeMesh.rotation.z = t * 0.4;
      latticeMat.opacity = 0.18 + smoothAudio * 0.34;

      const auraScale = 2.75 + smoothAudio * 0.9 + Math.sin(t * 2.4) * 0.12;
      auraSprite.scale.set(auraScale, auraScale, 1);
      auraMat.opacity = state === "sleeping" ? 0.18 : 0.36 + smoothAudio * 0.34;

      // Counter-rotating holographic HUD rings respond to state, tricks & mouse gaze!
      const ringBoost =
        activeTrick?.trick === "spin360" || activeTrick?.trick === "dance"
          ? 3.2
          : state === "thinking" || state === "scanning"
            ? 2.2
            : 1.0 + smoothAudio * 1.35;

      ringOuter.rotation.z += dt * 0.65 * ringBoost;
      ringOuter.rotation.x = 0.55 + lookY * 0.35 + Math.sin(t * 0.8) * 0.12;
      ringOuter.rotation.y = 0.25 + lookX * 0.45;

      ringMid.rotation.z -= dt * 0.95 * ringBoost;
      ringMid.rotation.x = -0.78 - lookY * 0.28 + Math.cos(t * 0.9) * 0.15;

      ringInner.rotation.z += dt * 1.45 * ringBoost;
      ringInner.rotation.y = -0.35 + Math.sin(t * 1.3) * 0.28;

      // Orbiting stardust particles breathe outward with voice/audio bursts
      const posAttr = particleGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const expand = 1.0 + smoothAudio * 0.24 + (activeTrick ? Math.sin(activeTrick.progress * Math.PI) * 0.28 : 0);
      for (let i = 0; i < particleCount; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];
        const wobble = 1.0 + Math.sin(t * 2.5 + i * 0.7) * 0.05;
        arr[i * 3] = bx * expand * wobble;
        arr[i * 3 + 1] = by * expand * wobble;
        arr[i * 3 + 2] = bz * expand * wobble;
      }
      posAttr.needsUpdate = true;
      particles.rotation.y = t * (0.28 + smoothAudio * 0.55);
      particles.rotation.x = Math.sin(t * 0.4) * 0.18;
    },
    dispose() {
      for (const tex of textures) tex.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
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
