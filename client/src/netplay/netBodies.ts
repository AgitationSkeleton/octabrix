/**
 * Moving brick bodies on a member's screen (docs/research/netcode.md section 3, "Brick physics").
 * Physics runs on the host only. The host says which bricks left the grid as one body
 * (`add(id, ids)`), when a body goes (`del`), when blasted bricks come back (`restore`), and sends
 * body poses in its snapshots. Here the bricks are taken out of the grid, meshed as one group per
 * body and drawn between the poses about 100 ms in the past.
 *
 * The own figure cannot walk through the bodies and rides them (box tests against each body's
 * bricks in the body's frame), and it can sit on a seat of a moving build: it asks the host
 * (`sit`), is told `seated`, then sends its vehicle keys (`drive`) while drawn on the seat.
 */
import * as THREE from 'three';
import type { Brick } from '../world/brick';
import { PLATE_HEIGHT, footprint } from '../world/brick';
import { World, brickBox } from '../world/world';
import { prop, facingOfDir } from '../world/specials';
import { meshBricks } from '../render/chunkMesher';
import { ChunkRenderer, toGeometry } from '../render/chunkRenderer';
import { SHADOW_LAYER } from '../render/shadows';
import { E } from '../character/animation';
import type { Character } from '../character/character';
import type { PlayMode } from '../play/controller';
import { brickCentre, brickHalf } from '../physics/connect';
import type { DriveInput } from '../physics/vehicles';
import type { BodyStore } from '../edit/session';
import { BodyPicker, frameMatrix, pickBodies } from '../physics/bodyPick';
import { BodyStuds, StudReach } from '../render/studs3d';

const PR = 0.95;
const PH = 5.2;
const SIT_DROP = 1.55;
const drives = (b: Brick) => b.kind === 'seat' && ['car', 'plane', 'boat'].includes(String(prop<string>(b, 'mode')));

interface Pose {
  t: number;
  p: THREE.Vector3;
  q: THREE.Quaternion;
}

interface Body {
  id: number;
  bricks: Brick[];
  ref: THREE.Vector3;
  group: THREE.Group;
  poses: Pose[];
  seats: number[];
  /** Local boxes of the bricks (relative to ref): min / max. */
  boxes: [THREE.Vector3, THREE.Vector3][];
  radius: number;
  vel: THREE.Vector3;
  /** The bricks at their grid places (picking, fits). */
  tmp: World;
  /** 3D studs riding with the body. */
  studs: BodyStuds | null;
}

export interface NetBodiesDeps {
  world: World;
  chunks: ChunkRenderer;
  scene: THREE.Scene;
  opaqueMat: THREE.Material;
  alphaMat: THREE.Material;
  player: Character;
  /** Ask the host for a seat / get up / send vehicle keys. */
  send(m: Record<string, unknown>): void;
  /** The vehicle keys from the play input (physics' own mapping). */
  driveInput(pm: PlayMode, mode: string): DriveInput;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();

export class NetBodies {
  readonly group = new THREE.Group();
  readonly bodies = new Map<number, Body>();
  /** Records of bricks the host took out of the grid (in a body, or fallen off the world). */
  readonly lifted = new Map<number, Brick>();
  private brickBody = new Map<number, Body>();
  /** The time (host ms) bodies are drawn at. */
  renderTime: () => number = () => 0;
  /** Seat the host gave us, and one asked for (with when). */
  seatId: number | null = null;
  private asked: { seat: number; t: number } | null = null;
  private refused = new Set<number>();
  private jumpWas = false;
  private lastDrive = '';
  private lastDriveT = 0;
  private savedCamDist = 0;

  constructor(private d: NetBodiesDeps) {
    d.scene.add(this.group);
  }

  // ---------------------------------------------------------------- host messages

  /** Bricks `ids` are now one moving body `id`. */
  add(id: number, ids: number[]) {
    this.del(id);
    const w = this.d.world;
    const bricks: Brick[] = [];
    for (const bid of ids) {
      let b = this.lifted.get(bid);
      const inGrid = w.bricks.get(bid);
      if (inGrid) {
        const gone = w.remove(bid);
        if (gone) this.d.chunks.removed(gone);
        b = inGrid;
        this.lifted.set(bid, inGrid);
      }
      const old = this.brickBody.get(bid);
      if (old && old.id !== id) this.del(old.id);
      if (b) bricks.push(b);
    }
    if (!bricks.length) return;
    // the same reference point physics uses: the middle of the bricks' grid box
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const b of bricks) {
      const [fx, fy, fz] = footprint(b);
      lo[0] = Math.min(lo[0], b.x);
      lo[1] = Math.min(lo[1], b.y * PLATE_HEIGHT);
      lo[2] = Math.min(lo[2], b.z);
      hi[0] = Math.max(hi[0], b.x + fx);
      hi[1] = Math.max(hi[1], (b.y + fy) * PLATE_HEIGHT);
      hi[2] = Math.max(hi[2], b.z + fz);
    }
    const ref = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
    this.build(id, bricks, ref, []);
  }

