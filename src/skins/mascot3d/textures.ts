import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { MascotState } from "../../types/rom";

export interface DynamicFaceHandle {
  texture: THREE.CanvasTexture;
  update: (
    state: MascotState,
    lookX: number,
    lookY: number,
    blinkAmount: number,
    time: number
  ) => void;
  dispose: () => void;
}

/**
 * Generates a studio softbox PMREM environment map so chrome, brushed titanium,
 * ceramic shells, and glossy glass lenses display crisp realistic reflections.
 */
export function createStudioEnvironment(renderer: THREE.WebGLRenderer): {
  envMap: THREE.Texture;
  dispose: () => void;
} {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const room = new RoomEnvironment();
  const rt = pmrem.fromScene(room, 0.04);
  room.dispose();
  pmrem.dispose();
  return {
    envMap: rt.texture,
    dispose: () => rt.dispose(),
  };
}

/**
 * Generates a fine procedural brushed-metal bump/roughness map.
 */
export function createBrushedMetalTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#888888";
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y++) {
      const v = 115 + Math.floor(Math.sin(y * 1.7) * 14 + ((y * 37) % 23));
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, 256, 1);
    }
    for (let i = 0; i < 420; i++) {
      const x = (i * 73) % 256;
      const y = (i * 139) % 256;
      const w = 18 + (i % 64);
      const a = 0.08 + (i % 5) * 0.025;
      ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      ctx.fillRect(x, y, w, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/**
 * Generates a subtle carbon-hex micro-armor bump texture for sci-fi shells.
 */
export function createCarbonHexTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#1d242e";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = "#364457";
    ctx.lineWidth = 1.5;
    const r = 14;
    const dx = r * 1.5;
    const dy = r * Math.sqrt(3);
    for (let row = -1; row < 14; row++) {
      for (let col = -1; col < 16; col++) {
        const cx = col * dx;
        const cy = row * dy + (col % 2 === 0 ? 0 : dy / 2);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (Math.PI / 3) * k;
          const px = cx + (r - 1.5) * Math.cos(ang);
          const py = cy + (r - 1.5) * Math.sin(ang);
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/**
 * Generates a smooth feathered contact shadow texture for grounded floating depth.
 */
export function createSoftShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
    grad.addColorStop(0, "rgba(4, 8, 14, 0.56)");
    grad.addColorStop(0.5, "rgba(4, 8, 14, 0.24)");
    grad.addColorStop(1, "rgba(4, 8, 14, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(canvas);
}

/**
 * Generates a high-detail Pixar-style iris texture for Neo-Clip's sculpted 3D glass eyes.
 */
export function createIrisTexture(accentHex = "#45f0c0"): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#08141a";
    ctx.fillRect(0, 0, 256, 256);

    const grad = ctx.createRadialGradient(128, 128, 30, 128, 128, 118);
    grad.addColorStop(0, "#091820");
    grad.addColorStop(0.32, accentHex);
    grad.addColorStop(0.75, "#199d8b");
    grad.addColorStop(0.95, "#0b2e34");
    grad.addColorStop(1, "#051015");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(128, 128, 120, 0, Math.PI * 2);
    ctx.fill();

    // Subtle radial iris fibers
    ctx.save();
    ctx.translate(128, 128);
    for (let i = 0; i < 48; i++) {
      ctx.rotate((Math.PI * 2) / 48);
      ctx.strokeStyle = i % 2 === 0 ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(42, 0);
      ctx.lineTo(106, 0);
      ctx.stroke();
    }
    ctx.restore();

    // Deep glossy pupil
    ctx.fillStyle = "#04080c";
    ctx.beginPath();
    ctx.arc(128, 128, 46, 0, Math.PI * 2);
    ctx.fill();

    // Dual Pixar specular catchlights
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.beginPath();
    ctx.ellipse(98, 92, 22, 16, -0.45, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.beginPath();
    ctx.arc(154, 152, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a sci-fi optical HUD reticle lens texture for Stealth Orb.
 */
export function createOpticReticleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#060e16";
    ctx.fillRect(0, 0, 256, 256);

    const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 118);
    g.addColorStop(0, "#b8fff0");
    g.addColorStop(0.28, "#3bf0c4");
    g.addColorStop(0.62, "#0c5c63");
    g.addColorStop(0.88, "#08202c");
    g.addColorStop(1, "#04080e");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(128, 128, 122, 0, Math.PI * 2);
    ctx.fill();

    // Concentric precision targeting rings
    ctx.strokeStyle = "rgba(185, 255, 240, 0.78)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(128, 128, 84, 0.2, Math.PI * 1.45);
    ctx.stroke();

    ctx.strokeStyle = "rgba(94, 242, 192, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(128, 128, 56, 0, Math.PI * 2);
    ctx.stroke();

    // Tick marks around the optic ring
    ctx.save();
    ctx.translate(128, 128);
    for (let i = 0; i < 24; i++) {
      ctx.rotate((Math.PI * 2) / 24);
      ctx.strokeStyle = i % 3 === 0 ? "rgba(255,255,255,0.85)" : "rgba(120,255,220,0.38)";
      ctx.lineWidth = i % 3 === 0 ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(92, 0);
      ctx.lineTo(i % 3 === 0 ? 112 : 104, 0);
      ctx.stroke();
    }
    ctx.restore();

    // Central pupil + bright glass catchlight
    ctx.fillStyle = "#041016";
    ctx.beginPath();
    ctx.arc(128, 128, 24, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.ellipse(94, 88, 22, 12, -0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates an intricate midnight-indigo cyber-arcane cloak texture with glowing circuit runes.
 */
export function createWizardCloakTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const bg = ctx.createLinearGradient(0, 0, 0, 512);
    bg.addColorStop(0, "#1c1f44");
    bg.addColorStop(0.65, "#151938");
    bg.addColorStop(1, "#0f142e");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle fabric weave lines
    ctx.strokeStyle = "rgba(120, 145, 255, 0.06)";
    ctx.lineWidth = 1;
    for (let x = 0; x < 512; x += 8) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }

    // Gold embroidered border band near hem
    ctx.fillStyle = "rgba(246, 200, 95, 0.85)";
    ctx.fillRect(0, 424, 512, 8);
    ctx.fillRect(0, 476, 512, 6);

    // Glowing cyan geometric arcane circuit runes along the hem
    ctx.strokeStyle = "#62f8ce";
    ctx.fillStyle = "#62f8ce";
    ctx.lineWidth = 3;
    for (let x = 24; x < 512; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 444);
      ctx.lineTo(x + 16, 434);
      ctx.lineTo(x + 32, 444);
      ctx.lineTo(x + 16, 466);
      ctx.closePath();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x + 16, 450, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Tiny ascending circuit trace
      ctx.strokeStyle = "rgba(98, 248, 206, 0.45)";
      ctx.beginPath();
      ctx.moveTo(x + 16, 424);
      ctx.lineTo(x + 16, 390);
      ctx.lineTo(x + 28, 376);
      ctx.stroke();
      ctx.strokeStyle = "#62f8ce";
    }

    // Scattered celestial stars on upper robe
    ctx.fillStyle = "rgba(255, 232, 150, 0.72)";
    for (let i = 0; i < 24; i++) {
      const sx = (i * 97 + 31) % 490 + 10;
      const sy = (i * 53 + 28) % 340 + 20;
      const sr = i % 3 === 0 ? 3.5 : 2;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Live animated high-DPI CanvasTexture for curved OLED/CRT faces (Rom Classic, Cyber Rover, RackMate).
 * Renders expressive Pixar-style glowing eyes, pupils with catchlights, blushing cheeks, dynamic mouths,
 * scanlines, and state-driven animations!
 */
export function createDynamicFaceScreen(
  variant: "crt_classic" | "pup_visor" | "rack_oled"
): DynamicFaceHandle {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 200;
  const ctx = canvas.getContext("2d");

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const update = (
    state: MascotState,
    lookX: number,
    lookY: number,
    blinkAmount: number,
    time: number
  ) => {
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    const primary =
      state === "alert" || state === "on_hold"
        ? "#ffb84d"
        : state === "focus_sprint"
          ? "#6bc4ff"
          : state === "sleeping"
            ? "#4f7a72"
            : variant === "rack_oled"
              ? "#49f5b8"
              : "#63ffd0";

    const softGlow =
      state === "alert" || state === "on_hold"
        ? "rgba(255, 184, 77, 0.35)"
        : state === "focus_sprint"
          ? "rgba(107, 196, 255, 0.32)"
          : "rgba(99, 255, 208, 0.34)";

    // Deep glossy screen backing
    const bg = ctx.createRadialGradient(w / 2, h / 2, 16, w / 2, h / 2, w * 0.65);
    bg.addColorStop(0, variant === "crt_classic" ? "#112426" : "#0b151e");
    bg.addColorStop(1, "#060b10");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle scanlines
    ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
    for (let y = 0; y < h; y += 5) {
      ctx.fillRect(0, y, w, 1.5);
    }

    // Scanning radar sweep beam
    if (state === "scanning") {
      const sweepX = ((Math.sin(time * 2.8) + 1) * 0.5) * w;
      const beam = ctx.createLinearGradient(sweepX - 36, 0, sweepX + 36, 0);
      beam.addColorStop(0, "rgba(99,255,208,0)");
      beam.addColorStop(0.5, "rgba(99,255,208,0.28)");
      beam.addColorStop(1, "rgba(99,255,208,0)");
      ctx.fillStyle = beam;
      ctx.fillRect(sweepX - 36, 0, 72, h);
    }

    const ox = lookX * 18;
    const oy = lookY * 11;
    const eyeY = variant === "rack_oled" ? 78 : 88;
    const eyeSpread = variant === "pup_visor" ? 66 : 56;
    const leftX = w / 2 - eyeSpread + ox;
    const rightX = w / 2 + eyeSpread + ox;

    ctx.save();
    ctx.shadowColor = primary;
    ctx.shadowBlur = 16;

    // Draw expressive eyes per state
    const drawCuteEye = (cx: number, cy: number, isRight: boolean) => {
      if (state === "sleeping") {
        ctx.strokeStyle = primary;
        ctx.lineWidth = 7;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cy + 4, 22, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        return;
      }

      if (state === "celebrate") {
        // Joyful ^ ^ happy eyes!
        ctx.strokeStyle = primary;
        ctx.lineWidth = 8;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cy + 12, 22, 1.15 * Math.PI, 1.85 * Math.PI);
        ctx.stroke();
        return;
      }

      const openScale = Math.max(0.1, 1 - blinkAmount * 0.92);
      const rx = variant === "rack_oled" ? 20 : 22;
      const ry = (variant === "pup_visor" ? 28 : 25) * openScale;

      // Outer glowing eye pill / rounded rect
      ctx.fillStyle = primary;
      ctx.beginPath();
      if (variant === "rack_oled") {
        ctx.roundRect(cx - rx, cy - ry, rx * 2, ry * 2, 8);
      } else {
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      }
      ctx.fill();

      // Subtle darker inner depth + bright white Pixar catchlights when open
      if (openScale > 0.35) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = "rgba(8, 22, 26, 0.25)";
        ctx.beginPath();
        ctx.ellipse(cx + lookX * 4, cy + lookY * 3, rx * 0.45, ry * 0.45, 0, 0, Math.PI * 2);
        ctx.fill();

        // Main catchlight
        ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
        ctx.beginPath();
        ctx.ellipse(cx - 7, cy - ry * 0.36, 7.5, 5.5, -0.35, 0, Math.PI * 2);
        ctx.fill();

        // Secondary tiny catchlight
        ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
        ctx.beginPath();
        ctx.arc(cx + 8, cy + ry * 0.25, 3.2, 0, Math.PI * 2);
        ctx.fill();

        // Focused/determined upper brow mask in focus_sprint or alert
        if (state === "focus_sprint") {
          ctx.fillStyle = "#081218";
          ctx.beginPath();
          ctx.moveTo(cx - rx - 4, cy - ry - 4);
          ctx.lineTo(cx + rx + 4, cy - ry - 4);
          ctx.lineTo(cx + rx + 4, cy - ry * (isRight ? 0.55 : 0.05));
          ctx.lineTo(cx - rx - 4, cy - ry * (isRight ? 0.05 : 0.55));
          ctx.closePath();
          ctx.fill();
        }
      }
    };

    drawCuteEye(leftX, eyeY + oy, false);
    drawCuteEye(rightX, eyeY + oy, true);

    // Subtle rosy cyber-cheeks (Rom Classic & Cyber Rover)
    if (variant !== "rack_oled" && state !== "sleeping") {
      ctx.shadowBlur = 0;
      ctx.fillStyle =
        state === "alert" ? "rgba(255, 130, 80, 0.25)" : "rgba(255, 132, 165, 0.22)";
      ctx.beginPath();
      ctx.ellipse(leftX - 18, eyeY + 32 + oy * 0.5, 14, 7, 0, 0, Math.PI * 2);
      ctx.ellipse(rightX + 18, eyeY + 32 + oy * 0.5, 14, 7, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Expressive Mouth / Voice Equalizer / Telemetry Strip
    ctx.shadowColor = primary;
    ctx.shadowBlur = 10;
    ctx.strokeStyle = primary;
    ctx.fillStyle = primary;
    ctx.lineCap = "round";

    if (variant === "rack_oled") {
      // Live mini server telemetry bars across the bottom of RackMate's OLED
      const barCount = 12;
      const barW = 14;
      const startX = (w - barCount * 20) / 2 + 3;
      for (let i = 0; i < barCount; i++) {
        const amp =
          state === "speaking" || state === "on_call"
            ? 0.25 + 0.75 * Math.abs(Math.sin(time * 9 + i * 0.8))
            : state === "thinking" || state === "scanning"
              ? 0.2 + 0.65 * Math.abs(Math.sin(time * 5 - i * 0.5))
              : 0.18 + 0.35 * Math.abs(Math.sin(time * 2.2 + i * 1.1));
        const bh = Math.max(6, amp * 34);
        ctx.fillStyle = i > 9 && state === "alert" ? "#ffb84d" : primary;
        ctx.fillRect(startX + i * 20, 174 - bh, barW, bh);
      }
    } else if (state === "speaking" || state === "on_call") {
      // Animated voice equalizer mouth!
      const bars = 7;
      for (let i = 0; i < bars; i++) {
        const bh = 8 + Math.abs(Math.sin(time * 11 + i * 1.2)) * 22;
        const bx = w / 2 + ox * 0.5 + (i - 3) * 14;
        ctx.beginPath();
        ctx.roundRect(bx - 4, 146 - bh / 2, 8, bh, 4);
        ctx.fill();
      }
    } else if (state === "thinking") {
      // Animated 3 bouncing thinking dots
      for (let i = 0; i < 3; i++) {
        const jump = Math.max(0, Math.sin(time * 6 - i * 0.9)) * 10;
        ctx.beginPath();
        ctx.arc(w / 2 + (i - 1) * 24 + ox * 0.5, 148 - jump, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (state === "alert") {
      // Surprised 'o' mouth
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.ellipse(w / 2 + ox * 0.5, 146 + oy * 0.4, 11, 13, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (state === "sleeping") {
      // Floating 'z Z'
      ctx.font = "bold 24px system-ui, sans-serif";
      const zFloat = Math.sin(time * 2) * 5;
      ctx.fillText("z", w - 58, 56 + zFloat);
      ctx.font = "bold 17px system-ui, sans-serif";
      ctx.fillText("z", w - 38, 36 - zFloat);
    } else if (variant === "pup_visor") {
      // Cute 'w' robotic puppy snout/smile!
      ctx.lineWidth = 6;
      const mx = w / 2 + ox * 0.6;
      const my = 140 + oy * 0.4;
      ctx.beginPath();
      ctx.arc(mx - 12, my, 12, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(mx + 12, my, 12, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
    } else {
      // Warm friendly smile (bigger on celebrate!)
      ctx.lineWidth = 7;
      ctx.beginPath();
      const smileR = state === "celebrate" ? 28 : 22;
      ctx.arc(w / 2 + ox * 0.6, 134 + oy * 0.4, smileR, 0.16 * Math.PI, 0.84 * Math.PI);
      ctx.stroke();
    }

    ctx.restore();

    // Soft glass diagonal reflection sheen across the screen
    const sheen = ctx.createLinearGradient(0, 0, w * 0.85, h * 0.85);
    sheen.addColorStop(0, "rgba(255,255,255,0.14)");
    sheen.addColorStop(0.32, "rgba(255,255,255,0.03)");
    sheen.addColorStop(0.55, "rgba(255,255,255,0)");
    sheen.addColorStop(1, softGlow);
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);

    texture.needsUpdate = true;
  };

  // Render initial frame immediately
  update("idle", 0, 0, 0, 0);

  return {
    texture,
    update,
    dispose: () => texture.dispose(),
  };
}
