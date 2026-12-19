/**
 * Torso prints inspired by classic toy-figure torsos in the reference folder. ORIGINAL flat
 * designs in a late-80s/90s toy print style: emblems, birds, beasts and badges are our own shapes.
 *
 * Drawn in unit space: x 0..1 across the torso front, y 0..H (H = h/w = 0.875) top to bottom.
 * The flat front is about x 0.07..0.93 and y 0.08..H; the neck sits at the top centre.
 */
import { TorsoPrint } from '../catalog';
import { RGB } from '../geometry';

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

const OUT = '#141414';

function unit(draw: (ctx: Ctx, H: number) => void) {
  return (ctx: Ctx, w: number, h: number) => {
    ctx.save();
    ctx.scale(w, w);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    draw(ctx, h / w);
    ctx.restore();
  };
}

function poly(ctx: Ctx, pts: Pt[]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function mirror(pts: Pt[], cx = 0.5): Pt[] {
  return pts.map(([x, y]) => [2 * cx - x, y] as Pt);
}

/** Regular octagon, flat top. */
function oct(ctx: Ctx, cx: number, cy: number, r: number) {
  const pts: Pt[] = [];
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  poly(ctx, pts);
}

function fs(ctx: Ctx, fill: string | null, line: string | null, width = 0.012) {
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (line) {
    ctx.strokeStyle = line;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function seg(ctx: Ctx, pts: Pt[], width: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}

function dot(ctx: Ctx, x: number, y: number, r: number, fill: string, line: string | null = OUT) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  fs(ctx, fill, line, 0.008);
}

/** Heater shield: flat top, straight sides, curving to a point. */
function shield(ctx: Ctx, cx: number, top: number, w: number, h: number) {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  ctx.beginPath();
  ctx.moveTo(x0, top);
  ctx.lineTo(x1, top);
  ctx.lineTo(x1, top + h * 0.42);
  ctx.quadraticCurveTo(x1, top + h * 0.82, cx, top + h);
  ctx.quadraticCurveTo(x0, top + h * 0.82, x0, top + h * 0.42);
  ctx.closePath();
}

function belt(ctx: Ctx, H: number, y: number, band: string, buckle: string, bh = 0.07) {
  ctx.fillStyle = band;
  ctx.fillRect(0, y, 1, bh);
  seg(ctx, [[0, y], [1, y]], 0.008, OUT);
  ctx.beginPath();
  ctx.roundRect(0.43, y - 0.012, 0.14, bh + 0.024, 0.02);
  fs(ctx, buckle, OUT, 0.01);
  ctx.beginPath();
  ctx.roundRect(0.465, y + 0.012, 0.07, bh - 0.024, 0.01);
  fs(ctx, band, OUT, 0.008);
  void H;
}

const C = (r: number, g: number, b: number): RGB => [r, g, b];
const BLACK = C(27, 27, 30);
const WHITE = C(242, 243, 242);

/** Body colour set: torso, arms, hips, legs. */
function colours(torso: RGB, arms: RGB, hips: RGB, legs: RGB) {
  return { torso, leftArm: arms, rightArm: arms, hips, leftLeg: legs, rightLeg: legs };
}

export const CLASSIC_PRINTS: TorsoPrint[] = [
  {
    id: 'falcon-knight',
    name: 'Falcon Knight',
    inspiredBy: 'falcon knight shield torso',
    suggested: colours(C(30, 90, 168), BLACK, BLACK, BLACK),
    draw: unit((ctx) => {
      shield(ctx, 0.5, 0.2, 0.42, 0.52);
      fs(ctx, '#c9ccd2', OUT, 0.025);
      shield(ctx, 0.5, 0.235, 0.35, 0.44);
      fs(ctx, null, '#ffffff', 0.008);
      // stylised falcon in flight, seen front-on: angular wings raised, head turned
      ctx.fillStyle = OUT;
      const wingL: Pt[] = [[0.5, 0.36], [0.44, 0.33], [0.34, 0.26], [0.33, 0.33], [0.36, 0.36], [0.33, 0.39], [0.37, 0.42], [0.35, 0.45], [0.44, 0.46], [0.48, 0.47]];
      poly(ctx, wingL);
      ctx.fill();
      poly(ctx, mirror(wingL));
      ctx.fill();
      // body and fanned tail
      poly(ctx, [[0.46, 0.34], [0.54, 0.34], [0.55, 0.5], [0.58, 0.6], [0.5, 0.57], [0.42, 0.6], [0.45, 0.5]]);
      ctx.fill();
      // head in profile with hooked beak
      poly(ctx, [[0.47, 0.34], [0.48, 0.28], [0.52, 0.26], [0.56, 0.28], [0.585, 0.3], [0.56, 0.31], [0.54, 0.34]]);
      ctx.fill();
      dot(ctx, 0.525, 0.29, 0.008, '#ffffff', null);
    }),
  },
  {
    id: 'void-bolt',
    name: 'Void Bolt',
    inspiredBy: 'dark space faction emblem torso',
    suggested: colours(WHITE, BLACK, BLACK, BLACK),
    draw: unit((ctx) => {
      // an octagon badge with a lightning slash (our own mark, no lettering)
      const cx = 0.5;
      const cy = 0.4;
      oct(ctx, cx, cy, 0.22);
      fs(ctx, OUT, null);
      oct(ctx, cx, cy, 0.185);
      fs(ctx, null, '#f2f2f0', 0.014);
      // bolt
      poly(ctx, [[cx + 0.06, cy - 0.17], [cx - 0.1, cy + 0.02], [cx - 0.01, cy + 0.02], [cx - 0.07, cy + 0.17], [cx + 0.11, cy - 0.04], [cx + 0.02, cy - 0.04], [cx + 0.08, cy - 0.17]]);
      fs(ctx, '#7ad430', '#0a2a08', 0.01);
    }),
  },
  {
    id: 'void-suit',
    name: 'Void Suit',
    inspiredBy: 'dark space suit torso with tech lines',
    suggested: colours(BLACK, BLACK, BLACK, BLACK),
    draw: unit((ctx, H) => {
      const L = '#e8e8e8';
      // collar ring
      ctx.beginPath();
      ctx.moveTo(0.36, 0.08);
      ctx.quadraticCurveTo(0.5, 0.2, 0.64, 0.08);
      fs(ctx, null, L, 0.016);
      // chest panel: octagon-cornered plate with vents
      poly(ctx, [[0.32, 0.18], [0.68, 0.18], [0.74, 0.24], [0.74, 0.4], [0.68, 0.46], [0.32, 0.46], [0.26, 0.4], [0.26, 0.24]]);
      fs(ctx, null, L, 0.014);
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = L;
        ctx.fillRect(0.33 + i * 0.07, 0.24, 0.035, 0.14);
      }
      // side tubes
      for (const sd of [-1, 1]) {
        const x = 0.5 + sd * 0.33;
        for (let i = 0; i < 6; i++) seg(ctx, [[x - 0.035, 0.18 + i * 0.05], [x + 0.035, 0.18 + i * 0.05]], 0.016, L);
        seg(ctx, [[x, 0.48], [x, 0.66]], 0.016, L);
      }
      // waist module with lamps
      poly(ctx, [[0.3, 0.56], [0.7, 0.56], [0.66, 0.66], [0.34, 0.66]]);
      fs(ctx, null, L, 0.014);
      ctx.fillStyle = L;
      ctx.fillRect(0.38, 0.59, 0.06, 0.04);
      ctx.fillRect(0.56, 0.59, 0.06, 0.04);
      dot(ctx, 0.5, 0.61, 0.018, '#e33', L);
      // hem line
      seg(ctx, [[0.04, H - 0.06], [0.96, H - 0.06]], 0.014, L);
      for (let i = 0; i < 8; i++) seg(ctx, [[0.12 + i * 0.108, H - 0.06], [0.12 + i * 0.108, H - 0.02]], 0.012, L);
    }),
  },
  {
    id: 'crusader-beast',
    name: 'Crusader Beast',
    inspiredBy: 'crusader shield torso with rampant beast',
    suggested: colours(C(196, 40, 28), C(30, 90, 168), C(60, 60, 64), C(60, 60, 64)),
    draw: unit((ctx) => {
      shield(ctx, 0.5, 0.18, 0.44, 0.56);
      fs(ctx, '#2a5fb0', '#f2c230', 0.03);
      shield(ctx, 0.5, 0.18, 0.44, 0.56);
      fs(ctx, null, OUT, 0.008);
      // rampant griffin-like beast of angular shapes, rearing to the viewer's left
      ctx.save();
      shield(ctx, 0.5, 0.18, 0.44, 0.56);
      ctx.clip();
      ctx.translate(0.52, 0.42);
      ctx.scale(1.15, 1.15);
      ctx.translate(-0.52, -0.45);
      const G = '#f2c230';
      ctx.fillStyle = G;
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 0.007;
      const body: Pt[] = [
        [0.47, 0.27], [0.51, 0.24], [0.55, 0.25], [0.56, 0.29], [0.6, 0.31], // head + crest
        [0.57, 0.34], [0.58, 0.44], [0.62, 0.5], [0.66, 0.46], [0.66, 0.52], // back, tail root
        [0.61, 0.56], [0.58, 0.54], [0.58, 0.6], [0.6, 0.64], [0.54, 0.64], // hind leg
        [0.53, 0.57], [0.49, 0.6], [0.47, 0.65], [0.42, 0.65], [0.45, 0.6], // front hind leg
        [0.47, 0.52], [0.48, 0.44], [0.42, 0.42], [0.38, 0.38], [0.41, 0.37], // belly, foreleg
        [0.45, 0.39], [0.47, 0.35], [0.4, 0.33], [0.38, 0.28], [0.42, 0.3], // raised claw
        [0.48, 0.31],
      ];
      poly(ctx, body);
      ctx.fill();
      ctx.stroke();
      // forked tail
      seg(ctx, [[0.64, 0.5], [0.68, 0.4], [0.66, 0.34]], 0.018, G);
      poly(ctx, [[0.66, 0.34], [0.69, 0.31], [0.63, 0.32]]);
      ctx.fill();
      // eye + tongue
      dot(ctx, 0.52, 0.27, 0.007, OUT, null);
      seg(ctx, [[0.47, 0.28], [0.44, 0.285]], 0.008, '#d42a1e');
      ctx.restore();
    }),
  },
  {
    id: 'fire-brigade',
    name: 'Fire Brigade',
    inspiredBy: 'firefighter jacket torso',
    suggested: colours(BLACK, BLACK, BLACK, BLACK),
    draw: unit((ctx, H) => {
      const Y = '#f2c230';
      // stand-up collar in yellow, folded to points at the front
      const col: Pt[] = [[0.3, 0.04], [0.38, 0.1], [0.5, 0.14], [0.49, 0.22], [0.36, 0.2], [0.27, 0.12]];
      poly(ctx, col);
      fs(ctx, Y, OUT, 0.01);
      poly(ctx, mirror(col));
      fs(ctx, Y, OUT, 0.01);
      seg(ctx, [[0.5, 0.22], [0.5, H - 0.17]], 0.012, '#5a5a5a');
      for (let i = 0; i < 4; i++) dot(ctx, 0.5, 0.29 + i * 0.1, 0.032, Y);
      // reflective stripes
      for (const sd of [-1, 1]) {
        ctx.fillStyle = '#d9d9d0';
        ctx.fillRect(sd < 0 ? 0.08 : 0.67, 0.5, 0.25, 0.03);
      }
      belt(ctx, H, H - 0.15, '#c8201a', Y);
    }),
  },
  {
    id: 'ranger-cape',
    name: 'Ranger Cape',
    inspiredBy: 'forest ranger torso with zig-zag collar cape',
    suggested: colours(C(40, 127, 71), C(196, 40, 28), BLACK, BLACK),
    draw: unit((ctx, H) => {
      // shoulder cape with zig-zag hem
      const pts: Pt[] = [[0, 0], [1, 0], [1, 0.22]];
      const n = 7;
      for (let i = 0; i <= n * 2; i++) {
        const x = 1 - i / (n * 2);
        const y = i % 2 === 0 ? 0.24 + 0.1 * Math.sin((Math.PI * i) / (n * 2)) : 0.32 + 0.1 * Math.sin((Math.PI * i) / (n * 2));
        pts.push([x, y]);
      }
      pts.push([0, 0.22]);
      poly(ctx, pts);
      fs(ctx, '#a83226', OUT, 0.01);
      // neck tie cord
      seg(ctx, [[0.46, 0.1], [0.5, 0.16], [0.54, 0.1]], 0.012, '#f2c230');
      belt(ctx, H, H - 0.15, '#1d1d1d', '#a8d8a0');
    }),
  },
  {
    id: 'ranger-laced',
    name: 'Ranger Laced',
    inspiredBy: 'forest ranger torso with laced collar and pouch',
    suggested: colours(C(40, 127, 71), C(40, 127, 71), BLACK, C(106, 70, 40)),
    draw: unit((ctx, H) => {
      // V neck showing a pale undershirt
      poly(ctx, [[0.38, 0.06], [0.62, 0.06], [0.5, 0.34]]);
      fs(ctx, '#f2d36a', OUT, 0.012);
      // laces
      for (let i = 0; i < 3; i++) {
        const y = 0.12 + i * 0.06;
        const half = 0.1 - i * 0.03;
        seg(ctx, [[0.5 - half, y], [0.5 + half, y + 0.05]], 0.01, OUT);
        seg(ctx, [[0.5 + half, y], [0.5 - half, y + 0.05]], 0.01, OUT);
      }
      // bow
      ctx.fillStyle = OUT;
      poly(ctx, [[0.5, 0.33], [0.45, 0.3], [0.45, 0.36]]);
      ctx.fill();
      poly(ctx, [[0.5, 0.33], [0.55, 0.3], [0.55, 0.36]]);
      ctx.fill();
      // coin pouch hanging from the belt
      ctx.beginPath();
      ctx.moveTo(0.22, 0.56);
      ctx.quadraticCurveTo(0.14, 0.64, 0.18, 0.7);
      ctx.lineTo(0.32, 0.7);
      ctx.quadraticCurveTo(0.36, 0.62, 0.28, 0.56);
      ctx.closePath();
      fs(ctx, '#8a5a30', OUT, 0.01);
      seg(ctx, [[0.21, 0.58], [0.29, 0.58]], 0.012, OUT);
      belt(ctx, H, H - 0.15, '#1d1d1d', '#f2c230');
    }),
  },
  {
    id: 'mars-miner',
    name: 'Mars Miner',
    inspiredBy: 'mars mining harness torso',
    suggested: colours(WHITE, WHITE, WHITE, WHITE),
    draw: unit((ctx, H) => {
      const O = '#f07a1a';
      const G = '#8a9098';
      // harness straps from the shoulders
      for (const sd of [-1, 1]) {
        seg(ctx, [[0.5 + sd * 0.22, 0.04], [0.5 + sd * 0.14, 0.3], [0.5 + sd * 0.16, H]], 0.05, OUT);
        seg(ctx, [[0.5 + sd * 0.22, 0.04], [0.5 + sd * 0.14, 0.3], [0.5 + sd * 0.16, H]], 0.035, G);
      }
      // orange chest vest: octagonal plate
      poly(ctx, [[0.36, 0.22], [0.64, 0.22], [0.72, 0.32], [0.72, 0.52], [0.62, 0.62], [0.38, 0.62], [0.28, 0.52], [0.28, 0.32]]);
      fs(ctx, O, OUT, 0.014);
      // planet-ring badge of our own
      dot(ctx, 0.5, 0.42, 0.075, '#ffd9a0');
      ctx.beginPath();
      ctx.ellipse(0.5, 0.42, 0.12, 0.035, -0.35, 0, Math.PI * 2);
      fs(ctx, null, OUT, 0.014);
      dot(ctx, 0.48, 0.4, 0.02, O, null);
      // zip/air hose from the neck
      seg(ctx, [[0.5, 0.06], [0.5, 0.22]], 0.03, OUT);
      seg(ctx, [[0.5, 0.06], [0.5, 0.22]], 0.016, G);
      // gadgets on the belt line
      for (const [x, lamp] of [[0.14, '#3fc04a'], [0.78, '#e33']] as [number, string][]) {
        ctx.beginPath();
        ctx.roundRect(x, 0.6, 0.09, 0.13, 0.015);
        fs(ctx, '#4a4f56', OUT, 0.01);
        dot(ctx, x + 0.045, 0.635, 0.014, lamp, null);
        ctx.fillStyle = '#c8ccd2';
        ctx.fillRect(x + 0.02, 0.665, 0.05, 0.012);
        ctx.fillRect(x + 0.02, 0.69, 0.05, 0.012);
      }
    }),
  },
  {
    id: 'pirate-captain',
    name: 'Pirate Captain',
    inspiredBy: 'pirate captain coat torso',
    suggested: colours(C(30, 32, 48), C(30, 32, 48), BLACK, BLACK),
    draw: unit((ctx, H) => {
      const Gd = '#e8b828';
      // red waistcoat panel
      poly(ctx, [[0.38, 0.12], [0.62, 0.12], [0.6, H], [0.4, H]]);
      fs(ctx, '#b81e22', OUT, 0.01);
      for (let i = 0; i < 4; i++) {
        dot(ctx, 0.45, 0.36 + i * 0.1, 0.016, Gd);
        dot(ctx, 0.55, 0.36 + i * 0.1, 0.016, Gd);
      }
      // coat lapels with gold trim
      const lap: Pt[] = [[0.3, 0.06], [0.38, 0.1], [0.42, 0.42], [0.4, H], [0.3, H]];
      for (const p of [lap, mirror(lap)]) {
        poly(ctx, p);
        fs(ctx, null, Gd, 0.02);
      }
      // white cravat: a tapering cascade with scalloped edges
      ctx.beginPath();
      ctx.moveTo(0.42, 0.06);
      ctx.lineTo(0.58, 0.06);
      for (let i = 0; i < 4; i++) {
        const y = 0.1 + i * 0.065;
        const r = 0.085 - i * 0.012;
        ctx.quadraticCurveTo(0.5 + r + 0.03, y, 0.5 + r - 0.02, y + 0.05);
      }
      ctx.lineTo(0.5, 0.4);
      for (let i = 3; i >= 0; i--) {
        const y = 0.1 + i * 0.065;
        const r = 0.085 - i * 0.012;
        ctx.quadraticCurveTo(0.5 - r - 0.03, y + 0.05, 0.5 - r, y);
      }
      ctx.closePath();
      fs(ctx, '#f8f6ee', OUT, 0.01);
      for (let i = 0; i < 3; i++) seg(ctx, [[0.46 + i * 0.01, 0.15 + i * 0.065], [0.54 - i * 0.01, 0.15 + i * 0.065]], 0.007, '#a8a8a0');
      // sash
      poly(ctx, [[0.06, H - 0.18], [0.94, H - 0.2], [0.94, H - 0.12], [0.06, H - 0.1]]);
      fs(ctx, '#b81e22', OUT, 0.01);
      ctx.beginPath();
      ctx.roundRect(0.45, H - 0.2, 0.1, 0.1, 0.015);
      fs(ctx, Gd, OUT, 0.01);
    }),
  },
  {
    id: 'pirate-stripes',
    name: 'Pirate Stripes',
    inspiredBy: 'pirate striped shirt with vest torso',
    suggested: colours(C(30, 90, 168), C(30, 90, 168), C(30, 90, 168), WHITE),
    draw: unit((ctx, H) => {
      // striped shirt in a V between vest fronts
      ctx.save();
      poly(ctx, [[0.32, 0.06], [0.68, 0.06], [0.58, H - 0.15], [0.42, H - 0.15]]);
      ctx.fillStyle = '#f6f6f2';
      ctx.fill();
      ctx.clip();
      ctx.fillStyle = '#d42a1e';
      for (let y = 0.1; y < H; y += 0.08) ctx.fillRect(0, y, 1, 0.04);
      ctx.restore();
      // vest edges with yellow piping and toggles
      for (const sd of [-1, 1]) {
        seg(ctx, [[0.5 + sd * 0.18, 0.06], [0.5 + sd * 0.08, H - 0.15]], 0.025, '#f2c230');
        for (let i = 0; i < 3; i++) {
          const y = 0.18 + i * 0.12;
          const x = 0.5 + sd * (0.17 - (y / H) * 0.1);
          seg(ctx, [[x, y], [x + sd * 0.07, y]], 0.018, '#f2c230');
        }
      }
      belt(ctx, H, H - 0.15, '#9a5a2a', '#f2c230');
    }),
  },
  {
    id: 'patrol',
    name: 'Patrol Officer',
    inspiredBy: 'police jacket torso',
    suggested: colours(BLACK, BLACK, BLACK, BLACK),
    draw: unit((ctx, H) => {
      const S = '#c8ccd2';
      // shirt collar + tie
      poly(ctx, [[0.38, 0.06], [0.62, 0.06], [0.5, 0.26]]);
      fs(ctx, '#e6e8ec', OUT, 0.01);
      poly(ctx, [[0.48, 0.1], [0.52, 0.1], [0.535, 0.22], [0.5, 0.26], [0.465, 0.22]]);
      fs(ctx, '#3a3e48', null);
      // jacket lapels
      const lap: Pt[] = [[0.36, 0.05], [0.5, 0.27], [0.4, 0.3], [0.33, 0.12]];
      poly(ctx, lap);
      fs(ctx, null, S, 0.012);
      poly(ctx, mirror(lap));
      fs(ctx, null, S, 0.012);
      // zip line + buttons
      seg(ctx, [[0.5, 0.28], [0.5, H]], 0.012, S);
      for (let i = 0; i < 3; i++) dot(ctx, 0.46, 0.38 + i * 0.11, 0.015, S, null);
      // pocket on the viewer's left
      poly(ctx, [[0.18, 0.4], [0.36, 0.4], [0.36, 0.56], [0.18, 0.56]]);
      fs(ctx, null, S, 0.012);
      poly(ctx, [[0.17, 0.4], [0.37, 0.4], [0.37, 0.45], [0.27, 0.47], [0.17, 0.45]]);
      fs(ctx, null, S, 0.012);
      dot(ctx, 0.27, 0.45, 0.01, S, null);
      // eight-point badge on the viewer's right
      const pts: Pt[] = [];
      for (let k = 0; k < 16; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 8;
        const r = k % 2 ? 0.05 : 0.09;
        pts.push([0.7 + r * Math.cos(a), 0.4 + r * Math.sin(a)]);
      }
      poly(ctx, pts);
      fs(ctx, '#e8e8ea', '#8a8e96', 0.008);
      oct(ctx, 0.7, 0.4, 0.034);
      fs(ctx, '#2a5fb0', null);
    }),
  },
  {
    id: 'wrap-robe',
    name: 'Wrapped Robe',
    inspiredBy: 'wrapped robe torso with belt',
    suggested: colours(C(222, 198, 156), C(222, 198, 156), C(124, 92, 70), C(222, 198, 156)),
    draw: unit((ctx, H) => {
      const D = '#5a3a20';
      // under-layer peeking at the neck
      poly(ctx, [[0.4, 0.06], [0.6, 0.06], [0.5, 0.24]]);
      fs(ctx, '#f0dfb8', null);
      // crossing robe folds
      seg(ctx, [[0.62, 0.05], [0.42, H - 0.2]], 0.02, D);
      seg(ctx, [[0.36, 0.05], [0.56, 0.4]], 0.02, D);
      seg(ctx, [[0.3, 0.06], [0.24, 0.4], [0.26, H - 0.2]], 0.012, D);
      seg(ctx, [[0.7, 0.06], [0.74, 0.4], [0.72, H - 0.2]], 0.012, D);
      seg(ctx, [[0.18, 0.2], [0.2, 0.45]], 0.01, D);
      seg(ctx, [[0.82, 0.2], [0.8, 0.45]], 0.01, D);
      // wide belt with a small brass clasp
      ctx.fillStyle = '#7a4a26';
      ctx.fillRect(0, H - 0.2, 1, 0.08);
      seg(ctx, [[0, H - 0.2], [1, H - 0.2]], 0.008, OUT);
      seg(ctx, [[0, H - 0.12], [1, H - 0.12]], 0.008, OUT);
      ctx.beginPath();
      ctx.roundRect(0.46, H - 0.185, 0.08, 0.05, 0.01);
      fs(ctx, '#c89a40', OUT, 0.008);
    }),
  },
  {
    id: 'royal-lion',
    name: 'Royal Lion',
    inspiredBy: 'royal lion shield torso',
    suggested: colours(C(196, 40, 28), WHITE, BLACK, BLACK),
    draw: unit((ctx) => {
      shield(ctx, 0.5, 0.17, 0.44, 0.56);
      fs(ctx, '#f2f2f0', '#2a5fb0', 0.035);
      shield(ctx, 0.5, 0.17, 0.44, 0.56);
      fs(ctx, null, OUT, 0.008);
      // lion head: octagonal mane of gold rays around a round face
      const cx = 0.5;
      const cy = 0.4;
      ctx.translate(cx, cy + 0.02);
      ctx.scale(1.2, 1.2);
      ctx.translate(-cx, -cy);
      const rays: Pt[] = [];
      for (let k = 0; k < 16; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 8;
        const r = k % 2 ? 0.1 : 0.14;
        rays.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      poly(ctx, rays);
      fs(ctx, '#e8a020', OUT, 0.01);
      oct(ctx, cx, cy + 0.005, 0.085);
      fs(ctx, '#f6cc4a', OUT, 0.01);
      // ears
      dot(ctx, cx - 0.06, cy - 0.07, 0.02, '#f6cc4a');
      dot(ctx, cx + 0.06, cy - 0.07, 0.02, '#f6cc4a');
      // eyes, nose, muzzle
      ctx.fillStyle = OUT;
      poly(ctx, [[cx - 0.05, cy - 0.025], [cx - 0.02, cy - 0.015], [cx - 0.045, cy - 0.005]]);
      ctx.fill();
      poly(ctx, [[cx + 0.05, cy - 0.025], [cx + 0.02, cy - 0.015], [cx + 0.045, cy - 0.005]]);
      ctx.fill();
      poly(ctx, [[cx - 0.022, cy + 0.015], [cx + 0.022, cy + 0.015], [cx, cy + 0.04]]);
      ctx.fill();
      seg(ctx, [[cx, cy + 0.04], [cx, cy + 0.055], [cx - 0.03, cy + 0.065]], 0.008, OUT);
      seg(ctx, [[cx, cy + 0.055], [cx + 0.03, cy + 0.065]], 0.008, OUT);
      // little crown on top
      poly(ctx, [[cx - 0.05, cy - 0.15], [cx - 0.05, cy - 0.2], [cx - 0.025, cy - 0.17], [cx, cy - 0.21], [cx + 0.025, cy - 0.17], [cx + 0.05, cy - 0.2], [cx + 0.05, cy - 0.15]]);
      fs(ctx, '#f2c230', OUT, 0.008);
    }),
  },
];
