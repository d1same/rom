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

  // Smooth harmonic 3D wave noise for organic matte breathing & voice ripples
  float waveNoise(vec3 p, float t) {
    float n = 0.0;
    n += sin(p.x * 2.9 + t * 1.6) * cos(p.y * 2.7 - t * 1.2) * sin(p.z * 3.1 + t * 1.4);
    n += 0.50 * sin(p.x * 5.6 - t * 2.3 + p.y * 4.4) * cos(p.z * 5.1 + t * 1.9);
    n += 0.22 * cos(p.y * 9.0 + t * 3.2 - p.z * 7.4);
    return n / 1.72;
  }

  void main() {
    float t = uTime * uSpeed;
    float n = waveNoise(normalize(position), t);
    float rippleAmp = 0.042 + uAudio * 0.22;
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

    // Soft diffused hemisphere light (matte velvet / frosted clay finish, zero specular gloss)
    vec3 lightDir = normalize(vec3(0.35, 0.72, 0.60));
    float wrapLight = clamp(dot(N, lightDir) * 0.36 + 0.64, 0.25, 1.0);

    // Gentle organic satin wave contours (no bright specular hot spots)
    float wave = 0.5 + 0.5 * sin(vNoise * 4.2 + uTime * 1.7 + length(vPos.xy) * 2.2);
    float contour = smoothstep(0.22, 0.88, wave);

    // Soft velvety edge tint instead of glossy glass Fresnel glare
    float softRim = pow(1.0 - ndotv, 2.4) * 0.36;

    // Grounded matte surface color with gentle audio-driven warmth
    vec3 baseCol = mix(uColorMid, uColorCore, contour * (0.34 + uAudio * 0.28));
    vec3 shaded = baseCol * wrapLight;
    shaded = mix(shaded, uColorRim, softRim + uAudio * 0.14);

    // Subtle matte grain depth near the silhouette
    float alpha = clamp(0.86 + (1.0 - ndotv) * 0.10, 0.84, 0.96);
    gl_FragColor = vec4(shaded, alpha);
  }
