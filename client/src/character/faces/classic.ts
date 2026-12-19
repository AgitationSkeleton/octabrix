/**
 * Faces inspired by the classic toy-figure head prints in the reference folder. These are ORIGINAL
 * drawings that evoke a type (diver mask, balaclava, pirate, skull, droid...) with their own shapes
 * and proportions, using the octagon motif where it fits. Everything is drawn in unit space
 * (0..1 across the canvas); nearly all of it (the middle ~90%) is flat head front.
 *
 * Dark lines come from ink(), so inverted heads get light lines. Fixed colours (hair, beards,
 * paint) stay as they are; their outlines follow ink().
 */
import { FaceDesign, FaceOptions, ink } from '../catalog';

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

// ---------- helpers (all in unit space) ----------

function unit(draw: (ctx: Ctx, o: FaceOptions) => void) {
  return (ctx: Ctx, s: number, o: FaceOptions) => {
    ctx.save();
    ctx.scale(s, s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    draw(ctx, o);
    ctx.restore();
  };
}

function poly(ctx: Ctx, pts: Pt[]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

/** Octagon with flat top/bottom; rx/ry half-sizes, c = corner cut as a fraction of the half-size. */
function oct(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, c = 0.42) {
  const ax = rx * c;
  const ay = ry * c;
  poly(ctx, [
    [cx - rx + ax, cy - ry], [cx + rx - ax, cy - ry], [cx + rx, cy - ry + ay], [cx + rx, cy + ry - ay],
    [cx + rx - ax, cy + ry], [cx - rx + ax, cy + ry], [cx - rx, cy + ry - ay], [cx - rx, cy - ry + ay],
  ]);
}

function dot(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function ell(ctx: Ctx, x: number, y: number, rx: number, ry: number, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  ctx.fill();
}

function seg(ctx: Ctx, pts: Pt[], width: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}

function curve(ctx: Ctx, a: Pt, c: Pt, b: Pt, width: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]);
  ctx.stroke();
}

function fillStroke(ctx: Ctx, fill: string, line: string, width: number) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** Small round eyes with a white catch-light. */
function eyes(ctx: Ctx, o: FaceOptions, y = 0.43, dx = 0.12, r = 0.034, shine = true) {
  const k = ink(o);
  ctx.fillStyle = k.fill;
  dot(ctx, 0.5 - dx, y, r);
  dot(ctx, 0.5 + dx, y, r);
  if (shine && !o.noShine) {
    ctx.fillStyle = o.inverted ? '#3a2a20' : '#ffffff';
    dot(ctx, 0.5 - dx + r * 0.35, y - r * 0.35, r * 0.3);
    dot(ctx, 0.5 + dx + r * 0.35, y - r * 0.35, r * 0.3);
  }
}

function smile(ctx: Ctx, o: FaceOptions, cx = 0.5, y = 0.6, w = 0.2, d = 0.08, width = 0.03) {
  curve(ctx, [cx - w / 2, y], [cx, y + d * 2], [cx + w / 2, y], width, ink(o).line);
}

/** Angled brow pair: inner ends lower when `stern` > 0. */
function brows(ctx: Ctx, o: FaceOptions, y: number, dx: number, len: number, stern: number, width: number, color?: string) {
  const c = color ?? ink(o).line;
  for (const sd of [-1, 1]) {
    const inner = 0.5 + sd * (dx - len / 2);
    const outer = 0.5 + sd * (dx + len / 2);
    curve(ctx, [outer, y - stern * 0.3], [(inner + outer) / 2, y - 0.025 - stern * 0.5], [inner, y + stern], width, c);
  }
}

// fixed palette
const HAIR_BLACK = '#1d1b1c';
const HAIR_GINGER = '#c8581e';
const HAIR_BLONDE = '#f4e7b8';
const BEARD_RUST = '#8e3a1a';
const LIP_RED = '#d8283a';
const SKIN_WINDOW = '#f5cd2f';


// ---------- hair and facial-hair layers (shared with the hair combos in the registry) ----------

function hairSpiky(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // hair cap with spiky fringe
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(1, 0);
  ctx.lineTo(1, 0.42);
  ctx.lineTo(0.88, 0.3);
  ctx.lineTo(0.8, 0.33);
  ctx.lineTo(0.72, 0.24);
  ctx.lineTo(0.62, 0.3);
  ctx.lineTo(0.55, 0.22);
  ctx.lineTo(0.47, 0.29);
  ctx.lineTo(0.38, 0.21);
  ctx.lineTo(0.31, 0.3);
  ctx.lineTo(0.22, 0.25);
  ctx.lineTo(0.12, 0.33);
  ctx.lineTo(0, 0.44);
  ctx.closePath();
  ctx.fillStyle = HAIR_BLACK;
  ctx.fill();
  if (o.inverted) {
    ctx.strokeStyle = k.line;
    ctx.lineWidth = 0.015;
    ctx.stroke();
  }
}

function stubble(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // stubble
  ctx.fillStyle = k.fill;
  for (let i = 0; i < 46; i++) {
    const a = Math.PI * (0.12 + 0.76 * ((i * 0.618) % 1));
    const r = 0.24 + 0.08 * ((i * 0.37) % 1);
    const x = 0.5 + Math.cos(a) * r * 1.15;
    const y = 0.5 + Math.sin(a) * r;
    if (y > 0.56 && Math.abs(x - 0.51) > 0.04 + (y < 0.66 ? 0.12 : 0)) dot(ctx, x, y, 0.009);
  }
}

function beardBushy(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // beard: big rounded shape around the jaw, mouth hole cut out
  ctx.beginPath();
  ctx.moveTo(0.12, 0.42);
  ctx.bezierCurveTo(0.12, 0.98, 0.88, 0.98, 0.88, 0.42);
  ctx.lineTo(0.8, 0.46);
  ctx.bezierCurveTo(0.76, 0.56, 0.24, 0.56, 0.2, 0.46);
  ctx.closePath();
  fillStroke(ctx, BEARD_RUST, k.line, 0.022);
  // fur tufts
  for (const [x, y] of [[0.22, 0.66], [0.3, 0.77], [0.42, 0.83], [0.58, 0.83], [0.7, 0.77], [0.78, 0.66]] as Pt[])
    curve(ctx, [x - 0.03, y - 0.03], [x, y + 0.01], [x + 0.03, y - 0.03], 0.016, '#5a200c');
}

function moustacheBushy(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // moustache
  ctx.beginPath();
  ctx.moveTo(0.5, 0.57);
  ctx.bezierCurveTo(0.42, 0.55, 0.32, 0.58, 0.3, 0.66);
  ctx.bezierCurveTo(0.38, 0.62, 0.44, 0.62, 0.5, 0.61);
  ctx.bezierCurveTo(0.56, 0.62, 0.62, 0.62, 0.7, 0.66);
  ctx.bezierCurveTo(0.68, 0.58, 0.58, 0.55, 0.5, 0.57);
  fillStroke(ctx, '#6e2a10', k.line, 0.016);
}

function fringeGinger(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // ginger fringe swept to one side
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(1, 0);
  ctx.lineTo(1, 0.3);
  ctx.quadraticCurveTo(0.8, 0.22, 0.66, 0.29);
  ctx.lineTo(0.6, 0.24);
  ctx.lineTo(0.5, 0.3);
  ctx.lineTo(0.44, 0.24);
  ctx.lineTo(0.32, 0.31);
  ctx.lineTo(0.26, 0.25);
  ctx.lineTo(0.12, 0.34);
  ctx.lineTo(0, 0.38);
  ctx.closePath();
  fillStroke(ctx, HAIR_GINGER, k.line, 0.02);
  seg(ctx, [[0.55, 0.12], [0.62, 0.2]], 0.014, '#8a3510');
  seg(ctx, [[0.35, 0.14], [0.42, 0.22]], 0.014, '#8a3510');
}

function fringeSwept(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // fringe: big soft wedge from the viewer's right sweeping down over the left brow
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(1, 0);
  ctx.lineTo(1, 0.33);
  ctx.bezierCurveTo(0.8, 0.26, 0.6, 0.27, 0.46, 0.33);
  ctx.bezierCurveTo(0.36, 0.37, 0.26, 0.43, 0.2, 0.52);
  ctx.quadraticCurveTo(0.2, 0.44, 0.16, 0.4);
  ctx.quadraticCurveTo(0.1, 0.44, 0, 0.45);
  ctx.closePath();
  fillStroke(ctx, HAIR_BLONDE, k.line, 0.022);
  curve(ctx, [0.75, 0.12], [0.6, 0.2], [0.45, 0.28], 0.014, '#b8a46a');
  curve(ctx, [0.55, 0.08], [0.38, 0.2], [0.27, 0.36], 0.014, '#b8a46a');
}

function moustacheHandlebar(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // handlebar moustache with curled tips
  ctx.beginPath();
  ctx.moveTo(0.5, 0.56);
  ctx.bezierCurveTo(0.44, 0.54, 0.38, 0.56, 0.34, 0.6);
  ctx.bezierCurveTo(0.3, 0.63, 0.26, 0.6, 0.28, 0.56);
  ctx.bezierCurveTo(0.26, 0.64, 0.36, 0.66, 0.42, 0.62);
  ctx.quadraticCurveTo(0.47, 0.6, 0.5, 0.61);
  ctx.quadraticCurveTo(0.53, 0.6, 0.58, 0.62);
  ctx.bezierCurveTo(0.64, 0.66, 0.74, 0.64, 0.72, 0.56);
  ctx.bezierCurveTo(0.74, 0.6, 0.7, 0.63, 0.66, 0.6);
  ctx.bezierCurveTo(0.62, 0.56, 0.56, 0.54, 0.5, 0.56);
  ctx.fillStyle = k.fill;
  ctx.fill();
  ctx.strokeStyle = k.line;
  ctx.lineWidth = 0.01;
  ctx.stroke();
}

function beardChinstrap(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // chin-strap beard: sideburns down to a pointed chin
  ctx.beginPath();
  ctx.moveTo(0.08, 0.3);
  ctx.lineTo(0.16, 0.3);
  ctx.lineTo(0.2, 0.6);
  ctx.quadraticCurveTo(0.3, 0.76, 0.5, 0.78);
  ctx.quadraticCurveTo(0.7, 0.76, 0.8, 0.6);
  ctx.lineTo(0.84, 0.3);
  ctx.lineTo(0.92, 0.3);
  ctx.lineTo(0.92, 0.6);
  ctx.quadraticCurveTo(0.8, 0.92, 0.5, 0.94);
  ctx.quadraticCurveTo(0.2, 0.92, 0.08, 0.6);
  ctx.closePath();
  fillStroke(ctx, HAIR_GINGER, k.line, 0.016);
}

function moustacheDroopy(ctx: Ctx, o: FaceOptions) {
  const k = ink(o);
  void k;
  // droopy moustache
  ctx.beginPath();
  ctx.moveTo(0.5, 0.58);
  ctx.quadraticCurveTo(0.4, 0.57, 0.36, 0.67);
  ctx.lineTo(0.4, 0.67);
  ctx.quadraticCurveTo(0.44, 0.62, 0.5, 0.62);
  ctx.quadraticCurveTo(0.56, 0.62, 0.6, 0.67);
  ctx.lineTo(0.64, 0.67);
  ctx.quadraticCurveTo(0.6, 0.57, 0.5, 0.58);
  fillStroke(ctx, HAIR_GINGER, k.line, 0.014);
}

export interface HairLayer {
  id: string;
  name: string;
  /** Drawn before the expression (beards, stubble), in unit space. */
  behind?: (ctx: Ctx, o: FaceOptions) => void;
  /** Drawn after the expression (fringes, moustaches), in unit space. */
  front?: (ctx: Ctx, o: FaceOptions) => void;
  /** In combos, raise the front layer by this much (unit space) so a moustache clears the mouth. */
  frontLift?: number;
}

/** Hair and facial hair lifted from the faces above, to combine with plain expressions. */
export const HAIR_LAYERS: HairLayer[] = [
  { id: 'spiky', name: 'Spiky Hair & Stubble', behind: stubble, front: hairSpiky },
  { id: 'bushy-beard', name: 'Bushy Beard', behind: beardBushy, front: moustacheBushy, frontLift: 0.065 },
  { id: 'ginger-fringe', name: 'Ginger Fringe', front: fringeGinger },
  { id: 'swept-fringe', name: 'Swept Fringe', front: fringeSwept },
  { id: 'handlebar', name: 'Handlebar Moustache', front: moustacheHandlebar, frontLift: 0.065 },
  { id: 'chinstrap', name: 'Chin-strap Beard', behind: beardChinstrap, front: moustacheDroopy, frontLift: 0.065 },
];

export const CLASSIC_FACES: FaceDesign[] = [
  {
    id: 'aqua-visor',
    name: 'Aqua Visor',
    inspiredBy: 'aquatic diver mask head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      // breathing hoses running back over the cheeks
      for (const sd of [-1, 1]) {
        seg(ctx, [[0.5 + sd * 0.12, 0.68], [0.5 + sd * 0.3, 0.66], [0.5 + sd * 0.4, 0.52], [0.5 + sd * 0.48, 0.48]], 0.07, k.line);
        seg(ctx, [[0.5 + sd * 0.12, 0.68], [0.5 + sd * 0.3, 0.66], [0.5 + sd * 0.4, 0.52], [0.5 + sd * 0.48, 0.48]], 0.04, '#9aa6b2');
      }
      // wide octagonal visor
      oct(ctx, 0.5, 0.42, 0.36, 0.13, 0.5);
      fillStroke(ctx, '#2f9fd8', k.line, 0.03);
      // octagon lenses with eyes behind
      for (const sd of [-1, 1]) {
        oct(ctx, 0.5 + sd * 0.14, 0.42, 0.095, 0.08, 0.45);
        fillStroke(ctx, '#bfe9ff', k.line, 0.022);
        ctx.fillStyle = '#141414';
        dot(ctx, 0.5 + sd * 0.13, 0.43, 0.03);
      }
      // nose bridge stud
      oct(ctx, 0.5, 0.42, 0.035, 0.035);
      fillStroke(ctx, '#d5dde4', k.line, 0.016);
      // rebreather: silver octagon with grille
      oct(ctx, 0.5, 0.66, 0.12, 0.1, 0.45);
      fillStroke(ctx, '#c7d0d8', k.line, 0.03);
      for (let i = -1; i <= 1; i++) seg(ctx, [[0.5 + i * 0.045, 0.61], [0.5 + i * 0.045, 0.71]], 0.022, '#4a5560');
      // visor highlight
      seg(ctx, [[0.2, 0.34], [0.32, 0.34]], 0.014, 'rgba(255,255,255,0.8)');
    }),
  },
  {
    id: 'balaclava',
    name: 'Knit Balaclava',
    inspiredBy: 'balaclava head with goggle window (best on a grey or dark head)',
    draw: unit((ctx, o) => {
      const k = ink(o);
      // eye window in skin tone, octagonal
      oct(ctx, 0.5, 0.45, 0.33, 0.13, 0.55);
      ctx.fillStyle = SKIN_WINDOW;
      ctx.fill();
      // stitched rim
      ctx.save();
      oct(ctx, 0.5, 0.45, 0.37, 0.17, 0.55);
      ctx.setLineDash([0.03, 0.025]);
      ctx.strokeStyle = k.line;
      ctx.lineWidth = 0.018;
      ctx.stroke();
      ctx.restore();
      oct(ctx, 0.5, 0.45, 0.33, 0.13, 0.55);
      ctx.strokeStyle = k.line;
      ctx.lineWidth = 0.025;
      ctx.stroke();
      // eyes inside the window always dark (window is light)
      ctx.fillStyle = '#141414';
      ell(ctx, 0.39, 0.47, 0.035, 0.042);
      ell(ctx, 0.61, 0.47, 0.035, 0.042);
      if (!o.noShine) {
        ctx.fillStyle = '#ffffff';
        dot(ctx, 0.4, 0.455, 0.011);
        dot(ctx, 0.62, 0.455, 0.011);
      }
      // determined brows
      seg(ctx, [[0.29, 0.38], [0.44, 0.42]], 0.035, '#141414');
      seg(ctx, [[0.71, 0.38], [0.56, 0.42]], 0.035, '#141414');
    }),
  },
  {
    id: 'scruffy',
    name: 'Scruffy',
    inspiredBy: 'messy black hair and stubble head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      hairSpiky(ctx, o);
      brows(ctx, o, 0.36, 0.13, 0.13, 0.025, 0.035);
      eyes(ctx, o, 0.43, 0.13, 0.032);
      // smirk
      curve(ctx, [0.42, 0.62], [0.52, 0.65], [0.6, 0.59], 0.03, k.line);
      stubble(ctx, o);
    }),
  },
  {
    id: 'sea-dog',
    name: 'Sea Dog',
    inspiredBy: 'eyepatch and bushy beard pirate head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      beardBushy(ctx, o);
      // gritted mouth
      oct(ctx, 0.5, 0.66, 0.11, 0.045, 0.5);
      fillStroke(ctx, '#ffffff', k.line, 0.022);
      seg(ctx, [[0.39, 0.66], [0.61, 0.66]], 0.014, '#141414');
      moustacheBushy(ctx, o);
      // eyepatch strap + octagon patch on the viewer's right
      seg(ctx, [[0.08, 0.26], [0.92, 0.5]], 0.025, k.line);
      oct(ctx, 0.62, 0.43, 0.08, 0.075, 0.42);
      ctx.fillStyle = k.fill;
      ctx.fill();
      // the good eye + scowl
      eyes(ctx, o, 0.43, 0.13, 0.032);
      seg(ctx, [[0.29, 0.34], [0.43, 0.37]], 0.035, k.line);
    }),
  },
  {
    id: 'headset',
    name: 'Headset',
    inspiredBy: 'earpiece and hair fringe head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      fringeGinger(ctx, o);
      eyes(ctx, o, 0.44, 0.12, 0.032);
      brows(ctx, o, 0.37, 0.12, 0.1, 0, 0.026);
      smile(ctx, o, 0.48, 0.6, 0.18, 0.045);
      // earpiece on the viewer's left with a boom mic to the mouth
      oct(ctx, 0.16, 0.5, 0.05, 0.07);
      fillStroke(ctx, '#2a2a2a', k.line, 0.016);
      seg(ctx, [[0.18, 0.56], [0.24, 0.66], [0.36, 0.67]], 0.022, o.inverted ? '#d8d8d8' : '#2a2a2a');
      oct(ctx, 0.38, 0.67, 0.022, 0.022);
      ctx.fillStyle = o.inverted ? '#d8d8d8' : '#2a2a2a';
      ctx.fill();
    }),
  },
  {
    id: 'lashes',
    name: 'Lashes',
    inspiredBy: 'lady head with lashes and lipstick',
    draw: unit((ctx, o) => {
      const k = ink(o);
      for (const sd of [-1, 1]) {
        const x = 0.5 + sd * 0.13;
        ctx.fillStyle = k.fill;
        ell(ctx, x, 0.45, 0.036, 0.044);
        // three lashes flicking outward
        for (let i = 0; i < 3; i++) {
          const a = -Math.PI / 2 + sd * (0.45 + i * 0.42);
          seg(ctx, [[x + Math.cos(a) * 0.034, 0.45 + Math.sin(a) * 0.04], [x + Math.cos(a) * 0.075, 0.45 + Math.sin(a) * 0.08]], 0.018, k.line);
        }
        curve(ctx, [x - 0.055, 0.355], [x, 0.33], [x + 0.055, 0.355], 0.02, k.line);
      }
      // lips: a bold little bow
      ctx.beginPath();
      ctx.moveTo(0.4, 0.63);
      ctx.quadraticCurveTo(0.45, 0.585, 0.5, 0.61);
      ctx.quadraticCurveTo(0.55, 0.585, 0.6, 0.63);
      ctx.quadraticCurveTo(0.5, 0.705, 0.4, 0.63);
      ctx.fillStyle = LIP_RED;
      ctx.fill();
      seg(ctx, [[0.42, 0.632], [0.58, 0.632]], 0.01, o.inverted ? '#7a1020' : '#8a1424');
    }),
  },
  {
    id: 'sweet',
    name: 'Sweet Smile',
    inspiredBy: 'lady head with lipstick',
    draw: unit((ctx, o) => {
      const k = ink(o);
      ctx.fillStyle = k.blush;
      ell(ctx, 0.3, 0.55, 0.05, 0.03);
      ell(ctx, 0.7, 0.55, 0.05, 0.03);
      for (const sd of [-1, 1]) {
        const x = 0.5 + sd * 0.12;
        ctx.fillStyle = k.fill;
        ell(ctx, x, 0.45, 0.032, 0.04);
        seg(ctx, [[x + sd * 0.025, 0.42], [x + sd * 0.06, 0.395]], 0.018, k.line);
        curve(ctx, [x - sd * 0.045, 0.37], [x + sd * 0.01, 0.335], [x + sd * 0.06, 0.36], 0.018, k.line);
      }
      // smiling lips
      ctx.beginPath();
      ctx.moveTo(0.4, 0.6);
      ctx.quadraticCurveTo(0.5, 0.595, 0.6, 0.6);
      ctx.quadraticCurveTo(0.5, 0.71, 0.4, 0.6);
      ctx.fillStyle = LIP_RED;
      ctx.fill();
    }),
  },
  {
    id: 'swept-fringe',
    name: 'Swept Fringe',
    inspiredBy: 'side-swept blonde fringe head with half smile',
    draw: unit((ctx, o) => {
      const k = ink(o);
      fringeSwept(ctx, o);
      // relaxed eyes, one partly under the hair
      ctx.fillStyle = k.fill;
      ell(ctx, 0.62, 0.46, 0.028, 0.034);
      ell(ctx, 0.39, 0.47, 0.028, 0.03);
      seg(ctx, [[0.56, 0.4], [0.68, 0.39]], 0.024, k.line);
      // half smile: rises on one side
      curve(ctx, [0.41, 0.62], [0.5, 0.65], [0.62, 0.58], 0.032, k.line);
      seg(ctx, [[0.62, 0.58], [0.64, 0.56]], 0.022, k.line);
    }),
  },
  {
    id: 'two-dot',
    name: 'Two-Dot Grin',
    inspiredBy: 'classic smiling head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      ctx.fillStyle = k.fill;
      ell(ctx, 0.39, 0.45, 0.036, 0.04);
      ell(ctx, 0.61, 0.45, 0.036, 0.04);
      ctx.strokeStyle = k.line;
      ctx.lineWidth = 0.034;
      ctx.beginPath();
      ctx.arc(0.5, 0.5, 0.14, Math.PI * 0.25, Math.PI * 0.75);
      ctx.stroke();
    }),
  },
  {
    id: 'war-paint',
    name: 'War Paint',
    inspiredBy: 'half face paint islander head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      // red paint over the viewer's left half with a zig-zag edge
      ctx.beginPath();
      ctx.moveTo(0, 0.18);
      ctx.lineTo(0.5, 0.18);
      ctx.lineTo(0.46, 0.3);
      ctx.lineTo(0.53, 0.4);
      ctx.lineTo(0.46, 0.5);
      ctx.lineTo(0.53, 0.6);
      ctx.lineTo(0.48, 0.72);
      ctx.lineTo(0.5, 0.82);
      ctx.lineTo(0, 0.82);
      ctx.closePath();
      ctx.fillStyle = '#d42a1e';
      ctx.fill();
      // white stripes on the paint
      seg(ctx, [[0.18, 0.56], [0.32, 0.56]], 0.022, '#ffffff');
      seg(ctx, [[0.2, 0.62], [0.32, 0.62]], 0.022, '#ffffff');
      // eye on the paint is white-ringed
      ctx.fillStyle = '#ffffff';
      dot(ctx, 0.38, 0.44, 0.05);
      ctx.fillStyle = '#141414';
      dot(ctx, 0.38, 0.44, 0.03);
      ctx.fillStyle = k.fill;
      dot(ctx, 0.62, 0.44, 0.032);
      // smile across both halves
      curve(ctx, [0.4, 0.61], [0.5, 0.69], [0.6, 0.61], 0.032, k.line);
    }),
  },
  {
    id: 'mask-frame',
    name: 'Ceremonial Mask',
    inspiredBy: 'framed tribal mask head with rosy cheeks',
    draw: unit((ctx, o) => {
      const k = ink(o);
      // cream mask panel in an octagonal frame
      oct(ctx, 0.5, 0.52, 0.36, 0.36, 0.28);
      fillStroke(ctx, '#f6edd2', '#2b78c8', 0.045);
      oct(ctx, 0.5, 0.52, 0.36, 0.36, 0.28);
      ctx.strokeStyle = k.line;
      ctx.lineWidth = 0.012;
      ctx.stroke();
      ctx.fillStyle = '#2b2522';
      dot(ctx, 0.38, 0.46, 0.035);
      dot(ctx, 0.62, 0.46, 0.035);
      // rosy cheek bars
      ctx.fillStyle = '#ec5a4a';
      oct(ctx, 0.26, 0.58, 0.045, 0.025);
      ctx.fill();
      oct(ctx, 0.74, 0.58, 0.045, 0.025);
      ctx.fill();
      curve(ctx, [0.39, 0.62], [0.5, 0.71], [0.61, 0.62], 0.03, '#2b2522');
    }),
  },
  {
    id: 'steady',
    name: 'Steady Gaze',
    inspiredBy: 'stern brows head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      const brow = o.inverted ? '#f0c89a' : '#7a3a12';
      brows(ctx, o, 0.38, 0.13, 0.13, 0.015, 0.03, brow);
      ctx.fillStyle = k.fill;
      ell(ctx, 0.375, 0.45, 0.026, 0.026);
      ell(ctx, 0.625, 0.45, 0.026, 0.026);
      seg(ctx, [[0.43, 0.63], [0.57, 0.63]], 0.024, k.line);
      seg(ctx, [[0.47, 0.68], [0.53, 0.68]], 0.016, k.line);
    }),
  },
  {
    id: 'furrowed',
    name: 'Furrowed',
    inspiredBy: 'stern brows head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      // heavy angled brows, nearly meeting
      poly(ctx, [[0.27, 0.36], [0.45, 0.4], [0.45, 0.43], [0.28, 0.39]]);
      ctx.fillStyle = k.fill;
      ctx.fill();
      poly(ctx, [[0.73, 0.36], [0.55, 0.4], [0.55, 0.43], [0.72, 0.39]]);
      ctx.fill();
      ell(ctx, 0.375, 0.47, 0.028, 0.024);
      ell(ctx, 0.625, 0.47, 0.028, 0.024);
      // tight mouth with a dip under it
      seg(ctx, [[0.42, 0.63], [0.5, 0.62], [0.58, 0.63]], 0.028, k.line);
      seg(ctx, [[0.47, 0.675], [0.53, 0.675]], 0.02, k.line);
    }),
  },
  {
    id: 'handlebar',
    name: 'Handlebar',
    inspiredBy: 'moustache head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      eyes(ctx, o, 0.43, 0.12, 0.032);
      moustacheHandlebar(ctx, o);
      curve(ctx, [0.45, 0.68], [0.5, 0.71], [0.55, 0.68], 0.026, k.line);
    }),
  },
  {
    id: 'ginger-beard',
    name: 'Ginger Beard',
    inspiredBy: 'ginger beard with moustache head',
    draw: unit((ctx, o) => {
      const k = ink(o);
      beardChinstrap(ctx, o);
      moustacheDroopy(ctx, o);
      seg(ctx, [[0.46, 0.7], [0.54, 0.7]], 0.022, k.line);
      brows(ctx, o, 0.37, 0.13, 0.11, 0.015, 0.026, o.inverted ? '#f0a070' : '#9a4012');
      eyes(ctx, o, 0.44, 0.13, 0.028);
    }),
  },
  {
    id: 'skull-fiend',
    name: 'Skull Fiend',
    inspiredBy: 'evil skull head (best on a white head)',
    draw: unit((ctx, o) => {
      const k = ink(o);
      ctx.fillStyle = k.fill;
      // slanted octagonal sockets
      poly(ctx, [[0.2, 0.33], [0.3, 0.3], [0.44, 0.4], [0.45, 0.47], [0.39, 0.52], [0.26, 0.52], [0.2, 0.46]]);
      ctx.fill();
      poly(ctx, [[0.8, 0.33], [0.7, 0.3], [0.56, 0.4], [0.55, 0.47], [0.61, 0.52], [0.74, 0.52], [0.8, 0.46]]);
      ctx.fill();
      // nose
      poly(ctx, [[0.5, 0.52], [0.54, 0.6], [0.5, 0.62], [0.46, 0.6]]);
      ctx.fill();
      // jaw band with square teeth
      poly(ctx, [[0.24, 0.66], [0.76, 0.66], [0.72, 0.8], [0.28, 0.8]]);
      ctx.fill();
      ctx.fillStyle = o.inverted ? '#2a2420' : '#f4f4f0';
      for (let i = 0; i < 6; i++) {
        const x = 0.305 + i * 0.07;
        ctx.fillRect(x, 0.685, 0.05, 0.045);
        ctx.fillRect(x + 0.0, 0.745, 0.05, 0.035);
      }
    }),
  },
  {
    id: 'skull-grin',
    name: 'Skull Grin',
    inspiredBy: 'grinning skull head (best on a white or grey head)',
    draw: unit((ctx, o) => {
      const k = ink(o);
      ctx.fillStyle = k.fill;
      oct(ctx, 0.34, 0.42, 0.12, 0.12, 0.42);
      ctx.fill();
      oct(ctx, 0.66, 0.42, 0.12, 0.12, 0.42);
      ctx.fill();
      // upside-down heart nose
      ctx.beginPath();
      ctx.moveTo(0.5, 0.54);
      ctx.lineTo(0.555, 0.62);
      ctx.lineTo(0.5, 0.6);
      ctx.lineTo(0.445, 0.62);
      ctx.closePath();
      ctx.fill();
      // wide grin: a curved band split into teeth
      ctx.beginPath();
      ctx.moveTo(0.18, 0.62);
      ctx.quadraticCurveTo(0.5, 0.78, 0.82, 0.62);
      ctx.lineTo(0.8, 0.7);
      ctx.quadraticCurveTo(0.5, 0.9, 0.2, 0.7);
      ctx.closePath();
      ctx.fill();
      const gap = o.inverted ? '#3a3a3a' : '#e8e8e4';
      for (let i = 1; i < 8; i++) {
        const t = i / 8;
        const x = 0.19 + t * 0.62;
        const yTop = 0.62 + 4 * t * (1 - t) * 0.08;
        seg(ctx, [[x, yTop + 0.005], [x, yTop + 0.085]], 0.014, gap);
      }
      seg(ctx, [[0.25, 0.71], [0.5, 0.8], [0.75, 0.71]], 0.012, gap);
    }),
  },
  {
    id: 'droid',
    name: 'Droid',
    inspiredBy: 'robot face with circuit lines (designed for a dark head, inverted)',
    draw: unit((ctx, o) => {
      const k = ink(o);
      const L = k.line;
      // ring eyes on a bridge
      for (const sd of [-1, 1]) {
        const x = 0.5 + sd * 0.13;
        ctx.strokeStyle = L;
        ctx.lineWidth = 0.022;
        oct(ctx, x, 0.42, 0.085, 0.085, 0.42);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, 0.42, 0.045, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = L;
        dot(ctx, x, 0.42, 0.016);
      }
      seg(ctx, [[0.455, 0.42], [0.545, 0.42]], 0.018, L);
      // speaker grille: a fan of short dashes
      for (let i = 0; i < 9; i++) {
        const a = Math.PI * (0.25 + (i / 8) * 0.5);
        seg(ctx, [[0.5 + Math.cos(a) * 0.12, 0.5 + Math.sin(a) * 0.12], [0.5 + Math.cos(a) * 0.18, 0.5 + Math.sin(a) * 0.18]], 0.014, L);
      }
      // circuit traces with pads, out to the sides
      const traces: Pt[][] = [
        [[0.33, 0.32], [0.33, 0.24], [0.2, 0.24], [0.2, 0.18]],
        [[0.67, 0.32], [0.67, 0.24], [0.8, 0.24], [0.8, 0.18]],
        [[0.37, 0.51], [0.24, 0.51], [0.2, 0.58], [0.06, 0.58]],
        [[0.63, 0.51], [0.76, 0.51], [0.8, 0.58], [0.94, 0.58]],
        [[0.26, 0.42], [0.1, 0.42], [0.1, 0.34]],
        [[0.74, 0.42], [0.9, 0.42], [0.9, 0.34]],
        [[0.3, 0.72], [0.18, 0.72], [0.14, 0.8]],
        [[0.7, 0.72], [0.82, 0.72], [0.86, 0.8]],
      ];
      for (const t of traces) {
        seg(ctx, t, 0.013, L);
        const [ex, ey] = t[t.length - 1];
        ctx.fillStyle = L;
        ctx.fillRect(ex - 0.018, ey - 0.018, 0.036, 0.036);
      }
    }),
  },
];

/** Faces whose eyes carry white catch-light dots; each gets a "no shine" twin in the registry. */
export const SHINY_FACE_IDS = ['balaclava', 'scruffy', 'sea-dog', 'headset', 'handlebar', 'ginger-beard', 'smug', 'stencil-stare'];
