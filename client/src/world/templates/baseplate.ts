import { defaultSurfaces } from '../brick';
import { World } from '../world';

/** Baseplate sizes a player may pick (studs each way); Build a Level also takes custom ones in range. */
export const BASEPLATE_MIN = 8;
export const BASEPLATE_MAX = 512;

/** One locked plate as the ground, `size` studs each way, centred on the origin. */
export function baseplate(o: { size: number; color: number }): World {
  const w = new World();
  const size = Math.max(BASEPLATE_MIN, Math.min(BASEPLATE_MAX, Math.round(o.size) || 128));
  const half = Math.floor(size / 2);
  w.add({ type: 'plate', x: -half, y: 0, z: -half, sx: size, sy: 1, sz: size, rot: 0, color: o.color, opacity: 1, surfaces: defaultSurfaces(), locked: true });
  return w;
}

/** Nothing at all: build in the void (in play, there is nothing to stand on until you build it). */
export function voidWorld(): World {
  return new World();
}
