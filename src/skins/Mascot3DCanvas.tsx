import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import type { MascotState, SkinId } from "../types/rom";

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

interface RigRefs {
  root: THREE.Group;
  body: THREE.Group;
  head?: THREE.Group;
  leftArm?: THREE.Group;
  rightArm?: THREE.Group;
  leftEar?: THREE.Group;
  rightEar?: THREE.Group;
  tail?: THREE.Group;
  antenna?: THREE.Group;
  ringA?: THREE.Mesh;
  ringB?: THREE.Mesh;
  eyesGroup?: THREE.Group;
  leftEye?: THREE.Mesh;
  rightEye?: THREE.Mesh;
  emissiveMats: THREE.MeshStandardMaterial[];
  shadowMesh: THREE.Mesh;
  alertRing: THREE.Mesh;
}

/** Creates a smooth rounded box geometry by extruding a rounded-rectangle Shape with bevels. */
function makeRoundedBox(w: number, h: number, d: number, r: number, bevel = 0.08): THREE.BufferGeometry {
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

  const depth = Math.max(0.05, d - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSegments: 5,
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
    roughness: 0.2,
    metalness: 0.1,
  });
}

function buildMascotRig(skin: SkinId): RigRefs {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const emissiveMats: THREE.MeshStandardMaterial[] = [];

  // Soft grounded shadow disc
  const shadowGeo = new THREE.CircleGeometry(0.92, 32);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x05080c,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = -1.28;
  root.add(shadowMesh);

  // Subtle holographic status ring (lights up on alert / scanning / focus / call)
  const alertRingGeo = new THREE.TorusGeometry(1.18, 0.032, 12, 48);
  const alertRingMat = makeEmissiveMat(0x4fd1a5, 1.4);
  alertRingMat.transparent = true;
  alertRingMat.opacity = 0;
  const alertRing = new THREE.Mesh(alertRingGeo, alertRingMat);
  alertRing.rotation.x = Math.PI / 2;
  alertRing.position.y = -1.16;
  root.add(alertRing);

  // Shared tactile materials
  const matCream = new THREE.MeshPhysicalMaterial({
    color: 0xedf2ea,
    roughness: 0.34,
    metalness: 0.06,
    clearcoat: 0.25,
    clearcoatRoughness: 0.35,
  });
  const matSage = new THREE.MeshPhysicalMaterial({
    color: 0x7ea192,
    roughness: 0.38,
    metalness: 0.12,
    clearcoat: 0.2,
  });
  const matDarkScreen = new THREE.MeshPhysicalMaterial({
    color: 0x131d21,
    roughness: 0.12,
    metalness: 0.25,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
  });
  const matSlate = new THREE.MeshPhysicalMaterial({
    color: 0x2c3642,
    roughness: 0.32,
    metalness: 0.45,
    clearcoat: 0.35,
  });
  const matChrome = new THREE.MeshPhysicalMaterial({
    color: 0xdbe7e5,
    roughness: 0.16,
    metalness: 0.85,
    clearcoat: 0.65,
  });

  const matGlow = makeEmissiveMat(0x5ef2c0, 1.75);
  emissiveMats.push(matGlow);

  const rig: RigRefs = {
    root,
    body,
    emissiveMats,
    shadowMesh,
    alertRing,
  };

  if (skin === "rom_classic") {
    // === 1. ROM CLASSIC: Real 3D Sculpted Retro Pocket-CRT Bot (Front, Sides & Back!) ===
    const chassis = new THREE.Mesh(makeRoundedBox(1.48, 1.52, 1.12, 0.32, 0.12), matSage);
    body.add(chassis);

    // Warm cream front faceplate
    const bezel = new THREE.Mesh(makeRoundedBox(1.34, 1.38, 0.24, 0.26, 0.07), matCream);
    bezel.position.z = 0.52;
    body.add(bezel);

    // Recessed glossy CRT glass screen
    const screen = new THREE.Mesh(makeRoundedBox(1.06, 0.86, 0.12, 0.18, 0.03), matDarkScreen);
    screen.position.set(0, 0.14, 0.62);
    body.add(screen);

    // Glowing 3D eyes + smile
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.16, 0.70);
    const eyeGeo = new THREE.CapsuleGeometry(0.085, 0.11, 8, 12);
    const leftEye = new THREE.Mesh(eyeGeo, matGlow);
    leftEye.position.set(-0.22, 0.04, 0);
    const rightEye = new THREE.Mesh(eyeGeo, matGlow);
    rightEye.position.set(0.22, 0.04, 0);
    const smileGeo = new THREE.TorusGeometry(0.11, 0.028, 8, 20, Math.PI);
    const smile = new THREE.Mesh(smileGeo, matGlow);
    smile.rotation.z = Math.PI;
    smile.position.set(0, -0.11, 0);
    eyesGroup.add(leftEye, rightEye, smile);
    body.add(eyesGroup);
    rig.eyesGroup = eyesGroup;
    rig.leftEye = leftEye;
    rig.rightEye = rightEye;

    // Front floppy slot + glowing power LED
    const slot = new THREE.Mesh(makeRoundedBox(0.54, 0.09, 0.06, 0.04, 0.015), matSage);
    slot.position.set(-0.15, -0.44, 0.64);
    body.add(slot);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.062, 16, 16), matGlow);
    led.position.set(0.36, -0.44, 0.64);
    body.add(led);

    // Side cooling vents (visible when Rom turns left/right!)
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const vent = new THREE.Mesh(makeRoundedBox(0.06, 0.06, 0.42, 0.02, 0.01), matSlate);
        vent.position.set(side * 0.74, -0.14 + i * 0.16, -0.08);
        body.add(vent);
      }
    }

    // Sculpted 3D BACKPACK / rear vents + glowing core strip (visible on 360° spin!)
    const backpack = new THREE.Mesh(makeRoundedBox(0.94, 0.88, 0.28, 0.18, 0.05), matSlate);
    backpack.position.set(0, -0.02, -0.60);
    body.add(backpack);
    const backCore = new THREE.Mesh(makeRoundedBox(0.46, 0.14, 0.08, 0.05, 0.015), matGlow);
    backCore.position.set(0, 0.16, -0.73);
    body.add(backCore);
    for (let i = 0; i < 3; i++) {
      const bVent = new THREE.Mesh(makeRoundedBox(0.56, 0.05, 0.05, 0.02, 0.01), matSage);
      bVent.position.set(0, -0.06 - i * 0.12, -0.73);
      body.add(bVent);
    }

    // Springy top 3D antenna
    const antenna = new THREE.Group();
    antenna.position.set(0, 0.76, -0.04);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.048, 0.34, 12), matSage);
    stem.position.y = 0.16;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 16), matGlow);
    tip.position.y = 0.36;
    antenna.add(stem, tip);
    body.add(antenna);
    rig.antenna = antenna;

    // Articulated 3D left & right rounded arms
    const armGeo = new THREE.CapsuleGeometry(0.14, 0.28, 8, 14);
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.84, -0.18, 0.05);
    const laMesh = new THREE.Mesh(armGeo, matCream);
    laMesh.position.set(-0.04, -0.14, 0);
    laMesh.rotation.z = -0.28;
    leftArm.add(laMesh);
    body.add(leftArm);
    rig.leftArm = leftArm;

    const rightArm = new THREE.Group();
    rightArm.position.set(0.84, -0.18, 0.05);
    const raMesh = new THREE.Mesh(armGeo, matCream);
    raMesh.position.set(0.04, -0.14, 0);
    raMesh.rotation.z = 0.28;
    rightArm.add(raMesh);
    body.add(rightArm);
    rig.rightArm = rightArm;

    // Little rounded 3D feet
    const footGeo = new THREE.CapsuleGeometry(0.14, 0.16, 8, 12);
    for (const sx of [-0.36, 0.36]) {
      const foot = new THREE.Mesh(footGeo, matSlate);
      foot.rotation.x = Math.PI / 2;
      foot.position.set(sx, -0.84, 0.06);
      body.add(foot);
    }
  } else if (skin === "neo_clip") {
    // === 2. NEO-CLIP: STANDING UPRIGHT 3D Brushed-Chrome Cyber Paperclip! ===
    const pts = [
      new THREE.Vector3(-0.18, 0.42, 0.04),
      new THREE.Vector3(-0.18, -0.58, 0.04),
      new THREE.Vector3(-0.08, -0.84, 0.03),
      new THREE.Vector3(0.16, -0.84, 0.02),
      new THREE.Vector3(0.28, -0.56, 0.01),
      new THREE.Vector3(0.28, 0.62, 0.0),
      new THREE.Vector3(0.16, 0.96, -0.01),
      new THREE.Vector3(-0.22, 0.96, -0.02),
      new THREE.Vector3(-0.36, 0.60, -0.02),
      new THREE.Vector3(-0.36, -0.78, -0.03),
      new THREE.Vector3(-0.18, -1.12, -0.03),
      new THREE.Vector3(0.28, -1.12, -0.04),
      new THREE.Vector3(0.44, -0.74, -0.04),
      new THREE.Vector3(0.44, 0.34, -0.04),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.35);
    const clipMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.125, 18, false), matChrome);
    body.add(clipMesh);

    // Neon accent end-caps on the standing chrome loop
    const capStart = new THREE.Mesh(new THREE.SphereGeometry(0.132, 16, 16), matGlow);
    capStart.position.copy(pts[0]);
    const capEnd = new THREE.Mesh(new THREE.SphereGeometry(0.132, 16, 16), matGlow);
    capEnd.position.copy(pts[pts.length - 1]);
    body.add(capStart, capEnd);

    // Expressive floating 3D eyes + arched brows mounted proudly on the upright upper loop!
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0.04, 0.36, 0.24);
    const matSclera = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.12,
      clearcoat: 0.9,
    });
    const eyeScleraGeo = new THREE.SphereGeometry(0.20, 20, 20);
    const pupilGeo = new THREE.SphereGeometry(0.105, 16, 16);
    const browGeo = new THREE.CapsuleGeometry(0.042, 0.22, 6, 10);

    const leftEyeWrap = new THREE.Group();
    leftEyeWrap.position.set(-0.22, 0, 0);
    const lSclera = new THREE.Mesh(eyeScleraGeo, matSclera);
    lSclera.scale.set(0.92, 1.15, 0.72);
    const lPupil = new THREE.Mesh(pupilGeo, matGlow);
    lPupil.position.set(0, 0, 0.12);
    const lBrow = new THREE.Mesh(browGeo, matSlate);
    lBrow.rotation.z = Math.PI / 2 - 0.18;
    lBrow.position.set(0, 0.28, 0.04);
    leftEyeWrap.add(lSclera, lPupil, lBrow);

    const rightEyeWrap = new THREE.Group();
    rightEyeWrap.position.set(0.22, 0, 0);
    const rSclera = new THREE.Mesh(eyeScleraGeo, matSclera);
    rSclera.scale.set(0.92, 1.15, 0.72);
    const rPupil = new THREE.Mesh(pupilGeo, matGlow);
    rPupil.position.set(0, 0, 0.12);
    const rBrow = new THREE.Mesh(browGeo, matSlate);
    rBrow.rotation.z = Math.PI / 2 + 0.18;
    rBrow.position.set(0, 0.28, 0.04);
    rightEyeWrap.add(rSclera, rPupil, rBrow);

    eyesGroup.add(leftEyeWrap, rightEyeWrap);
    body.add(eyesGroup);
    rig.eyesGroup = eyesGroup;
    rig.leftEye = lPupil;
    rig.rightEye = rPupil;
  } else if (skin === "cyber_rover") {
    // === 3. CYBER ROVER: 3D Bot Pup with Articulated Ears, Paws & Wagging 3D Tail! ===
    const torso = new THREE.Mesh(makeRoundedBox(0.96, 0.74, 1.04, 0.34, 0.12), matCream);
    torso.position.set(0, -0.46, -0.08);
    body.add(torso);

    const chestBadge = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 20), matGlow);
    chestBadge.rotation.x = Math.PI / 2;
    chestBadge.position.set(0, -0.42, 0.44);
    body.add(chestBadge);

    // 4 rounded paws
    const pawGeo = new THREE.SphereGeometry(0.17, 16, 16);
    for (const [px, pz] of [
      [-0.30, 0.24],
      [0.30, 0.24],
      [-0.30, -0.34],
      [0.30, -0.34],
    ]) {
      const paw = new THREE.Mesh(pawGeo, matSage);
      paw.scale.set(1, 0.72, 1.15);
      paw.position.set(px, -0.84, pz);
      body.add(paw);
    }

    // Real 3D wagging tail on the BACK!
    const tail = new THREE.Group();
    tail.position.set(0, -0.32, -0.58);
    const tailMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.34, 8, 12), matSage);
    tailMesh.rotation.x = -0.65;
    tailMesh.position.set(0, 0.16, -0.12);
    const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 12), matGlow);
    tailTip.position.set(0, 0.34, -0.25);
    tail.add(tailMesh, tailTip);
    body.add(tail);
    rig.tail = tail;

    // Articulated Head Group
    const head = new THREE.Group();
    head.position.set(0, 0.36, 0.08);
    const skull = new THREE.Mesh(makeRoundedBox(1.24, 1.02, 0.96, 0.38, 0.14), matCream);
    head.add(skull);

    // Curved dark glass visor
    const visor = new THREE.Mesh(makeRoundedBox(0.98, 0.64, 0.20, 0.24, 0.05), matDarkScreen);
    visor.position.set(0, 0.02, 0.44);
    head.add(visor);

    // Glowing puppy eyes + cute nose
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.06, 0.56);
    const eyeGeo = new THREE.SphereGeometry(0.115, 16, 16);
    const leftEye = new THREE.Mesh(eyeGeo, matGlow);
    leftEye.position.set(-0.22, 0.03, 0);
    const rightEye = new THREE.Mesh(eyeGeo, matGlow);
    rightEye.position.set(0.22, 0.03, 0);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), matGlow);
    nose.scale.set(1.25, 0.85, 0.9);
    nose.position.set(0, -0.10, 0.02);
    eyesGroup.add(leftEye, rightEye, nose);
    head.add(eyesGroup);
    rig.eyesGroup = eyesGroup;
    rig.leftEye = leftEye;
    rig.rightEye = rightEye;

    // Articulated 3D Floppy/Perky Ears
    const earGeo = new THREE.CapsuleGeometry(0.16, 0.36, 8, 14);
    const leftEar = new THREE.Group();
    leftEar.position.set(-0.62, 0.22, 0);
    const leMesh = new THREE.Mesh(earGeo, matSage);
    leMesh.position.set(-0.08, -0.22, 0);
    leMesh.rotation.z = -0.22;
    leftEar.add(leMesh);
    head.add(leftEar);
    rig.leftEar = leftEar;

    const rightEar = new THREE.Group();
    rightEar.position.set(0.62, 0.22, 0);
    const reMesh = new THREE.Mesh(earGeo, matSage);
    reMesh.position.set(0.08, -0.22, 0);
    reMesh.rotation.z = 0.22;
    rightEar.add(reMesh);
    head.add(rightEar);
    rig.rightEar = rightEar;

    body.add(head);
    rig.head = head;
  } else if (skin === "cyber_wizard") {
    // === 4. SYSWIZARD: 3D Cyber Merlin with Pointed Hat, Cloak, Beard & Orbiting Rune Orb! ===
    const matCloak = new THREE.MeshPhysicalMaterial({
      color: 0x3b4861,
      roughness: 0.45,
      metalness: 0.2,
      clearcoat: 0.15,
    });
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.76, 1.18, 24), matCloak);
    cloak.position.set(0, -0.42, 0);
    body.add(cloak);

    // Glowing circuit hem around cloak base
    const hem = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.036, 10, 32), matGlow);
    hem.rotation.x = Math.PI / 2;
    hem.position.set(0, -0.96, 0);
    body.add(hem);

    // Hooded dark head
    const head = new THREE.Group();
    head.position.set(0, 0.28, 0.02);
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.50, 24, 24), matDarkScreen);
    head.add(hood);

    // Sculpted 3D Wizard Beard
    const beard = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.62, 16), matCream);
    beard.rotation.x = Math.PI;
    beard.position.set(0, -0.34, 0.34);
    head.add(beard);

    // Glowing wizard eyes
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.06, 0.46);
    const eyeGeo = new THREE.SphereGeometry(0.088, 16, 16);
    const leftEye = new THREE.Mesh(eyeGeo, matGlow);
    leftEye.position.set(-0.16, 0, 0);
    const rightEye = new THREE.Mesh(eyeGeo, matGlow);
    rightEye.position.set(0.16, 0, 0);
    eyesGroup.add(leftEye, rightEye);
    head.add(eyesGroup);
    rig.eyesGroup = eyesGroup;
    rig.leftEye = leftEye;
    rig.rightEye = rightEye;

    // 3D Wizard Hat (wide curved brim + tall tilted cone + glowing band)
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.88, 0.09, 28), matCloak);
    brim.position.set(0, 0.38, 0);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.05, 10, 28), matGlow);
    band.rotation.x = Math.PI / 2;
    band.position.set(0, 0.46, 0);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.48, 1.02, 24), matCloak);
    cone.position.set(-0.06, 0.90, -0.04);
    cone.rotation.z = 0.18;
    head.add(brim, band, cone);
    body.add(head);
    rig.head = head;

    // Orbiting 3D magic staff orb
    const orbArm = new THREE.Group();
    orbArm.position.set(0.82, -0.12, 0.16);
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 1.35, 12), matSlate);
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), matGlow);
    crystal.position.y = 0.78;
    orbArm.add(staff, crystal);
    body.add(orbArm);
    rig.rightArm = orbArm;
  } else if (skin === "stealth_orb") {
    // === 5. STEALTH ORB: 3D Metallic Gyroscope Sphere with Counter-Rotating 3D Rings! ===
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.68, 32, 32), matSlate);
    body.add(core);

    // Front glowing optic lens
    const lensRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.05, 12, 28), matChrome);
    lensRing.position.z = 0.62;
    body.add(lensRing);

    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0, 0.66);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.20, 20, 20), matGlow);
    iris.scale.set(1, 1, 0.45);
    eyesGroup.add(iris);
    body.add(eyesGroup);
    rig.eyesGroup = eyesGroup;
    rig.leftEye = iris;

    // Rear thruster glow (visible on 360° turn!)
    const rearGlow = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.24, 24), matGlow);
    rearGlow.rotation.y = Math.PI;
    rearGlow.position.z = -0.69;
    body.add(rearGlow);

    // Two real counter-rotating 3D gyroscope rings!
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.96, 0.052, 12, 48), matChrome);
    ringA.rotation.x = 0.55;
    ringA.rotation.y = 0.3;
    const ringB = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.032, 10, 48), matGlow);
    ringB.rotation.x = -0.65;
    ringB.rotation.z = 0.4;
    body.add(ringA, ringB);
    rig.ringA = ringA;
    rig.ringB = ringB;
  } else {
    // === 6. RACKMATE: 3D 1U Server Blade Bot with Rack Ears, LEDs & Rear Ports! ===
    const blade = new THREE.Mesh(makeRoundedBox(1.56, 1.18, 1.06, 0.16, 0.06), matSlate);
    body.add(blade);

    // Brushed metal side rack-mount ears
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(makeRoundedBox(0.16, 1.02, 0.14, 0.04, 0.02), matChrome);
      ear.position.set(side * 0.84, 0, 0.44);
      body.add(ear);
    }

    // Recessed front OLED visor
    const oled = new THREE.Mesh(makeRoundedBox(1.28, 0.62, 0.12, 0.10, 0.025), matDarkScreen);
    oled.position.set(0, 0.16, 0.52);
    body.add(oled);

    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.16, 0.60);
    const eyeGeo = new THREE.BoxGeometry(0.18, 0.18, 0.06);
    const leftEye = new THREE.Mesh(eyeGeo, matGlow);
    leftEye.position.set(-0.26, 0, 0);
    const rightEye = new THREE.Mesh(eyeGeo, matGlow);
    rightEye.position.set(0.26, 0, 0);
    eyesGroup.add(leftEye, rightEye);
    body.add(eyesGroup);
    rig.eyesGroup = eyesGroup;
    rig.leftEye = leftEye;
    rig.rightEye = rightEye;

    // Front drive-bay slots + glowing status LEDs
    for (let i = 0; i < 4; i++) {
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.07, 0.05), matGlow);
      led.position.set(-0.42 + i * 0.28, -0.34, 0.55);
      body.add(led);
    }

    // Rear ethernet ports + fan grilles (visible on 360° turn!)
    for (const fx of [-0.36, 0.36]) {
      const fan = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.04, 10, 24), matChrome);
      fan.position.set(fx, 0.06, -0.55);
      body.add(fan);
    }
    const backLed = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.09, 0.06), matGlow);
    backLed.position.set(0, -0.36, -0.55);
    body.add(backLed);

    // Articulated little side arms
    const armGeo = new THREE.CapsuleGeometry(0.11, 0.24, 8, 12);
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.92, -0.14, 0);
    leftArm.add(new THREE.Mesh(armGeo, matSage));
    body.add(leftArm);
    rig.leftArm = leftArm;

    const rightArm = new THREE.Group();
    rightArm.position.set(0.92, -0.14, 0);
    rightArm.add(new THREE.Mesh(armGeo, matSage));
    body.add(rightArm);
    rig.rightArm = rightArm;
  }

  return rig;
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
    renderer.toneMappingExposure = 1.15;
    container.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    camera.position.set(0, 0.12, 5.25);
    camera.lookAt(0, -0.04, 0);

    // Rich 3-Point Studio Lighting so real 3D bevels, sides & back pop beautifully!
    const hemi = new THREE.HemisphereLight(0xf6fffc, 0x1b2430, 1.35);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
    keyLight.position.set(2.8, 4.2, 4.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x6bf5c5, 1.15);
    rimLight.position.set(-3.4, 2.2, -2.6);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0x88b8ff, 0.65);
    fillLight.position.set(2.5, -2.0, 2.0);
    scene.add(fillLight);

    const rig = buildMascotRig(skin);
    scene.add(rig.root);

    let smoothYaw = 0;
    let smoothPitch = 0;
    let smoothEyeX = 0;
    let smoothEyeY = 0;
    let rafId = 0;
    const t0 = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const t = (now - t0) * 0.001;
      const { state: st, lookX: lx, lookY: ly } = propsRef.current;

      // Dynamic emissive color per state
      const glowHex =
        st === "alert" || st === "on_hold"
          ? 0xffb347
          : st === "focus_sprint"
            ? 0x62b6ff
            : st === "sleeping"
              ? 0x45605a
              : 0x5ef2c0;
      const glowIntensity = st === "sleeping" ? 0.45 : st === "celebrate" ? 2.4 : 1.7;
      for (const m of rig.emissiveMats) {
        m.color.setHex(glowHex);
        m.emissive.setHex(glowHex);
        m.emissiveIntensity = glowIntensity;
      }

      // Status ring visibility
      const ringMat = rig.alertRing.material as THREE.MeshStandardMaterial;
      const showRing = st === "alert" || st === "scanning" || st === "focus_sprint" || st === "on_call" || st === "celebrate";
      ringMat.opacity += ((showRing ? 0.72 : 0) - ringMat.opacity) * 0.12;
      ringMat.color.setHex(glowHex);
      ringMat.emissive.setHex(glowHex);
      rig.alertRing.rotation.z = t * 1.4;

      // Smooth full-body 3D yaw & pitch following the mouse across ALL monitors!
      // Left mouse -> entire 3D body turns LEFT (~58°); Right mouse -> entire 3D body turns RIGHT!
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
        extraYaw = Math.sin(t * 2.6) * 0.45;
        extraRoll = Math.sin(t * 5.2) * 0.14;
        sy = 0.94 + hop * 0.12;
        sx = 1.04 - hop * 0.06;
        sz = sx;
      } else if (st === "celebrate") {
        const jump = Math.abs(Math.sin(t * 4.4));
        posY = jump * 0.46;
        extraYaw = (t * 4.4) % (Math.PI * 2); // Continuous joyous 360° 3D victory spin!
        sy = 0.92 + jump * 0.15;
        sx = 1.05 - jump * 0.07;
        sz = sx;
      } else if (st === "thinking") {
        posY = Math.sin(t * 2.4) * 0.10;
        extraYaw = Math.sin(t * 1.4) * 0.42;
        extraRoll = Math.sin(t * 1.4) * 0.12;
      } else if (st === "scanning") {
        posY = Math.sin(t * 3.0) * 0.08;
        extraYaw = Math.sin(t * 2.1) * 0.72; // Sweeps whole 3D body left & right scanning!
        extraPitch = 0.12;
      } else if (st === "speaking") {
        const bounce = Math.abs(Math.sin(t * 7.5));
        posY = bounce * 0.14;
        extraRoll = Math.sin(t * 3.8) * 0.08;
      } else if (st === "focus_sprint") {
        posY = 0.08 + Math.sin(t * 3.2) * 0.08;
        extraPitch = 0.16;
      } else if (st === "on_call") {
        posY = Math.sin(t * 2.6) * 0.07;
        extraPitch = Math.sin(t * 3.2) * 0.14;
      } else if (st === "on_hold") {
        posX = Math.sin(t * 1.8) * 0.12;
        extraRoll = Math.sin(t * 1.8) * 0.14;
        extraYaw = Math.sin(t * 1.8) * 0.22;
      } else if (st === "sleeping") {
        posY = -0.14 + Math.sin(t * 1.4) * 0.04;
        sy = 0.92 + Math.sin(t * 1.4) * 0.04;
        sx = 1.06 - Math.sin(t * 1.4) * 0.03;
        sz = sx;
      } else {
        // Lively organic idle hover + subtle 3D sway
        posY = Math.sin(t * 2.1) * 0.11;
        posX = Math.sin(t * 1.05) * 0.06;
        extraRoll = Math.sin(t * 1.05) * 0.05;
        sy = 1 + Math.sin(t * 2.1) * 0.025;
        sx = 1 - Math.sin(t * 2.1) * 0.015;
        sz = sx;
      }

      // Full-body 3D Tricks (real 360° turntable spin, 360° flip, dance, stretch, peek!)
      if (trickRef.current) {
        const elapsed = (now - trickRef.current.start) * 0.001;
        const tr = trickRef.current.trick;
        const dur = tr === "peek" ? 1.8 : tr === "dance" ? 1.5 : tr === "stretch" ? 1.25 : 1.1;
        if (elapsed >= dur) {
          trickRef.current = null;
        } else {
          const p = elapsed / dur;
          // Smooth ease-in-out
          const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          if (tr === "spin360") {
            extraYaw += ease * Math.PI * 2;
            posY += Math.sin(p * Math.PI) * 0.34;
          } else if (tr === "flip360") {
            extraPitch -= ease * Math.PI * 2;
            posY += Math.sin(p * Math.PI) * 0.44;
          } else if (tr === "stretch") {
            const wave = Math.sin(p * Math.PI);
            sy *= 1 + wave * 0.24;
            sx *= 1 - wave * 0.12;
            sz *= 1 - wave * 0.12;
            posY += wave * 0.18;
          } else if (tr === "peek") {
            const sweep = Math.sin(p * Math.PI * 2);
            extraYaw += sweep * 0.95; // Full 3D look far left then far right!
            posX += sweep * 0.18;
            extraRoll += -sweep * 0.12;
          } else if (tr === "dance") {
            const groove = Math.sin(p * Math.PI * 4);
            extraYaw += groove * 0.52;
            extraRoll += groove * 0.18;
            posY += Math.abs(groove) * 0.24;
          }
        }
      }

      // Click spring squish feedback
      if (squishStartRef.current > 0) {
        const se = (now - squishStartRef.current) * 0.001;
        if (se < 0.42) {
          const damp = Math.exp(-se * 9) * Math.sin(se * 28);
          sx *= 1 + damp * 0.18;
          sy *= 1 - damp * 0.18;
          sz *= 1 + damp * 0.12;
        } else {
          squishStartRef.current = 0;
        }
      }

      rig.body.position.set(posX, posY, 0);
      rig.body.rotation.set(smoothPitch + extraPitch, smoothYaw + extraYaw, extraRoll);
      rig.body.scale.set(sx, sy, sz);

      // Head secondary lead (for multi-part rigs like Cyber Rover & SysWizard)
      if (rig.head) {
        rig.head.rotation.y = smoothEyeX * 0.24;
        rig.head.rotation.x = smoothEyeY * 0.14;
      }

      // Expressive eyes tracking + natural blink every ~4.2s
      const blinkCycle = t % 4.3;
      const blinkScale = st === "sleeping" ? 0.16 : blinkCycle > 4.12 ? 0.12 : 1.0;
      if (rig.leftEye) rig.leftEye.scale.y = blinkScale;
      if (rig.rightEye) rig.rightEye.scale.y = blinkScale;
      if (rig.eyesGroup) {
        rig.eyesGroup.position.x = smoothEyeX * 0.07;
      }

      // Articulated limbs, antenna, ears, wagging 3D tail, and gyroscope rings!
      if (rig.leftArm) {
        rig.leftArm.rotation.z =
          st === "celebrate"
            ? -2.1 + Math.sin(t * 11) * 0.38
            : Math.sin(t * 2.6) * 0.16;
        rig.leftArm.rotation.x = Math.sin(t * 2.1) * 0.12;
      }
      if (rig.rightArm) {
        rig.rightArm.rotation.z =
          st === "alert" || st === "celebrate"
            ? 2.1 + Math.sin(t * 12) * 0.42
            : -Math.sin(t * 2.6) * 0.16;
        rig.rightArm.rotation.x = -Math.sin(t * 2.1) * 0.12;
      }
      if (rig.antenna) {
        rig.antenna.rotation.z = Math.sin(t * 3.1) * 0.14 - smoothEyeX * 0.16;
        rig.antenna.rotation.x = Math.cos(t * 2.3) * 0.08;
      }
      if (rig.tail) {
        const wagSpeed = st === "alert" || st === "celebrate" ? 16 : st === "sleeping" ? 0 : 7;
        rig.tail.rotation.z = wagSpeed > 0 ? Math.sin(t * wagSpeed) * 0.45 : 0;
      }
      if (rig.leftEar && rig.rightEar) {
        const perk = st === "alert" || st === "celebrate" ? 0.72 : st === "thinking" ? 0.3 : 0;
        rig.leftEar.rotation.z = -perk + Math.sin(t * 2.2) * 0.06;
        rig.rightEar.rotation.z = perk - Math.sin(t * 2.2) * 0.06;
      }
      if (rig.ringA && rig.ringB) {
        rig.ringA.rotation.z = t * 1.15;
        rig.ringA.rotation.x = 0.55 + Math.sin(t * 0.9) * 0.25;
        rig.ringB.rotation.y = -t * 1.45;
        rig.ringB.rotation.z = 0.4 + Math.cos(t * 0.8) * 0.25;
      }

      // Ground shadow shrinks smoothly as mascot jumps higher
      const shadowScale = Math.max(0.58, 1 - posY * 0.45);
      rig.shadowMesh.scale.set(shadowScale, shadowScale, 1);

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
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
