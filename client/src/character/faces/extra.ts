/**
 * Faces evoking a few well-known internet-era face styles the owner pointed at: a smug
 * half-lidded smirk, a cute big-eyed face with blush, and a dramatic high-contrast stencil face.
 * Original drawings (own proportions and shapes), drawn in unit space and scaled to the canvas.
 */
import { FaceDesign, FaceOptions, ink } from '../catalog';

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

function unit(ctx: Ctx, s: number, o: FaceOptions, draw: (k: ReturnType<typeof ink>, hi: string) => void) {
  ctx.save();
  ctx.scale(s, s);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // highlight colour: the opposite of the ink
  draw(ink(o), o.inverted ? '#141414' : '#ffffff');
  ctx.restore();
}

function poly(ctx: Ctx, pts: Pt[], fill: string) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function stroke(ctx: Ctx, w: number, color: string, path: (ctx: Ctx) => void) {
  ctx.beginPath();
  path(ctx);
  ctx.lineWidth = w;
  ctx.strokeStyle = color;
  ctx.stroke();
}

/** Mirror helper: x' = 1 - x for the right side. */
const mx = (p: Pt, right: boolean): Pt => (right ? [1 - p[0], p[1]] : p);

export const EXTRA_FACES: FaceDesign[] = [
  {
    id: 'smug',
    name: 'Smug',
    inspiredBy: 'a well-known smug half-lidded internet face',
    draw(ctx, s, o) {
      unit(ctx, s, o, (k, hi) => {
        for (const right of [false, true]) {
          const lift = right ? -0.015 : 0; // one brow a touch higher: knowing look
          // thick tapered brow
          const b = (p: Pt): Pt => mx([p[0], p[1] + lift], right);
          ctx.beginPath();
          ctx.moveTo(...b([0.22, 0.36]));
          ctx.quadraticCurveTo(...b([0.32, 0.25]), ...b([0.46, 0.315]));
          ctx.lineTo(...b([0.455, 0.34]));
          ctx.quadraticCurveTo(...b([0.33, 0.31]), ...b([0.22, 0.36]));
          ctx.fillStyle = k.fill;
          ctx.fill();
          // half-closed eye: iris under a heavy upper lid, thin lower lid
          const c = mx([0.36, 0.445], right);
          ctx.fillStyle = k.fill;
          ctx.beginPath();
          ctx.arc(c[0], c[1], 0.033, 0, Math.PI * 2);
          ctx.fill();
          if (!o.noShine) {
            ctx.fillStyle = hi;
            ctx.beginPath();
            ctx.arc(c[0] + 0.012, c[1] - 0.004, 0.009, 0, Math.PI * 2);
            ctx.fill();
          }
          stroke(ctx, 0.026, k.line, (g) => {
            g.moveTo(...mx([0.27, 0.448], right));
            g.quadraticCurveTo(...mx([0.36, 0.405], right), ...mx([0.45, 0.442], right));
          });
          stroke(ctx, 0.012, k.line, (g) => {
            g.moveTo(...mx([0.3, 0.478], right));
            g.quadraticCurveTo(...mx([0.37, 0.49], right), ...mx([0.43, 0.474], right));
          });
        }
        // long sideways smirk, rising at the right, plus a separate cheek crease
        stroke(ctx, 0.02, k.line, (g) => {
          g.moveTo(0.28, 0.665);
          g.quadraticCurveTo(0.5, 0.69, 0.66, 0.655);
          g.quadraticCurveTo(0.7, 0.645, 0.73, 0.615);
        });
        stroke(ctx, 0.014, k.line, (g) => {
          g.moveTo(0.76, 0.55);
          g.quadraticCurveTo(0.73, 0.64, 0.7, 0.73);
        });
      });
    },
  },
  {
    id: 'cutie',
    name: 'Cutie',
    inspiredBy: 'a cute big-eyed face with blush and a cat mouth',
    draw(ctx, s, o) {
      unit(ctx, s, o, (k) => {
        // soft pink blush under the eyes
        ctx.fillStyle = o.inverted ? 'rgba(255,150,220,0.85)' : 'rgba(255,120,220,0.85)';
        for (const x of [0.24, 0.76]) {
          ctx.beginPath();
          ctx.ellipse(x, 0.6, 0.075, 0.04, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // big tall oval eyes
        ctx.fillStyle = k.fill;
        for (const x of [0.29, 0.71]) {
          ctx.beginPath();
          ctx.ellipse(x, 0.43, 0.068, 0.11, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // thin arched brows, set high
        for (const right of [false, true]) {
          stroke(ctx, 0.022, k.line, (g) => {
            g.moveTo(...mx([0.17, 0.26], right));
            g.quadraticCurveTo(...mx([0.27, 0.19], right), ...mx([0.38, 0.245], right));
          });
        }
        // little 'w' cat mouth
        stroke(ctx, 0.016, k.line, (g) => {
          g.moveTo(0.43, 0.6);
          g.quadraticCurveTo(0.465, 0.64, 0.5, 0.605);
          g.quadraticCurveTo(0.535, 0.64, 0.57, 0.6);
        });
      });
    },
  },
  {
    id: 'stencil-stare',
    name: 'Stencil Stare',
    inspiredBy: 'a dramatic high-contrast stencil-style face',
    draw(ctx, s, o) {
      unit(ctx, s, o, (k, hi) => {
        const F = k.fill;
        for (const right of [false, true]) {
          const m = (p: Pt) => mx(p, right);
          // heavy angular brow, thicker toward the middle
          poly(ctx, [m([0.12, 0.2]), m([0.3, 0.16]), m([0.42, 0.19]), m([0.43, 0.24]), m([0.33, 0.22]), m([0.17, 0.25])], F);
          // eye: thick upper lid sweeping out, dark iris, short lower-lid dashes
          poly(ctx, [m([0.15, 0.31]), m([0.27, 0.27]), m([0.4, 0.29]), m([0.42, 0.32]), m([0.3, 0.3]), m([0.18, 0.33])], F);
          ctx.fillStyle = F;
          ctx.beginPath();
          ctx.arc(...m([0.29, 0.33]), 0.04, 0, Math.PI * 2);
          ctx.fill();
          if (!o.noShine) {
            ctx.fillStyle = hi;
            ctx.beginPath();
            ctx.arc(...m([0.305, 0.32]), 0.01, 0, Math.PI * 2);
            ctx.fill();
          }
          poly(ctx, [m([0.13, 0.4]), m([0.26, 0.385]), m([0.27, 0.4]), m([0.14, 0.41])], F);
          poly(ctx, [m([0.3, 0.405]), m([0.36, 0.4]), m([0.36, 0.41]), m([0.3, 0.415])], F);
        }
        // shadow down one side of the nose bridge, then the nostril shape
        poly(ctx, [[0.5, 0.22], [0.55, 0.23], [0.56, 0.36], [0.6, 0.44], [0.57, 0.47], [0.53, 0.42], [0.5, 0.33]], F);
        poly(ctx, [[0.53, 0.5], [0.56, 0.53], [0.6, 0.59], [0.55, 0.65], [0.48, 0.63], [0.44, 0.6], [0.4, 0.6], [0.42, 0.57], [0.48, 0.58], [0.54, 0.56]], F);
        // mouth line with a slight dip, and a short chin shadow
        stroke(ctx, 0.016, k.line, (g) => {
          g.moveTo(0.3, 0.735);
          g.quadraticCurveTo(0.42, 0.765, 0.52, 0.75);
          g.quadraticCurveTo(0.62, 0.74, 0.71, 0.745);
        });
        poly(ctx, [[0.41, 0.87], [0.5, 0.86], [0.59, 0.865], [0.57, 0.885], [0.5, 0.88], [0.42, 0.89]], F);
      });
    },
  },
];
