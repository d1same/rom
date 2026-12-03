import * as THREE from "three";
import type { SkinId } from "../../types/rom";
import {
  createBrushedMetalTexture,
  createCarbonHexTexture,
  createDynamicFaceScreen,
  createIrisTexture,
  createOpticReticleTexture,
  createSoftShadowTexture,
  createWizardCloakTexture,
  type DynamicFaceHandle,
} from "./textures";

export interface HeroRigRefs {
  root: THREE.Group;
  body: THREE.Group;
  head?: THREE.Group;
  leftArm?: THREE.Group;
  rightArm?: THREE.Group;
  leftEar?: THREE.Group;
  rightEar?: THREE.Group;
  tailSegments?: THREE.Group[];
  antenna?: THREE.Group;
  ringA?: THREE.Mesh;
  ringB?: THREE.Mesh;
  ringC?: THREE.Mesh;
  armorPetals?: Array<{ mesh: THREE.Object3D; dir: THREE.Vector3; base: THREE.Vector3 }>;
  opticDisc?: THREE.Mesh;
  spinFans?: THREE.Group[];
  blinkLeds?: THREE.MeshStandardMaterial[];
  orbiters?: THREE.Group;
  crystal?: THREE.Mesh;
  leftEyelid?: THREE.Mesh;
  rightEyelid?: THREE.Mesh;
  leftBrow?: THREE.Mesh;
  rightBrow?: THREE.Mesh;
  eyesGroup?: THREE.Group;
  eyesBaseX?: number;
  leftEye?: THREE.Object3D;
  rightEye?: THREE.Object3D;
  emissiveMats: THREE.MeshStandardMaterial[];
  shadowMesh: THREE.Mesh;
  alertRing: THREE.Mesh;
  faceScreen?: DynamicFaceHandle;
  extraTextures: THREE.Texture[];
}

/** Creates a smooth rounded box geometry by extruding a rounded-rectangle Shape with bevels. */
function makeRoundedBox(
  w: number,
  h: number,
  d: number,
  r: number,
  bevel = 0.08
): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const hw = w / 2 - bevel;
  const hh = h / 2 - bevel;
  const cr = Math.min(r, hw * 0.85, hh * 0.85);

  s.moveTo(-hw + cr, -hh);
  s.lineTo(hw - cr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  s.lineTo(hw, hh - cr);
  s.quadraticCurveTo(hw, hh, hw - cr, hh);
  s.lineTo(-hw + cr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  s.lineTo(-hw, -hh + cr);
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);

  const depth = Math.max(0.04, d - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSegments: 6,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geo.center();
  return geo;
}

function makeEmissiveMat(hex: number, intensity = 1.6): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: hex,
    emissive: new THREE.Color(hex),
    emissiveIntensity: intensity,
    roughness: 0.18,
    metalness: 0.12,
  });
}

/** Builds a spinning miniature 5-blade cooling fan inside a metallic shroud (great for 360° backs!). */
function makeSpinningFan(
  radius: number,
  matChrome: THREE.Material,
  matDark: THREE.Material
): { assembly: THREE.Group; blades: THREE.Group } {
  const assembly = new THREE.Group();
  const shroud = new THREE.Mesh(
    new THREE.TorusGeometry(radius, radius * 0.15, 12, 28),
    matChrome
  );
  const backing = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.94, 24),
    matDark
  );
  backing.position.z = -0.02;
  assembly.add(shroud, backing);

  const blades = new THREE.Group();
  blades.position.z = 0.01;
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.24, radius * 0.24, 0.05, 16),
    matChrome
  );
  hub.rotation.x = Math.PI / 2;
  blades.add(hub);

  const bladeGeo = new THREE.BoxGeometry(radius * 0.65, radius * 0.18, 0.02);
  for (let i = 0; i < 5; i++) {
    const holder = new THREE.Group();
    holder.rotation.z = (i * Math.PI * 2) / 5;
    const blade = new THREE.Mesh(bladeGeo, matChrome);
    blade.position.x = radius * 0.44;
    blade.rotation.x = 0.35;
    holder.add(blade);
    blades.add(holder);
  }
  assembly.add(blades);
  return { assembly, blades };
}

/** Builds a precision coiled helical spring mesh for Rom Classic's antenna! */
function makeHelixSpring(
  radius: number,
  height: number,
  turns: number,
  tubeRadius: number
): THREE.TubeGeometry {
  const pts: THREE.Vector3[] = [];
  const segs = turns * 14;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(ang) * radius, t * height, Math.sin(ang) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, segs * 2, tubeRadius, 8, false);
}

