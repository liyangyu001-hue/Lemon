import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {
  AgentConfig,
  AgentExpression,
  AgentModelArchetype,
  StudioSceneTemplate,
} from '../types';
import type { FruitSpecies, SceneTemplateMeta, StudioSlotPosition } from './studio3dLogic';

type Disposable = { dispose: () => void };

function trackTex(tex: THREE.CanvasTexture, disposables: Disposable[]): THREE.CanvasTexture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  disposables.push(tex);
  return tex;
}

function seedRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function createFloorTexture(
  sceneTemplate: StudioSceneTemplate,
  disposables: Disposable[]
): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seedRand(42);

  if (sceneTemplate === 'warm') {
    // Scandinavian honey-oak staggered planks
    ctx.fillStyle = '#d9be97';
    ctx.fillRect(0, 0, size, size);
    const rows = 16;
    const plankH = size / rows;
    const palette = ['#e4cca5', '#dcbf93', '#d5b584', '#e9d3b1', '#cfa976'];
    for (let r = 0; r < rows; r += 1) {
      let x = r % 2 === 0 ? 0 : -110;
      while (x < size) {
        const w = 180 + Math.floor(rand() * 140);
        const col = palette[Math.floor(rand() * palette.length)];
        ctx.fillStyle = col;
        ctx.fillRect(x, r * plankH, w, plankH);

        // Subtle grain lines
        ctx.strokeStyle = 'rgba(130, 88, 42, 0.08)';
        ctx.lineWidth = 1.5;
        for (let g = 0; g < 6; g += 1) {
          const gy = r * plankH + 6 + rand() * (plankH - 12);
          ctx.beginPath();
          ctx.moveTo(x, gy);
          ctx.bezierCurveTo(
            x + w * 0.35,
            gy + (rand() - 0.5) * 6,
            x + w * 0.7,
            gy + (rand() - 0.5) * 6,
            x + w,
            gy
          );
          ctx.stroke();
        }

        // Plank seams
        ctx.strokeStyle = 'rgba(105, 70, 34, 0.24)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, r * plankH, w, plankH);
        x += w;
      }
    }
  } else if (sceneTemplate === 'cyber') {
    // Dark slate architectural tiles with glowing cyan seam accents
    ctx.fillStyle = '#101828';
    ctx.fillRect(0, 0, size, size);
    const cells = 8;
    const step = size / cells;
    for (let gy = 0; gy < cells; gy += 1) {
      for (let gx = 0; gx < cells; gx += 1) {
        const shade = (gx + gy) % 2 === 0 ? '#172236' : '#131d2e';
        ctx.fillStyle = shade;
        ctx.fillRect(gx * step + 3, gy * step + 3, step - 6, step - 6);
        // Inner bevel highlight
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.lineWidth = 2;
        ctx.strokeRect(gx * step + 6, gy * step + 6, step - 12, step - 12);
        if (rand() > 0.76) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
          ctx.fillRect(gx * step + 18, gy * step + step - 10, 34, 3);
        }
      }
    }
    // Outer glowing circuit frame
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 8;
    ctx.strokeRect(20, 20, size - 40, size - 40);
  } else if (sceneTemplate === 'garden') {
    // Cedar deck slats surrounded by lush soft grass border
    ctx.fillStyle = '#6db36b';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 1800; i += 1) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(52, 128, 59, 0.28)' : 'rgba(134, 214, 124, 0.35)';
      ctx.fillRect(rand() * size, rand() * size, 4 + rand() * 8, 2 + rand() * 4);
    }
    const pad = 74;
    ctx.fillStyle = '#8b5e34';
    ctx.fillRect(pad - 8, pad - 8, size - pad * 2 + 16, size - pad * 2 + 16);
    const slats = 18;
    const slatH = (size - pad * 2) / slats;
    const wood = ['#d9ad7c', '#cea06e', '#e2bc8e', '#c69562'];
    for (let s = 0; s < slats; s += 1) {
      ctx.fillStyle = wood[Math.floor(rand() * wood.length)];
      ctx.fillRect(pad, pad + s * slatH + 1, size - pad * 2, slatH - 2);
      ctx.strokeStyle = 'rgba(92, 57, 25, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pad, pad + s * slatH);
      ctx.lineTo(size - pad, pad + s * slatH);
      ctx.stroke();
    }
  } else if (sceneTemplate === 'gallery') {
    // Bright architectural terrazzo
    ctx.fillStyle = '#f2f2f5';
    ctx.fillRect(0, 0, size, size);
    const cells = 6;
    const step = size / cells;
    ctx.strokeStyle = 'rgba(161, 161, 170, 0.25)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= cells; i += 1) {
      ctx.beginPath();
      ctx.moveTo(i * step, 0);
      ctx.lineTo(i * step, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * step);
      ctx.lineTo(size, i * step);
      ctx.stroke();
    }
    const flecks = ['#cbd5e1', '#d6ccc2', '#94a3b8', '#fde68a', '#bfdbfe', '#fecdd3'];
    for (let i = 0; i < 2400; i += 1) {
      ctx.fillStyle = flecks[Math.floor(rand() * flecks.length)];
      const rx = rand() * size;
      const ry = rand() * size;
      const rr = 1.5 + rand() * 4.2;
      ctx.beginPath();
      ctx.ellipse(rx, ry, rr, rr * (0.5 + rand() * 0.6), rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Retro pixel arcade checkerboard
    const cells = 12;
    const step = size / cells;
    for (let gy = 0; gy < cells; gy += 1) {
      for (let gx = 0; gx < cells; gx += 1) {
        ctx.fillStyle = (gx + gy) % 2 === 0 ? '#2b2050' : '#211840';
        ctx.fillRect(gx * step, gy * step, step, step);
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.14)';
        ctx.lineWidth = 2;
        ctx.strokeRect(gx * step + 2, gy * step + 2, step - 4, step - 4);
      }
    }
    ctx.strokeStyle = 'rgba(236, 72, 153, 0.55)';
    ctx.lineWidth = 10;
    ctx.strokeRect(18, 18, size - 36, size - 36);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(34, 34, size - 68, size - 68);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  return trackTex(tex, disposables);
}