  /** Make (or remake) body `id` from its bricks, drawn about `ref`, keeping the poses heard so far. */
  private build(id: number, bricks: Brick[], ref: THREE.Vector3, poses: Pose[], vel = new THREE.Vector3()) {
    const w = this.d.world;
    const old = this.bodies.get(id);
    const at = old ? { p: old.group.position.clone(), q: old.group.quaternion.clone() } : null;
    if (old) {
      this.bodies.delete(id);
      for (const br of old.bricks) if (this.brickBody.get(br.id) === old) this.brickBody.delete(br.id);
      old.studs?.dispose();
      old.group.removeFromParent();
      old.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
    }
    if (!bricks.length) return;
    const group = new THREE.Group();
    const tmp = new World();
    tmp.palette = w.palette;
    for (const b of bricks) tmp.insert(b);
    const m = meshBricks(tmp, bricks, true);
    for (const [arr, mat, shadow] of [
      [m.opaque, this.d.opaqueMat, true],
      [m.alpha, this.d.alphaMat, false],
    ] as const) {
      if (!arr) continue;
      const g = toGeometry(arr);
      g.translate(-ref.x, -ref.y, -ref.z);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      if (shadow) mesh.layers.enable(SHADOW_LAYER);
      group.add(mesh);
    }
    group.position.copy(at?.p ?? ref);
    if (at) group.quaternion.copy(at.q);
    this.group.add(group);
    const boxes: [THREE.Vector3, THREE.Vector3][] = [];
    let radius = 0;
    for (const b of bricks) {
      const c = brickCentre(b);
      const h = brickHalf(b);
      const mn = new THREE.Vector3(c[0] - h[0], c[1] - h[1], c[2] - h[2]).sub(ref);
      const mx = new THREE.Vector3(c[0] + h[0], c[1] + h[1], c[2] + h[2]).sub(ref);
      radius = Math.max(radius, mn.length(), mx.length());
      if (b.solid !== false) boxes.push([mn, mx]);
    }
    const body: Body = {
      id,
      bricks,
      ref,
      group,
      poses,
      seats: bricks.filter((b) => b.kind === 'seat').map((b) => b.id),
      boxes,
      radius,
      vel,
      tmp,
      studs: null,
    };
    if (m.studs.length) {
      body.studs = new BodyStuds(this.d.opaqueMat, m.studs, ref, SHADOW_LAYER);
      body.studs.group.visible = this.studReach !== null;
      group.add(body.studs.group);
    }
    this.bodies.set(id, body);
    for (const b of bricks) this.brickBody.set(b.id, body);
  }

  // ---------------------------------------------------------------- edits of body bricks (edit/session.ts)

  /**
   * Edits reach the host's bodies here too: the member's own (and the others' passed on by the host)
   * change the drawn body at once; the host's physics then regroups the body and says so.
   */
  readonly store: BodyStore = {
    get: (id) => this.brickBody.get(id)?.bricks.find((b) => b.id === id),
    remove: (id) => {
      const body = this.brickBody.get(id);
      if (!body) return undefined;
      const b = body.bricks.find((x) => x.id === id)!;
      this.lifted.delete(id);
      this.build(body.id, body.bricks.filter((x) => x.id !== id), body.ref, body.poses, body.vel);
      return b;
    },
    replace: (b) => {
      const body = this.brickBody.get(b.id);
      if (!body) return;
      if (this.lifted.has(b.id)) this.lifted.set(b.id, b);
      this.build(body.id, body.bricks.map((x) => (x.id === b.id ? b : x)), body.ref, body.poses, body.vel);
    },
    fits: (id, b) => {
      const body = this.brickBody.get(id);
      if (!body) return false;
      const tmp = new World();
      for (const x of body.bricks) if (x.id !== id) tmp.insert(x);
      return tmp.fits(brickBox(b));
    },
  };

  /** The building tools pick bricks of the drawn bodies through this (physics/bodyPick.ts). */
  readonly picker: BodyPicker = {
    pick: (ray, max) => (this.bodies.size ? pickBodies([...this.bodies.values()].map((b) => ({ group: b.group, ref: b.ref, radius: b.radius, world: () => b.tmp })), ray, max) : null),
    frameOf: (id) => {
      const b = this.brickBody.get(id);
      return b ? frameMatrix(b.group, b.ref) : null;
    },
    worldOf: (id) => this.brickBody.get(id)?.tmp ?? null,
  };