`;

function createSoftMatteAuraTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    g.addColorStop(0, "rgba(180, 210, 220, 0.42)");
    g.addColorStop(0.45, "rgba(120, 170, 185, 0.18)");
    g.addColorStop(0.78, "rgba(60, 100, 115, 0.05)");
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

  const auraTex = createSoftMatteAuraTexture();
  textures.push(auraTex);

  // Whisper-soft ambient halo (non-additive so it never looks shiny or blown out)
  const auraMat = new THREE.SpriteMaterial({
    map: auraTex,
    color: 0x3b8e9c,
    transparent: true,
    opacity: 0.22,
    blending: THREE.NormalBlending,
    depthWrite: false,
  });
  const auraSprite = new THREE.Sprite(auraMat);
  auraSprite.scale.set(2.45, 2.45, 1);
  group.add(auraSprite);

  // Subtle inner matte depth core (no white glare)
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0x265963,
    transparent: true,
    opacity: 0.26,
    blending: THREE.NormalBlending,
    depthWrite: false,
  });
  const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 2), coreMat);
  group.add(coreMesh);

  // Delicate matte geodesic wireframe breathing lightly under the surface
  const latticeMat = new THREE.MeshBasicMaterial({
    color: 0x5caab8,
    wireframe: true,
    transparent: true,
    opacity: 0.14,
    blending: THREE.NormalBlending,
    depthWrite: false,
  });
  const latticeMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 2), latticeMat);
  group.add(latticeMesh);

  // Main Matte-Velvet Audio-Reactive 3D Orb
  const orbUniforms = {
    uTime: { value: 0 },
    uAudio: { value: 0 },
    uSpeed: { value: 1.0 },
    uColorCore: { value: new THREE.Color(0x63bcc9) },
    uColorMid: { value: new THREE.Color(0x215c6b) },
    uColorRim: { value: new THREE.Color(0x7acbb8) },
  };
  const orbMat = new THREE.ShaderMaterial({
    vertexShader: ORB_VERTEX_SHADER,
    fragmentShader: ORB_FRAGMENT_SHADER,
    uniforms: orbUniforms,
    transparent: true,
    depthWrite: true,
    blending: THREE.NormalBlending,
  });
  const orbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.75, 64, 64), orbMat);
  group.add(orbMesh);

  // 3 Fine Matte Counter-Rotating Orbital Rings (smooth animations, zero gloss)
  const ringMatPrimary = new THREE.MeshBasicMaterial({
    color: 0x62b5c4,
    transparent: true,
    opacity: 0.44,
    blending: THREE.NormalBlending,
    depthWrite: false,
  });
  const ringMatAccent = new THREE.MeshBasicMaterial({
    color: 0x76c7b0,
    transparent: true,
    opacity: 0.34,
    blending: THREE.NormalBlending,
    depthWrite: false,
  });

  const ringOuter = makeSegmentedHudRing(1.05, 0.010, 6, 0.64, ringMatPrimary);
  ringOuter.rotation.set(0.55, 0.25, 0);

  const ringMid = makeSegmentedHudRing(0.94, 0.008, 10, 0.48, ringMatAccent);
  ringMid.rotation.set(-0.78, 0.4, 0.35);

  const ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.006, 8, 64), ringMatPrimary);
  ringInner.rotation.set(1.15, -0.35, 0);

  group.add(ringOuter, ringMid, ringInner);

  // 72 Soft Matte Orbital Particles that breathe outward when talking
  const particleCount = 72;
  const basePositions = new Float32Array(particleCount * 3);
  const livePositions = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / particleCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const r = 0.91 + (i % 7) * 0.05;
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
    map: auraTex,
    color: 0x8bcad4,
    size: 0.11,
    transparent: true,
    opacity: 0.42,
    blending: THREE.NormalBlending,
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
      let effectiveAudio = Math.max(0, Math.min(1, audioLevel));
      if (effectiveAudio < 0.03 && (state === "speaking" || state === "on_call")) {
        effectiveAudio =
          0.24 +
          0.26 * Math.abs(Math.sin(t * 9.0)) +
          0.16 * Math.abs(Math.sin(t * 15.1 + 1.1));
      } else if (state === "alert") {
        effectiveAudio = Math.max(effectiveAudio, 0.42 + 0.30 * Math.abs(Math.sin(t * 6.5)));
      } else if (state === "celebrate") {
        effectiveAudio = Math.max(effectiveAudio, 0.50 + 0.25 * Math.sin(t * 10.0));
      } else if (state === "thinking" || state === "scanning") {
        effectiveAudio = Math.max(effectiveAudio, 0.20 + 0.12 * Math.sin(t * 4.8));
      } else if (state === "sleeping") {
        effectiveAudio = 0.02;
      }

      smoothAudio += (effectiveAudio - smoothAudio) * Math.min(1, dt * 13);

      // Calm, refined matte palettes (muted anodized satin tones, zero neon gloss)
      const presetPalettes: Record<OrbColorPreset, [number, number, number]> = {
        cyan: [0x67becb, 0x225d6c, 0x7bcbb8],
        mint: [0x74c7a9, 0x266353, 0x92d6be],
        gold: [0xd9b070, 0x73562d, 0xe3c691],
        violet: [0x9f89cc, 0x473a6b, 0x7faec9],
      };
      const [pCore, pMid, pRim] = presetPalettes[orbColor] ?? presetPalettes.cyan;

      if (state === "alert" || state === "on_hold") {
        targetCore.setHex(0xdca862);
        targetMid.setHex(0x7a5324);
        targetRim.setHex(0xe3bd81);
      } else if (state === "thinking" || state === "scanning") {
        targetCore.setHex(0x7da7d6);
        targetMid.setHex(0x2d4e78);
        targetRim.setHex(0x9a8fd1);
      } else if (state === "celebrate") {
        targetCore.setHex(0x8fd6ba);
        targetMid.setHex(0x2e6e58);
        targetRim.setHex(0xdcc27e);
      } else if (state === "sleeping") {
        targetCore.setHex(0x4b6a70);
        targetMid.setHex(0x1a3036);
        targetRim.setHex(0x3a5961);
      } else {
        targetCore.setHex(pCore);
        targetMid.setHex(pMid);
        targetRim.setHex(pRim);
      }

      const colorLerp = Math.min(1, dt * 5.0);
      orbUniforms.uColorCore.value.lerp(targetCore, colorLerp);
      orbUniforms.uColorMid.value.lerp(targetMid, colorLerp);
      orbUniforms.uColorRim.value.lerp(targetRim, colorLerp);
      orbUniforms.uTime.value = t;
      orbUniforms.uAudio.value = smoothAudio;
      orbUniforms.uSpeed.value =
        state === "sleeping"
          ? 0.4
          : state === "thinking" || state === "scanning"
            ? 1.65
            : 0.95 + smoothAudio * 1.05;

      coreMat.color.copy(orbUniforms.uColorMid.value);
      latticeMat.color.copy(orbUniforms.uColorCore.value);
      ringMatPrimary.color.copy(orbUniforms.uColorCore.value);
      ringMatAccent.color.copy(orbUniforms.uColorRim.value);
      auraMat.color.copy(orbUniforms.uColorMid.value);
      particleMat.color.copy(orbUniforms.uColorRim.value);

      const coreScale = 0.88 + smoothAudio * 0.30 + Math.sin(t * 2.8) * 0.04;
      coreMesh.scale.setScalar(coreScale);
      coreMesh.rotation.y = t * 0.7;
      coreMesh.rotation.x = t * 0.45;

      const latScale = 1.0 + smoothAudio * 0.14;
      latticeMesh.scale.setScalar(latScale);
      latticeMesh.rotation.y = -t * 0.55;
      latticeMesh.rotation.z = t * 0.35;
      latticeMat.opacity = 0.10 + smoothAudio * 0.18;

      const auraScale = 2.35 + smoothAudio * 0.55 + Math.sin(t * 2.1) * 0.08;
      auraSprite.scale.set(auraScale, auraScale, 1);
      auraMat.opacity = state === "sleeping" ? 0.10 : 0.18 + smoothAudio * 0.18;

      // Counter-rotating matte orbital rings keep all smooth kinetic animations
      const ringBoost =
        activeTrick?.trick === "spin360" || activeTrick?.trick === "dance"
          ? 3.0
          : state === "thinking" || state === "scanning"
            ? 2.1
            : 1.0 + smoothAudio * 1.3;

      ringOuter.rotation.z += dt * 0.60 * ringBoost;
      ringOuter.rotation.x = 0.55 + lookY * 0.34 + Math.sin(t * 0.8) * 0.11;
      ringOuter.rotation.y = 0.25 + lookX * 0.44;

      ringMid.rotation.z -= dt * 0.88 * ringBoost;
      ringMid.rotation.x = -0.78 - lookY * 0.26 + Math.cos(t * 0.9) * 0.14;

      ringInner.rotation.z += dt * 1.35 * ringBoost;
      ringInner.rotation.y = -0.35 + Math.sin(t * 1.2) * 0.26;

      // Orbiting particles breathe outward with voice/audio bursts
      const posAttr = particleGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const expand =
        1.0 +
        smoothAudio * 0.22 +
        (activeTrick ? Math.sin(activeTrick.progress * Math.PI) * 0.25 : 0);
      for (let i = 0; i < particleCount; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];
        const wobble = 1.0 + Math.sin(t * 2.3 + i * 0.7) * 0.045;
        arr[i * 3] = bx * expand * wobble;
        arr[i * 3 + 1] = by * expand * wobble;
        arr[i * 3 + 2] = bz * expand * wobble;
      }
      posAttr.needsUpdate = true;
      particles.rotation.y = t * (0.25 + smoothAudio * 0.50);
      particles.rotation.x = Math.sin(t * 0.4) * 0.16;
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