export function createWindowSkyTexture(
  sceneTemplate: StudioSceneTemplate,
  disposables: Disposable[]
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const isNight = sceneTemplate === 'cyber' || sceneTemplate === 'pixel';

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  if (isNight) {
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, sceneTemplate === 'pixel' ? '#3b0764' : '#1e3a8a');
    grad.addColorStop(1, sceneTemplate === 'pixel' ? '#ec4899' : '#0284c7');
  } else if (sceneTemplate === 'garden') {
    grad.addColorStop(0, '#60a5fa');
    grad.addColorStop(0.65, '#bae6fd');
    grad.addColorStop(1, '#dcfce7');
  } else {
    grad.addColorStop(0, '#7dd3fc');
    grad.addColorStop(0.62, '#e0f2fe');
    grad.addColorStop(1, '#fef3c7');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  if (isNight) {
    // Stars + distant neon skyline silhouette
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const rand = seedRand(99);
    for (let i = 0; i < 45; i += 1) {
      ctx.beginPath();
      ctx.arc(rand() * 512, rand() * 130, 1 + rand() * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#090d1a';
    let bx = 0;
    while (bx < 512) {
      const bw = 28 + rand() * 44;
      const bh = 42 + rand() * 88;
      ctx.fillRect(bx, 256 - bh, bw - 3, bh);
      // Tiny glowing building windows
      ctx.fillStyle = sceneTemplate === 'pixel' ? '#f472b6' : '#38bdf8';
      for (let wy = 256 - bh + 10; wy < 246; wy += 14) {
        for (let wx = bx + 6; wx < bx + bw - 10; wx += 10) {
          if (rand() > 0.45) ctx.fillRect(wx, wy, 4, 6);
        }
      }
      ctx.fillStyle = '#090d1a';
      bx += bw;
    }
  } else {
    // Warm sunlit clouds + soft sun disc
    ctx.fillStyle = 'rgba(254, 249, 195, 0.92)';
    ctx.beginPath();
    ctx.arc(410, 62, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    const drawCloud = (cx: number, cy: number, s: number) => {
      ctx.beginPath();
      ctx.arc(cx, cy, 24 * s, 0, Math.PI * 2);
      ctx.arc(cx + 24 * s, cy - 8 * s, 28 * s, 0, Math.PI * 2);
      ctx.arc(cx + 52 * s, cy, 22 * s, 0, Math.PI * 2);
      ctx.fill();
    };
    drawCloud(82, 82, 1.0);
    drawCloud(255, 112, 0.82);
    // Soft distant hills
    ctx.fillStyle = sceneTemplate === 'garden' ? '#86efac' : '#cbd5e1';
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    ctx.moveTo(0, 256);
    ctx.quadraticCurveTo(130, 178, 280, 212);
    ctx.quadraticCurveTo(420, 242, 512, 188);
    ctx.lineTo(512, 256);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  return trackTex(new THREE.CanvasTexture(canvas), disposables);
}

export function createCorkboardTexture(disposables: Disposable[]): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 300;
  const ctx = canvas.getContext('2d')!;

  // Warm cork background with subtle speckles
  ctx.fillStyle = '#c89b6e';
  ctx.fillRect(0, 0, 512, 300);
  const rand = seedRand(7);
  for (let i = 0; i < 1600; i += 1) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(130, 82, 42, 0.16)' : 'rgba(240, 212, 175, 0.2)';
    ctx.fillRect(rand() * 512, rand() * 300, 3, 3);
  }

  // 3 Kanban column headers
  const cols = [
    { label: '待办', x: 18, bg: '#f1f5f9', fg: '#334155' },
    { label: '推进中', x: 180, bg: '#dbeafe', fg: '#1d4ed8' },
    { label: '完成', x: 342, bg: '#dcfce7', fg: '#047857' },
  ];
  cols.forEach((c) => {
    ctx.fillStyle = c.bg;
    ctx.beginPath();
    ctx.roundRect(c.x, 16, 148, 30, 6);
    ctx.fill();
    ctx.fillStyle = c.fg;
    ctx.font = 'bold 16px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(c.label, c.x + 74, 31);
  });

  // Sticky notes
  const drawNote = (x: number, y: number, w: number, h: number, color: string, pinColor: string, rot: number) => {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(rot);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(-w / 2 + 3, -h / 2 + 4, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    // Faux text lines
    ctx.fillStyle = 'rgba(30,41,59,0.22)';
    ctx.fillRect(-w / 2 + 10, -h / 2 + 22, w - 22, 6);
    ctx.fillRect(-w / 2 + 10, -h / 2 + 34, w - 34, 5);
    ctx.fillRect(-w / 2 + 10, -h / 2 + 46, w - 26, 5);
    // Pushpin
    ctx.fillStyle = pinColor;
    ctx.beginPath();
    ctx.arc(0, -h / 2 + 9, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  drawNote(24, 62, 66, 66, '#fef08a', '#ef4444', -0.05);
  drawNote(96, 68, 66, 64, '#fecdd3', '#2563eb', 0.04);
  drawNote(32, 144, 72, 66, '#bae6fd', '#f59e0b', 0.03);
  drawNote(188, 64, 132, 74, '#fef3c7', '#10b981', -0.02);
  drawNote(192, 154, 66, 66, '#bfdbfe', '#ef4444', 0.06);
  drawNote(264, 158, 64, 64, '#fde68a', '#6366f1', -0.04);
  drawNote(350, 62, 130, 70, '#bbf7d0', '#0ea5e9', 0.02);
  drawNote(354, 148, 70, 64, '#ddd6fe', '#ec4899', -0.05);
  drawNote(430, 152, 62, 66, '#bbf7d0', '#f59e0b', 0.04);
  drawNote(120, 224, 118, 56, '#ffffff', '#ef4444', -0.02);
  drawNote(310, 228, 120, 52, '#fef9c3', '#10b981', 0.03);

  return trackTex(new THREE.CanvasTexture(canvas), disposables);
}

export function createRugTexture(
  accentHex: number,
  isDark: boolean,
  disposables: Disposable[]
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const accent = `#${accentHex.toString(16).padStart(6, '0')}`;

  ctx.fillStyle = isDark ? '#1e293b' : '#f7efe3';
  ctx.fillRect(0, 0, 512, 512);

  // Woven horizontal stripes
  ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(120,90,55,0.06)';
  ctx.lineWidth = 3;
  for (let y = 0; y < 512; y += 8) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Geometric border & diamond center
  ctx.strokeStyle = accent;
  ctx.lineWidth = 14;
  ctx.strokeRect(28, 28, 456, 456);
  ctx.lineWidth = 5;
  ctx.strokeRect(54, 54, 404, 404);

  ctx.fillStyle = accent;
  ctx.globalAlpha = isDark ? 0.22 : 0.14;
  ctx.beginPath();
  ctx.moveTo(256, 120);
  ctx.lineTo(392, 256);
  ctx.lineTo(256, 392);
  ctx.lineTo(120, 256);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  return trackTex(new THREE.CanvasTexture(canvas), disposables);
}

export function createMonitorScreenTexture(
  name: string,
  role: string,
  colorHex: number,
  disposables: Disposable[]
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext('2d')!;
  const accent = `#${colorHex.toString(16).padStart(6, '0')}`;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 320, 180);

  // Window chrome bar
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 320, 24);
  ['#fb7185', '#fbbf24', '#34d399'].forEach((dot, i) => {
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(14 + i * 14, 12, 4, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.fillStyle = accent;
  ctx.fillRect(0, 24, 320, 3);

  // Sidebar
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 27, 68, 153);
  for (let i = 0; i < 5; i += 1) {
    ctx.fillStyle = i === 0 ? accent : '#334155';
    ctx.fillRect(10, 42 + i * 20, 48, 8);
  }

  // Main editor & chart widget
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 18px "Segoe UI", sans-serif';
  ctx.fillText(name.slice(0, 12), 82, 52);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px "Segoe UI", sans-serif';
  ctx.fillText((role || 'AI 协作').slice(0, 18), 82, 70);

  // Code lines
  const widths = [110, 180, 140, 200, 96];
  widths.forEach((w, i) => {
    ctx.fillStyle = i % 2 === 0 ? accent : '#475569';
    ctx.globalAlpha = i % 2 === 0 ? 0.72 : 0.85;
    ctx.fillRect(82, 86 + i * 15, w, 7);
  });
  ctx.globalAlpha = 1;

  // Mini bar chart
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(236, 36, 72, 50);
  [22, 34, 28, 40].forEach((h, i) => {
    ctx.fillStyle = accent;
    ctx.fillRect(244 + i * 15, 80 - h, 10, h);
  });

  return trackTex(new THREE.CanvasTexture(canvas), disposables);
}

export function drawChibiFaceCanvas(
  canvas: HTMLCanvasElement,
  expression: AgentExpression,
  colorHex: number,
  isDarkVisor: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const cx = W / 2;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = isDarkVisor ? '#0b1220' : `#${colorHex.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, W, H);

  if (isDarkVisor) {
    // Subtle glossy visor gradient sweep
    const vg = ctx.createLinearGradient(0, 0, W, H);
    vg.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
    vg.addColorStop(0.5, 'rgba(15, 23, 42, 0.0)');
    vg.addColorStop(1, 'rgba(52, 211, 153, 0.12)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  } else {
    // Soft luminous cheek blush always present on cute vinyl toys
    const blushColor =
      expression === 'excited' || expression === 'happy'
        ? 'rgba(255, 110, 145, 0.58)'
        : 'rgba(255, 130, 155, 0.36)';
    ctx.fillStyle = blushColor;
    ctx.beginPath();
    ctx.ellipse(54, 128, 22, 12, 0, 0, Math.PI * 2);
    ctx.ellipse(W - 54, 128, 22, 12, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const fg = isDarkVisor ? '#38bdf8' : '#1e293b';
  ctx.strokeStyle = fg;
  ctx.fillStyle = fg;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawGlossyEye = (ex: number, ey: number, r: number, lookX = 0, lookY = 0) => {
    if (!isDarkVisor) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex, ey, r + 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(ex + lookX, ey + lookY, r, 0, Math.PI * 2);
      ctx.fill();
      // Dual specular catchlights
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex + lookX + r * 0.32, ey + lookY - r * 0.34, r * 0.36, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + lookX - r * 0.28, ey + lookY + r * 0.3, r * 0.16, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.roundRect(ex - r, ey - r * 0.9, r * 2, r * 1.8, r * 0.7);
      ctx.fill();
      ctx.fillStyle = '#e0f2fe';
      ctx.beginPath();
      ctx.arc(ex + lookX + r * 0.28, ey + lookY - r * 0.28, r * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  if (expression === 'slacking') {
    // Sleepy closed curved eyes + cute tiny open sigh mouth
    ctx.beginPath();
    ctx.moveTo(62, 98);
    ctx.quadraticCurveTo(84, 114, 106, 98);
    ctx.moveTo(W - 106, 98);
    ctx.quadraticCurveTo(W - 84, 114, W - 62, 98);
    ctx.stroke();

    ctx.fillStyle = isDarkVisor ? '#94a3b8' : '#e11d48';
    ctx.beginPath();
    ctx.ellipse(cx, 140, 10, 12, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'happy') {
    // Bright cheerful arc eyes + big smile
    ctx.beginPath();
    ctx.arc(84, 102, 18, Math.PI * 1.05, Math.PI * 1.95);
    ctx.moveTo(W - 84 + 18, 102);
    ctx.arc(W - 84, 102, 18, Math.PI * 1.05, Math.PI * 1.95);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, 122, 26, 0.16 * Math.PI, 0.84 * Math.PI);
    ctx.stroke();
  } else if (expression === 'excited') {
    drawGlossyEye(84, 96, 17);
    drawGlossyEye(W - 84, 96, 17);
    ctx.fillStyle = isDarkVisor ? '#34d399' : '#e11d48';
    ctx.beginPath();
    ctx.arc(cx, 128, 22, 0, Math.PI);
    ctx.fill();
  } else if (expression === 'focused') {
    // Determined brows + glossy sharp eyes
    ctx.beginPath();
    ctx.moveTo(60, 68);
    ctx.lineTo(106, 78);
    ctx.moveTo(W - 60, 68);
    ctx.lineTo(W - 106, 78);
    ctx.stroke();
    drawGlossyEye(84, 98, 14);
    drawGlossyEye(W - 84, 98, 14);
    ctx.beginPath();
    ctx.moveTo(cx - 16, 138);
    ctx.lineTo(cx + 16, 136);
    ctx.stroke();
  } else if (expression === 'thinking') {
    ctx.beginPath();
    ctx.moveTo(62, 66);
    ctx.lineTo(102, 68);
    ctx.moveTo(W - 104, 62);
    ctx.lineTo(W - 62, 54);
    ctx.stroke();
    drawGlossyEye(84, 96, 14, 4, -4);
    drawGlossyEye(W - 84, 96, 14, 4, -4);
    ctx.beginPath();
    ctx.moveTo(cx - 16, 140);
    ctx.quadraticCurveTo(cx, 132, cx + 18, 142);
    ctx.stroke();
  } else {
    // Calm adorable round glossy eyes + gentle smile
    drawGlossyEye(84, 96, 15);
    drawGlossyEye(W - 84, 96, 15);
    ctx.beginPath();
    ctx.arc(cx, 126, 16, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();
  }
}

function buildLushPlant(
  x: number,
  z: number,
  scale = 1,
  potColor = 0xf1f5f9,
  leafColor = 0x2f9e66
): THREE.Group {
  const g = new THREE.Group();
  const potMat = new THREE.MeshStandardMaterial({ color: potColor, roughness: 0.55 });
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.29 * scale, 0.21 * scale, 0.44 * scale, 20), potMat);
  pot.position.y = 0.22 * scale;
  pot.castShadow = true;
  pot.receiveShadow = true;
  g.add(pot);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.285 * scale, 0.03 * scale, 10, 24), potMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.44 * scale;
  g.add(rim);

  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25 * scale, 0.25 * scale, 0.04 * scale, 16),
    new THREE.MeshStandardMaterial({ color: 0x4b3621, roughness: 0.95 })
  );
  soil.position.y = 0.43 * scale;
  g.add(soil);

  // Main stem
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035 * scale, 0.05 * scale, 0.65 * scale, 8),
    new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.85 })
  );
  stem.position.y = 0.72 * scale;
  stem.castShadow = true;
  g.add(stem);

  // Layered glossy sculpted leaves
  const leafPalette = [leafColor, 0x3eb475, 0x228b57];
  const leafAngles = [0, 1.05, 2.1, 3.15, 4.2, 5.25];
  leafAngles.forEach((ang, idx) => {
    const leaf = new THREE.Mesh(
      new THREE.SphereGeometry(0.21 * scale, 12, 10),
      new THREE.MeshStandardMaterial({
        color: leafPalette[idx % leafPalette.length],
        roughness: 0.45,
      })
    );
    const tier = idx % 2 === 0 ? 0.92 : 1.15;
    const rad = (idx % 2 === 0 ? 0.26 : 0.16) * scale;
    leaf.scale.set(1.25, 0.36, 0.82);
    leaf.position.set(Math.cos(ang) * rad, tier * scale, Math.sin(ang) * rad);
    leaf.rotation.y = -ang;
    leaf.rotation.z = idx % 2 === 0 ? -0.35 : -0.15;
    leaf.castShadow = true;
    g.add(leaf);
  });

  // Top crown leaf
  const topLeaf = new THREE.Mesh(
    new THREE.SphereGeometry(0.18 * scale, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.4 })
  );
  topLeaf.scale.set(1.1, 0.42, 0.88);
  topLeaf.position.set(0, 1.28 * scale, 0);
  topLeaf.castShadow = true;
  g.add(topLeaf);

  g.position.set(x, 0, z);
  return g;
}

function buildMiniLaptop(x: number, y: number, z: number, rotY: number, accentHex: number): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.65 });
  const base = new THREE.Mesh(new RoundedBoxGeometry(0.38, 0.025, 0.26, 2, 0.008), bodyMat);
  base.castShadow = true;
  g.add(base);

  const lid = new THREE.Group();
  lid.position.set(0, 0.012, -0.125);
  lid.rotation.x = -0.38;
  const lidBack = new THREE.Mesh(new RoundedBoxGeometry(0.38, 0.25, 0.018, 2, 0.006), bodyMat);
  lidBack.position.set(0, 0.125, 0);
  lidBack.castShadow = true;
  lid.add(lidBack);

  const scr = new THREE.Mesh(
    new THREE.PlaneGeometry(0.33, 0.21),
    new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 0.55, roughness: 0.2 })
  );
  scr.position.set(0, 0.125, 0.011);
  lid.add(scr);
  g.add(lid);

  g.position.set(x, y, z);
  g.rotation.y = rotY;
  return g;
}

function buildCoffeeMug(x: number, y: number, z: number, colorHex = 0xffffff): THREE.Group {
  const g = new THREE.Group();
  const mugMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.11, 16), mugMat);
  body.position.y = 0.055;
  body.castShadow = true;
  g.add(body);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.01, 8, 14, Math.PI), mugMat);
  handle.position.set(0.052, 0.055, 0);
  handle.rotation.z = -Math.PI / 2;
  g.add(handle);
  const coffee = new THREE.Mesh(
    new THREE.CylinderGeometry(0.047, 0.047, 0.01, 14),
    new THREE.MeshStandardMaterial({ color: 0x3f2305, roughness: 0.2 })
  );
  coffee.position.y = 0.105;
  g.add(coffee);
  g.position.set(x, y, z);
  return g;
}

export function buildStudioDiorama(
  sceneTemplate: StudioSceneTemplate,
  cfg: SceneTemplateMeta,
  disposables: Disposable[]
): { root: THREE.Group; holoRing: THREE.Mesh; holoRingMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  const isDark = sceneTemplate === 'cyber' || sceneTemplate === 'pixel';
  const trimColor = isDark ? 0x334155 : sceneTemplate === 'gallery' ? 0xe4e4e7 : 0xb5895a;
  const plinthColor = isDark ? 0x0f172a : sceneTemplate === 'garden' ? 0x8b6239 : sceneTemplate === 'gallery' ? 0xe5e7eb : 0xc7ab85;

  // 1. Multi-layer beveled architectural plinth (NO GridHelper!)
  const plinthTop = new THREE.Mesh(
    new RoundedBoxGeometry(13.6, 0.44, 13.6, 4, 0.14),
    new THREE.MeshStandardMaterial({ color: plinthColor, roughness: 0.65 })
  );
  plinthTop.position.y = -0.22;
  plinthTop.receiveShadow = true;
  plinthTop.castShadow = true;
  root.add(plinthTop);

  const plinthSub = new THREE.Mesh(
    new RoundedBoxGeometry(13.0, 0.26, 13.0, 3, 0.1),
    new THREE.MeshStandardMaterial({ color: isDark ? 0x020617 : 0x645240, roughness: 0.85 })
  );
  plinthSub.position.y = -0.54;
  root.add(plinthSub);

  const floorTex = createFloorTexture(sceneTemplate, disposables);
  const floorPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(13.1, 13.1),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: isDark ? 0.42 : 0.72, metalness: isDark ? 0.22 : 0.02 })
  );
  floorPlane.rotation.x = -Math.PI / 2;
  floorPlane.position.y = 0.005;
  floorPlane.receiveShadow = true;
  root.add(floorPlane);

  // 2. L-shaped cutaway studio walls with baseboards & wood cap trim
  const wallMat = new THREE.MeshStandardMaterial({ color: cfg.wall, roughness: 0.88 });
  const trimMat = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.55 });
  const baseboardMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x1e293b : sceneTemplate === 'gallery' ? 0xd4d4d8 : 0xdccbb4,
    roughness: 0.65,
  });

  // Back wall
  const backWall = new THREE.Mesh(new RoundedBoxGeometry(13.5, 4.1, 0.36, 3, 0.05), wallMat);
  backWall.position.set(-0.05, 2.05, -6.62);
  backWall.receiveShadow = true;
  backWall.castShadow = true;
  root.add(backWall);

  const backCap = new THREE.Mesh(new RoundedBoxGeometry(13.6, 0.14, 0.44, 2, 0.03), trimMat);
  backCap.position.set(-0.05, 4.12, -6.62);
  root.add(backCap);

  const backBaseboard = new THREE.Mesh(new THREE.BoxGeometry(13.1, 0.24, 0.06), baseboardMat);
  backBaseboard.position.set(0, 0.12, -6.42);
  root.add(backBaseboard);

  // Left wall
  const leftWall = new THREE.Mesh(new RoundedBoxGeometry(0.36, 4.1, 13.4, 3, 0.05), wallMat);
  leftWall.position.set(-6.62, 2.05, -0.05);
  leftWall.receiveShadow = true;
  leftWall.castShadow = true;
  root.add(leftWall);

  const leftCap = new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.14, 13.5, 2, 0.03), trimMat);
  leftCap.position.set(-6.62, 4.12, -0.05);
  root.add(leftCap);

  const leftBaseboard = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 13.1), baseboardMat);
  leftBaseboard.position.set(-6.42, 0.12, 0);
  root.add(leftBaseboard);

  // 3. Left wall sunlit panoramic window with mullions & sky view
  const winGroup = new THREE.Group();
  winGroup.position.set(-6.42, 2.35, -0.3);
  winGroup.rotation.y = Math.PI / 2;

  const skyTex = createWindowSkyTexture(sceneTemplate, disposables);
  const skyPane = new THREE.Mesh(
    new THREE.PlaneGeometry(4.5, 2.15),
    new THREE.MeshBasicMaterial({ map: skyTex })
  );
  skyPane.position.z = 0.03;
  winGroup.add(skyPane);

  // Outer window frame
  const fTop = new THREE.Mesh(new RoundedBoxGeometry(4.78, 0.14, 0.16, 2, 0.03), trimMat);
  fTop.position.set(0, 1.12, 0.05);
  const fBot = new THREE.Mesh(new RoundedBoxGeometry(4.92, 0.14, 0.28, 2, 0.03), trimMat);
  fBot.position.set(0, -1.12, 0.11);
  const fL = new THREE.Mesh(new RoundedBoxGeometry(0.14, 2.34, 0.16, 2, 0.03), trimMat);
  fL.position.set(-2.32, 0, 0.05);
  const fR = new THREE.Mesh(new RoundedBoxGeometry(0.14, 2.34, 0.16, 2, 0.03), trimMat);
  fR.position.set(2.32, 0, 0.05);
  // Mullions
  const mV1 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.16, 0.08), trimMat);
  mV1.position.set(-0.78, 0, 0.05);
  const mV2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.16, 0.08), trimMat);
  mV2.position.set(0.78, 0, 0.05);
  const mH = new THREE.Mesh(new THREE.BoxGeometry(4.55, 0.07, 0.08), trimMat);
  mH.position.set(0, -0.08, 0.05);
  winGroup.add(fTop, fBot, fL, fR, mV1, mV2, mH);
  root.add(winGroup);

  // Tiny window sill succulents
  for (const sz of [-1.45, 0.85]) {
    const mini = buildLushPlant(-6.32, sz, 0.36, 0xfef3c7, 0x34d399);
    mini.position.y = 1.29;
    root.add(mini);
  }

  // Soft sunlit floor light patch streaming from left window
  const sunPatch = new THREE.Mesh(
    new THREE.PlaneGeometry(3.8, 3.9),
    new THREE.MeshBasicMaterial({
      color: isDark ? cfg.accentHex : 0xfff8dc,
      transparent: true,
      opacity: isDark ? 0.07 : 0.14,
      depthWrite: false,
    })
  );
  sunPatch.rotation.x = -Math.PI / 2;
  sunPatch.position.set(-3.9, 0.015, -0.2);
  root.add(sunPatch);

  // 4. Back Wall Centerpiece: Framed Pixel Lemon Studio Artwork + picture lamp
  const artFrame = new THREE.Mesh(
    new RoundedBoxGeometry(2.04, 2.04, 0.1, 3, 0.03),
    new THREE.MeshStandardMaterial({ color: isDark ? cfg.accentHex : 0x8b6239, roughness: 0.4, metalness: isDark ? 0.5 : 0.08 })
  );
  artFrame.position.set(-0.55, 2.38, -6.38);
  artFrame.castShadow = true;
  root.add(artFrame);

  const matBoard = new THREE.Mesh(
    new THREE.PlaneGeometry(1.80, 1.80),
    new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0xfffbeb, roughness: 0.9 })
  );
  matBoard.position.set(-0.55, 2.38, -6.325);
  root.add(matBoard);

  const emblemMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true });
  const emblemPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.50, 1.50), emblemMat);
  emblemPlane.position.set(-0.55, 2.38, -6.315);
  root.add(emblemPlane);
  new THREE.TextureLoader().load(
    '/lemon-mark.svg',
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.needsUpdate = true;
      emblemMat.color.setHex(0xffffff);
      emblemMat.map = tex;
      emblemMat.needsUpdate = true;
      disposables.push(tex);
    },
    undefined,
    () => {
      new THREE.TextureLoader().load(
        '/pwa-192x192.png',
        (fallbackTex) => {
          fallbackTex.colorSpace = THREE.SRGBColorSpace;
          fallbackTex.magFilter = THREE.LinearFilter;
          fallbackTex.minFilter = THREE.LinearMipmapLinearFilter;
          fallbackTex.needsUpdate = true;
          emblemMat.color.setHex(0xffffff);
          emblemMat.map = fallbackTex;
          emblemMat.needsUpdate = true;
          disposables.push(fallbackTex);
        },
        undefined,
        () => {}
      );
    }
  );

  // Brass picture lamp over Lemon frame
  const lampBar = new THREE.Mesh(
    new RoundedBoxGeometry(0.95, 0.07, 0.09, 2, 0.02),
    new THREE.MeshStandardMaterial({ color: 0xd4a348, roughness: 0.25, metalness: 0.85, emissive: 0xfde68a, emissiveIntensity: 0.35 })
  );
  lampBar.position.set(-0.55, 3.56, -6.22);
  root.add(lampBar);

  // 5. Back Wall Right: Kanban Corkboard
  const corkTex = createCorkboardTexture(disposables);
  const corkFrame = new THREE.Mesh(
    new RoundedBoxGeometry(2.44, 1.50, 0.09, 3, 0.03),
    trimMat
  );
  corkFrame.position.set(2.85, 2.42, -6.38);
  corkFrame.castShadow = true;
  root.add(corkFrame);

  const corkBoard = new THREE.Mesh(
    new THREE.PlaneGeometry(2.24, 1.32),
    new THREE.MeshStandardMaterial({ map: corkTex, roughness: 0.9 })
  );
  corkBoard.position.set(2.85, 2.42, -6.33);
  root.add(corkBoard);

  // 6. Back-Left Corner: Floor-to-ceiling wooden bookshelf packed with colorful books
  const shelfGroup = new THREE.Group();
  shelfGroup.position.set(-5.05, 0, -6.08);
  const shelfMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0x9c6f44, roughness: 0.6 });
  const sideL = new THREE.Mesh(new RoundedBoxGeometry(0.08, 3.1, 0.54, 2, 0.02), shelfMat);
  sideL.position.set(-0.96, 1.55, 0);
  sideL.castShadow = true;
  const sideR = new THREE.Mesh(new RoundedBoxGeometry(0.08, 3.1, 0.54, 2, 0.02), shelfMat);
  sideR.position.set(0.96, 1.55, 0);
  sideR.castShadow = true;
  const shelfBack = new THREE.Mesh(new THREE.BoxGeometry(1.92, 3.06, 0.05), new THREE.MeshStandardMaterial({ color: isDark ? 0x0f172a : 0x7c5432, roughness: 0.85 }));
  shelfBack.position.set(0, 1.55, -0.24);
  shelfGroup.add(sideL, sideR, shelfBack);

  const bookColors = [0xf59e0b, 0x3b82f6, 0xfb7185, 0x10b981, 0x8b5cf6, 0xfef3c7, 0x0ea5e9, 0xec4899];
  const randBook = seedRand(123);
  [0.14, 0.88, 1.62, 2.36, 3.08].forEach((sy, tierIdx) => {
    const plank = new THREE.Mesh(new RoundedBoxGeometry(2.0, 0.07, 0.54, 2, 0.015), shelfMat);
    plank.position.set(0, sy, 0);
    plank.castShadow = true;
    plank.receiveShadow = true;
    shelfGroup.add(plank);
    if (tierIdx < 4) {
      let bx = -0.82;
      while (bx < 0.72) {
        const bw = 0.075 + randBook() * 0.055;
        const bh = 0.36 + randBook() * 0.22;
        const book = new THREE.Mesh(
          new RoundedBoxGeometry(bw, bh, 0.34, 2, 0.01),
          new THREE.MeshStandardMaterial({ color: bookColors[Math.floor(randBook() * bookColors.length)], roughness: 0.55 })
        );
        book.position.set(bx, sy + 0.035 + bh / 2, 0.03);
        if (randBook() > 0.85) {
          book.rotation.z = 0.14;
          bx += 0.04;
        }
        book.castShadow = true;
        shelfGroup.add(book);
        bx += bw + 0.025;
      }
    }
  });
  const topPlant = buildLushPlant(0.45, 0.05, 0.45, 0xe2e8f0, 0x22c55e);
  topPlant.position.y = 3.11;
  shelfGroup.add(topPlant);
  root.add(shelfGroup);

  // 7. Back-Right Corner: Cozy Espresso & Coffee Bar
  const barGroup = new THREE.Group();
  barGroup.position.set(4.7, 0, -5.88);
  const cab = new THREE.Mesh(new RoundedBoxGeometry(2.3, 0.92, 0.82, 3, 0.04), new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0xf5efe6, roughness: 0.6 }));
  cab.position.y = 0.46;
  cab.castShadow = true;
  cab.receiveShadow = true;
  barGroup.add(cab);
  const counterTop = new THREE.Mesh(new RoundedBoxGeometry(2.42, 0.08, 0.92, 3, 0.03), new THREE.MeshStandardMaterial({ color: isDark ? 0x334155 : 0xc89d6c, roughness: 0.4 }));
  counterTop.position.y = 0.96;
  counterTop.castShadow = true;
  barGroup.add(counterTop);
  // Espresso machine
  const machineBody = new THREE.Mesh(
    new RoundedBoxGeometry(0.54, 0.48, 0.42, 3, 0.04),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.25, metalness: 0.78 })
  );
  machineBody.position.set(-0.55, 1.24, -0.05);
  machineBody.castShadow = true;
  barGroup.add(machineBody);
  const machineLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.03, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x10b981, emissiveIntensity: 1.6 })
  );
  machineLed.position.set(-0.4, 1.36, 0.17);
  barGroup.add(machineLed);
  // Stacked ceramic mugs
  barGroup.add(buildCoffeeMug(0.12, 1.0, 0.05, 0xfef3c7));
  barGroup.add(buildCoffeeMug(0.32, 1.0, -0.06, 0xfb7185));
  barGroup.add(buildCoffeeMug(0.52, 1.0, 0.08, 0xbae6fd));
  root.add(barGroup);
  // Tall leafy plant beside coffee bar
  root.add(buildLushPlant(5.95, -5.05, 1.08, 0xffffff, 0x2f9e66));

  // 8. Front-Left Cozy Lounge Zone (Woven rug + Plush L-Sofa + Coffee Table + Floor Lamp)
  const lounge = new THREE.Group();
  lounge.position.set(-4.35, 0, 4.15);

  const rugTex = createRugTexture(cfg.accentHex, isDark, disposables);
  const rug = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 3.1),
    new THREE.MeshStandardMaterial({ map: rugTex, roughness: 0.96 })
  );
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0.1, 0.015, 0.05);
  rug.receiveShadow = true;
  lounge.add(rug);

  const sofaMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x334155 : sceneTemplate === 'garden' ? 0x3b8c6e : sceneTemplate === 'gallery' ? 0xd4d4d8 : 0x5c7c99,
    roughness: 0.85,
  });
  // Main sofa along left side facing +X
  const sofaBase = new THREE.Mesh(new RoundedBoxGeometry(0.98, 0.42, 2.25, 3, 0.1), sofaMat);
  sofaBase.position.set(-0.98, 0.24, -0.1);
  sofaBase.castShadow = true;
  sofaBase.receiveShadow = true;
  const sofaBack = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.84, 2.25, 3, 0.1), sofaMat);
  sofaBack.position.set(-1.38, 0.56, -0.1);
  sofaBack.castShadow = true;
  const sofaArm1 = new THREE.Mesh(new RoundedBoxGeometry(0.98, 0.62, 0.22, 3, 0.08), sofaMat);
  sofaArm1.position.set(-0.98, 0.42, -1.16);
  const sofaArm2 = new THREE.Mesh(new RoundedBoxGeometry(0.98, 0.62, 0.22, 3, 0.08), sofaMat);
  sofaArm2.position.set(-0.98, 0.42, 0.96);
  lounge.add(sofaBase, sofaBack, sofaArm1, sofaArm2);

  // Throw pillows
  const pillowColors = [0xfbbf24, 0xfb7185, 0x38bdf8];
  [-0.7, 0.05, 0.58].forEach((pz, i) => {
    const pillow = new THREE.Mesh(
      new RoundedBoxGeometry(0.2, 0.34, 0.36, 3, 0.08),
      new THREE.MeshStandardMaterial({ color: pillowColors[i], roughness: 0.8 })
    );
    pillow.position.set(-1.12, 0.62, pz);
    pillow.rotation.z = 0.22;
    pillow.rotation.y = (i - 1) * 0.25;
    pillow.castShadow = true;
    lounge.add(pillow);
  });

  // Low rounded wooden coffee table
  const cTop = new THREE.Mesh(
    new RoundedBoxGeometry(0.76, 0.07, 1.24, 3, 0.03),
    new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0xc89d6c, roughness: 0.45 })
  );
  cTop.position.set(0.18, 0.38, -0.05);
  cTop.castShadow = true;
  cTop.receiveShadow = true;
  lounge.add(cTop);
  for (const [lx, lz] of [[-0.08, -0.45], [0.44, -0.45], [-0.08, 0.35], [0.44, 0.35]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.025, 0.36, 8), trimMat);
    leg.position.set(lx, 0.18, lz);
    lounge.add(leg);
  }
  lounge.add(buildCoffeeMug(0.16, 0.415, -0.25, 0xfef3c7));

  // Warm globe floor lamp
  const lPole = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 1.95, 10), new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6, roughness: 0.3 }));
  lPole.position.set(-1.18, 0.98, 1.38);
  const lBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.06, 16), new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.4 }));
  lBase.position.set(-1.18, 0.03, 1.38);
  const lGlobe = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 20, 20),
    new THREE.MeshStandardMaterial({ color: 0xfff7ed, emissive: 0xfde68a, emissiveIntensity: 1.15, roughness: 0.15 })
  );
  lGlobe.position.set(-1.18, 2.02, 1.38);
  lounge.add(lPole, lBase, lGlobe);
  root.add(lounge);

  // 9. Central Roundtable Collaboration Hub
  const tableGroup = new THREE.Group();
  const tableTop = new THREE.Mesh(
    new THREE.CylinderGeometry(1.52, 1.5, 0.12, 48),
    new THREE.MeshStandardMaterial({ color: cfg.tableTop, roughness: 0.38 })
  );
  tableTop.position.y = 0.74;
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  tableGroup.add(tableTop);

  const tableEdge = new THREE.Mesh(
    new THREE.TorusGeometry(1.51, 0.055, 12, 56),
    new THREE.MeshStandardMaterial({ color: cfg.tableTop, roughness: 0.32 })
  );
  tableEdge.rotation.x = Math.PI / 2;
  tableEdge.position.y = 0.74;
  tableGroup.add(tableEdge);

  const tableStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.48, 0.68, 20),
    new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0x475569, roughness: 0.4, metalness: 0.45 })
  );
  tableStem.position.y = 0.36;
  tableStem.castShadow = true;
  tableGroup.add(tableStem);

  const tableFoot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.76, 0.82, 0.06, 32),
    new THREE.MeshStandardMaterial({ color: isDark ? 0x334155 : 0x64748b, roughness: 0.35, metalness: 0.55 })
  );
  tableFoot.position.y = 0.03;
  tableFoot.receiveShadow = true;
  tableGroup.add(tableFoot);

  const holoRingMat = new THREE.MeshStandardMaterial({
    color: cfg.accentHex,
    emissive: cfg.accentHex,
    emissiveIntensity: 0.9,
    transparent: true,
    opacity: 0.88,
    roughness: 0.2,
  });
  const holoRing = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.038, 12, 48), holoRingMat);
  holoRing.rotation.x = Math.PI / 2;
  holoRing.position.y = 0.82;
  tableGroup.add(holoRing);

  // Lived-in props on the central table
  tableGroup.add(buildMiniLaptop(-0.85, 0.81, -0.58, 0.85, cfg.accentHex));
  tableGroup.add(buildMiniLaptop(0.92, 0.81, -0.35, -1.25, 0x38bdf8));
  tableGroup.add(buildMiniLaptop(0.08, 0.81, 0.98, Math.PI, 0x34d399));
  tableGroup.add(buildCoffeeMug(-0.62, 0.80, 0.72, 0xfef3c7));
  tableGroup.add(buildCoffeeMug(0.68, 0.80, 0.62, 0xffffff));

  root.add(tableGroup);

  // 10. Overhead pendant dome lamps (subtle vertical studio depth)
  for (const px of [-0.95, 0.95]) {
    const cord = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 0.75, 6),
      new THREE.MeshStandardMaterial({ color: 0x334155 })
    );
    cord.position.set(px, 4.45, 0);
    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 0.26, 20, 1, true),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x1e293b : 0xf59e0b,
        roughness: 0.4,
        side: THREE.DoubleSide,
      })
    );
    shade.position.set(px, 3.98, 0);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 12, 12),
      new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfde68a, emissiveIntensity: 1.5 })
    );
    bulb.position.set(px, 3.88, 0);
    root.add(cord, shade, bulb);
  }

  // 11. Scene-Specific Hero Decor
  if (sceneTemplate === 'warm') {
    // Symmetric oak acoustic slats flanking the Lemon frame
    const slatMat = new THREE.MeshStandardMaterial({ color: 0xc29564, roughness: 0.65 });
    for (const baseX of [-2.42, 0.80]) {
      for (let i = 0; i < 4; i += 1) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.2, 0.08), slatMat);
        slat.position.set(baseX + i * 0.14, 1.9, -6.39);
        root.add(slat);
      }
    }
    root.add(buildLushPlant(-5.9, -3.55, 0.88, 0xf1f5f9, 0x2f9e66));
    root.add(buildLushPlant(5.95, 5.45, 0.82, 0xfde68a, 0x3eb475));
  } else if (sceneTemplate === 'cyber') {
    // Dual glowing GPU server racks placed cleanly in wall bays (zero overlap with Lemon frame or corkboard)
    for (const rx of [-2.82, 1.08]) {
      const rack = new THREE.Mesh(
        new RoundedBoxGeometry(0.82, 2.55, 0.62, 2, 0.04),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.75 })
      );
      rack.position.set(rx, 1.275, -6.04);
      rack.castShadow = true;
      root.add(rack);
      for (let row = 0; row < 5; row += 1) {
        const col = row % 2 === 0 ? 0x38bdf8 : 0x10b981;
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(0.62, 0.07, 0.05),
          new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.8 })
        );
        bar.position.set(rx, 0.50 + row * 0.45, -5.71);
        root.add(bar);
      }
    }
    const neonBar = new THREE.Mesh(
      new THREE.BoxGeometry(12.2, 0.07, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.8 })
    );
    neonBar.position.set(0, 3.85, -6.38);
    root.add(neonBar);
  } else if (sceneTemplate === 'garden') {
    // Overhead cedar pergola beams + colorful cafe umbrella
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x9c6644, roughness: 0.7 });
    for (let i = 0; i < 4; i += 1) {
      const beam = new THREE.Mesh(new RoundedBoxGeometry(13.0, 0.14, 0.22, 2, 0.03), beamMat);
      beam.position.set(0, 4.18, -5.4 + i * 2.2);
      root.add(beam);
    }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.75, 10), new THREE.MeshStandardMaterial({ color: 0x78350f }));
    pole.position.set(5.45, 1.38, 4.9);
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.55, 0.52, 8), new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.65 }));
    canopy.position.set(5.45, 2.82, 4.9);
    canopy.castShadow = true;
    root.add(pole, canopy);
    root.add(buildLushPlant(-5.9, -3.5, 1.0, 0xfef3c7, 0x22c55e));
    root.add(buildLushPlant(5.8, -3.5, 0.9, 0xdcfce7, 0x16a34a));
  } else if (sceneTemplate === 'gallery') {
    // Minimalist abstract canvases + sculptural plinth
    const artColors = [0x6366f1, 0xf43f5e];
    [-2.55, 4.85].forEach((ax, i) => {
      const fr = new THREE.Mesh(new RoundedBoxGeometry(1.28, 1.65, 0.08, 2, 0.02), new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.4 }));
      fr.position.set(ax, 2.35, -6.38);
      const canvas = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 1.45), new THREE.MeshStandardMaterial({ color: artColors[i], roughness: 0.65 }));
      canvas.position.set(ax, 2.35, -6.33);
      root.add(fr, canvas);
    });
    const ped = new THREE.Mesh(new RoundedBoxGeometry(0.75, 1.1, 0.75, 2, 0.03), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }));
    ped.position.set(5.75, 0.55, 5.25);
    ped.castShadow = true;
    const sculp = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.28, 0),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.2, metalness: 0.75 })
    );
    sculp.position.set(5.75, 1.38, 5.25);
    sculp.castShadow = true;
    root.add(ped, sculp);
  } else {
    // Pixel retro arcade cabinets cleanly spaced from Lemon frame and corkboard
    for (const [ax, col, scrCol] of [[-2.82, 0x7c3aed, 0x22d3ee], [1.08, 0xbe185d, 0xfde047]] as const) {
      const cab = new THREE.Mesh(new RoundedBoxGeometry(0.84, 2.02, 0.70, 2, 0.04), new THREE.MeshStandardMaterial({ color: col, roughness: 0.4 }));
      cab.position.set(ax, 1.01, -6.02);
      cab.castShadow = true;
      const scr = new THREE.Mesh(
        new THREE.PlaneGeometry(0.62, 0.48),
        new THREE.MeshStandardMaterial({ color: scrCol, emissive: scrCol, emissiveIntensity: 1.0 })
      );
      scr.position.set(ax, 1.44, -5.66);
      root.add(cab, scr);
    }
    const pBar = new THREE.Mesh(
      new THREE.BoxGeometry(12.2, 0.09, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xf472b6, emissive: 0xec4899, emissiveIntensity: 1.7 })
    );
    pBar.position.set(0, 3.85, -6.38);
    root.add(pBar);
  }

  return { root, holoRing, holoRingMat };
}

export function buildAgentWorkstation(
  agent: AgentConfig,
  colorHex: number,
  cfg: SceneTemplateMeta,
  slotPos: StudioSlotPosition,
  seatPos: StudioSlotPosition | undefined,
  disposables: Disposable[],
  clickableObjects: THREE.Object3D[]
): THREE.Group {
  const wrapper = new THREE.Group();
  const isDark = cfg.id === 'cyber' || cfg.id === 'pixel';
  const metalMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x475569 : 0x334155, roughness: 0.35, metalness: 0.65 });

  // Roundtable low plump pouf cushion (height 0.14 so pixel fruits stand cleanly atop y=0.14)
  if (seatPos) {
    const pouf = new THREE.Group();
    pouf.position.set(seatPos.x, 0, seatPos.z);
    const rimBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.41, 0.39, 0.05, 24),
      new THREE.MeshStandardMaterial({ color: isDark ? 0x334155 : 0x8b6239, roughness: 0.55 })
    );
    rimBase.position.y = 0.025;
    rimBase.castShadow = true;
    rimBase.receiveShadow = true;
    const cushion = new THREE.Mesh(
      new THREE.CylinderGeometry(0.39, 0.42, 0.10, 24),
      new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.62 })
    );
    cushion.position.y = 0.09;
    cushion.castShadow = true;
    cushion.receiveShadow = true;
    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(0.38, 0.025, 10, 28),
      new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.55 })
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = 0.125;
    pouf.add(rimBase, cushion, trim);
    wrapper.add(pouf);
  }

  // Ergonomic Workstation facing central roundtable
  const deskGroup = new THREE.Group();
  deskGroup.position.set(slotPos.x, 0, slotPos.z);
  deskGroup.lookAt(0, 0, 0);

  // Subtle rounded floor mat
  const mat = new THREE.Mesh(
    new RoundedBoxGeometry(2.02, 0.02, 1.56, 2, 0.08),
    new THREE.MeshStandardMaterial({ color: colorHex, transparent: true, opacity: isDark ? 0.2 : 0.13, roughness: 0.95 })
  );
  mat.position.set(0, 0.01, 0.05);
  mat.receiveShadow = true;
  deskGroup.add(mat);

  // Beveled desktop
  const top = new THREE.Mesh(
    new RoundedBoxGeometry(1.62, 0.08, 0.78, 3, 0.028),
    new THREE.MeshStandardMaterial({ color: cfg.deskTop, roughness: 0.42 })
  );
  top.position.set(0, 0.74, -0.24);
  top.castShadow = true;
  top.receiveShadow = true;
  top.userData = { agentId: agent.id };
  deskGroup.add(top);
  clickableObjects.push(top);

  // Left legs + Right drawer pedestal
  for (const lz of [-0.52, 0.04]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.026, 0.72, 10), metalMat);
    leg.position.set(-0.68, 0.36, lz);
    leg.castShadow = true;
    deskGroup.add(leg);
  }
  const pedestal = new THREE.Mesh(
    new RoundedBoxGeometry(0.38, 0.68, 0.66, 2, 0.025),
    new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0xf1f5f9, roughness: 0.5 })
  );
  pedestal.position.set(0.54, 0.35, -0.24);
  pedestal.castShadow = true;
  deskGroup.add(pedestal);

  // Dual glowing curved/angled monitors
  const mainTex = createMonitorScreenTexture(agent.name, agent.role, colorHex, disposables);
  const monStand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.06), metalMat);
  monStand.position.set(-0.1, 0.89, -0.45);
  deskGroup.add(monStand);
  const mainBezel = new THREE.Mesh(
    new RoundedBoxGeometry(0.76, 0.45, 0.045, 2, 0.015),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 })
  );
  mainBezel.position.set(-0.1, 1.09, -0.43);
  mainBezel.castShadow = true;
  mainBezel.userData = { agentId: agent.id };
  deskGroup.add(mainBezel);
  clickableObjects.push(mainBezel);

  const mainScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.70, 0.39),
    new THREE.MeshStandardMaterial({ map: mainTex, emissive: colorHex, emissiveIntensity: 0.25, roughness: 0.25 })
  );
  mainScreen.position.set(-0.1, 1.09, -0.405);
  mainScreen.userData = { agentId: agent.id };
  deskGroup.add(mainScreen);

  // Secondary vertical side monitor (grounded with stand arm to desk top y=0.78)
  const sideMonStand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.05), metalMat);
  sideMonStand.position.set(0.42, 0.86, -0.39);
  sideMonStand.rotation.y = -0.38;
  deskGroup.add(sideMonStand);
  const sideMonBase = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.12), metalMat);
  sideMonBase.position.set(0.42, 0.785, -0.39);
  sideMonBase.rotation.y = -0.38;
  deskGroup.add(sideMonBase);
  const sideMon = new THREE.Mesh(
    new RoundedBoxGeometry(0.28, 0.42, 0.04, 2, 0.012),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, emissive: colorHex, emissiveIntensity: 0.2 })
  );
  sideMon.position.set(0.42, 1.08, -0.38);
  sideMon.rotation.y = -0.38;
  deskGroup.add(sideMon);

  // Keyboard, mouse & coffee mug
  const kb = new THREE.Mesh(
    new RoundedBoxGeometry(0.46, 0.025, 0.16, 2, 0.008),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45 })
  );
  kb.position.set(-0.1, 0.79, -0.08);
  const mouse = new THREE.Mesh(
    new RoundedBoxGeometry(0.075, 0.028, 0.11, 2, 0.012),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35 })
  );
  mouse.position.set(0.24, 0.79, -0.08);
  deskGroup.add(kb, mouse);
  deskGroup.add(buildCoffeeMug(-0.56, 0.78, -0.14, 0xfef3c7));

  // Ergonomic office chair (seated neatly at z = +0.58, backrest low enough to show chibi head)
  const chair = new THREE.Group();
  chair.position.set(0, 0, 0.56);
  const chairBase = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.05, 5), metalMat);
  chairBase.position.y = 0.05;
  const chairStem = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.32, 8), metalMat);
  chairStem.position.y = 0.22;
  const chairSeat = new THREE.Mesh(
    new RoundedBoxGeometry(0.48, 0.09, 0.46, 3, 0.035),
    new THREE.MeshStandardMaterial({ color: isDark ? 0x334155 : 0x475569, roughness: 0.75 })
  );
  chairSeat.position.y = 0.38;
  chairSeat.castShadow = true;
  const chairBack = new THREE.Mesh(
    new RoundedBoxGeometry(0.44, 0.44, 0.08, 3, 0.03),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.65 })
  );
  chairBack.position.set(0, 0.62, 0.21);
  chairBack.castShadow = true;
  chair.add(chairBase, chairStem, chairSeat, chairBack);
  deskGroup.add(chair);

  wrapper.add(deskGroup);
  return wrapper;
}

export interface ChibiCharacterRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  coffeeProp: THREE.Group;
  thoughtBubbles: THREE.Group;
  sparkStar: THREE.Mesh;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  faceCanvas: HTMLCanvasElement;
  faceTex: THREE.CanvasTexture;
  currentExpr: AgentExpression;
  isDarkVisor: boolean;
  isDarkSkin: boolean;
  isRedFlesh: boolean;
  fruitSpecies: FruitSpecies;
  baseOffset: number;
  energy: number;
  archetype: AgentModelArchetype;
}

interface VoxelFruitSpec {
  rows: string[];
  palette: Record<string, number>;
  faceOffsetY: number;
  faceOffsetZ: number;
  faceScale: number;
  armX: number;
  isDarkSkin?: boolean;
  isRedFlesh?: boolean;
  pitChar?: string;
}

const VOXEL_FRUIT_SPECS: Record<FruitSpecies, VoxelFruitSpec> = {
  lemon: {
    rows: [
      '.......TT.GG..',
      '......TTGGGGg.',
      '....OOOGGGGg..',
      '..OOHHYYYYOO..',
      '.OHHHYYYYYYYO.',
      'OOHYYYYYYYYYOO',
      'OYYYYYYYYYYYYO',
      'OYYYYYYYYYYYOO',
      '.OYYYYYYYYYYO.',
      '..OYYAAAAYYO..',
      '...OOAAAAOO...',
      '.....OOOO.....',
    ],
    palette: {
      O: 0xc28a04,
      Y: 0xfde047,
      H: 0xfef9c3,
      A: 0xf59e0b,
      T: 0x78350f,
      G: 0x22c55e,
      g: 0x15803d,
    },
    faceOffsetY: -0.02,
    faceOffsetZ: 0.255,
    faceScale: 1.0,
    armX: 0.49,
  },
  peach: {
    rows: [
      '......TT.GG...',
      '......TTGGGGg.',
      '..OOOO..OOOO..',
      '.OHHYYOOYYYYO.',
      'OHHYYYYYYYYYYO',
      'OYYYYYYYYYYYYO',
      'OYYYYYYYYYYYYO',
      'OYYYYPPPPYYYYO',
      '.OYPPPPPPPPYO.',
      '..OPPPPPPPPO..',
      '...OPPPPPPO...',
      '....OOOOOO....',
    ],
    palette: {
      O: 0xbe123c,
      H: 0xfff1f2,
      Y: 0xfdba9b,
      P: 0xfb7185,
      T: 0x78350f,
      G: 0x4ade80,
      g: 0x16a34a,
    },
    faceOffsetY: -0.03,
    faceOffsetZ: 0.255,
    faceScale: 1.0,
    armX: 0.48,
  },
  blueberry: {
    rows: [
      '...CC.CC.CC...',
      '....CCCCCC....',
      '...OOCOOCCO...',
      '..OHHYYYYYYO..',
      '.OHHYYYYYYYYO.',
      '.OYYYYYYYYYYO.',
      '.OYYYYYYYYYYO.',
      '.OYYYYYYYYYYO.',
      '.OYYAAAAAAYYO.',
      '..OAAAAAAAAO..',
      '...OOOOOOOO...',
    ],
    palette: {
      C: 0x1e1b4b,
      O: 0x1e3a8a,
      H: 0x93c5fd,
      Y: 0x3b82f6,
      A: 0x2563eb,
    },
    faceOffsetY: -0.06,
    faceOffsetZ: 0.255,
    faceScale: 0.96,
    armX: 0.45,
    isDarkSkin: true,
  },
  avocado: {
    rows: [
      '......TT......',
      '.....OTTO.....',
      '....OYYYYO....',
      '...OHYYYYYO...',
      '...OYYYYYYO...',
      '..OYYYYYYYYO..',
      '..OYYYYYYYYO..',
      '.OYYYPPPPYYYO.',
      '.OYYPPhPPPYYO.',
      '.OYYPPPPPPYYO.',
      '.OYYYPPPPYYYO.',
      '..OYYAAAAYYO..',
      '...OOOOOOOO...',
    ],
    palette: {
      T: 0x78350f,
      O: 0x166534,
      H: 0xf7fee7,
      Y: 0xd9f99d,
      A: 0xbef264,
      P: 0x78350f,
      h: 0xb45309,
    },
    faceOffsetY: 0.14,
    faceOffsetZ: 0.255,
    faceScale: 0.88,
    armX: 0.46,
    pitChar: 'P',
  },
  strawberry: {
    rows: [
      '..GGGGTTGGGG..',
      '.GGGgGGGGgGGG.',
      '.OOGGGGGGGOO..',
      'OOHYYYSYYYYYOO',
      'OYSYYYYYSYYYYO',
      'OYYYYYSYYYYSYO',
      '.OYSYYYYYSYYO.',
      '.OYYYYYSYYYYO.',
      '..OYSYYYYYSO..',
      '...OYYAAYYO...',
      '....OOAAOO....',
      '......OO......',
    ],
    palette: {
      T: 0x78350f,
      G: 0x22c55e,
      g: 0x15803d,
      O: 0x9f1239,
      H: 0xfecdd3,
      Y: 0xf43f5e,
      A: 0xe11d48,
      S: 0xfde047,
    },
    faceOffsetY: 0.01,
    faceOffsetZ: 0.255,
    faceScale: 0.96,
    armX: 0.46,
    isRedFlesh: true,
  },
  orange: {
    rows: [
      '......TT.GG...',
      '.....TTGGGGg..',
      '...OOOOOOOO...',
      '..OHHYYYYYYO..',
      '.OHHYYYYYYYYO.',
      'OYYYYYYYYYYYYO',
      'OYYYYYYYYYYYYO',
      'OYYYYYYYYYYYYO',
      '.OYYAAAAAAYYO.',
      '..OAAAAAAAAO..',
      '...OOOOOOOO...',
    ],
    palette: {
      T: 0x78350f,
      G: 0x22c55e,
      g: 0x15803d,
      O: 0xc2410c,
      H: 0xffedd5,
      Y: 0xfb923c,
      A: 0xea580c,
    },
    faceOffsetY: -0.05,
    faceOffsetZ: 0.255,
    faceScale: 1.0,
    armX: 0.48,
  },
  watermelon: {
    rows: [
      '......TT......',
      '....OOGGOO....',
      '..OGGLLLLGGO..',
      '.OGGLRRRRLLGO.',
      'OGGLRRRRRRRLGO',
      'OGLRRRSRRRRRLO',
      'OGLRRRRRRRRRLO',
      'OGLRRRSRRRRRLO',
      '.OGLRRRRRRLGO.',
      '..OGGLRRRLGO..',
      '...OOGGGGOO...',
      '.....OOOO.....',
    ],
    palette: {
      T: 0x78350f,
      O: 0x14532d,
      G: 0x16a34a,
      L: 0xbef264,
      R: 0xf43f5e,
      S: 0x1e293b,
    },
    faceOffsetY: -0.03,
    faceOffsetZ: 0.255,
    faceScale: 0.96,
    armX: 0.49,
    isRedFlesh: true,
  },
  mango: {
    rows: [
      '.......TT.GG..',
      '......TTGGGGg.',
      '....OOOOOGGg..',
      '..OOHHYYYYOO..',
      '.OHHYYYYYYPPO.',
      '.OHYYYYYYYYPO.',
      'OYYYYYYYYYYPPO',
      'OYYYYYYYYYPPO.',
      '.OYYYYYYAAAAO.',
      '..OYYAAAAAAO..',
      '...OOAAAAOO...',
      '.....OOOO.....',
    ],
    palette: {
      T: 0x78350f,
      G: 0x22c55e,
      g: 0x15803d,
      O: 0xb45309,
      H: 0xfef9c3,
      Y: 0xfbbf24,
      P: 0xfb7185,
      A: 0xea580c,
    },
    faceOffsetY: -0.02,
    faceOffsetZ: 0.255,
    faceScale: 0.98,
    armX: 0.48,
  },
};

export function drawPixelFruitFaceCanvas(
  canvas: HTMLCanvasElement,
  expression: AgentExpression,
  isDarkVisor: boolean,
  isDarkSkin = false,
  isRedFlesh = false
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  // Fully transparent background so the 3D pixel fruit skin shines straight through!
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = false;

  const px = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  };

  if (isDarkVisor) {
    // Sleek cyber neon sunglasses / LED visor over pixel fruit
    px(4, 10, 56, 16, '#0f172a');
    px(6, 12, 52, 12, '#1e293b');
    const glow = expression === 'excited' ? '#34d399' : '#38bdf8';
    if (expression === 'slacking') {
      px(12, 18, 12, 3, glow);
      px(40, 18, 12, 3, glow);
    } else if (expression === 'happy') {
      px(12, 15, 4, 4, glow);
      px(16, 13, 6, 4, glow);
      px(22, 15, 4, 4, glow);
      px(38, 15, 4, 4, glow);
      px(42, 13, 6, 4, glow);
      px(48, 15, 4, 4, glow);
    } else {
      px(12, 14, 10, 8, glow);
      px(42, 14, 10, 8, glow);
      px(14, 14, 3, 3, '#e0f2fe');
      px(44, 14, 3, 3, '#e0f2fe');
    }
    px(26, 30, 12, 4, isDarkSkin ? '#e0f2fe' : '#f8fafc');
    return;
  }

  const eyeDark = '#0f172a';
  const strokeMain = isDarkSkin ? '#ffffff' : isRedFlesh ? '#4c0519' : '#1e293b';
  const blush = isDarkSkin
    ? 'rgba(244, 114, 182, 0.85)'
    : isRedFlesh
      ? 'rgba(255, 228, 230, 0.78)'
      : 'rgba(244, 63, 94, 0.55)';
  const mouthAccent = isDarkSkin ? '#fde047' : isRedFlesh ? '#4c0519' : '#e11d48';

  // Cute pixel blush cheeks
  px(6, 22, 9, 5, blush);
  px(49, 22, 9, 5, blush);

  // Pixel eyes
  if (expression === 'slacking') {
    px(12, 16, 12, 4, strokeMain);
    px(40, 16, 12, 4, strokeMain);
    // Sleepy little round 'o' sigh mouth
    px(29, 27, 6, 6, mouthAccent);
  } else if (expression === 'happy') {
    px(12, 16, 4, 4, strokeMain);
    px(16, 12, 6, 4, strokeMain);
    px(22, 16, 4, 4, strokeMain);
    px(38, 16, 4, 4, strokeMain);
    px(42, 12, 6, 4, strokeMain);
    px(48, 16, 4, 4, strokeMain);
    px(26, 26, 12, 4, strokeMain);
    px(24, 24, 4, 4, strokeMain);
    px(36, 24, 4, 4, strokeMain);
  } else if (expression === 'excited') {
    px(12, 10, 12, 12, '#ffffff');
    px(14, 12, 8, 8, eyeDark);
    px(18, 12, 4, 4, '#ffffff');
    px(40, 10, 12, 12, '#ffffff');
    px(42, 12, 8, 8, eyeDark);
    px(46, 12, 4, 4, '#ffffff');
    px(25, 26, 14, 8, mouthAccent);
    px(27, 26, 10, 3, '#ffffff');
  } else if (expression === 'focused') {
    px(10, 7, 14, 3, strokeMain);
    px(40, 7, 14, 3, strokeMain);
    px(13, 11, 10, 10, '#ffffff');
    px(15, 13, 6, 6, eyeDark);
    px(18, 13, 3, 3, '#ffffff');
    px(41, 11, 10, 10, '#ffffff');
    px(43, 13, 6, 6, eyeDark);
    px(46, 13, 3, 3, '#ffffff');
    px(26, 27, 12, 3, strokeMain);
  } else if (expression === 'thinking') {
    px(11, 8, 12, 3, strokeMain);
    px(41, 5, 12, 3, strokeMain);
    px(13, 11, 10, 10, '#ffffff');
    px(17, 12, 5, 5, eyeDark);
    px(41, 11, 10, 10, '#ffffff');
    px(45, 12, 5, 5, eyeDark);
    px(26, 27, 8, 3, strokeMain);
    px(32, 25, 6, 3, strokeMain);
  } else {
    // Calm crisp pixel eyes with bright white catchlight
    px(12, 11, 11, 11, '#ffffff');
    px(14, 13, 7, 7, eyeDark);
    px(18, 13, 3, 3, '#ffffff');
    px(41, 11, 11, 11, '#ffffff');
    px(43, 13, 7, 7, eyeDark);
    px(47, 13, 3, 3, '#ffffff');
    px(27, 27, 10, 3, strokeMain);
    px(24, 25, 3, 3, strokeMain);
    px(37, 25, 3, 3, strokeMain);
  }
}

function buildVoxelFruitGroup(
  agentId: string,
  species: FruitSpecies
): { mesh: THREE.InstancedMesh; spec: VoxelFruitSpec; voxelSize: number; frontZ: number } {
  const spec = VOXEL_FRUIT_SPECS[species];
  const rows = spec.rows;
  const H = rows.length;
  const W = rows[0].length;
  const voxelSize = 0.068;
  const pitch = 0.066;

  const isFilled = (r: number, c: number) =>
    r >= 0 && r < H && c >= 0 && c < W && rows[r][c] !== '.' && rows[r][c] !== ' ';

  // Compute distance from empty border to give plump MagicaVoxel relief!
  const voxels: Array<{ x: number; y: number; z: number; hex: number }> = [];
  let maxFrontZ = 0;

  for (let r = 0; r < H; r += 1) {
    for (let c = 0; c < W; c += 1) {
      const ch = rows[r][c];
      if (ch === '.' || ch === ' ') continue;
      const hex = spec.palette[ch] ?? 0xfde047;

      // Neighbor fill depth check (0=rim, 1=inner ring, 2=core)
      const rim =
        !isFilled(r - 1, c) || !isFilled(r + 1, c) || !isFilled(r, c - 1) || !isFilled(r, c + 1);
      const nearRim =
        rim ||
        !isFilled(r - 2, c) ||
        !isFilled(r + 2, c) ||
        !isFilled(r, c - 2) ||
        !isFilled(r, c + 2);

      const isThinTop = ch === 'T' || ch === 'G' || ch === 'g' || ch === 'C';
      const isPit = spec.pitChar && (ch === spec.pitChar || ch === 'h');

      const zBack = isThinTop ? -1 : rim ? -1 : nearRim ? -2 : -3;
      const zFront = isThinTop ? 1 : isPit ? 5 : rim ? 1 : nearRim ? 2 : 3;

      const x = (c - (W - 1) / 2) * pitch;
      const y = ((H - 1) / 2 - r) * pitch;
      for (let zi = zBack; zi <= zFront; zi += 1) {
        const z = zi * pitch;
        voxels.push({ x, y, z, hex });
        if (z + voxelSize / 2 > maxFrontZ && !isPit) {
          maxFrontZ = z + voxelSize / 2;
        }
      }
    }
  }

  const geo = new THREE.BoxGeometry(voxelSize, voxelSize, voxelSize);
  // Base material MUST stay pure white (0xffffff) so per-instance color renders vividly!
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.36,
    metalness: 0.04,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, voxels.length);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = { agentId };

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  voxels.forEach((v, i) => {
    dummy.position.set(v.x, v.y, v.z);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    col.setHex(v.hex);
    mesh.setColorAt(i, col);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  return { mesh, spec, voxelSize, frontZ: maxFrontZ };
}

export function buildChibiAgentRig(
  agent: AgentConfig,
  archetype: AgentModelArchetype,
  fruitSpecies: FruitSpecies,
  colorHex: number,
  idx: number,
  energy: number,
  initialExpr: AgentExpression,
  disposables: Disposable[]
): ChibiCharacterRig {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  // YXZ euler order so pure yaw rotation never flips upside-down when Z-tilting!
  bodyGroup.rotation.order = 'YXZ';
  const headGroup = new THREE.Group();
  group.add(bodyGroup);
  bodyGroup.add(headGroup);

  const isDarkVisor = archetype === 'cyber_bot';
  const spec = VOXEL_FRUIT_SPECS[fruitSpecies];
  const isDarkSkin = Boolean(spec.isDarkSkin);
  const isRedFlesh = Boolean(spec.isRedFlesh);
  const limbMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
  const accentMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35 });

  // Stubby cute pixel legs + white sneakers
  const buildLeg = (lx: number): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(lx, 0.34, 0);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.14), limbMat);
    thigh.position.y = -0.11;
    thigh.castShadow = true;
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.10, 0.24), shoeMat);
    shoe.position.set(0, -0.26, 0.04);
    shoe.castShadow = true;
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 0.24), accentMat);
    sole.position.set(0, -0.325, 0.04);
    leg.add(thigh, shoe, sole);
    return leg;
  };
  const leftLeg = buildLeg(-0.14);
  const rightLeg = buildLeg(0.14);
  bodyGroup.add(leftLeg, rightLeg);

  // Build the plump 3D layered voxel pixel fruit body/head (NO cube heads!)
  // Anchor bottom row edge cleanly onto leg thigh tops (y=0.34) with 0.02 overlap at y=0.32
  const { mesh: fruitMesh, voxelSize, frontZ } = buildVoxelFruitGroup(agent.id, fruitSpecies);
  const fruitPitch = 0.066;
  const anchoredHeadY = 0.32 + ((spec.rows.length - 1) / 2) * fruitPitch + voxelSize / 2;
  headGroup.position.set(0, anchoredHeadY, 0);
  headGroup.add(fruitMesh);

  // Transparent crisp nearest-neighbor pixel expression canvas flush on the fruit front!
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = 64;
  faceCanvas.height = 40;
  drawPixelFruitFaceCanvas(faceCanvas, initialExpr, isDarkVisor, isDarkSkin, isRedFlesh);
  const faceTex = new THREE.CanvasTexture(faceCanvas);
  faceTex.colorSpace = THREE.SRGBColorSpace;
  faceTex.magFilter = THREE.NearestFilter;
  faceTex.minFilter = THREE.NearestFilter;
  disposables.push(faceTex);

  const facePlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.54 * spec.faceScale, 0.34 * spec.faceScale),
    new THREE.MeshBasicMaterial({ map: faceTex, transparent: true, depthWrite: false })
  );
  facePlane.position.set(0, spec.faceOffsetY, frontZ + 0.012);
  facePlane.userData = { agentId: agent.id };
  headGroup.add(facePlane);

  // Cute tiny pixel arms emerging from fruit sides
  const handMat = new THREE.MeshStandardMaterial({ color: 0xffe4c4, roughness: 0.45 });
  const buildArm = (ax: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(ax, 0.68, 0.04);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.24, 0.11), limbMat);
    arm.position.y = -0.10;
    arm.castShadow = true;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.10, 0.12), handMat);
    hand.position.y = -0.24;
    pivot.add(arm, hand);
    return pivot;
  };
  const leftArm = buildArm(-spec.armX);
  const rightArm = buildArm(spec.armX);
  bodyGroup.add(leftArm, rightArm);

  // Mini 3D coffee mug in right hand (shown when slacking)
  const coffeeProp = buildCoffeeMug(0, -0.26, 0.10, 0xffffff);
  coffeeProp.scale.setScalar(1.25);
  coffeeProp.visible = false;
  rightArm.add(coffeeProp);

  // Optional Costume Gear Layered ON TOP of the 3D Pixel Fruit
  if (archetype === 'cyber_bot') {
    const ant = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.05), new THREE.MeshStandardMaterial({ color: 0x334155 }));
    ant.position.set(-0.22, 0.48, 0);
    const bulb = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.11, 0.11),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.8 })
    );
    bulb.position.set(-0.22, 0.62, 0);
    headGroup.add(ant, bulb);
  } else if (archetype === 'pixel_voxel') {
    // Retro over-ear pixel studio headphones
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.47, 0.045, 6, 20, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 })
    );
    band.position.y = 0.05;
    headGroup.add(band);
    for (const side of [-1, 1]) {
      const cup = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.24, 0.20),
        new THREE.MeshStandardMaterial({ color: 0xf43f5e, roughness: 0.35 })
      );
      cup.position.set(side * 0.48, 0.02, 0);
      headGroup.add(cup);
    }
  } else if (archetype === 'studio_cat') {
    // Pixel cat-ear headband + cream knit scarf
    const earOuterMat = accentMat;
    const earInnerMat = new THREE.MeshStandardMaterial({ color: 0xfda4af, roughness: 0.6 });
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.24, 4), earOuterMat);
      ear.position.set(side * 0.28, 0.42, 0);
      ear.rotation.z = -side * 0.22;
      ear.rotation.y = Math.PI / 4;
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.14, 4), earInnerMat);
      inner.position.set(side * 0.27, 0.40, 0.05);
      inner.rotation.z = -side * 0.22;
      inner.rotation.y = Math.PI / 4;
      headGroup.add(ear, inner);
    }
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.06, 8, 22),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.85 })
    );
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = -0.34;
    headGroup.add(scarf);
  } else if (archetype === 'astronaut') {
    // Glossy translucent glass helmet dome + twin-thruster jetpack
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.58, 24, 24),
      new THREE.MeshPhysicalMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.22,
        roughness: 0.06,
        metalness: 0.1,
        clearcoat: 1.0,
      })
    );
    dome.position.y = 0.04;
    headGroup.add(dome);
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.42, 0.18), accentMat);
    pack.position.set(0, 0.66, -0.34);
    bodyGroup.add(pack);
  }

  // Cute 3D pixel-block thought cloud (shown when thinking)
  const thoughtBubbles = new THREE.Group();
  thoughtBubbles.visible = false;
  const bubbleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xbfdbfe, emissiveIntensity: 0.45, roughness: 0.25 });
  [[0.36, 1.24, 0.09], [0.46, 1.40, 0.13], [0.54, 1.60, 0.19]].forEach(([bx, by, bs]) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(bs, bs, bs), bubbleMat);
    b.position.set(bx, by, 0.16);
    thoughtBubbles.add(b);
  });
  group.add(thoughtBubbles);

  // Golden floating pixel spark star (clever_slacker / celebrating)
  const sparkStar = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.13, 0),
    new THREE.MeshStandardMaterial({ color: 0xfde047, emissive: 0xf59e0b, emissiveIntensity: 1.6, roughness: 0.15 })
  );
  sparkStar.position.set(0.44, 1.48, 0.12);
  sparkStar.visible = false;
  group.add(sparkStar);

  // Floor focus ring halo
  const haloMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.56, 32), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.025;
  group.add(halo);

  return {
    group,
    bodyGroup,
    headGroup,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    coffeeProp,
    thoughtBubbles,
    sparkStar,
    halo,
    haloMat,
    faceCanvas,
    faceTex,
    currentExpr: initialExpr,
    isDarkVisor,
    isDarkSkin,
    isRedFlesh,
    fruitSpecies,
    baseOffset: idx * 1.17,
    energy,
    archetype,
  };
}
