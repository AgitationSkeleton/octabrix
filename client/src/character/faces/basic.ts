/**
 * Base smiley faces. "Classic" matches the concept art: two tall rounded eyes and an open D-shaped
 * smile with a tongue. All drawn procedurally; every face supports inverted contrast via ink().
 */
import { FaceDesign, FaceOptions, ink } from '../catalog';

type Ctx = CanvasRenderingContext2D;

function capsule(ctx: Ctx, cx: number, cy: number, w: number, h: number) {
  const r = w / 2;
  ctx.beginPath();
  ctx.moveTo(cx - r, cy - h / 2 + r);
  ctx.arc(cx, cy - h / 2 + r, r, Math.PI, 0);
  ctx.lineTo(cx + r, cy + h / 2 - r);
  ctx.arc(cx, cy + h / 2 - r, r, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
}

function dot(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

/** Open smile: flat top edge, round bottom, tongue in the bottom. */
function openSmile(ctx: Ctx, s: number, o: FaceOptions, cx: number, top: number, w: number, depth: number) {
  const k = ink(o);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, top);
  ctx.lineTo(cx + w / 2, top);
  ctx.bezierCurveTo(cx + w / 2, top + depth * 1.3, cx - w / 2, top + depth * 1.3, cx - w / 2, top);
  ctx.closePath();
  ctx.fillStyle = k.mouth;
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = k.tongue;
  ctx.beginPath();
  ctx.ellipse(cx, top + depth * 1.0, w * 0.28, depth * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  void s;
}

function arcSmile(ctx: Ctx, o: FaceOptions, cx: number, cy: number, r: number, from: number, to: number, width: number) {
  ctx.strokeStyle = ink(o).line;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, r, from, to);
  ctx.stroke();
}

function line(ctx: Ctx, o: FaceOptions, x0: number, y0: number, x1: number, y1: number, width: number) {
  ctx.strokeStyle = ink(o).line;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

const E = { y: 0.4, dx: 0.13, w: 0.07, h: 0.15 }; // eye placement as fractions of the canvas

export const BASIC_FACES: FaceDesign[] = [
  {
    id: 'classic',
    name: 'Classic Smile',
    draw(ctx, s, o) {
      ctx.fillStyle = ink(o).fill;
      capsule(ctx, s * (0.5 - E.dx), s * E.y, s * E.w, s * E.h);
      capsule(ctx, s * (0.5 + E.dx), s * E.y, s * E.w, s * E.h);
      openSmile(ctx, s, o, s * 0.5, s * 0.58, s * 0.3, s * 0.13);
    },
  },
  {
    id: 'content',
    name: 'Content',
    draw(ctx, s, o) {
      ctx.fillStyle = ink(o).fill;
      capsule(ctx, s * (0.5 - E.dx), s * E.y, s * E.w, s * E.h);
      capsule(ctx, s * (0.5 + E.dx), s * E.y, s * E.w, s * E.h);
      arcSmile(ctx, o, s * 0.5, s * 0.5, s * 0.15, Math.PI * 0.18, Math.PI * 0.82, s * 0.035);
    },
  },
  {
    id: 'neutral',
    name: 'Neutral',
    draw(ctx, s, o) {
      ctx.fillStyle = ink(o).fill;
      capsule(ctx, s * (0.5 - E.dx), s * E.y, s * E.w, s * E.h);
      capsule(ctx, s * (0.5 + E.dx), s * E.y, s * E.w, s * E.h);
      line(ctx, o, s * 0.4, s * 0.64, s * 0.6, s * 0.64, s * 0.035);
    },
  },
  {
    id: 'surprised',
    name: 'Surprised',
    draw(ctx, s, o) {
      const k = ink(o);
      ctx.fillStyle = k.fill;
      capsule(ctx, s * (0.5 - E.dx), s * (E.y - 0.02), s * E.w, s * (E.h + 0.03));
      capsule(ctx, s * (0.5 + E.dx), s * (E.y - 0.02), s * E.w, s * (E.h + 0.03));
      ctx.fillStyle = k.mouth;
      ctx.beginPath();
      ctx.ellipse(s * 0.5, s * 0.66, s * 0.045, s * 0.06, 0, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    id: 'laugh',
    name: 'Laugh',
    draw(ctx, s, o) {
      // squeezed-shut eyes: little chevrons
      const w = s * 0.035;
      for (const side of [-1, 1]) {
        const cx = s * (0.5 + side * E.dx);
        line(ctx, o, cx - side * s * 0.06, s * (E.y - 0.05), cx + side * s * 0.03, s * E.y, w);
        line(ctx, o, cx + side * s * 0.03, s * E.y, cx - side * s * 0.06, s * (E.y + 0.05), w);
      }
      openSmile(ctx, s, o, s * 0.5, s * 0.56, s * 0.34, s * 0.16);
    },
  },
  {
    id: 'wink',
    name: 'Wink',
    draw(ctx, s, o) {
      ctx.fillStyle = ink(o).fill;
      capsule(ctx, s * (0.5 - E.dx), s * E.y, s * E.w, s * E.h);
      arcSmile(ctx, o, s * (0.5 + E.dx), s * (E.y + 0.03), s * 0.05, Math.PI * 1.1, Math.PI * 1.9, s * 0.032);
      openSmile(ctx, s, o, s * 0.52, s * 0.58, s * 0.26, s * 0.11);
    },
  },
  {
    id: 'dots',
    name: 'Dot Eyes',
    draw(ctx, s, o) {
      ctx.fillStyle = ink(o).fill;
      dot(ctx, s * 0.4, s * 0.43, s * 0.035);
      dot(ctx, s * 0.6, s * 0.43, s * 0.035);
      arcSmile(ctx, o, s * 0.5, s * 0.48, s * 0.14, Math.PI * 0.22, Math.PI * 0.78, s * 0.03);
    },
  },
  {
    id: 'grumpy',
    name: 'Grumpy',
    draw(ctx, s, o) {
      ctx.fillStyle = ink(o).fill;
      capsule(ctx, s * (0.5 - E.dx), s * (E.y + 0.01), s * E.w, s * (E.h - 0.03));
      capsule(ctx, s * (0.5 + E.dx), s * (E.y + 0.01), s * E.w, s * (E.h - 0.03));
      line(ctx, o, s * 0.31, s * 0.28, s * 0.43, s * 0.32, s * 0.03);
      line(ctx, o, s * 0.69, s * 0.28, s * 0.57, s * 0.32, s * 0.03);
      arcSmile(ctx, o, s * 0.5, s * 0.76, s * 0.12, Math.PI * 1.25, Math.PI * 1.75, s * 0.035);
    },
  },
  {
    id: 'blush',
    name: 'Blushing',
    draw(ctx, s, o) {
      const k = ink(o);
      ctx.fillStyle = k.blush;
      dot(ctx, s * 0.3, s * 0.55, s * 0.05);
      dot(ctx, s * 0.7, s * 0.55, s * 0.05);
      ctx.fillStyle = k.fill;
      capsule(ctx, s * (0.5 - E.dx), s * E.y, s * E.w, s * E.h);
      capsule(ctx, s * (0.5 + E.dx), s * E.y, s * E.w, s * E.h);
      arcSmile(ctx, o, s * 0.5, s * 0.52, s * 0.1, Math.PI * 0.2, Math.PI * 0.8, s * 0.032);
    },
  },
];