  private studReach: StudReach | null = null;

  /** Per frame: the bodies' 3D studs for the camera at `cam` (null reach: 3D studs off). */
  updateStuds(cam: THREE.Vector3, reach: StudReach | null) {
    this.studReach = reach;
    for (const b of this.bodies.values()) {
      if (!b.studs) continue;
      b.studs.group.visible = !!reach;
      if (reach) b.studs.update(_v.copy(cam).sub(b.group.position).applyQuaternion(_q.copy(b.group.quaternion).invert()), reach);
    }
  }

  del(id: number) {
    const b = this.bodies.get(id);
    if (!b) return;
    b.studs?.dispose();
    this.bodies.delete(id);
    for (const br of b.bricks) if (this.brickBody.get(br.id) === b) this.brickBody.delete(br.id);
    b.group.removeFromParent();
    b.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    if (this.seatId !== null && b.seats.includes(this.seatId)) this.standUp(false);
  }

  /** Bricks back in the grid (blasted ones regenerated, or every one when the simulation stops). */
  restore(ids: number[]) {
    const w = this.d.world;
    for (const id of ids) {
      const b = this.lifted.get(id);
      if (!b) continue;
      const body = this.brickBody.get(id);
      if (body) this.del(body.id);
      this.lifted.delete(id);
      if (w.bricks.has(id) || !w.fits(brickBox(b))) continue;
      w.insert(b);
      this.d.chunks.inserted(b);
    }
  }

  /** Bricks out of the grid that are in no body (fell off the world). */
  liftLoose(ids: number[]) {
    const w = this.d.world;
    for (const id of ids) {
      const b = w.bricks.get(id);
      if (!b) continue;
      const gone = w.remove(id);
      if (gone) this.d.chunks.removed(gone);
      this.lifted.set(id, b);
    }
  }

  /** The host's simulation stopped (or a new host starts its own): every body goes, every brick comes back. */
  resetAll() {
    this.standUp(false);
    for (const id of [...this.bodies.keys()]) this.del(id);
    this.restore([...this.lifted.keys()]);
    this.lifted.clear();
  }

  pose(id: number, t: number, p: THREE.Vector3, q: THREE.Quaternion) {
    const b = this.bodies.get(id);
    if (!b) return;
    const last = b.poses[b.poses.length - 1];
    if (last && t <= last.t) t = last.t + 0.001;
    if (last && t - last.t > 1) b.vel.copy(p).sub(last.p).divideScalar((t - last.t) / 1000);
    b.poses.push({ t, p: p.clone(), q: q.clone() });
    if (b.poses.length > 30) b.poses.splice(0, b.poses.length - 30);
  }

  // ---------------------------------------------------------------- drawing

  frame() {
    const t = this.renderTime();
    for (const b of this.bodies.values()) {
      const ps = b.poses;
      if (!ps.length) continue;
      let i = ps.length - 1;
      while (i > 0 && ps[i].t > t) i--;
      const a = ps[i];
      const n = ps[i + 1];
      if (!n || t <= a.t) {
        b.group.position.copy(a.p);
        b.group.quaternion.copy(a.q);
      } else {
        const k = Math.min(1, (t - a.t) / Math.max(1, n.t - a.t));
        b.group.position.lerpVectors(a.p, n.p, k);
        b.group.quaternion.slerpQuaternions(a.q, n.q, k);
      }
      // nothing heard for a while: the body is asleep where it was last drawn
      if (n === undefined && ps.length > 1 && t - a.t > 300) b.vel.set(0, 0, 0);
    }
  }

  // ---------------------------------------------------------------- the own figure

  /** True if a figure box with its feet at (x, y, z) overlaps a brick of a moving body. */
  blocked(x: number, y: number, z: number): boolean {
    for (const b of this.bodies.values()) if (this.overlaps(b, x, y, z)) return true;
    return false;
  }

