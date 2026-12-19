/**
 * Small procedural icons for the Placer's preset list: an isometric brick in the preset's colour
 * with a glyph for what it does. Drawn on a 2D canvas (no image assets), cached as data URLs.
 */
import { PaletteEntry } from '../world/palette';
import { Preset } from '../world/presets';

const cache = new Map<string, string>();
type RGB = [number, number, number];

const shade = (c: RGB, k: number) => `rgb(${c.map((v) => Math.max(0, Math.min(255, Math.round(v * k)))).join(',')})`;

/** Isometric box: footprint w x d (px along each iso axis), height h px, front corner at (cx, cy). */
function isoBox(g: CanvasRenderingContext2D, cx: number, cy: number, w: number, d: number, h: number, c: RGB, alpha = 1) {
  const ix = 0.87;
  const iy = 0.5;
  const A = [cx, cy];
  const B = [cx + w * ix, cy - w * iy];
  const Dp = [cx - d * ix, cy - d * iy];
  const Cp = [B[0] - d * ix, B[1] - d * iy];
  g.globalAlpha = alpha;
  const poly = (pts: number[][], fill: string) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.lineWidth = 1;
    g.stroke();
  };
  const up = (p: number[]) => [p[0], p[1] - h];
  poly([Dp, A, up(A), up(Dp)], shade(c, 0.95)); // left
  poly([A, B, up(B), up(A)], shade(c, 0.7)); // right
  poly([up(A), up(B), up(Cp), up(Dp)], shade(c, 1.2)); // top
  g.globalAlpha = 1;
  return { top: [(up(A)[0] + up(Cp)[0]) / 2, (up(A)[1] + up(Cp)[1]) / 2] };
}

function circle(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string | CanvasGradient, stroke = 'rgba(0,0,0,0.6)') {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = stroke;
  g.stroke();
}

