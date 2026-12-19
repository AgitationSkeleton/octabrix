/** Base torso prints. The octagon emblem is from the project's own concept art. */
import { TorsoPrint } from '../catalog';

function octagon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export const BASIC_PRINTS: TorsoPrint[] = [
  {
    id: 'octagon',
    name: 'Octagon Emblem',
    draw(ctx, w, h) {
      // an embossed-looking octagon: dark lower-right edge, light upper-left edge
      const cx = w / 2;
      const cy = h * 0.42;
      const r = h * 0.2;
      ctx.lineWidth = h * 0.035;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      octagon(ctx, cx + 2, cy + 2, r);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      octagon(ctx, cx - 1.5, cy - 1.5, r);
      ctx.stroke();
    },
  },
];
