/// <reference lib="webworker" />
/**
 * Mesh worker: keeps a mirror of the world (same insert/remove calls, same order as the main
 * thread) and meshes chunks on request, returning transferable typed arrays.
 */
import { Brick } from '../world/brick';
import { PaletteEntry } from '../world/palette';
import { World } from '../world/world';
import { meshChunk, MeshArrays } from './chunkMesher';

export type ToWorker =
  | { t: 'reset'; palette: PaletteEntry[]; bricks: Brick[] }
  | { t: 'insert'; b: Brick }
  | { t: 'remove'; id: number }
  | { t: 'palette'; palette: PaletteEntry[] }
  | { t: 'mesh'; jobs: { key: string; gen: number }[] };

export type FromWorker = {
  t: 'chunk';
  key: string;
  gen: number;
  opaque: MeshArrays | null;
  alpha: MeshArrays | null;
  studs: Float32Array;
  joints: Float32Array;
};

const world = new World();
const ctx = self as unknown as DedicatedWorkerGlobalScope;

function transferables(m: MeshArrays | null): Transferable[] {
  return m ? [m.pos.buffer, m.nrm.buffer, m.tan.buffer, m.col.buffer, m.surf.buffer, m.fuv.buffer, m.idx.buffer, ...(m.fx ? [m.fx.buffer] : [])] : [];
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  switch (msg.t) {
    case 'reset':
      world.clear();
      world.palette = msg.palette;
      for (const b of msg.bricks) world.insert(b);
      break;
    case 'insert':
      world.insert(msg.b);
      break;
    case 'remove':
      world.remove(msg.id);
      break;
    case 'palette':
      world.palette = msg.palette;
      break;
    case 'mesh':
      for (const job of msg.jobs) {
        const m = meshChunk(world, job.key);
        const reply: FromWorker = { t: 'chunk', key: job.key, gen: job.gen, opaque: m.opaque, alpha: m.alpha, studs: m.studs, joints: m.joints };
        ctx.postMessage(reply, [...transferables(m.opaque), ...transferables(m.alpha), m.studs.buffer, m.joints.buffer]);
      }
      break;
  }
};