export function presetIcon(p: Preset, palette: PaletteEntry[], size = 36): string {
  if (p.icon) return p.icon();
  const key = `${p.id}@${size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  g.scale(size / 36, size / 36);
  const col = (i: number | undefined, fb: RGB): RGB => (i !== undefined && palette[i] ? palette[i].rgb : fb);
  const c = col(p.color, [196, 40, 28]);
  g.lineJoin = 'round';
  switch (p.id) {
    case 'brick':
      isoBox(g, 18, 31, 12, 8, 10, c);
      break;
    case 'plate':
      isoBox(g, 18, 28, 13, 10, 4, [13, 105, 172]);
      break;
    case 'slope': {
      const k: RGB = [40, 127, 71];
      g.beginPath();
      g.moveTo(6, 26);
      g.lineTo(18, 32);
      g.lineTo(30, 26);
      g.lineTo(30, 12);
      g.lineTo(18, 18);
      g.closePath();
      g.fillStyle = shade(k, 0.8);
      g.fill();
      g.beginPath();
      g.moveTo(18, 18);
      g.lineTo(30, 12);
      g.lineTo(20, 6);
      g.lineTo(6, 26);
      g.closePath();
      g.fillStyle = shade(k, 1.15);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.55)';
      g.stroke();
      break;
    }
    case 'wheel':
      circle(g, 18, 18, 13, '#2c2c30');
      circle(g, 18, 18, 7, '#a3a2a5');
      circle(g, 18, 18, 2, '#555');
      break;
    case 'ball': {
      const gr = g.createRadialGradient(14, 13, 2, 18, 18, 13);
      gr.addColorStop(0, '#ffe680');
      gr.addColorStop(1, '#c49010');
      circle(g, 18, 18, 12, gr);
      break;
    }
    case 'spawn': {
      isoBox(g, 18, 32, 14, 14, 6, c);
      // octagon ring on top
      g.strokeStyle = '#f2f2f0';
      g.lineWidth = 2.2;
      g.beginPath();
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const x = 18 + Math.cos(a) * 7;
        const y = 19 + Math.sin(a) * 3.8;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      break;
    }
    case 'lava': {
      isoBox(g, 18, 31, 13, 13, 8, [200, 60, 10]);
      g.fillStyle = '#ffd040';
      for (const [x, y] of [[13, 15], [20, 12], [23, 17], [16, 19]]) g.fillRect(x, y, 3, 2);
      // flame lick
      g.beginPath();
      g.moveTo(14, 12);
      g.quadraticCurveTo(18, 2, 20, 8);
      g.quadraticCurveTo(22, 3, 24, 11);
      g.closePath();
      g.fillStyle = '#ff8a1a';
      g.fill();
      break;
    }
    case 'water': {
      isoBox(g, 18, 31, 13, 13, 8, [40, 110, 200], 0.75);
      g.strokeStyle = '#d8f0ff';
      g.lineWidth = 1.5;
      for (const y of [12, 16]) {
        g.beginPath();
        g.moveTo(9, y);
        g.quadraticCurveTo(13, y - 3, 17, y);
        g.quadraticCurveTo(21, y + 3, 25, y);
        g.stroke();
      }
      break;
    }
    case 'seat': {
      isoBox(g, 18, 31, 10, 10, 5, [60, 60, 66]);
      isoBox(g, 10, 22, 10, 2, 12, [60, 60, 66]);
      break;
    }
    case 'car': {
      g.fillStyle = shade([196, 40, 28], 1);
      g.fillRect(5, 15, 26, 8);
      g.fillStyle = '#222';
      g.fillRect(14, 10, 6, 5);
      circle(g, 10, 25, 4.5, '#2c2c30');
      circle(g, 26, 25, 4.5, '#2c2c30');
      circle(g, 10, 25, 1.8, '#bbb');
      circle(g, 26, 25, 1.8, '#bbb');
      break;
    }
    case 'plane': {
      g.fillStyle = '#f2f3f2';
      g.fillRect(16, 4, 4, 28);
      g.fillStyle = shade([13, 105, 172], 1);
      g.fillRect(3, 14, 30, 5);
      g.fillRect(12, 28, 12, 3);
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.strokeRect(16, 4, 4, 28);
      g.strokeRect(3, 14, 30, 5);
      break;
    }
    case 'boat': {
      for (let i = 0; i < 4; i++) {
        g.fillStyle = i % 2 ? '#694028' : '#7c5c46';
        g.fillRect(4 + i * 7, 18, 7, 10);
      }
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.strokeRect(4, 18, 28, 10);
      g.fillStyle = '#333';
      g.fillRect(15, 12, 6, 6);
      g.strokeStyle = '#7bb6e8';
      g.beginPath();
      g.moveTo(1, 31);
      g.quadraticCurveTo(9, 28, 18, 31);
      g.quadraticCurveTo(27, 34, 35, 31);
      g.stroke();
      break;
    }
    case 'pickup': {
      isoBox(g, 18, 33, 9, 9, 3, [163, 162, 165]);
      // a floating blade
      g.save();
      g.translate(18, 13);
      g.rotate(Math.PI / 4);
      g.fillStyle = '#dfe6ee';
      g.fillRect(-1.6, -10, 3.2, 14);
      g.fillStyle = '#7c5c46';
      g.fillRect(-1.6, 4, 3.2, 5);
      g.fillStyle = '#f5cd30';
      g.fillRect(-4.5, 3, 9, 2);
      g.restore();
      break;
    }
    case 'teleporter': {
      isoBox(g, 18, 32, 14, 14, 3, [33, 84, 185], 0.8);
      g.strokeStyle = '#bfe0ff';
      g.lineWidth = 1.6;
      g.beginPath();
      for (let t = 0; t < 14; t += 0.2) {
        const r = 1 + t * 0.55;
        const x = 18 + Math.cos(t) * r;
        const y = 22 + Math.sin(t) * r * 0.5 - t * 0.6;
        if (t === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      break;
    }
    case 'jumppad': {
      isoBox(g, 18, 33, 14, 14, 3, [245, 205, 48]);
      g.fillStyle = '#c42818';
      for (const y of [6, 12]) {
        g.beginPath();
        g.moveTo(18, y);
        g.lineTo(25, y + 6);
        g.lineTo(21, y + 6);
        g.lineTo(18, y + 3);
        g.lineTo(15, y + 6);
        g.lineTo(11, y + 6);
        g.closePath();
        g.fill();
      }
      break;
    }
    case 'healpad': {
      isoBox(g, 18, 33, 14, 14, 3, [242, 243, 242]);
      g.fillStyle = '#30d040';
      g.fillRect(15, 6, 6, 16);
      g.fillRect(10, 11, 16, 6);
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.strokeRect(15, 6, 6, 16);
      break;
    }
    case 'flagstand': {
      isoBox(g, 18, 33, 12, 12, 4, [99, 95, 98]);
      g.fillStyle = '#e0e0e0';
      g.fillRect(16, 3, 2.5, 24);
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.strokeRect(16, 3, 2.5, 24);
      g.fillStyle = shade([196, 40, 28], 1);
      g.beginPath();
      g.moveTo(18.5, 4);
      g.quadraticCurveTo(24, 2, 31, 6);
      g.lineTo(31, 15);
      g.quadraticCurveTo(24, 11, 18.5, 13);
      g.closePath();
      g.fill();
      g.stroke();
      g.fillStyle = '#f5cd30';
      circle(g, 17.25, 3, 2, '#f5cd30');
      break;
    }
    default: {
      // placeholders (characters for a later update): a grey figure outline
      g.fillStyle = '#8a8a8a';
      g.fillRect(14, 4, 8, 7);
      g.fillRect(11, 12, 14, 10);
      g.fillRect(12, 22, 5, 10);
      g.fillRect(19, 22, 5, 10);
    }
  }
  const url = cv.toDataURL();
  cache.set(key, url);
  return url;
}