export function buildHeroMascotRig(skin: SkinId): HeroRigRefs {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const emissiveMats: THREE.MeshStandardMaterial[] = [];
  const extraTextures: THREE.Texture[] = [];

  const brushedTex = createBrushedMetalTexture();
  const shadowTex = createSoftShadowTexture();
  extraTextures.push(brushedTex, shadowTex);

  // Soft feathered ambient-occlusion contact shadow disc
  const shadowMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.35, 2.35),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
    })
  );
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = -1.32;
  root.add(shadowMesh);

  // Holographic floating status ring (illuminates on alerts/scanning/focus/calls)
  const alertRingMat = makeEmissiveMat(0x5ef2c0, 1.5);
  alertRingMat.transparent = true;
  alertRingMat.opacity = 0;
  const alertRing = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.026, 12, 56), alertRingMat);
  alertRing.rotation.x = Math.PI / 2;
  alertRing.position.y = -1.16;
  root.add(alertRing);

  // High-craft studio PBR materials (now illuminated by PMREM RoomEnvironment!)
  const matCeramicCream = new THREE.MeshPhysicalMaterial({
    color: 0xf4f6f0,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.65,
    clearcoatRoughness: 0.16,
  });
  const matSatinSage = new THREE.MeshPhysicalMaterial({
    color: 0x739889,
    roughness: 0.28,
    metalness: 0.18,
    clearcoat: 0.42,
    clearcoatRoughness: 0.24,
    bumpMap: brushedTex,
    bumpScale: 0.008,
  });
  const matTitanium = new THREE.MeshPhysicalMaterial({
    color: 0x26313e,
    roughness: 0.26,
    metalness: 0.72,
    clearcoat: 0.45,
    clearcoatRoughness: 0.2,
    bumpMap: brushedTex,
    bumpScale: 0.012,
  });
  const matDarkMatte = new THREE.MeshStandardMaterial({
    color: 0x11171f,
    roughness: 0.62,
    metalness: 0.35,
  });
  const matChrome = new THREE.MeshPhysicalMaterial({
    color: 0xeaf4f4,
    roughness: 0.09,
    metalness: 0.96,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06,
    bumpMap: brushedTex,
    bumpScale: 0.005,
  });
  const matCopper = new THREE.MeshPhysicalMaterial({
    color: 0xd98a55,
    roughness: 0.22,
    metalness: 0.88,
    clearcoat: 0.35,
  });
  const matGold = new THREE.MeshPhysicalMaterial({
    color: 0xf4c55b,
    roughness: 0.18,
    metalness: 0.92,
    clearcoat: 0.6,
  });
  const matGlassDome = new THREE.MeshPhysicalMaterial({
    color: 0xd8fff8,
    roughness: 0.04,
    metalness: 0.05,
    transparent: true,
    opacity: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });

  const matGlow = makeEmissiveMat(0x5ef2c0, 1.75);
  emissiveMats.push(matGlow);

  const rig: HeroRigRefs = {
    root,
    body,
    emissiveMats,
    shadowMesh,
    alertRing,
    extraTextures,
  };

  if (skin === "rom_classic") {
    // =========================================================================
    // 1. ROM CLASSIC: Sculpted Studio Retro-CRT Companion (Macintosh × Wall-E)
    // =========================================================================
    const faceScreen = createDynamicFaceScreen("crt_classic");
    rig.faceScreen = faceScreen;

    // Sculpted sage outer shell + cream front housing
    const chassis = new THREE.Mesh(makeRoundedBox(1.52, 1.56, 1.12, 0.30, 0.11), matSatinSage);
    body.add(chassis);

    const frontFace = new THREE.Mesh(makeRoundedBox(1.36, 1.40, 0.22, 0.24, 0.06), matCeramicCream);
    frontFace.position.z = 0.50;
    body.add(frontFace);

    // Recessed titanium monitor bezel
    const bezel = new THREE.Mesh(makeRoundedBox(1.16, 0.84, 0.14, 0.16, 0.035), matTitanium);
    bezel.position.set(0, 0.20, 0.58);
    body.add(bezel);

    // Live animated OLED/CRT face screen + subtle curved glass sheen layer
    const screenMat = new THREE.MeshBasicMaterial({ map: faceScreen.texture });
    const screenPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.00, 0.64), screenMat);
    screenPlane.position.set(0, 0.20, 0.655);
    body.add(screenPlane);

    const glassCover = new THREE.Mesh(
      makeRoundedBox(1.04, 0.68, 0.05, 0.12, 0.015),
      matGlassDome
    );
    glassCover.position.set(0, 0.20, 0.66);
    body.add(glassCover);

    // Retro enamel accent pills (mint / amber / coral) under the screen
    const pillColors = [0x5ef2c0, 0xffbe55, 0xff7088];
    pillColors.forEach((col, i) => {
      const pill = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.036, 0.04),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.2, metalness: 0.1 })
      );
      pill.position.set(-0.42 + i * 0.14, -0.34, 0.61);
      body.add(pill);
    });

    // Floppy drive slot + metallic lip + eject button + glowing power ring
    const floppy = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.065, 0.05), matDarkMatte);
    floppy.position.set(0.16, -0.36, 0.60);
    const floppyLip = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.02, 0.04), matChrome);
    floppyLip.position.set(0.16, -0.40, 0.61);
    const ejectBtn = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.05), matChrome);
    ejectBtn.position.set(0.40, -0.45, 0.61);
    body.add(floppy, floppyLip, ejectBtn);

    // Recessed speaker grille slots (bottom-left)
    for (let i = 0; i < 4; i++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.13, 0.03), matDarkMatte);
      slot.position.set(-0.48 + i * 0.065, -0.50, 0.61);
      body.add(slot);
    }

    // Glowing power LED ring (bottom-right)
    const pwrRing = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.014, 10, 20), matGlow);
    pwrRing.position.set(0.46, -0.52, 0.62);
    body.add(pwrRing);

    // Side precision cooling vents + titanium grip rails
    for (const side of [-1, 1]) {
      const sidePlate = new THREE.Mesh(makeRoundedBox(0.10, 0.72, 0.64, 0.10, 0.02), matTitanium);
      sidePlate.position.set(side * 0.75, 0.12, -0.04);
      body.add(sidePlate);
      for (let i = 0; i < 4; i++) {
        const vent = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.42), matChrome);
        vent.position.set(side * 0.80, 0.30 - i * 0.13, -0.04);
        body.add(vent);
      }
    }

    // === DETAILED 360° BACK: Backpack, Spinning Cooling Fan, Copper Heatsink & Battery Bar ===
    const backpack = new THREE.Mesh(makeRoundedBox(1.16, 1.14, 0.36, 0.18, 0.05), matTitanium);
    backpack.position.set(0, 0.02, -0.62);
    body.add(backpack);

    const { assembly: fanAsm, blades: fanBlades } = makeSpinningFan(0.28, matChrome, matDarkMatte);
    fanAsm.position.set(0, 0.20, -0.81);
    fanAsm.rotation.y = Math.PI;
    body.add(fanAsm);
    rig.spinFans = [fanBlades];

    // Copper heat-sink fins below fan
    for (let i = 0; i < 6; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.09), matCopper);
      fin.position.set(-0.30 + i * 0.12, -0.24, -0.80);
      body.add(fin);
    }

    // Glowing 3-bar battery status on rear lower plate
    for (let i = 0; i < 3; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.055, 0.04), matGlow);
      bar.position.set(-0.18 + i * 0.18, -0.44, -0.81);
      body.add(bar);
    }

    // === COILED HELICAL SPRING ANTENNA + GLOWING BEACON ===
    const antenna = new THREE.Group();
    antenna.position.set(0, 0.77, -0.02);
    const antBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.10, 20), matChrome);
    const coil = new THREE.Mesh(makeHelixSpring(0.06, 0.26, 4, 0.018), matChrome);
    coil.position.y = 0.04;
    const neckCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.05, 0.08, 16), matTitanium);
    neckCollar.position.y = 0.33;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 20), matGlow);
    bulb.position.y = 0.44;
    const bulbGlass = new THREE.Mesh(new THREE.SphereGeometry(0.155, 20, 20), matGlassDome);
    bulbGlass.position.y = 0.44;
    antenna.add(antBase, coil, neckCollar, bulb, bulbGlass);
    body.add(antenna);
    rig.antenna = antenna;

    // === ARTICULATED BALL-JOINT ARMS WITH CUTE ROUNDED HANDS ===
    const buildArm = (side: -1 | 1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.85, -0.22, 0.04);
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 16), matChrome);
      const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.24, 10, 16), matCeramicCream);
      forearm.position.set(side * 0.06, -0.20, 0.04);
      forearm.rotation.z = side * 0.18;
      const wrist = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.024, 10, 18), matTitanium);
      wrist.rotation.x = Math.PI / 2;
      wrist.position.set(side * 0.10, -0.34, 0.06);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 16), matSatinSage);
      hand.scale.set(1.0, 0.9, 1.15);
      hand.position.set(side * 0.11, -0.42, 0.08);
      arm.add(shoulder, forearm, wrist, hand);
      return arm;
    };
    const leftArm = buildArm(-1);
    const rightArm = buildArm(1);
    body.add(leftArm, rightArm);
    rig.leftArm = leftArm;
    rig.rightArm = rightArm;

    // === SCULPTED HOVER-BOOTS WITH GLOWING UNDERSIDE RINGS ===
    for (const sx of [-0.38, 0.38]) {
      const ankle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.14, 14), matChrome);
      ankle.position.set(sx, -0.80, 0.02);
      const boot = new THREE.Mesh(makeRoundedBox(0.32, 0.18, 0.44, 0.10, 0.04), matTitanium);
      boot.position.set(sx, -0.92, 0.08);
      const soleGlow = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.018, 10, 20), matGlow);
      soleGlow.rotation.x = Math.PI / 2;
      soleGlow.position.set(sx, -1.01, 0.08);
      body.add(ankle, boot, soleGlow);
    }
  } else if (skin === "neo_clip") {
    // =========================================================================
    // 2. NEO-CLIP: STANDING UPRIGHT Pixar-Grade Liquid-Chrome Cyber Paperclip!
    // =========================================================================
    const irisTex = createIrisTexture("#45f5c6");
    extraTextures.push(irisTex);

    // Tall, proudly STANDING classic paperclip silhouette (smooth high-res spline)
    const pts = [
      new THREE.Vector3(-0.18, 0.46, 0.05),
      new THREE.Vector3(-0.18, -0.56, 0.05),
      new THREE.Vector3(-0.08, -0.82, 0.04),
      new THREE.Vector3(0.16, -0.82, 0.03),
      new THREE.Vector3(0.28, -0.54, 0.02),
      new THREE.Vector3(0.28, 0.66, 0.0),
      new THREE.Vector3(0.14, 1.02, -0.01),
      new THREE.Vector3(-0.22, 1.02, -0.02),
      new THREE.Vector3(-0.37, 0.64, -0.03),
      new THREE.Vector3(-0.37, -0.78, -0.04),
      new THREE.Vector3(-0.18, -1.14, -0.04),
      new THREE.Vector3(0.28, -1.14, -0.05),
      new THREE.Vector3(0.45, -0.74, -0.05),
      new THREE.Vector3(0.45, 0.34, -0.05),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.32);

    // Mirror-polished liquid chrome outer loop
    const clipMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 128, 0.125, 24, false), matChrome);
    body.add(clipMesh);

    // Inner glowing fiber-optic accent thread tracing the curve front edge!
    const fiberPts = pts.map((p) => new THREE.Vector3(p.x, p.y, p.z + 0.10));
    const fiberCurve = new THREE.CatmullRomCurve3(fiberPts, false, "catmullrom", 0.32);
    const fiberMesh = new THREE.Mesh(
      new THREE.TubeGeometry(fiberCurve, 96, 0.024, 10, false),
      matGlow
    );
    body.add(fiberMesh);

    // Precision titanium end-caps + glowing energy pearls
    for (const endPt of [pts[0], pts[pts.length - 1]]) {
      const capCollar = new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 20), matTitanium);
      capCollar.position.copy(endPt);
      const capGlow = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 16), matGlow);
      capGlow.position.set(endPt.x, endPt.y + 0.07, endPt.z);
      body.add(capCollar, capGlow);
    }

    // Machined titanium waist collar rings + tiny cyber bowtie badge on lower loop!
    for (const [cx, cy, cz] of [
      [-0.37, -0.18, -0.035],
      [0.28, -0.18, 0.01],
    ]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.032, 12, 24), matTitanium);
      band.rotation.x = Math.PI / 2;
      band.position.set(cx, cy, cz);
      body.add(band);
    }

    // Cute glowing cyber bowtie on the lower torso loop
    const bowGroup = new THREE.Group();
    bowGroup.position.set(0.05, -0.34, 0.14);
    const wingGeo = new THREE.ConeGeometry(0.13, 0.24, 4);
    const leftWing = new THREE.Mesh(wingGeo, matTitanium);
    leftWing.rotation.z = -Math.PI / 2;
    leftWing.position.x = -0.11;
    const rightWing = new THREE.Mesh(wingGeo, matTitanium);
    rightWing.rotation.z = Math.PI / 2;
    rightWing.position.x = 0.11;
    const bowKnot = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), matGlow);
    bowGroup.add(leftWing, rightWing, bowKnot);
    body.add(bowGroup);

    // === PIXAR-STYLE MULTI-LAYER 3D GLASS EYES + ARTICULATED EYELIDS + BROWS ===
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0.04, 0.34, 0.26);

    const matSclera = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.08,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });
    const matIris = new THREE.MeshStandardMaterial({
      map: irisTex,
      roughness: 0.12,
      metalness: 0.1,
      emissive: new THREE.Color(0x28b896),
      emissiveIntensity: 0.45,
    });
    const matEyelid = new THREE.MeshPhysicalMaterial({
      color: 0xc2d4d8,
      roughness: 0.22,
      metalness: 0.78,
      clearcoat: 0.6,
    });

    const buildHeroEye = (xOffset: number, browTilt: number) => {
      const wrap = new THREE.Group();
      wrap.position.set(xOffset, 0, 0);

      // Metallic eye socket rim
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.028, 12, 28), matTitanium);
      rim.scale.set(0.92, 1.15, 1.0);
      rim.position.z = -0.02;

      // Glossy eyeball sphere
      const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 24), matSclera);
      sclera.scale.set(0.92, 1.15, 0.76);

      // Detailed textured iris disc sitting flush on front of eyeball
      const iris = new THREE.Mesh(new THREE.CircleGeometry(0.13, 28), matIris);
      iris.position.set(0, 0, 0.172);

      // Clear curved cornea dome over the iris
      const cornea = new THREE.Mesh(
        new THREE.SphereGeometry(0.145, 20, 20, 0, Math.PI * 2, 0, Math.PI * 0.45),
        matGlassDome
      );
      cornea.rotation.x = Math.PI / 2;
      cornea.position.set(0, 0, 0.08);

      // Articulated chrome upper eyelid hemisphere (rotates down on blinks!)
      const eyelid = new THREE.Mesh(
        new THREE.SphereGeometry(0.236, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
        matEyelid
      );
      eyelid.scale.set(0.94, 1.17, 0.80);
      eyelid.rotation.x = -0.68; // Open default

      // Sculpted expressive curved eyebrow
      const brow = new THREE.Mesh(
        makeRoundedBox(0.32, 0.085, 0.09, 0.035, 0.018),
        matTitanium
      );
      brow.position.set(0, 0.32, 0.05);
      brow.rotation.z = browTilt;

      wrap.add(rim, sclera, iris, cornea, eyelid, brow);
      return { wrap, iris, eyelid, brow };
    };

    const left = buildHeroEye(-0.23, -0.14);
    const right = buildHeroEye(0.23, 0.14);
    eyesGroup.add(left.wrap, right.wrap);
    body.add(eyesGroup);

    rig.eyesGroup = eyesGroup;
    rig.eyesBaseX = 0.04;
    rig.leftEye = left.iris;
    rig.rightEye = right.iris;
    rig.leftEyelid = left.eyelid;
    rig.rightEyelid = right.eyelid;
    rig.leftBrow = left.brow;
    rig.rightBrow = right.brow;

    // Articulated expressive chrome arms + gloved hands for standing Pixar Neo-Clip!
    const buildClipArm = (side: -1 | 1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.44, -0.14, 0.02);
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 14), matTitanium);
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.28, 8, 12), matChrome);
      upper.position.set(side * 0.12, -0.14, 0.05);
      upper.rotation.z = side * 0.48;
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.022, 10, 18), matTitanium);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(side * 0.22, -0.26, 0.09);
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 16), matCeramicCream);
      glove.scale.set(1.05, 0.9, 1.15);
      glove.position.set(side * 0.25, -0.34, 0.12);
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.06, 6, 10), matCeramicCream);
      thumb.position.set(side * 0.18, -0.30, 0.18);
      thumb.rotation.z = side * -0.5;
      arm.add(joint, upper, cuff, glove, thumb);
      return arm;
    };
    const clipLeftArm = buildClipArm(-1);
    const clipRightArm = buildClipArm(1);
    body.add(clipLeftArm, clipRightArm);
    rig.leftArm = clipLeftArm;
    rig.rightArm = clipRightArm;

    // Sleek standing cyber-sneakers / hover shoes underneath the bottom loop
    for (const sx of [-0.18, 0.24]) {
      const shoe = new THREE.Mesh(makeRoundedBox(0.24, 0.15, 0.36, 0.07, 0.03), matTitanium);
      shoe.position.set(sx, -1.16, 0.05);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.34), matGlow);
      trim.position.set(sx, -1.23, 0.05);
      body.add(shoe, trim);
    }
  } else if (skin === "cyber_rover") {
    // =========================================================================
    // 3. CYBER ROVER: Sculpted Ceramic-White & Titanium Cyber Pup!
    // =========================================================================
    const faceScreen = createDynamicFaceScreen("pup_visor");
    rig.faceScreen = faceScreen;

    // Sculpted ceramic puppy body + titanium underbelly + spine plates
    const torso = new THREE.Mesh(makeRoundedBox(0.94, 0.72, 1.12, 0.34, 0.12), matCeramicCream);
    torso.position.set(0, -0.46, -0.06);
    body.add(torso);

    const belly = new THREE.Mesh(makeRoundedBox(0.76, 0.24, 0.92, 0.16, 0.05), matTitanium);
    belly.position.set(0, -0.74, -0.06);
    body.add(belly);

    // Sculpted metallic spine plates along the back (visible on 360° turn!)
    for (let i = 0; i < 3; i++) {
      const plate = new THREE.Mesh(makeRoundedBox(0.46, 0.08, 0.22, 0.06, 0.02), matTitanium);
      plate.position.set(0, -0.10, -0.12 - i * 0.24);
      body.add(plate);
    }

    // Metallic cyber collar + glowing dog-tag pendant!
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.062, 14, 32), matTitanium);
    collar.rotation.x = Math.PI / 2 + 0.28;
    collar.position.set(0, -0.12, 0.14);
    body.add(collar);

    const tagRim = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 20), matChrome);
    tagRim.rotation.x = Math.PI / 2;
    tagRim.position.set(0, -0.32, 0.50);
    const tagGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 20), matGlow);
    tagGlow.rotation.x = Math.PI / 2;
    tagGlow.position.set(0, -0.32, 0.51);
    body.add(tagRim, tagGlow);

    // 4 sculpted articulated ceramic legs + dark titanium knee joints + glowing paws!
    for (const [lx, lz] of [
      [-0.34, 0.28],
      [0.34, 0.28],
      [-0.34, -0.40],
      [0.34, -0.40],
    ]) {
      const hip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 14), matTitanium);
      hip.position.set(lx, -0.68, lz);
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.10, 0.20, 8, 14), matCeramicCream);
      leg.position.set(lx, -0.82, lz + 0.02);
      const paw = new THREE.Mesh(makeRoundedBox(0.24, 0.14, 0.28, 0.08, 0.03), matTitanium);
      paw.position.set(lx, -0.96, lz + 0.06);
      const toeGlow = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.04), matGlow);
      toeGlow.position.set(lx, -0.96, lz + 0.20);
      body.add(hip, leg, paw, toeGlow);
    }

    // === ARTICULATED MULTI-PART PUPPY HEAD ===
    const head = new THREE.Group();
    head.position.set(0, 0.34, 0.16);
    body.add(head);
    rig.head = head;

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.20, 0.26, 16), matChrome);
    neck.position.set(0, -0.36, -0.06);
    head.add(neck);

    // Rounded ceramic head shell + subtle cheek puffs
    const skull = new THREE.Mesh(makeRoundedBox(1.22, 0.90, 0.94, 0.34, 0.13), matCeramicCream);
    head.add(skull);

    // Recessed titanium visor bezel + live animated curved OLED pup face!
    const visorFrame = new THREE.Mesh(makeRoundedBox(1.06, 0.62, 0.16, 0.22, 0.04), matTitanium);
    visorFrame.position.set(0, 0.02, 0.42);
    head.add(visorFrame);

    const visorScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.50),
      new THREE.MeshBasicMaterial({ map: faceScreen.texture })
    );
    visorScreen.position.set(0, 0.02, 0.505);
    head.add(visorScreen);

    const visorGlass = new THREE.Mesh(
      makeRoundedBox(0.96, 0.54, 0.05, 0.18, 0.015),
      matGlassDome
    );
    visorGlass.position.set(0, 0.02, 0.51);
    head.add(visorGlass);

    // Cute sculpted metallic puppy nose button on the lower snout!
    const snout = new THREE.Mesh(makeRoundedBox(0.32, 0.16, 0.18, 0.07, 0.03), matCeramicCream);
    snout.position.set(0, -0.24, 0.46);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 16), matTitanium);
    nose.scale.set(1.3, 0.85, 0.85);
    nose.position.set(0, -0.20, 0.55);
    head.add(snout, nose);

    // Articulated dual-layered perky ears (ceramic outer + glowing cyan inner membrane!)
    const buildEar = (side: -1 | 1) => {
      const ear = new THREE.Group();
      ear.position.set(side * 0.58, 0.30, -0.02);
      const earJoint = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 12), matChrome);
      const outer = new THREE.Mesh(makeRoundedBox(0.24, 0.56, 0.20, 0.10, 0.04), matCeramicCream);
      outer.position.set(side * 0.06, 0.22, 0);
      outer.rotation.z = side * -0.22;
      const innerGlow = new THREE.Mesh(makeRoundedBox(0.11, 0.36, 0.06, 0.04, 0.01), matGlow);
      innerGlow.position.set(side * 0.06, 0.22, 0.09);
      innerGlow.rotation.z = side * -0.22;
      ear.add(earJoint, outer, innerGlow);
      return ear;
    };
    const leftEar = buildEar(-1);
    const rightEar = buildEar(1);
    head.add(leftEar, rightEar);
    rig.leftEar = leftEar;
    rig.rightEar = rightEar;

    // Multi-segment articulated wagging energy tail on rear!
    const tailBase = new THREE.Group();
    tailBase.position.set(0, -0.24, -0.62);
    const seg1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.26, 8, 12), matTitanium);
    seg1.position.set(0, 0.14, -0.10);
    seg1.rotation.x = -0.55;
    tailBase.add(seg1);

    const tailTip = new THREE.Group();
    tailTip.position.set(0, 0.28, -0.20);
    const seg2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.24, 8, 12), matChrome);
    seg2.position.set(0, 0.12, -0.06);
    seg2.rotation.x = -0.35;
    const tipOrb = new THREE.Mesh(new THREE.SphereGeometry(0.10, 16, 16), matGlow);
    tipOrb.position.set(0, 0.28, -0.10);
    tailTip.add(seg2, tipOrb);
    tailBase.add(tailTip);

    body.add(tailBase);
    rig.tailSegments = [tailBase, tailTip];
  } else if (skin === "cyber_wizard") {
    // =========================================================================
    // 4. SYSWIZARD: High-Detail Cyber-Arcane Mage with Rune Cloak & Orbiting Stars
    // =========================================================================
    const cloakTex = createWizardCloakTexture();
    extraTextures.push(cloakTex);

    const matCloak = new THREE.MeshStandardMaterial({
      map: cloakTex,
      roughness: 0.52,
      metalness: 0.18,
    });
    const matBeard = new THREE.MeshPhysicalMaterial({
      color: 0xf4f7fb,
      roughness: 0.42,
      metalness: 0.02,
      clearcoat: 0.18,
    });
    const matHat = new THREE.MeshPhysicalMaterial({
      color: 0x202756,
      roughness: 0.36,
      metalness: 0.22,
      clearcoat: 0.25,
    });

    // Sculpted flared pleated wizard robe (LatheGeometry!)
    const robePts = [
      new THREE.Vector2(0.76, -0.96),
      new THREE.Vector2(0.66, -0.60),
      new THREE.Vector2(0.52, -0.14),
      new THREE.Vector2(0.42, 0.14),
      new THREE.Vector2(0.28, 0.22),
    ];
    const robe = new THREE.Mesh(new THREE.LatheGeometry(robePts, 32), matCloak);
    body.add(robe);

    // Metallic arcane shoulder pauldrons + gold rune belt with glowing diamond clasp
    for (const side of [-1, 1]) {
      const pauldron = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.55),
        matGold
      );
      pauldron.position.set(side * 0.44, 0.04, 0.0);
      pauldron.rotation.z = side * -0.55;
      body.add(pauldron);
    }

    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.055, 12, 32), matGold);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = -0.26;
    const clasp = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), matGlow);
    clasp.position.set(0, -0.26, 0.56);
    body.add(belt, clasp);

    // === MYSTIC HOODED HEAD + PLUSH MULTI-LAYER BEARD + CURVED POINTED HAT ===
    const head = new THREE.Group();
    head.position.set(0, 0.38, 0);
    body.add(head);
    rig.head = head;

    // Deep shadowed hood cavity
    const hoodBack = new THREE.Mesh(new THREE.SphereGeometry(0.46, 24, 24), matHat);
    hoodBack.scale.set(1.04, 1.0, 1.06);
    const faceShadow = new THREE.Mesh(new THREE.SphereGeometry(0.39, 20, 20), matDarkMatte);
    faceShadow.position.z = 0.08;
    head.add(hoodBack, faceShadow);

    // Glowing floating mystic eyes inside the hood shadow
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.04, 0.44);
    const eyeGeo = new THREE.SphereGeometry(0.082, 16, 16);
    const leftEye = new THREE.Mesh(eyeGeo, matGlow);
    leftEye.scale.set(1.15, 0.85, 0.65);
    leftEye.position.set(-0.15, 0, 0);
    const rightEye = new THREE.Mesh(eyeGeo, matGlow);
    rightEye.scale.set(1.15, 0.85, 0.65);
    rightEye.position.set(0.15, 0, 0);
    eyesGroup.add(leftEye, rightEye);
    head.add(eyesGroup);
    rig.eyesGroup = eyesGroup;
    rig.eyesBaseX = 0;
    rig.leftEye = leftEye;
    rig.rightEye = rightEye;

    // Multi-layered plush sculpted 3D wizard beard & mustache!
    const beardCenter = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.64, 18), matBeard);
    beardCenter.rotation.x = Math.PI;
    beardCenter.position.set(0, -0.34, 0.34);
    const beardL = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.44, 14), matBeard);
    beardL.rotation.x = Math.PI;
    beardL.rotation.z = 0.22;
    beardL.position.set(-0.17, -0.24, 0.30);
    const beardR = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.44, 14), matBeard);
    beardR.rotation.x = Math.PI;
    beardR.rotation.z = -0.22;
    beardR.position.set(0.17, -0.24, 0.30);
    const stacheL = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.14, 8, 12), matBeard);
    stacheL.rotation.z = 1.25;
    stacheL.position.set(-0.12, -0.09, 0.42);
    const stacheR = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.14, 8, 12), matBeard);
    stacheR.rotation.z = -1.25;
    stacheR.position.set(0.12, -0.09, 0.42);
    head.add(beardCenter, beardL, beardR, stacheL, stacheR);

    // Wide flared brim + bent classic curved wizard hat + gold band & buckle!
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.90, 0.10, 32), matHat);
    brim.position.y = 0.34;
    const brimRim = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.026, 10, 36), matGold);
    brimRim.rotation.x = Math.PI / 2;
    brimRim.position.y = 0.30;
    const hatBand = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.055, 12, 32), matGold);
    hatBand.rotation.x = Math.PI / 2;
    hatBand.position.y = 0.40;
    const hatBuckle = new THREE.Mesh(makeRoundedBox(0.18, 0.14, 0.06, 0.03, 0.01), matGlow);
    hatBuckle.position.set(0, 0.42, 0.46);

    // Curved tapered wizard hat tip using stacked angled cones for classic bend!
    const hatBaseCone = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.68, 28), matHat);
    hatBaseCone.position.set(0, 0.68, 0);
    const hatTip = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.56, 20), matHat);
    hatTip.position.set(0.15, 1.06, -0.10);
    hatTip.rotation.z = -0.48;
    hatTip.rotation.x = -0.25;
    head.add(brim, brimRim, hatBand, hatBuckle, hatBaseCone, hatTip);

    // Tiny glowing arcane stars orbiting around the wizard hat!
    const orbiters = new THREE.Group();
    orbiters.position.set(0, 0.72, 0);
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3;
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), matGlow);
      star.position.set(Math.cos(ang) * 0.74, Math.sin(i * 1.4) * 0.12, Math.sin(ang) * 0.74);
      orbiters.add(star);
    }
    head.add(orbiters);
    rig.orbiters = orbiters;

    // Articulated left sleeve + right cyber-arcane staff with levitating crystal!
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.56, -0.10, 0.12);
    const lSleeve = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.48, 16), matCloak);
    lSleeve.rotation.z = 0.45;
    lSleeve.position.set(-0.10, -0.18, 0);
    const lCuff = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 10, 18), matGold);
    lCuff.rotation.x = Math.PI / 2;
    lCuff.position.set(-0.18, -0.34, 0);
    leftArm.add(lSleeve, lCuff);
    body.add(leftArm);
    rig.leftArm = leftArm;

    const rightArm = new THREE.Group();
    rightArm.position.set(0.76, -0.12, 0.20);
    const staffShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.056, 1.44, 14), matTitanium);
    const staffWrap = new THREE.Mesh(makeHelixSpring(0.062, 0.85, 5, 0.014), matGold);
    staffWrap.position.y = -0.28;
    const staffCrown = new THREE.Mesh(new THREE.TorusGeometry(0.20, 0.028, 12, 24), matGold);
    staffCrown.position.y = 0.84;
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), matGlow);
    crystal.position.y = 0.84;
    const crystalGlass = new THREE.Mesh(new THREE.OctahedronGeometry(0.21, 0), matGlassDome);
    crystalGlass.position.y = 0.84;
    rightArm.add(staffShaft, staffWrap, staffCrown, crystal, crystalGlass);
    body.add(rightArm);
    rig.rightArm = rightArm;
    rig.crystal = crystal;
  } else if (skin === "stealth_orb") {
    // =========================================================================
    // 5. STEALTH ORB: Precision Sci-Fi Sentinel (Destiny Ghost × Portal Core)
    // =========================================================================
    const hexTex = createCarbonHexTexture();
    const reticleTex = createOpticReticleTexture();
    extraTextures.push(hexTex, reticleTex);

    const matCarbonArmor = new THREE.MeshPhysicalMaterial({
      color: 0x222c38,
      map: hexTex,
      bumpMap: hexTex,
      bumpScale: 0.02,
      roughness: 0.24,
      metalness: 0.78,
      clearcoat: 0.65,
      clearcoatRoughness: 0.14,
    });

    // Inner glowing energy core sphere (peeks through the armor seams when petals breathe!)
    const innerEnergy = new THREE.Mesh(new THREE.SphereGeometry(0.56, 28, 28), matGlow);
    body.add(innerEnergy);

    // Dark inner chassis band
    const innerFrame = new THREE.Mesh(new THREE.SphereGeometry(0.60, 28, 28), matDarkMatte);
    innerFrame.scale.set(0.98, 0.98, 0.98);
    body.add(innerFrame);

    // 4 sculpted curved titanium armor shell petals (breathe open on scanning/speaking!)
    const armorPetals: Array<{ mesh: THREE.Object3D; dir: THREE.Vector3; base: THREE.Vector3 }> = [];
    const petalConfigs = [
      { phiStart: 0.25, phiLen: 2.6, thetaStart: 0.22, thetaLen: 1.12, dir: new THREE.Vector3(0, 1, 0) },
      { phiStart: 0.25, phiLen: 2.6, thetaStart: 1.80, thetaLen: 1.12, dir: new THREE.Vector3(0, -1, 0) },
      { phiStart: 3.38, phiLen: 2.6, thetaStart: 0.22, thetaLen: 1.12, dir: new THREE.Vector3(0, 1, 0) },
      { phiStart: 3.38, phiLen: 2.6, thetaStart: 1.80, thetaLen: 1.12, dir: new THREE.Vector3(0, -1, 0) },
    ];
    for (const cfg of petalConfigs) {
      const petal = new THREE.Mesh(
        new THREE.SphereGeometry(0.67, 24, 16, cfg.phiStart, cfg.phiLen, cfg.thetaStart, cfg.thetaLen),
        matCarbonArmor
      );
      body.add(petal);
      armorPetals.push({ mesh: petal, dir: cfg.dir, base: new THREE.Vector3(0, 0, 0) });
    }
    rig.armorPetals = armorPetals;

    // Machined multi-layer front optical camera eye!
    const barrelOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.39, 0.16, 32, 1, true),
      matChrome
    );
    barrelOuter.rotation.x = Math.PI / 2;
    barrelOuter.position.z = 0.58;

    const bezelRing = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.048, 14, 36), matChrome);
    bezelRing.position.z = 0.65;

    const apertureRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.03, 12, 28), matTitanium);
    apertureRing.position.z = 0.66;

    // Rotating HUD Reticle iris disc!
    const opticDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.26, 32),
      new THREE.MeshBasicMaterial({ map: reticleTex })
    );
    opticDisc.position.z = 0.655;

    // Curved physical glass camera dome over the reticle!
    const lensDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.29, 24, 20, 0, Math.PI * 2, 0, Math.PI * 0.42),
      matGlassDome
    );
    lensDome.rotation.x = Math.PI / 2;
    lensDome.position.z = 0.48;

    body.add(barrelOuter, bezelRing, apertureRing, opticDisc, lensDome);
    rig.opticDisc = opticDisc;

    // Detailed 360° rear thruster turbine + plasma exhaust glow!
    const rearShroud = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.055, 14, 28), matChrome);
    rearShroud.position.z = -0.66;
    const { assembly: rearFan, blades: rearBlades } = makeSpinningFan(0.24, matTitanium, matDarkMatte);
    rearFan.position.z = -0.67;
    rearFan.rotation.y = Math.PI;
    const rearPlasma = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 16), matGlow);
    rearPlasma.scale.set(1, 1, 0.45);
    rearPlasma.position.z = -0.68;
    body.add(rearShroud, rearFan, rearPlasma);
    rig.spinFans = [rearBlades];

    // THREE machined precision counter-rotating 3D gyroscope rings with sensor nodes!
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.048, 14, 56), matChrome);
    ringA.rotation.set(0.55, 0.30, 0);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const node = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, 0.09), matTitanium);
      node.position.set(Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0);
      node.rotation.z = a;
      ringA.add(node);
    }

    const ringB = new THREE.Mesh(new THREE.TorusGeometry(1.10, 0.026, 12, 56), matGlow);
    ringB.rotation.set(-0.65, 0, 0.40);

    const ringC = new THREE.Mesh(new THREE.TorusGeometry(0.83, 0.024, 12, 48), matTitanium);
    ringC.rotation.set(1.15, 0.65, 0);

    body.add(ringA, ringB, ringC);
    rig.ringA = ringA;
    rig.ringB = ringB;
    rig.ringC = ringC;
  } else {
    // =========================================================================
    // 6. RACKMATE: High-Detail Miniature Brushed-Titanium Cyber Server Droid!
    // =========================================================================
    const faceScreen = createDynamicFaceScreen("rack_oled");
    rig.faceScreen = faceScreen;

    // Brushed dark-titanium 2U chassis + satin top cover + metallic corner bumpers
    const chassis = new THREE.Mesh(makeRoundedBox(1.56, 1.24, 1.06, 0.14, 0.06), matTitanium);
    body.add(chassis);

    const topLid = new THREE.Mesh(makeRoundedBox(1.42, 0.08, 0.92, 0.08, 0.02), matChrome);
    topLid.position.y = 0.62;
    body.add(topLid);

    // Machined brushed-silver side rack-mount ears + pull handles + hex bolts!
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(makeRoundedBox(0.18, 1.12, 0.14, 0.04, 0.02), matChrome);
      ear.position.set(side * 0.85, 0, 0.45);
      body.add(ear);

      // U-shaped rack pull handle
      const handlePts = [
        new THREE.Vector3(side * 0.86, 0.34, 0.50),
        new THREE.Vector3(side * 0.86, 0.34, 0.66),
        new THREE.Vector3(side * 0.86, -0.34, 0.66),
        new THREE.Vector3(side * 0.86, -0.34, 0.50),
      ];
      const handleCurve = new THREE.CatmullRomCurve3(handlePts);
      const handle = new THREE.Mesh(
        new THREE.TubeGeometry(handleCurve, 24, 0.028, 10, false),
        matChrome
      );
      body.add(handle);

      for (const hy of [-0.46, 0.46]) {
        const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.05, 6), matDarkMatte);
        bolt.rotation.x = Math.PI / 2;
        bolt.position.set(side * 0.86, hy, 0.52);
        body.add(bolt);
      }
    }

    // Recessed smoked-glass front OLED visor with live pixel eyes & telemetry bars!
    const oledFrame = new THREE.Mesh(makeRoundedBox(1.32, 0.66, 0.12, 0.09, 0.025), matDarkMatte);
    oledFrame.position.set(0, 0.22, 0.50);
    body.add(oledFrame);

    const oledScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(1.18, 0.54),
      new THREE.MeshBasicMaterial({ map: faceScreen.texture })
    );
    oledScreen.position.set(0, 0.22, 0.566);
    body.add(oledScreen);

    const oledGlass = new THREE.Mesh(
      makeRoundedBox(1.22, 0.58, 0.04, 0.08, 0.012),
      matGlassDome
    );
    oledGlass.position.set(0, 0.22, 0.57);
    body.add(oledGlass);

    // 4 sculpted hot-swap NVMe drive caddies + latches + independently flickering LEDs!
    const blinkLeds: THREE.MeshStandardMaterial[] = [];
    for (let i = 0; i < 4; i++) {
      const bx = -0.45 + i * 0.30;
      const caddy = new THREE.Mesh(makeRoundedBox(0.26, 0.26, 0.09, 0.03, 0.012), matDarkMatte);
      caddy.position.set(bx, -0.34, 0.52);
      const latch = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.04), matChrome);
      latch.position.set(bx, -0.38, 0.565);

      const ledMat = makeEmissiveMat(i === 3 ? 0xffbe55 : 0x5ef2c0, 1.9);
      blinkLeds.push(ledMat);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.04), ledMat);
      led.position.set(bx + 0.07, -0.27, 0.565);

      body.add(caddy, latch, led);
    }
    rig.blinkLeds = blinkLeds;

    // Dual rooftop stubby Wi-Fi / 5G antennas with glowing signal rings!
    const antGroup = new THREE.Group();
    antGroup.position.set(0, 0.65, -0.18);
    for (const sx of [-0.46, 0.46]) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.042, 0.38, 12), matTitanium);
      mast.position.set(sx, 0.18, 0);
      mast.rotation.z = sx < 0 ? 0.16 : -0.16;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 12), matGlow);
      tip.position.set(sx + (sx < 0 ? -0.03 : 0.03), 0.38, 0);
      antGroup.add(mast, tip);
    }
    body.add(antGroup);
    rig.antenna = antGroup;

    // === DETAILED 360° REAR PANEL: Dual Spinning Cooling Fans + RJ45 Ports + PSU ===
    const fan1 = makeSpinningFan(0.24, matChrome, matDarkMatte);
    fan1.assembly.position.set(-0.36, 0.14, -0.54);
    fan1.assembly.rotation.y = Math.PI;
    const fan2 = makeSpinningFan(0.24, matChrome, matDarkMatte);
    fan2.assembly.position.set(0.36, 0.14, -0.54);
    fan2.assembly.rotation.y = Math.PI;
    body.add(fan1.assembly, fan2.assembly);
    rig.spinFans = [fan1.blades, fan2.blades];

    // Rear Ethernet ports with blinking link LEDs + glowing PSU bar
    for (let i = 0; i < 3; i++) {
      const port = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.05), matDarkMatte);
      port.position.set(-0.42 + i * 0.20, -0.34, -0.54);
      const linkLed = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.04), blinkLeds[i % blinkLeds.length]);
      linkLed.position.set(-0.42 + i * 0.20, -0.25, -0.55);
      body.add(port, linkLed);
    }
    const psuBar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.10, 0.05), matGlow);
    psuBar.position.set(0.36, -0.34, -0.55);
    body.add(psuBar);

    // Articulated hydraulic side arms + precision clamp hands!
    const buildRackArm = (side: -1 | 1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.96, -0.14, 0.02);
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.10, 14, 14), matChrome);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.28, 12), matSatinSage);
      strut.position.set(side * 0.05, -0.18, 0.02);
      strut.rotation.z = side * 0.20;
      const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.028, 10, 16, Math.PI * 1.45), matChrome);
      clamp.position.set(side * 0.09, -0.36, 0.05);
      clamp.rotation.z = side < 0 ? 0.6 : -0.6;
      arm.add(joint, strut, clamp);
      return arm;
    };
    const leftArm = buildRackArm(-1);
    const rightArm = buildRackArm(1);
    body.add(leftArm, rightArm);
    rig.leftArm = leftArm;
    rig.rightArm = rightArm;

    // Glowing server hover-pads underneath
    for (const sx of [-0.46, 0.46]) {
      const pad = new THREE.Mesh(makeRoundedBox(0.34, 0.12, 0.42, 0.06, 0.02), matTitanium);
      pad.position.set(sx, -0.68, 0);
      const glow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.26), matGlow);
      glow.position.set(sx, -0.75, 0);
      body.add(pad, glow);
    }
  }

  return rig;
}