  private overlaps(b: Body, x: number, y: number, z: number, shrink = 0.02): boolean {
    const g = b.group;
    const cx = x - g.position.x;
    const cy = y + PH / 2 - g.position.y;
    const cz = z - g.position.z;
    const reach = b.radius + PH;
    if (cx * cx + cy * cy + cz * cz > reach * reach) return false;
    // the figure's box corners in the body's frame; their bounding box against each brick's box
    _q.copy(g.quaternion).invert();
    const lo = _v.set(Infinity, Infinity, Infinity);
    const hiX = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (let k = 0; k < 8; k++) {
      const px = x + (k & 1 ? PR - shrink : -PR + shrink) - g.position.x;
      const py = y + (k & 2 ? PH - shrink : shrink) - g.position.y;
      const pz = z + (k & 4 ? PR - shrink : -PR + shrink) - g.position.z;
      const c = new THREE.Vector3(px, py, pz).applyQuaternion(_q);
      lo.min(c);
      hiX.x = Math.max(hiX.x, c.x);
      hiX.y = Math.max(hiX.y, c.y);
      hiX.z = Math.max(hiX.z, c.z);
    }
    for (const [mn, mx] of b.boxes) {
      if (lo.x < mx.x && hiX.x > mn.x && lo.y < mx.y && hiX.y > mn.y && lo.z < mx.z && hiX.z > mn.z) return true;
    }
    return false;
  }

  /** Velocity of a body under the feet (riding it), or null. */
  groundVelocity(x: number, y: number, z: number): THREE.Vector3 | null {
    for (const b of this.bodies.values()) if (b.vel.lengthSq() > 1e-4 && this.overlaps(b, x, y - 0.12, z, 0.1)) return b.vel.clone();
    return null;
  }

  /** After each controller step: ride what we stand on, then try to sit on a seat of a body. */
  afterMove(pm: PlayMode, dt: number) {
    if (pm.grounded) {
      const gv = this.groundVelocity(pm.pos.x, pm.pos.y, pm.pos.z);
      if (gv) pm.pos.addScaledVector(gv, dt);
    }
    this.trySit(pm);
  }

  private seatTop(b: Body, seat: Brick, out: THREE.Vector3) {
    const c = brickCentre(seat);
    const [, hy] = brickHalf(seat);
    return out.set(c[0], c[1] + hy, c[2]).sub(b.ref);
  }

  private trySit(pm: PlayMode) {
    if (this.seatId !== null || pm.vel.y > 0.5 || pm.dead > 0) return;
    const now = performance.now();
    if (this.asked && now - this.asked.t < 1200) return;
    this.asked = null;
    let touching = false;
    for (const b of this.bodies.values()) {
      for (const sid of b.seats) {
        const seat = b.bricks.find((x) => x.id === sid)!;
        _inv.compose(b.group.position, b.group.quaternion, new THREE.Vector3(1, 1, 1)).invert();
        const feet = pm.pos.clone().applyMatrix4(_inv);
        const top = this.seatTop(b, seat, new THREE.Vector3());
        const [hx, , hz] = brickHalf(seat);
        const over = Math.abs(feet.x - top.x) < hx + PR && Math.abs(feet.z - top.z) < hz + PR;
        if (!(over && feet.y >= top.y - 0.35 && feet.y <= top.y + 0.2)) continue;
        touching = true;
        if (this.refused.has(sid)) continue;
        this.asked = { seat: sid, t: now };
        this.d.send({ t: 'sit', seat: sid });
        return;
      }
    }
    if (!touching && pm.grounded) this.refused.clear();
  }

  /** The host's answer to `sit`. */
  seated(seat: number | null, pm: PlayMode) {
    const asked = this.asked?.seat;
    this.asked = null;
    if (seat === null) {
      if (asked !== undefined) this.refused.add(asked);
      if (this.seatId !== null) this.standUp(false);
      return;
    }
    this.seatId = seat;
    this.jumpWas = pm.input.jump;
    this.savedCamDist = pm.camDist;
    pm.camDist = Math.max(pm.camDist, 22);
    this.play = pm;
  }
  private play: PlayMode | null = null;

  /** Get up: told by the host (jump false), or by the jump key. */
  standUp(jump: boolean) {
    if (this.seatId === null) return;
    const id = this.seatId;
    this.seatId = null;
    this.refused.add(id);
    const pm = this.play;
    if (jump) this.d.send({ t: 'unseat' });
    if (!pm) return;
    pm.camDist = this.savedCamDist || pm.camDist;
    this.d.player.root.rotation.set(0, pm.facing, 0);
    if (jump) {
      const sp = this.seatPose(this.brickBody.get(id)?.id ?? -1, id);
      if (sp) pm.pos.copy(sp.top).add(new THREE.Vector3(0, 0.05, 0));
      pm.vel.set(0, 50, 0);
      pm.grounded = false;
    }
  }

