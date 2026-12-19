import { defaultSurfaces } from '../brick';
import { World } from '../world';

/** A square baseplate of locked plates (32-stud tiles, like File > New), centred on the origin. */
export function baseplate(o: { size: number; color: number }): World {
  const w = new World();
  const half = Math.floor(o.size / 2);
  const tile = 32;
  for (let x = -half; x < o.size - half; x += tile)
    for (let z = -half; z < o.size - half; z += tile) {
      const sx = Math.min(tile, o.size - half - x);
      const sz = Math.min(tile, o.size - half - z);
      w.add({ type: 'plate', x, y: 0, z, sx, sy: 1, sz, rot: 0, color: o.color, opacity: 1, surfaces: defaultSurfaces(), locked: true });
    }
  return w;
}
