/**
 * Main-thread side of chunk meshing: mirrors world edits to the mesh worker, batches dirty chunks
 * once per frame, and swaps in finished meshes. Also owns the per-chunk stud lists used by the
 * near-camera 3D stud pass.
 */
import * as THREE from 'three';
import { Brick } from '../world/brick';
import { World, brickBox } from '../world/world';
import { MeshArrays } from './chunkMesher';
import type { FromWorker, ToWorker } from './meshWorker';
import { SHADOW_LAYER } from './shadows';

interface ChunkEntry {
  opaque: THREE.Mesh | null;
  alpha: THREE.Mesh | null;
  studs: Float32Array;
  /** Hinge / motor stubs drawn in this chunk (chunkMesher JOINT_STRIDE floats each). */
  joints: Float32Array;
}

export function toGeometry(m: MeshArrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.nrm, 3));
  g.setAttribute('aTangent', new THREE.BufferAttribute(m.tan, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(m.col, 4, true));
  g.setAttribute('aSurface', new THREE.BufferAttribute(m.surf, 1));
  g.setAttribute('aFaceUV', new THREE.BufferAttribute(m.fuv, 4));
  if (m.fx) g.setAttribute('aFx', new THREE.BufferAttribute(m.fx, 4));
  g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  g.computeBoundingSphere();
  return g;
}

export class ChunkRenderer {
  readonly group = new THREE.Group();
  private chunks = new Map<string, ChunkEntry>();
  private gens = new Map<string, number>();
  private dirty = new Set<string>();
  private worker: Worker;
  private pending = 0;
  /** Bumped whenever any chunk's stud list changes. */
  studsVersion = 0;
  triangles = 0;
  onIdle: (() => void) | null = null;

  constructor(
    private world: World,
    private opaqueMat: THREE.Material,
    private alphaMat: THREE.Material,
  ) {
    this.worker = new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
  }

  private post(msg: ToWorker) {
    this.worker.postMessage(msg);
  }

  /** Replace everything (new level / load). */
  reset() {
    for (const c of this.chunks.values()) this.disposeEntry(c);
    this.chunks.clear();
    this.post({ t: 'reset', palette: this.world.palette, bricks: [...this.world.bricks.values()] });
    for (const k of this.world.chunkKeys()) this.dirty.add(k);
    this.studsVersion++;
  }

  /** Call AFTER world.insert(b). */
  inserted(b: Brick) {
    this.post({ t: 'insert', b: { ...b, surfaces: [...b.surfaces] as Brick['surfaces'] } });
    this.world.affectedChunks(brickBox(b), this.world.chunkKeyOf(b), this.dirty);
  }

  /** Call AFTER world.remove(b.id), with the removed brick. */
  removed(b: Brick) {
    this.post({ t: 'remove', id: b.id });
    this.world.affectedChunks(brickBox(b), this.world.chunkKeyOf(b), this.dirty);
  }

  paletteChanged() {
    this.post({ t: 'palette', palette: this.world.palette });
    for (const k of this.world.chunkKeys()) this.dirty.add(k);
  }

  /** Send this frame's dirty chunks to the worker. */
  flush() {
    if (this.dirty.size === 0) return;
    const jobs = [...this.dirty].map((key) => {
      const gen = (this.gens.get(key) ?? 0) + 1;
      this.gens.set(key, gen);
      return { key, gen };
    });
    this.dirty.clear();
    this.pending += jobs.length;
    this.post({ t: 'mesh', jobs });
  }

  get busy() {
    return this.pending > 0 || this.dirty.size > 0;
  }

  private receive(msg: FromWorker) {
    this.pending--;
    if (msg.gen === this.gens.get(msg.key)) {
      const old = this.chunks.get(msg.key);
      if (old) this.disposeEntry(old);
      const entry: ChunkEntry = { opaque: null, alpha: null, studs: msg.studs, joints: msg.joints };
      if (msg.opaque) {
        entry.opaque = new THREE.Mesh(toGeometry(msg.opaque), this.opaqueMat);
        entry.opaque.layers.enable(SHADOW_LAYER);
        this.triangles += msg.opaque.idx.length / 3;
        this.group.add(entry.opaque);
      }
      if (msg.alpha) {
        entry.alpha = new THREE.Mesh(toGeometry(msg.alpha), this.alphaMat);
        this.triangles += msg.alpha.idx.length / 3;
        this.group.add(entry.alpha);
      }
      if (entry.opaque || entry.alpha || entry.studs.length) this.chunks.set(msg.key, entry);
      else this.chunks.delete(msg.key);
      this.studsVersion++;
    }
    if (this.pending === 0 && this.dirty.size === 0) this.onIdle?.();
  }

  private disposeEntry(c: ChunkEntry) {
    for (const m of [c.opaque, c.alpha]) {
      if (!m) continue;
      this.triangles -= (m.geometry.index?.count ?? 0) / 3;
      m.geometry.dispose();
      this.group.remove(m);
    }
  }

  /** Back-to-front order for transparent chunk meshes. */
  sortTransparent(cam: THREE.Vector3) {
    for (const c of this.chunks.values()) {
      if (c.alpha) c.alpha.renderOrder = 1000 - c.alpha.geometry.boundingSphere!.center.distanceTo(cam);
    }
  }

  /** Every chunk's hinge / motor stub list (tests). */
  *jointLists(): IterableIterator<Float32Array> {
    for (const c of this.chunks.values()) if (c.joints.length) yield c.joints;
  }

  *studLists(): IterableIterator<Float32Array> {
    for (const c of this.chunks.values()) if (c.studs.length) yield c.studs;
  }
}