  /** Seated: drawn on the seat, keys sent to the host; jump gets up. True = no walking this step. */
  drive(pm: PlayMode, _dt: number): boolean {
    if (this.seatId === null) return false;
    const body = this.brickBody.get(this.seatId);
    if (!body) {
      this.standUp(false);
      return false;
    }
    const jump = pm.input.jump;
    const pressed = jump && !this.jumpWas;
    this.jumpWas = jump;
    if (pressed) {
      this.standUp(true);
      return true;
    }
    const sp = this.seatPose(body.id, this.seatId);
    if (sp) {
      pm.pos.copy(sp.pos);
      pm.vel.copy(body.vel);
      pm.grounded = true;
      pm.facing = sp.yaw;
    }
    const seat = body.bricks.find((b) => b.id === this.seatId)!;
    if (drives(seat)) {
      const inp = this.d.driveInput(pm, String(prop<string>(seat, 'mode')));
      const key = `${inp.throttle.toFixed(2)},${inp.steer.toFixed(2)},${inp.pitch.toFixed(2)}`;
      const now = performance.now();
      if (key !== this.lastDrive || now - this.lastDriveT > 250) {
        this.lastDrive = key;
        this.lastDriveT = now;
        // (a plane also sends where its pilot points: the host flies it there)
        const aim = inp.aim ? { ax: +inp.aim.x.toFixed(3), ay: +inp.aim.y.toFixed(3), az: +inp.aim.z.toFixed(3) } : {};
        this.d.send({ t: 'drive', th: +inp.throttle.toFixed(2), st: +inp.steer.toFixed(2), pi: +inp.pitch.toFixed(2), ...aim });
      }
    }
    return true;
  }

  /** Per render frame while seated: the figure on the drawn seat, legs forward, camera behind. */
  poseSeated(pm: PlayMode, fly: { yaw: number; isLooking: boolean }, dt: number) {
    if (this.seatId === null) return;
    const body = this.brickBody.get(this.seatId);
    const sp = body && this.seatPose(body.id, this.seatId);
    if (!sp) return;
    const root = this.d.player.root;
    root.position.copy(sp.pos);
    root.quaternion.copy(sp.quat);
    const j = this.d.player.joints;
    j.leftHip.quaternion.copy(E(-1.5, 0, -0.05));
    j.rightHip.quaternion.copy(E(-1.5, 0, 0.05));
    if (!fly.isLooking && !pm.frozen) {
      const want = Math.atan2(-sp.fwd.x, -sp.fwd.z);
      let diff = want - fly.yaw;
      diff -= 2 * Math.PI * Math.round(diff / (2 * Math.PI));
      fly.yaw += diff * Math.min(1, dt * 2.5);
    }
    pm.pos.copy(root.position);
    if (!pm.frozen) pm.updateCamera();
  }

  /** Driving mode for the status tip and the vehicle key bindings. */
  seatedMode(): string | null {
    if (this.seatId === null) return null;
    const seat = this.brickBody.get(this.seatId)?.bricks.find((b) => b.id === this.seatId);
    return seat && drives(seat) ? String(prop<string>(seat, 'mode')) : 'passenger';
  }

  /** Where a figure sits on a body's seat as drawn now (feet, rotation, top of the seat, its forward and yaw). */
  seatPose(bodyId: number, seatId: number): { pos: THREE.Vector3; quat: THREE.Quaternion; top: THREE.Vector3; fwd: THREE.Vector3; yaw: number } | null {
    const b = this.bodies.get(bodyId) ?? this.brickBody.get(seatId);
    const seat = b?.bricks.find((x) => x.id === seatId);
    if (!b || !seat) return null;
    const q = b.group.quaternion;
    const top = this.seatTop(b, seat, new THREE.Vector3()).applyQuaternion(q).add(b.group.position);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const localYaw = facingOfDir(Number(prop<number>(seat, 'dir')) || 0);
    const fwd = new THREE.Vector3(Math.sin(localYaw), 0, Math.cos(localYaw)).applyQuaternion(q);
    const quat = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), localYaw));
    return { pos: top.clone().addScaledVector(up, -SIT_DROP), quat, top, fwd, yaw: Math.atan2(fwd.x, fwd.z) };
  }

  /** World centre of a brick in a body (tests), or null. */
  brickPos(id: number): number[] | null {
    const b = this.brickBody.get(id);
    const br = b?.bricks.find((x) => x.id === id);
    if (!b || !br) return null;
    const c = brickCentre(br);
    return new THREE.Vector3(c[0], c[1], c[2]).sub(b.ref).applyQuaternion(b.group.quaternion).add(b.group.position).toArray();
  }

  describe() {
    return { bodies: this.bodies.size, lifted: this.lifted.size, seat: this.seatId, ids: [...this.bodies.keys()] };
  }
}
void _m;
