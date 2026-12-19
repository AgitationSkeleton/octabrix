/**
 * Decorations for special bricks that change while playing, so they cannot live in the merged
 * chunk meshes: the spinning item over an item pickup (hidden while it regenerates) and the glowing
 * cross on a health pad (green when ready, red while recharging).
 *
 * Lava, water, teleporters, jump pads and spawns are drawn by the chunk mesher and the shader
 * (aFx attribute); seats get their backrest from the mesher.
 *
 * Re-syncs with the world only when World.specialsVersion changes, so the per-frame cost is one
 * pass over the (few) decorations.
 */
import * as THREE from 'three';
import { Brick, PLATE_HEIGHT, footprint } from '../world/brick';
import { World } from '../world/world';
import { prop } from '../world/specials';
import { accessoryById } from '../character/registry';

interface Deco {
  key: string;
  obj: THREE.Object3D;
  kind: 'pickup' | 'healpad';
  /** Pickup: the spinning holder. Heal pad: the cross material. */
  spin?: THREE.Object3D;
  mat?: THREE.MeshBasicMaterial;
  baseY: number;
}

export interface DecoState {
  /** False while a pickup is regenerating. */
  pickupReady(id: number): boolean;
  /** False while a health pad is recharging. */
  padReady(id: number): boolean;
}

const READY = new THREE.Color(0.2, 0.95, 0.3);
const COOLING = new THREE.Color(0.95, 0.15, 0.1);

export class SpecialsRenderer {
  readonly group = new THREE.Group();
  private decos = new Map<number, Deco>();
  private version = -1;
  private crossGeo: THREE.BufferGeometry;
  private t = 0;

  constructor(
    private world: World,
    private opaqueMat: THREE.Material,
    private alphaMat: THREE.Material,
  ) {
    // a plus sign, one unit across, lying flat
    const a = new THREE.BoxGeometry(1, 0.06, 0.32);
    const b = new THREE.BoxGeometry(0.32, 0.06, 1);
    const pa = [...(a.getAttribute('position').array as Float32Array), ...(b.getAttribute('position').array as Float32Array)];
    const ia = [...(a.index!.array as Uint16Array)];
    const n = a.getAttribute('position').count;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pa, 3));
    g.setIndex([...ia, ...ia.map((i) => i + n)]);
    this.crossGeo = g;
  }

  private keyOf(b: Brick) {
    return `${b.kind}|${b.x},${b.y},${b.z}|${b.sx},${b.sy},${b.sz},${b.rot}|${JSON.stringify(b.props ?? {})}`;
  }

  private sync() {
    const seen = new Set<number>();
    for (const b of this.world.specials.values()) {
      if (b.kind !== 'pickup' && b.kind !== 'healpad') continue;
      seen.add(b.id);
      const key = this.keyOf(b);
      const cur = this.decos.get(b.id);
      if (cur && cur.key === key) continue;
      if (cur) this.dispose(cur);
      const d = b.kind === 'pickup' ? this.makePickup(b, key) : this.makePad(b, key);
      if (d) {
        this.decos.set(b.id, d);
        this.group.add(d.obj);
      } else this.decos.delete(b.id);
    }
    for (const [id, d] of this.decos)
      if (!seen.has(id)) {
        this.dispose(d);
        this.decos.delete(id);
      }
  }

  private top(b: Brick): THREE.Vector3 {
    const [fx, fy, fz] = footprint(b);
    return new THREE.Vector3(b.x + fx / 2, (b.y + fy) * PLATE_HEIGHT, b.z + fz / 2);
  }

  private makePickup(b: Brick, key: string): Deco | null {
    const acc = accessoryById(String(prop<string>(b, 'item')));
    if (!acc) return null;
    const holder = new THREE.Group();
    const spin = new THREE.Group();
    const inner = new THREE.Group();
    for (const g of acc.build({ studs3d: false, bevels: true })) {
      const col = g.getAttribute('aColor');
      const transparent = !!col && col.count > 0 && col.getW(0) < 0.99;
      inner.add(new THREE.Mesh(g, transparent ? this.alphaMat : this.opaqueMat));
    }
    // centre the model on its bounding box and scale the longest side to about 3 studs
    const box = new THREE.Box3().setFromObject(inner);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    inner.position.sub(c);
    const s = 3 / Math.max(size.x, size.y, size.z, 0.01);
    spin.scale.setScalar(Math.min(s, 2.5));
    spin.add(inner);
    // tip long weapons upright-ish so they read from afar
    spin.rotation.z = 0.35;
    holder.add(spin);
    const p = this.top(b);
    const baseY = p.y + 2;
    holder.position.set(p.x, baseY, p.z);
    return { key, obj: holder, kind: 'pickup', spin, baseY };
  }

  private makePad(b: Brick, key: string): Deco {
    const mat = new THREE.MeshBasicMaterial({ color: READY.clone() });
    const m = new THREE.Mesh(this.crossGeo, mat);
    const [fx, , fz] = footprint(b);
    const p = this.top(b);
    m.scale.set(Math.min(fx, fz) * 0.7, 1, Math.min(fx, fz) * 0.7);
    m.position.set(p.x, p.y + 0.03, p.z);
    return { key, obj: m, kind: 'healpad', mat, baseY: p.y };
  }

  private dispose(d: Deco) {
    this.group.remove(d.obj);
    d.mat?.dispose();
    d.obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry !== this.crossGeo) m.geometry.dispose();
    });
  }

  update(dt: number, state: DecoState) {
    if (this.world.specialsVersion !== this.version) {
      this.version = this.world.specialsVersion;
      this.sync();
    }
    this.t += dt;
    for (const [id, d] of this.decos) {
      if (d.kind === 'pickup') {
        d.obj.visible = state.pickupReady(id);
        d.spin!.rotation.y = this.t * 1.8;
        d.obj.position.y = d.baseY + 0.35 * Math.sin(this.t * 2.2 + id);
      } else {
        d.mat!.color.copy(state.padReady(id) ? READY : COOLING);
      }
    }
  }

  /** Test hook: what the decorations show. */
  describe() {
    return [...this.decos.entries()].map(([id, d]) => ({ id, kind: d.kind, visible: d.obj.visible, color: d.mat ? d.mat.color.getHexString(THREE.LinearSRGBColorSpace) : null }));
  }
}
