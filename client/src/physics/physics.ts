/**
 * Brick physics in play mode (PLAN.md §5, research/physics.md §3), on Rapier
 * (`@dimforge/rapier3d-deterministic-compat`, loaded on demand: the engine is a 4 MB module).
 *
 * Model
 *  - The level is never edited by physics. When play starts, every solid brick in the grid gets a
 *    static collider (one cuboid / hull / cylinder / ball per brick on one fixed "ground" body;
 *    Rapier's BVH keeps that cheap). Anchored bricks stay that way.
 *  - Loose bricks are grouped by union-find over rigid connections (physics/connect.ts: studs on
 *    inlets, welds). A group touching an anchored brick through a rigid connection is held: it
 *    stays in the grid as static scenery (the weld rule). A group with no such connection is
 *    "lifted": its bricks leave the grid (and the chunk meshes) and become one dynamic rigid body
 *    with one collider per brick, drawn as its own mesh.
 *  - Hinge and motor faces become revolute joints between bodies (or to a collider-less fixed "pin"
 *    body for anchored bricks), pivoting at the face centre about its normal (connect.ts); motors
 *    are velocity motors at the face's own speed (Brick.motor, set with the Surface tool).
 *  - Lifted bodies stay dynamic until play ends (they sleep when still, so they cost little; past
 *    MAX_BODIES the oldest debris freezes in place). Nothing settles back into the grid, because a
 *    toppled brick is rarely on the grid again. Leaving play puts every lifted brick back at its
 *    saved place, so the level is exactly as edited.
 *  - Edits during play (building tools in hand) are seen through EditSession observers: removing a
 *    brick re-checks the loose bricks around it, so whatever was welded only to it comes down as one
 *    piece; placing a loose unsupported brick drops it.
 *  - Explosions (blast()): every loose static brick within JOINT_SHARE of the radius, and every
 *    small anchored brick within CORE_SHARE (as before), is knocked out of the grid as its own
 *    body; loose bricks that lose their hold fall as groups; moving bodies lose every connection of
 *    their bricks within the joint radius and split; every body with bricks in the radius is pushed
 *    outward with a little seeded tumble. The bricks that were in the grid come back after the
 *    level/host setting brickRegen (net/settings.ts; 0 = not while playing), as the old debris did.
 *  - Water bricks buoy every body (per brick, by submerged share), with water drag.
 *  - Vehicles: a body holding a vehicle seat drives as its seat's mode (physics/vehicles.ts).
 *  - Characters keep their own kinematic grid controller; moving bodies block it, carry it when
 *    stood on, push it when they hit it, and get shoved when it walks into them.
 *
 * Fixed 60 Hz steps with an accumulator (at most 4 per frame); rendering interpolates poses.
 * Seeded random numbers only; insertion order is canonical (lowest brick id first).
 */
import { loadOptions } from '../menu/options';
import type * as RAPIER from '@dimforge/rapier3d-deterministic-compat';
import * as THREE from 'three';
import { Brick, DEFAULT_MOTOR_SPEED, PLATE_HEIGHT, footprint, localToWorld, orientDir, orientMat } from '../world/brick';
import { World, brickBox, fineBox } from '../world/world';
import { facingOfDir, isDestructible, prop } from '../world/specials';
import { presetById } from '../world/presets';
import { JOINT_STRIDE, meshBricks, slopeProfile } from '../render/chunkMesher';
import { ChunkRenderer, toGeometry } from '../render/chunkRenderer';
import { BodyStuds, StudReach } from '../render/studs3d';
import { SHADOW_LAYER } from '../render/shadows';
import type { BodyStore, EditSession } from '../edit/session';
import { BodyPicker, PickBody, frameMatrix, pickBodies } from './bodyPick';
import type { FlyCam } from '../edit/flyCam';
import type { Character } from '../character/character';
import { E } from '../character/animation';
import type { PlayMode, PhysicsHooks } from '../play/controller';
import { play as sound } from '../audio/sounds';
import { activeSettings } from '../play/teams';
import { Edge, FACE_DIRS, brickCentre, brickHalf, connectionsOf, edgeKey, isLoose, isPhysical, joinSurface } from './connect';
import { Face, Surface } from '../world/brick';

/** The face whose outward direction is `axis` (a unit grid axis), and the opposite faces. */
const FACE_OF_AXIS = (axis: [number, number, number]): Face => FACE_DIRS.findIndex((d) => d[0] === axis[0] && d[1] === axis[1] && d[2] === axis[2]) as Face;
const OPPOSITE_FACE = [Face.NX, Face.PX, Face.NY, Face.PY, Face.NZ, Face.PZ];
import { Boat, Car, DriveInput, Plane, Vehicle, WheelSpec } from './vehicles';

type Rapier = typeof RAPIER;

export const GRAVITY = 196.2;
const DT = 1 / 60;
const MAX_STEPS = 4;
/** 2 x 4 x 1.2 brick = about 1 mass unit. */
const DENSITY = 0.1;
const WATER_DENSITY = 0.24;
const FRICTION = 0.6;
const RESTITUTION = 0.3;
/** Moving bodies past this many: the oldest debris freezes where it lies. */
const MAX_BODIES = 300;
const MAX_DYNAMIC_BRICKS = 3000;
/** Share of the blast radius in which connections break (loose bricks knocked out). */
export const JOINT_SHARE = 0.7;
/** Share of the radius in which small anchored bricks are knocked out too (as before physics). */
export const CORE_SHARE = 0.3;
/** Motor strength per unit of the heavier side's mass (velocity motor damping factor). */
const MOTOR_GAIN = 20;
const SIT_DROP = 1.55;
/** Figure box (play/controller.ts). */
const PR = 0.95;
const PH = 5.2;
/** A walking figure's mass for pushing bricks (a 2 x 4 brick is about 1). */
export const FIGURE_MASS = 3;
/** Moving bodies up to this mass give way when walked into (heavier ones are climbed or block, and barely move). */
const PUSH_GIVE_MASS = 6;
/** Loose bricks held on studs come off when walked into, if their whole group is this light (welds always hold). */
const UNSEAT_MASS = 4;
/** A weapon hit knocks a loose grid brick out when it would give it this speed (studs/s). */
const KNOCK_SPEED = 10;
/** Most speed one hit gives a body (tiny bricks would fly off otherwise). */
const MAX_HIT_SPEED = 60;

let rapierLoad: Promise<Rapier> | null = null;
export function loadRapier(): Promise<Rapier> {
  if (!rapierLoad)
    rapierLoad = import('@dimforge/rapier3d-deterministic-compat').then(async (m) => {
      const R = ((m as unknown as { default?: Rapier }).default ?? m) as Rapier;
      await R.init();
      return R;
    });
  return rapierLoad;
}

/** Small seeded generator (mulberry32): physics never uses Math.random. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Pose {
  p: THREE.Vector3;
  q: THREE.Quaternion;
  ref: THREE.Vector3;
  v: THREE.Vector3;
  w: THREE.Vector3;
  com: THREE.Vector3;
}

interface Spec {
  bricks: Brick[];
  rigid: Map<number, Edge[]>;
  hinges: Edge[];
  wheels?: Set<number>;
  parent?: Pose;
  consumed?: boolean;
  /** Bricks that came out of the grid in this blast (restore list). */
}

interface Asm {
  id: number;
  bricks: Brick[];
  ids: Set<number>;
  wheels: Set<number>;
  ref: THREE.Vector3;
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  rigid: Map<number, Edge[]>;
  hinges: Edge[];
  jointKeys: Set<string>;
  group: THREE.Group;
  wheelPivots: { pivot: THREE.Object3D; spin: THREE.Object3D; base: THREE.Vector3; axle: THREE.Vector3 }[];
  /** Hinge / motor stubs drawn in the body's meshes (point and normal in `parent`'s frame), for tests. */
  stubs: { parent: THREE.Object3D; p: THREE.Vector3; n: THREE.Vector3; kind: 'hinge' | 'motor' }[];
  vehicle: Vehicle | null;
  /** The seat whose mode the vehicle drives as (the driver's seat; first driving seat at start). */
  seatId: number | null;
  /** Every seat of the body (all can be sat in). */
  seats: number[];
  /** Who sits where, in the order they sat down. The first one in a driving seat drives. */
  occupants: { seat: number; who: string }[];
  born: number;
  frozen: boolean;
  wet: number;
  volume: number;
  prevP: THREE.Vector3;
  prevQ: THREE.Quaternion;
  curP: THREE.Vector3;
  curQ: THREE.Quaternion;
  lastVy: number;
  soundT: number;
  /** Half diagonal of the bricks' grid box (picking). */
  radius: number;
  /** The bricks at their grid places (picking, fits), made when first needed. */
  tmp: World | null;
  /** 3D studs riding with the body (Options: 3D studs). */
  studs: BodyStuds | null;
  /** The pose last reported to level scripts (scriptPoses). */
  scriptP?: THREE.Vector3;
  scriptQ?: THREE.Quaternion;
  /** A held body a script moves (its pose is read back each step like a moving body's). */
  scriptMoved?: boolean;
}

export interface PhysicsDeps {
  world: World;
  session: EditSession;
  chunks: ChunkRenderer;
  scene: THREE.Scene;
  opaqueMat: THREE.Material;
  alphaMat: THREE.Material;
  player: Character;
  fly: FlyCam;
}

const _v1 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _farV = new THREE.Vector3(1e9, 1e9, 1e9);
const _idQ = new THREE.Quaternion(2, 0, 0, 0);
const v3 = (v: { x: number; y: number; z: number }, out = new THREE.Vector3()) => out.set(v.x, v.y, v.z);
const q4 = (q: { x: number; y: number; z: number; w: number }, out = new THREE.Quaternion()) => out.set(q.x, q.y, q.z, q.w);
/**
 * QueryFilterFlags.EXCLUDE_FIXED: moving bodies, and frozen ones (kinematic: old debris past the cap,
 * bodies holding a brick anchored during play), but not the level's static colliders.
 */
const ONLY_BODIES = 1;

/** Occupant id of the player on this machine (others will be network players). */
const LOCAL = 'local';
/** A seat that drives its body (car / plane / boat); 'none' is a passenger seat. */
const drives = (b: Brick) => b.kind === 'seat' && ['car', 'plane', 'boat'].includes(String(prop<string>(b, 'mode')));

/** Pieces that fall below this height have left the world: they despawn (and may come back). */
const KILL_Y = -80;

export class BrickPhysics {
  readonly group = new THREE.Group();
  /** Play mode wants physics (the engine may still be loading). */
  active = false;
  /** Extra vehicle keys (E / Q pitch); tests set it through the hooks. */
  readonly extra = { pitch: 0 };
  readonly events: string[] = [];
  /** The local player sat down in (true) or got up from (false) a seat of a moving build (sounds). */
  onSeat: ((sat: boolean, seatId: number) => void) | null = null;
  /**
   * Online host (netplay): told when bricks leave the grid as a moving body, when a body goes, when
   * blasted bricks come back, and when a network player loses its seat.
   */
  net: { created?(id: number, ids: number[]): void; destroyed?(id: number): void; restored?(ids: number[]): void; unseated?(who: string): void } | null = null;
  /**
   * Online member (netplay): the host's bodies are drawn by netplay, not simulated here; the figure's
   * hooks (blocking, riding, sitting, driving) go to it instead.
   */
  remote: {
    blocked(x: number, y: number, z: number): boolean;
    afterMove(pm: PlayMode, dt: number): void;
    drive(pm: PlayMode, dt: number): boolean;
    seatedMode(): string | null;
    groundVelocity(x: number, y: number, z: number): THREE.Vector3 | null;
    /** The own figure walked into something (the host pushes what gives way). */
    push?(x: number, y: number, z: number, axis: 0 | 2, speed: number): void;
    /** The own blade hit a brick (the host applies the impulse). */
    hit?(id: number, point: THREE.Vector3, dir: THREE.Vector3, impulse: number): void;
  } | null = null;
  /** Drive input of network players by occupant id ('p:<member id>'), set by netplay on the host. */
  readonly remoteDrive = new Map<string, DriveInput>();

  private R: Rapier | null = null;
  private rw: RAPIER.World | null = null;
  private ground: RAPIER.RigidBody | null = null;
  /**
   * Fixed body without colliders that hinges and motors on anchored bricks join to. Contacts are off
   * between jointed bodies; joined to this one instead of the ground body, a hinged part still collides
   * with the anchored scenery (it stands 0.01 off its own hinge face, so that face never rubs).
   */
  private pin: RAPIER.RigidBody | null = null;
  private staticCol = new Map<number, RAPIER.Collider>();
  private colInfo = new Map<number, { asm: Asm | null; brick: number }>();
  private asms = new Map<number, Asm>();
  private brickAsm = new Map<number, Asm>();
  /** Original records of bricks physics took out of the grid (put back when play ends). */
  private lifted = new Map<number, Brick>();
  private joints = new Map<string, RAPIER.ImpulseJoint>();
  private jointEdges = new Map<string, Edge>();
  private groundJoints = new Map<number, Set<string>>();
  private broken = new Set<string>();
  private restoreQueue: { t: number; ids: number[] }[] = [];
  private acc = 0;
  private manual = false;
  private clock = 0;
  private nextAsmId = 1;
  private rand = rng(1);
  private play: PlayMode | null = null;
  private seatId: number | null = null;
  private seatBlocked: number | null = null;
  private jumpWas = false;
  private savedCamDist = 0;
  private waterVersion = -1;
  private hasWater = false;
  private soundsThisStep = 0;

  constructor(private d: PhysicsDeps) {
    d.scene.add(this.group);
    d.session.observers.push({
      added: (b) => this.onAdded(b),
      removed: (b) => this.onRemoved(b),
      reset: () => this.onReset(),
      begin: () => this.editDepth++,
      end: () => this.editEnded(),
    });
    d.session.bodies.push(this.store);
    // vehicle keys (input/actions.ts, "Vehicles"): the controller reads them into the play input's
    // fields while driving (forward / back / left / right, alt = nose up, duck = nose down or slow)
    // warm the engine up in the background so the first play starts at once
    setTimeout(() => void loadRapier().catch(() => {}), 1500);
  }

  attach(play: PlayMode) {
    this.play = play;
    play.vehicleMode = () => this.seatedMode();
  }

  /** True while the grid is missing bricks physics took out (don't save the level meanwhile). */
  get busy() {
    return this.lifted.size > 0;
  }

  get ready() {
    return this.rw !== null;
  }

  // ---------------------------------------------------------------- start / stop

  async setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    if (!on) {
      this.end();
      return;
    }
    const R = await loadRapier();
    if (!this.active || this.rw) return;
    this.begin(R);
  }

  private begin(R: Rapier) {
    this.R = R;
    const rw = new R.World({ x: 0, y: -GRAVITY, z: 0 });
    rw.timestep = DT;
    this.rw = rw;
    this.ground = rw.createRigidBody(R.RigidBodyDesc.fixed());
    this.pin = rw.createRigidBody(R.RigidBodyDesc.fixed());
    this.rand = rng(0x0c7ab);
    this.clock = 0;
    this.acc = 0;
    const bricks = [...this.d.world.bricks.values()].sort((a, b) => a.id - b.id);
    this.looseInGrid = 0;
    for (const b of bricks) {
      if (!isPhysical(b)) continue;
      this.addStatic(b);
      if (isLoose(b)) this.looseInGrid++;
    }
    this.settle(bricks.filter((b) => isLoose(b) && isPhysical(b)));
    this.log(`start ${this.asms.size} bodies`);
  }

  /** Tear down the simulation; every lifted brick goes back to its saved place. */
  private end() {
    this.leaveSeat(false);
    this.teardown();
    const w = this.d.world;
    const back = [...this.lifted.values()].sort((a, b) => a.id - b.id);
    this.lifted.clear();
    // where a brick built during play sits in the way, EditSession.endPlay() (called right after)
    // removes it and puts the saved brick back: the saved level always wins
    for (const b of back) {
      if (w.bricks.has(b.id) || !w.fits(brickBox(b))) continue;
      w.insert(b);
      this.d.chunks.inserted(b);
    }
    this.restoreQueue = [];
    this.broken.clear();
  }

  // ---------------------------------------------------------------- props (death pieces)

  private props = new Map<number, { body: RAPIER.RigidBody; obj: THREE.Object3D }>();
  private nextProp = 1;

  /**
   * A loose piece (a figure's part when it falls apart): obj follows the body, which tumbles, rolls
   * and settles, and keeps being knocked about (blasts, moving bodies, figures walking through) until
   * the death is over. A box with rounded edges, little damping and moderate friction, so pieces roll
   * on and slide down slopes instead of stopping dead (the old sharp, grippy boxes froze in a second).
   */
  addProp(obj: THREE.Object3D, half: THREE.Vector3, vel: THREE.Vector3, spin: THREE.Vector3): number | null {
    const R = this.R;
    const rw = this.rw;
    if (!R || !rw) return null;
    const p = obj.position;
    const q = obj.quaternion;
    const body = rw.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y, p.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinvel(vel.x, vel.y, vel.z)
        .setAngvel({ x: spin.x, y: spin.y, z: spin.z })
        .setLinearDamping(0.05)
        .setAngularDamping(0.12)
        .setCanSleep(true),
    );
    const hx = Math.max(0.08, half.x);
    const hy = Math.max(0.08, half.y);
    const hz = Math.max(0.08, half.z);
    const round = Math.min(hx, hy, hz) * 0.4;
    rw.createCollider(R.ColliderDesc.roundCuboid(hx - round, hy - round, hz - round, round).setFriction(0.35).setRestitution(0.25).setDensity(0.6), body);
    const id = this.nextProp++;
    this.props.set(id, { body, obj });
    return id;
  }

  removeProp(id: number) {
    const pr = this.props.get(id);
    if (!pr) return;
    this.props.delete(id);
    this.rw?.removeRigidBody(pr.body);
  }

  /**
   * A figure at feet (x, y, z) moving at (vx, vz) kicks the death pieces it walks through along
   * (players and NPCs; the pieces never block anyone).
   */
  kickProps(x: number, y: number, z: number, vx: number, vz: number) {
    if (!this.props.size || Math.hypot(vx, vz) < 1.5) return;
    for (const { body } of this.props.values()) {
      const t = body.translation();
      if (Math.abs(t.x - x) > PR + 0.4 || Math.abs(t.z - z) > PR + 0.4 || t.y < y - 0.3 || t.y > y + PH) continue;
      const v = body.linvel();
      if (v.x * vx + v.z * vz >= 0.8 * (vx * vx + vz * vz)) continue; // already going away
      const m = body.mass();
      body.applyImpulse({ x: (vx * 1.1 - v.x) * m, y: 6 * m, z: (vz * 1.1 - v.z) * m }, true);
    }
  }

  private syncProps() {
    for (const { body, obj } of this.props.values()) {
      const t = body.translation();
      const r = body.rotation();
      obj.position.set(t.x, t.y, t.z);
      obj.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  private teardown() {
    this.props.clear();
    this.pinned.clear();
    this.pendingSettle.clear();
    for (const a of [...this.asms.values()]) this.disposeAsmVisual(a);
    this.asms.clear();
    this.brickAsm.clear();
    this.colInfo.clear();
    this.staticCol.clear();
    this.joints.clear();
    this.jointEdges.clear();
    this.groundJoints.clear();
    this.rw?.free();
    this.rw = null;
    this.ground = null;
    this.pin = null;
  }

  // ---------------------------------------------------------------- shapes

  /** Collider for a brick (its grid record), placed relative to `o` in the body frame. */
  private shapeDesc(b: Brick, o: THREE.Vector3, dynamic: boolean): RAPIER.ColliderDesc {
    const R = this.R!;
    const [cx, cy, cz] = brickCentre(b);
    const [hx, hy, hz] = brickHalf(b);
    const skin = dynamic ? 0.01 : 0;
    let d: RAPIER.ColliderDesc | null = null;
    if (b.type === 'ball') d = R.ColliderDesc.ball(Math.min(hx, hz) - skin);
    else if (b.type === 'wheel') {
      const ax = orientDir(b, 1, 0, 0);
      const r = b.sz / 2;
      const half = Math.max(0.06, b.sx / 2 - 0.06);
      d = R.ColliderDesc.roundCylinder(half, Math.max(0.1, r - 0.06), 0.05);
      const q = _q1.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(ax[0], ax[1], ax[2]));
      d.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    } else if (b.type === 'slope') {
      const { h, flat, lip } = slopeProfile(b);
      const local: [number, number, number][] = [];
      for (const x of [0, b.sx]) local.push([x, 0, 0], [x, 0, b.sz], [x, lip, b.sz], [x, h, 0], [x, h, flat]);
      const pts = new Float32Array(local.length * 3);
      local.forEach((p, i) => {
        const w = localToWorld(b, p[0], p[1], p[2]);
        pts[i * 3] = w[0] - cx;
        pts[i * 3 + 1] = w[1] - cy;
        pts[i * 3 + 2] = w[2] - cz;
      });
      d = R.ColliderDesc.convexHull(pts);
    }
    if (!d) d = R.ColliderDesc.cuboid(Math.max(0.02, hx - skin), Math.max(0.02, hy - skin), Math.max(0.02, hz - skin));
    d.setTranslation(cx - o.x, cy - o.y, cz - o.z);
    d.setDensity(DENSITY).setFriction(FRICTION).setRestitution(RESTITUTION);
    return d;
  }

  private addStatic(b: Brick) {
    if (!this.rw || this.staticCol.has(b.id)) return;
    const c = this.rw.createCollider(this.shapeDesc(b, new THREE.Vector3(), false), this.ground!);
    this.staticCol.set(b.id, c);
    this.colInfo.set(c.handle, { asm: null, brick: b.id });
  }

  private removeStatic(id: number) {
    const c = this.staticCol.get(id);
    if (!c || !this.rw) return;
    this.colInfo.delete(c.handle);
    this.rw.removeCollider(c, true);
    this.staticCol.delete(id);
    // hinges to this brick lose their anchor
    const keys = this.groundJoints.get(id);
    if (keys) {
      for (const k of keys) this.removeJoint(k);
      this.groundJoints.delete(id);
    }
  }

  // ---------------------------------------------------------------- grouping

  /**
   * Re-check loose grid bricks: every rigid group (over studs/inlets and welds) among the seeds that
   * has no rigid connection to an anchored brick is taken out of the grid as one moving body.
   * Returns the ids of the bricks lifted.
   */
  private settle(seeds: Iterable<Brick>, relink: Edge[] = []): number[] {
    const w = this.d.world;
    const visited = new Set<number>();
    const specs: Spec[] = [];
    for (const s0 of seeds) {
      const s = w.bricks.get(s0.id);
      if (!s || visited.has(s.id) || !isLoose(s) || !isPhysical(s)) continue;
      const comp: Brick[] = [];
      const rigid = new Map<number, Edge[]>();
      const hinges: Edge[] = [];
      let held = false;
      const queue = [s];
      visited.add(s.id);
      while (queue.length) {
        const b = queue.pop()!;
        comp.push(b);
        for (const e of connectionsOf(w, b)) {
          if (this.broken.has(edgeKey(e.a, e.b))) continue;
          const nb = w.bricks.get(e.b)!;
          if (e.kind !== 'rigid') {
            hinges.push(e);
            continue;
          }
          if (!isLoose(nb)) {
            held = true;
            continue;
          }
          let list = rigid.get(b.id);
          if (!list) rigid.set(b.id, (list = []));
          list.push(e);
          if (!visited.has(nb.id)) {
            visited.add(nb.id);
            queue.push(nb);
          }
        }
      }
      if (!held) specs.push({ bricks: comp, rigid, hinges });
    }
    const out: number[] = [];
    if (!specs.length) {
      for (const e of relink) this.linkEdge(e);
      return out;
    }
    for (const s of specs)
      for (const b of s.bricks) {
        relink.push(...this.liftBrick(b));
        out.push(b.id);
      }
    this.create(specs, relink);
    return out;
  }

  /** Take a brick out of the grid (its static collider too). Returns hinge edges that lost a ground joint. */
  private liftBrick(b: Brick): Edge[] {
    const w = this.d.world;
    const keys = [...(this.groundJoints.get(b.id) ?? [])];
    const edges = keys.map((k) => this.jointEdges.get(k)).filter((e): e is Edge => !!e);
    const gone = w.remove(b.id);
    if (gone) this.d.chunks.removed(gone);
    if (gone && isLoose(gone) && isPhysical(gone)) this.looseInGrid = Math.max(0, this.looseInGrid - 1);
    this.removeStatic(b.id);
    if (!this.lifted.has(b.id)) this.lifted.set(b.id, b);
    return edges;
  }

  /** Loose grid bricks touching a box (for re-checks after a brick leaves). */
  private looseAround(b: Brick): Brick[] {
    const w = this.d.world;
    const f = fineBox(b);
    const out = new Map<number, Brick>();
    // one cell around the box (fine boxes, so bricks off the whole-stud grid count too)
    w.queryBox({ x0: f.x0 - 5, y0: f.y0 - 2, z0: f.z0 - 5, x1: f.x1 + 5, y1: f.y1 + 2, z1: f.z1 + 5 }, (nb) => {
      if (nb.id !== b.id && isLoose(nb) && isPhysical(nb)) out.set(nb.id, nb);
    });
    return [...out.values()];
  }

  // ---------------------------------------------------------------- bodies

  private create(specs: Spec[], relink: Edge[] = []): Asm[] {
    // cars take the single wheels hinged to them as their road wheels
    const byBrick = new Map<number, Spec>();
    for (const s of specs) for (const b of s.bricks) byBrick.set(b.id, s);
    for (const s of specs) {
      const seat = this.seatOf(s.bricks);
      if (!seat || prop<string>(seat, 'mode') !== 'car') continue;
      const mine = new Set(s.bricks.map((b) => b.id));
      for (const e of [...s.hinges]) {
        const other = mine.has(e.a) ? e.b : e.a;
        const os = byBrick.get(other);
        if (!os || os === s || os.consumed || os.bricks.length !== 1) continue;
        const wb = os.bricks[0];
        if (wb.type !== 'wheel' && wb.type !== 'ball') continue;
        if (this.broken.has(edgeKey(e.a, e.b))) continue;
        os.consumed = true;
        s.bricks.push(wb);
        mine.add(wb.id);
        (s.wheels ??= new Set()).add(wb.id);
        for (const h of os.hinges) if (!s.hinges.some((x) => edgeKey(x.a, x.b) === edgeKey(h.a, h.b))) s.hinges.push(h);
        byBrick.set(wb.id, s);
      }
    }
    const order = specs.filter((s) => !s.consumed).sort((a, b) => Math.min(...a.bricks.map((x) => x.id)) - Math.min(...b.bricks.map((x) => x.id)));
    const made = order.map((s) => this.makeAsm(s));
    for (const a of made) for (const e of a.hinges) this.linkEdge(e);
    for (const e of relink) this.linkEdge(e);
    this.enforceCap();
    return made;
  }

  /** The first seat that drives (mode car / plane / boat; 'none' is a passenger seat). */
  private seatOf(bricks: Brick[]): Brick | null {
    let best: Brick | null = null;
    for (const b of bricks) if (b.kind === 'seat' && drives(b) && (!best || b.id < best.id)) best = b;
    return best;
  }

  /** Who drives a body: the first occupant (by time sat down) of a driving seat. */
  private driverOf(a: Asm): { seat: number; who: string } | null {
    for (const o of a.occupants) {
      const s = a.bricks.find((b) => b.id === o.seat);
      if (s && drives(s)) return o;
    }
    return null;
  }

  /** (Re)build the body's vehicle to drive as `seat`'s mode, facing its way. */
  private buildVehicle(a: Asm, seat: Brick | null) {
    const rw = this.rw!;
    a.vehicle?.dispose(rw);
    a.vehicle = null;
    a.seatId = seat && drives(seat) ? seat.id : null;
    const specs: WheelSpec[] = [];
    for (const b of a.bricks) {
      if (!a.wheels.has(b.id)) continue;
      const c = brickCentre(b);
      const ax = orientDir(b, 1, 0, 0);
      specs.push({ brickId: b.id, centre: new THREE.Vector3(c[0], c[1], c[2]).sub(a.ref), axle: new THREE.Vector3(ax[0], ax[1], ax[2]), radius: b.type === 'ball' ? b.sx / 2 : b.sz / 2 });
    }
    if (!seat || !drives(seat)) {
      // nobody can drive it (passenger seats only, or a trailer): its wheels still roll freely
      if (specs.length) a.vehicle = new Car(rw, a.body, 0, specs);
      return;
    }
    const mode = prop<string>(seat, 'mode');
    const dir = Number(prop<number>(seat, 'dir')) || 0;
    if (mode === 'car') {
      if (specs.length) a.vehicle = new Car(rw, a.body, dir, specs);
    } else if (mode === 'plane') a.vehicle = new Plane(a.body, dir);
    else if (mode === 'boat') a.vehicle = new Boat(a.body, dir);
  }

  private makeAsm(s: Spec): Asm {
    const R = this.R!;
    const rw = this.rw!;
    const wheels = s.wheels ?? new Set<number>();
    // reference origin: the middle of the group's grid box
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const b of s.bricks) {
      const [fx, fy, fz] = footprint(b);
      lo[0] = Math.min(lo[0], b.x);
      lo[1] = Math.min(lo[1], b.y * PLATE_HEIGHT);
      lo[2] = Math.min(lo[2], b.z);
      hi[0] = Math.max(hi[0], b.x + fx);
      hi[1] = Math.max(hi[1], (b.y + fy) * PLATE_HEIGHT);
      hi[2] = Math.max(hi[2], b.z + fz);
    }
    const ref = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
    let p = ref.clone();
    let q = new THREE.Quaternion();
    let v = new THREE.Vector3();
    let w = new THREE.Vector3();
    if (s.parent) {
      const par = s.parent;
      q = par.q.clone();
      p = par.p.clone().add(ref.clone().sub(par.ref).applyQuaternion(q));
      w = par.w.clone();
      v = par.v.clone().add(new THREE.Vector3().crossVectors(par.w, p.clone().sub(par.com)));
    }
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setLinvel(v.x, v.y, v.z)
      .setAngvel({ x: w.x, y: w.y, z: w.z })
      .setCanSleep(true)
      .setLinearDamping(0.05)
      .setAngularDamping(0.35)
      .setCcdEnabled(s.bricks.length <= 2);
    const body = rw.createRigidBody(desc);
    const seat = this.seatOf(s.bricks.filter((b) => !wheels.has(b.id)));
    const mode = seat ? prop<string>(seat, 'mode') : null;
    const a: Asm = {
      id: this.nextAsmId++,
      bricks: s.bricks,
      ids: new Set(s.bricks.map((b) => b.id)),
      wheels,
      ref,
      body,
      colliders: [],
      rigid: s.rigid,
      hinges: s.hinges,
      jointKeys: new Set(),
      group: new THREE.Group(),
      wheelPivots: [],
      stubs: [],
      vehicle: null,
      seatId: seat?.id ?? null,
      seats: s.bricks.filter((b) => b.kind === 'seat' && !wheels.has(b.id)).map((b) => b.id).sort((x, y) => x - y),
      occupants: [],
      born: this.clock,
      frozen: false,
      wet: 0,
      volume: 0,
      prevP: p.clone(),
      prevQ: q.clone(),
      curP: p.clone(),
      curQ: q.clone(),
      lastVy: v.y,
      soundT: 0,
      radius: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
      tmp: null,
      studs: null,
    };
    for (const b of s.bricks) {
      if (wheels.has(b.id)) continue;
      const cd = this.shapeDesc(b, ref, true);
      // a plane slides on its belly (no landing gear): the low friction wins against the ground's
      if (mode === 'plane') cd.setFriction(0.05).setFrictionCombineRule(R.CoefficientCombineRule.Min);
      const c = rw.createCollider(cd, body);
      a.colliders.push(c);
      this.colInfo.set(c.handle, { asm: a, brick: b.id });
      const [hx, hy, hz] = brickHalf(b);
      a.volume += 8 * hx * hy * hz;
    }
    for (const b of s.bricks) this.brickAsm.set(b.id, a);
    this.asms.set(a.id, a);
    // a brick anchored during play (Lock tool) holds its body still where it is
    if (s.bricks.some((b) => this.pinned.has(b.id))) this.freeze(a);
    // vehicle: drives as the first driving seat until someone sits in another (buildVehicle)
    this.buildVehicle(a, seat);
    this.buildMesh(a);
    this.net?.created?.(a.id, s.bricks.map((b) => b.id));
    return a;
  }

  private buildMesh(a: Asm) {
    const w = this.d.world;
    // the body's bricks, plus the bricks they are hinged to (at their edited places), so hinge and
    // motor stubs come out exactly as in the editor (a box face against a wheel leaves the stub to it)
    const tmp = new World();
    tmp.palette = w.palette;
    const solid = a.bricks.filter((b) => !a.wheels.has(b.id));
    for (const b of a.bricks) tmp.insert(b);
    for (const e of a.hinges) {
      const other = a.ids.has(e.a) ? e.b : e.a;
      const ob = a.ids.has(other) ? null : (this.lifted.get(other) ?? w.bricks.get(other));
      if (ob && !tmp.bricks.has(ob.id) && tmp.fits(brickBox(ob))) tmp.insert(ob);
    }
    const m = meshBricks(tmp, solid, true);
    // 3D studs on the body (the shader drops the stud texture near the camera, so a body without them
    // showed bare tops there): instanced in the body's group, refilled by updateStuds()
    if (m.studs.length) {
      a.studs = new BodyStuds(this.d.opaqueMat, m.studs, a.ref, SHADOW_LAYER);
      a.studs.group.visible = this.studReach !== null;
      a.group.add(a.studs.group);
    }
    const stubs = (list: Float32Array, parent: THREE.Object3D, off: THREE.Vector3) => {
      for (let i = 0; i < list.length; i += JOINT_STRIDE)
        a.stubs.push({ parent, p: new THREE.Vector3(list[i] - off.x, list[i + 1] - off.y, list[i + 2] - off.z), n: new THREE.Vector3(list[i + 3], list[i + 4], list[i + 5]), kind: list[i + 6] === 1 ? 'motor' : 'hinge' });
    };
    stubs(m.joints, a.group, a.ref);
    const add = (arr: typeof m.opaque, mat: THREE.Material, parent: THREE.Object3D, off: THREE.Vector3, shadow: boolean) => {
      if (!arr) return;
      const g = toGeometry(arr);
      g.translate(-off.x, -off.y, -off.z);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      if (shadow) mesh.layers.enable(SHADOW_LAYER);
      parent.add(mesh);
    };
    add(m.opaque, this.d.opaqueMat, a.group, a.ref, true);
    add(m.alpha, this.d.alphaMat, a.group, a.ref, false);
    for (const b of a.bricks) {
      if (!a.wheels.has(b.id)) continue;
      const wm = meshBricks(tmp, [b], false);
      const c = brickCentre(b);
      const centre = new THREE.Vector3(c[0], c[1], c[2]);
      const pivot = new THREE.Group();
      const spin = new THREE.Group();
      pivot.position.copy(centre).sub(a.ref);
      pivot.add(spin);
      add(wm.opaque, this.d.opaqueMat, spin, centre, true);
      add(wm.alpha, this.d.alphaMat, spin, centre, false);
      stubs(wm.joints, spin, centre);
      a.group.add(pivot);
      const ax = orientDir(b, 1, 0, 0);
      const axle = a.vehicle instanceof Car ? a.vehicle.axleLocal : new THREE.Vector3(ax[0], ax[1], ax[2]);
      a.wheelPivots.push({ pivot, spin, base: pivot.position.clone(), axle });
    }
    a.group.position.copy(a.curP);
    a.group.quaternion.copy(a.curQ);
    this.group.add(a.group);
  }

  private disposeAsmVisual(a: Asm) {
    a.studs?.dispose();
    a.studs = null;
    a.group.removeFromParent();
    a.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
  }

  private destroy(a: Asm) {
    const rw = this.rw!;
    a.vehicle?.dispose(rw);
    for (const c of a.colliders) this.colInfo.delete(c.handle);
    for (const k of a.jointKeys) this.forgetJoint(k);
    rw.removeRigidBody(a.body);
    for (const b of a.bricks) if (this.brickAsm.get(b.id) === a) this.brickAsm.delete(b.id);
    this.asms.delete(a.id);
    this.disposeAsmVisual(a);
    this.net?.destroyed?.(a.id);
  }

  private poseOf(a: Asm): Pose {
    const b = a.body;
    return { p: v3(b.translation()), q: q4(b.rotation()), ref: a.ref.clone(), v: v3(b.linvel()), w: v3(b.angvel()), com: v3(b.worldCom()) };
  }

  /**
   * Rebuild a body without some of its connections: bricks in `breakIds` lose every connection,
   * bricks in `removeIds` leave it altogether. The rest regroups over the rigid edges left.
   */
  private split(a: Asm, breakIds: Set<number>, removeIds: Set<number>): Asm[] {
    for (const id of breakIds) {
      for (const e of a.rigid.get(id) ?? []) this.broken.add(edgeKey(e.a, e.b));
      for (const e of a.hinges) if (e.a === id || e.b === id) this.breakEdge(e);
    }
    const keep = a.bricks.filter((b) => !removeIds.has(b.id));
    const keepIds = new Set(keep.map((b) => b.id));
    // rigid edges both ways (stored on the brick that found them)
    const adj = new Map<number, Edge[]>();
    for (const [, list] of a.rigid)
      for (const e of list) {
        if (!keepIds.has(e.a) || !keepIds.has(e.b) || this.broken.has(edgeKey(e.a, e.b))) continue;
        (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push(e);
        (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push(e);
      }
    const pose = this.poseOf(a);
    const seen = new Set<number>();
    const specs: Spec[] = [];
    for (const b of keep.slice().sort((x, y) => x.id - y.id)) {
      if (seen.has(b.id)) continue;
      const comp: Brick[] = [];
      const ids = new Set<number>();
      const stack = [b];
      seen.add(b.id);
      while (stack.length) {
        const c = stack.pop()!;
        comp.push(c);
        ids.add(c.id);
        for (const e of adj.get(c.id) ?? []) {
          const o = e.a === c.id ? e.b : e.a;
          if (seen.has(o)) continue;
          seen.add(o);
          stack.push(a.bricks.find((x) => x.id === o)!);
        }
      }
      const rigid = new Map<number, Edge[]>();
      for (const c of comp) {
        const list = (a.rigid.get(c.id) ?? []).filter((e) => ids.has(e.a) && ids.has(e.b) && !this.broken.has(edgeKey(e.a, e.b)));
        if (list.length) rigid.set(c.id, list);
      }
      const hinges = a.hinges.filter((e) => (ids.has(e.a) || ids.has(e.b)) && !this.broken.has(edgeKey(e.a, e.b)));
      specs.push({ bricks: comp, rigid, hinges, parent: pose });
    }
    // partners hinged to this body must be re-linked to the new pieces
    const relink = [...a.jointKeys].map((k) => this.jointEdges.get(k)).filter((e): e is Edge => !!e && !this.broken.has(edgeKey(e.a, e.b)));
    const wasSeat = this.seatId;
    const occupants = a.occupants.slice();
    this.destroy(a);
    const made = this.create(specs, relink);
    if (wasSeat !== null && !this.brickAsm.get(wasSeat)?.seats.includes(wasSeat)) this.leaveSeat(false);
    // everyone keeps their seat when the seat stays in a body (the local player too: it still drives)
    for (const o of occupants) {
      const na = this.brickAsm.get(o.seat);
      if (na && na.seats.includes(o.seat) && (o.who !== LOCAL || this.seatId === o.seat)) {
        na.occupants.push(o);
        const driver = this.driverOf(na);
        if (driver && driver.seat !== na.seatId) this.buildVehicle(na, na.bricks.find((b) => b.id === driver.seat) ?? null);
      } else if (o.who !== LOCAL) {
        this.remoteDrive.delete(o.who);
        this.net?.unseated?.(o.who);
      }
    }
    return made;
  }

  // ---------------------------------------------------------------- joints

  private bodyOf(id: number): RAPIER.RigidBody | null {
    const a = this.brickAsm.get(id);
    if (a) return a.body;
    if (this.staticCol.has(id)) return this.pin;
    return null;
  }

  private linkEdge(e: Edge) {
    if (!this.rw || e.kind === 'rigid') return;
    const key = edgeKey(e.a, e.b);
    if (this.broken.has(key) || this.joints.has(key)) return;
    const A = this.brickAsm.get(e.a);
    const B = this.brickAsm.get(e.b);
    if (A && A === B) return; // a car's own wheels, or hinged inside one rigid group
    const ba = this.bodyOf(e.a);
    const bb = this.bodyOf(e.b);
    if (!ba || !bb || ba === bb) return;
    const R = this.R!;
    const anc = new THREE.Vector3(...e.anchor);
    const la = A ? anc.clone().sub(A.ref) : anc;
    const lb = B ? anc.clone().sub(B.ref) : anc;
    const jd = R.JointData.revolute({ x: la.x, y: la.y, z: la.z }, { x: lb.x, y: lb.y, z: lb.z }, { x: e.axis[0], y: e.axis[1], z: e.axis[2] });
    const j = this.rw.createImpulseJoint(jd, ba, bb, true);
    j.setContactsEnabled(false);
    if (e.kind === 'motor') {
      // e.axis points from a to b. The part on the far side of the motor face turns at +speed about
      // the face's outward normal; seen from either brick that is +speed of b relative to a about
      // e.axis, whichever brick owns the face, and that is what Rapier's target velocity drives
      const m = Math.max(A ? A.body.mass() : 0, B ? B.body.mass() : 0, 0.5);
      (j as RAPIER.RevoluteImpulseJoint).configureMotorVelocity(e.speed ?? DEFAULT_MOTOR_SPEED, MOTOR_GAIN * m);
    }
    this.joints.set(key, j);
    this.jointEdges.set(key, e);
    A?.jointKeys.add(key);
    B?.jointKeys.add(key);
    if (!A) (this.groundJoints.get(e.a) ?? this.groundJoints.set(e.a, new Set()).get(e.a)!).add(key);
    if (!B) (this.groundJoints.get(e.b) ?? this.groundJoints.set(e.b, new Set()).get(e.b)!).add(key);
  }

  /** Drop the bookkeeping for a joint whose body is going away (Rapier removes the joint itself). */
  private forgetJoint(key: string) {
    const e = this.jointEdges.get(key);
    this.joints.delete(key);
    this.jointEdges.delete(key);
    if (e) {
      this.groundJoints.get(e.a)?.delete(key);
      this.groundJoints.get(e.b)?.delete(key);
      this.brickAsm.get(e.a)?.jointKeys.delete(key);
      this.brickAsm.get(e.b)?.jointKeys.delete(key);
    }
  }

  private removeJoint(key: string) {
    const j = this.joints.get(key);
    if (j && this.rw) this.rw.removeImpulseJoint(j, true);
    this.forgetJoint(key);
  }

  private breakEdge(e: Edge) {
    const k = edgeKey(e.a, e.b);
    this.broken.add(k);
    this.removeJoint(k);
  }

  // ---------------------------------------------------------------- edits during play

  /** Loose physical bricks still in the grid (held ones): pushFrom looks for them only when there are any. */
  private looseInGrid = 0;
  private editDepth = 0;
  /** Loose grid bricks to re-check when the current edit ends. */
  private pendingSettle = new Map<number, Brick>();

  /** Re-check these loose bricks now, or when the edit in progress ends (all its bricks are in by then). */
  private settleAfterEdit(bs: Brick[]) {
    if (this.editDepth <= 0) {
      this.settle(bs);
      return;
    }
    for (const b of bs) this.pendingSettle.set(b.id, b);
  }

  private editEnded() {
    this.editDepth = Math.max(0, this.editDepth - 1);
    if (this.editDepth > 0 || !this.pendingSettle.size) return;
    const seeds = [...this.pendingSettle.values()].sort((a, b) => a.id - b.id);
    this.pendingSettle.clear();
    if (this.rw) this.settle(seeds);
  }

  private onAdded(b: Brick) {
    if (!this.rw || !isPhysical(b)) return;
    this.addStatic(b);
    if (isLoose(b)) this.looseInGrid++;
    if (isLoose(b)) this.settleAfterEdit([b]);
  }

  private onRemoved(b: Brick) {
    if (!this.rw) return;
    this.removeStatic(b.id);
    if (isLoose(b) && isPhysical(b)) this.looseInGrid = Math.max(0, this.looseInGrid - 1);
    this.pendingSettle.delete(b.id);
    this.settleAfterEdit(this.looseAround(b));
  }

  // ---------------------------------------------------------------- edits of bricks in moving bodies

  /** Bricks anchored during play while in a body (their bodies are held still). */
  private pinned = new Set<number>();

  /** The edit session reaches bricks inside moving bodies through this (edit/session.ts BodyStore). */
  readonly store: BodyStore = {
    get: (id) => this.brickAsm.get(id)?.bricks.find((b) => b.id === id),
    remove: (id) => this.takeFromBody(id),
    replace: (b) => this.replaceInBody(b),
    fits: (id, b) => {
      const a = this.brickAsm.get(id);
      if (!a) return false;
      const tmp = new World();
      for (const x of a.bricks) if (x.id !== id) tmp.insert(x);
      return tmp.fits(brickBox(b));
    },
  };

  /** The building tools pick bricks of moving bodies through this (physics/bodyPick.ts). */
  readonly picker: BodyPicker = {
    pick: (ray, maxDist) => (this.rw && this.asms.size ? pickBodies(this.pickList(), ray, maxDist) : null),
    frameOf: (id) => {
      const a = this.brickAsm.get(id);
      return a ? frameMatrix(a.group, a.ref) : null;
    },
    worldOf: (id) => {
      const a = this.brickAsm.get(id);
      return a ? this.asmWorld(a) : null;
    },
  };

  private *pickList(): Iterable<PickBody> {
    for (const a of this.asms.values()) yield { group: a.group, ref: a.ref, radius: a.radius, world: () => this.asmWorld(a) };
  }

  private asmWorld(a: Asm): World {
    if (!a.tmp) {
      a.tmp = new World();
      a.tmp.palette = this.d.world.palette;
      for (const b of a.bricks) a.tmp.insert(b);
    }
    return a.tmp;
  }

  /** A brick leaves its body (deleted, or picked up by the Mover); the rest regroups. */
  private takeFromBody(id: number): Brick | undefined {
    const a = this.brickAsm.get(id);
    if (!a) return undefined;
    const b = a.bricks.find((x) => x.id === id)!;
    this.split(a, new Set(), new Set([id]));
    // it is no longer the level's brick out of the grid: it does not come back when play ends
    this.lifted.delete(id);
    this.pinned.delete(id);
    this.log(`take ${id}`);
    return b;
  }

  /**
   * A brick of a body changed (paint, surfaces, settings, size or place in the body's frame): its
   * body is rebuilt with connections worked out again among its bricks, so a weld painted away lets
   * go and a seat set to another mode drives that way. Anchoring a brick holds its body still.
   */
  private replaceInBody(b: Brick) {
    const a = this.brickAsm.get(b.id);
    if (!a) return;
    const i = a.bricks.findIndex((x) => x.id === b.id);
    a.bricks[i] = b;
    if (this.lifted.has(b.id)) this.lifted.set(b.id, b);
    if (isLoose(b)) this.pinned.delete(b.id);
    else this.pinned.add(b.id);
    const w = this.d.world;
    const tmp = new World();
    const solid = a.bricks.filter((x) => isPhysical(x));
    for (const x of solid) tmp.insert(x);
    const rigid = new Map<number, Edge[]>();
    const inner = new Map<string, Edge>();
    for (const x of solid)
      for (const e of connectionsOf(tmp, x)) {
        const k = edgeKey(e.a, e.b);
        if (this.broken.has(k)) continue;
        if (e.kind === 'rigid') (rigid.get(x.id) ?? rigid.set(x.id, []).get(x.id)!).push(e);
        else if (!inner.has(k)) inner.set(k, e);
      }
    a.rigid = rigid;
    a.hinges = [...inner.values(), ...a.hinges.filter((e) => !(a.ids.has(e.a) && a.ids.has(e.b)))];
    // walk-through bricks take no part in physics: they leave the body, back to their place in the
    // level if it is free (else they wait out of play and come back when it ends)
    const out = a.bricks.filter((x) => !isPhysical(x));
    this.split(a, new Set(), new Set(out.map((x) => x.id)));
    for (const x of out) {
      if (w.bricks.has(x.id) || !w.fits(brickBox(x))) continue;
      w.insert(x);
      this.d.chunks.inserted(x);
      this.lifted.delete(x.id);
    }
    this.log(`changed ${b.id}`);
  }

  private onReset() {
    if (!this.rw) return;
    const R = this.R!;
    this.leaveSeat(false);
    this.lifted.clear();
    this.teardown();
    this.restoreQueue = [];
    this.broken.clear();
    this.begin(R);
  }

  // ---------------------------------------------------------------- explosions

  /**
   * Blast at `at` with radius `radius` (play/projectiles.ts hands explosions here while play runs).
   * Returns false when the engine is not running (the caller falls back to its own debris).
   */
  blast(at: THREE.Vector3, radius: number): boolean {
    if (!this.rw) return false;
    const w = this.d.world;
    const jointR = radius * JOINT_SHARE;
    const coreR = radius * CORE_SHARE;
    // ---- grid bricks: knocked out of the grid as single bodies
    const knock: Brick[] = [];
    const x0 = Math.floor(at.x - jointR - 1);
    const x1 = Math.floor(at.x + jointR + 1);
    const z0 = Math.floor(at.z - jointR - 1);
    const z1 = Math.floor(at.z + jointR + 1);
    const y0 = Math.floor((at.y - jointR - 1) / PLATE_HEIGHT);
    const y1 = Math.floor((at.y + jointR + 1) / PLATE_HEIGHT);
    // every brick in those cells, once (fine boxes: tipped and offset bricks too)
    w.queryBox({ x0: x0 * 5, y0: y0 * 2, z0: z0 * 5, x1: (x1 + 1) * 5, y1: (y1 + 1) * 2, z1: (z1 + 1) * 5 }, (b) => {
      if (b.locked || !isPhysical(b) || !isDestructible(b)) return;
      const d = distToBrick(at, b);
      const [fx, , fz] = footprint(b);
      if (isLoose(b) ? d <= jointR : d <= coreR && fx * fz < 64) knock.push(b);
    });
    knock.sort((a, b) => a.id - b.id);
    const restore: number[] = [];
    let hit = knock.length > 0;
    if (knock.length) {
      const around = new Map<number, Brick>();
      const relink: Edge[] = [];
      for (const b of knock) {
        for (const e of connectionsOf(w, b)) this.broken.add(edgeKey(e.a, e.b));
        for (const nb of this.looseAround(b)) around.set(nb.id, nb);
      }
      for (const b of knock) {
        relink.push(...this.liftBrick(b));
        around.delete(b.id);
        restore.push(b.id);
      }
      for (const e of relink) this.breakEdge(e);
      this.create(knock.map((b) => ({ bricks: [b], rigid: new Map(), hinges: [] })));
      // whatever hung on them comes down (as one piece per welded group)
      restore.push(...this.settle([...around.values()].sort((a, b) => a.id - b.id)));
    }
    // ---- moving bodies: connections inside the joint radius break
    for (const a of [...this.asms.values()].sort((x, y) => x.id - y.id)) {
      if (!this.asms.has(a.id) || a.bricks.length < 2) continue;
      const breakIds = new Set<number>();
      for (const b of a.bricks) if (!b.locked && isDestructible(b) && this.brickDist(a, b, at) <= jointR) breakIds.add(b.id);
      if (breakIds.size) {
        hit = true;
        this.split(a, breakIds, new Set());
      }
    }
    // ---- push everything in the radius outward
    const knocked = new Set(restore);
    for (const a of [...this.asms.values()].sort((x, y) => x.id - y.id)) {
      if (a.frozen) continue;
      let inR = 0;
      for (const b of a.bricks) if (this.brickDist(a, b, at) <= radius) inR++;
      if (!inR) continue;
      hit = true;
      const body = a.body;
      const com = v3(body.worldCom());
      const dir = com.clone().sub(at);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize();
      const share = Math.min(1, Math.max(0.15, (2 * inR) / a.bricks.length));
      const fresh = a.bricks.some((b) => knocked.has(b.id));
      const speed = (fresh ? 30 : 22) + this.rand() * 22;
      const dv = dir.multiplyScalar(speed * share).add(new THREE.Vector3(0, (22 + this.rand() * 18) * share, 0));
      const m = body.mass();
      body.applyImpulse({ x: dv.x * m, y: dv.y * m, z: dv.z * m }, true);
      const wv = v3(body.angvel());
      wv.x += (this.rand() - 0.5) * 12 * share;
      wv.y += (this.rand() - 0.5) * 12 * share;
      wv.z += (this.rand() - 0.5) * 12 * share;
      body.setAngvel({ x: wv.x, y: wv.y, z: wv.z }, true);
    }
    // ---- death pieces in the radius fly too
    for (const { body } of this.props.values()) {
      const t = v3(body.translation());
      const d = t.distanceTo(at);
      if (d > radius) continue;
      const dir = t.sub(at);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize();
      const k = 1 - d / radius;
      const m = body.mass();
      const dv = dir.multiplyScalar((30 + this.rand() * 20) * k).add(new THREE.Vector3(0, 20 * k, 0));
      body.applyImpulse({ x: dv.x * m, y: dv.y * m, z: dv.z * m }, true);
    }
    if (hit) sound('brick/clatter', { at });
    // level/host setting brickRegen: seconds until blasted bricks come back (0 = not while playing)
    const regen = activeSettings().brickRegen;
    if (restore.length && regen > 0) this.restoreQueue.push({ t: this.clock + regen + this.rand() * 3, ids: restore });
    this.log(`blast knocked=${knock.length} restore=${restore.length}`);
    return true;
  }

  /** Distance from a point to a brick of a body (centre distance less the half diagonal of its box). */
  private brickDist(a: Asm, b: Brick, at: THREE.Vector3): number {
    const c = this.brickWorldCentre(a, b, _v1);
    const [hx, hy, hz] = brickHalf(b);
    return Math.max(0, c.distanceTo(at) - Math.min(Math.hypot(hx, hy, hz), Math.max(hx, hy, hz)));
  }

  private brickWorldCentre(a: Asm, b: Brick, out = new THREE.Vector3()): THREE.Vector3 {
    const c = brickCentre(b);
    return out.set(c[0] - a.ref.x, c[1] - a.ref.y, c[2] - a.ref.z).applyQuaternion(a.curQ).add(a.curP);
  }

  /** Bricks due back go back into the grid (when their place is free). */
  private processRestores() {
    if (!this.restoreQueue.length) return;
    const w = this.d.world;
    const due = this.restoreQueue.filter((r) => r.t <= this.clock);
    if (!due.length) return;
    this.restoreQueue = this.restoreQueue.filter((r) => r.t > this.clock);
    const ids = due.flatMap((r) => r.ids).filter((id) => this.lifted.has(id) && !w.bricks.has(id));
    const ready: Brick[] = [];
    const later: number[] = [];
    for (const id of ids.sort((a, b) => a - b)) {
      const b = this.lifted.get(id)!;
      if (w.fits(brickBox(b))) ready.push(b);
      else later.push(id);
    }
    if (later.length) this.restoreQueue.push({ t: this.clock + 0.5, ids: later });
    if (!ready.length) return;
    // out of their bodies first
    const byAsm = new Map<Asm, Set<number>>();
    for (const b of ready) {
      const a = this.brickAsm.get(b.id);
      if (a) (byAsm.get(a) ?? byAsm.set(a, new Set()).get(a)!).add(b.id);
    }
    for (const [a, rm] of byAsm) if (this.asms.has(a.id)) this.split(a, new Set(), rm);
    const back = new Set(ready.map((b) => b.id));
    for (const k of [...this.broken]) {
      const [x, y] = k.split(':').map(Number);
      if (back.has(x) || back.has(y)) this.broken.delete(k);
    }
    const returned: number[] = [];
    for (const b of ready) {
      if (!w.fits(brickBox(b))) continue;
      w.insert(b);
      this.d.chunks.inserted(b);
      this.lifted.delete(b.id);
      returned.push(b.id);
      if (isPhysical(b)) this.addStatic(b);
      if (isPhysical(b) && isLoose(b)) this.looseInGrid++;
    }
    if (returned.length) this.net?.restored?.(returned);
    this.settle(ready.filter((b) => isLoose(b) && w.bricks.has(b.id)));
    this.log(`restore ${ready.length}`);
  }

  // ---------------------------------------------------------------- stepping

  /** Real-time stepping from the render loop (play mode, not frozen). */
  update(dt: number) {
    if (!this.rw) return;
    this.manual = false;
    this.acc += dt;
    let n = 0;
    while (this.acc >= DT && n < MAX_STEPS) {
      this.step();
      this.acc -= DT;
      n++;
    }
    if (n === MAX_STEPS) this.acc = Math.min(this.acc, DT);
  }

  private step() {
    const rw = this.rw!;
    this.clock += DT;
    this.soundsThisStep = 0;
    const pm = this.play;
    if (pm && pm.dead > 0 && this.seatId !== null) this.leaveSeat(false);
    const seatedIn = this.seatId !== null ? this.brickAsm.get(this.seatId) : undefined;
    const driving = seatedIn && this.driverOf(seatedIn)?.who === LOCAL ? seatedIn : undefined;
    const input = driving && pm ? this.driveInput(pm, driving.vehicle?.mode) : null;
    this.updateWater();
    for (const a of this.asms.values()) {
      if (a.frozen) continue;
      if (this.hasWater && !a.body.isSleeping()) this.buoy(a);
      if (!a.vehicle) continue;
      // a network player driving (netplay sends their keys)
      const drv = a === driving ? null : this.driverOf(a);
      const remoteIn = drv && drv.who !== LOCAL ? (this.remoteDrive.get(drv.who) ?? null) : null;
      if (remoteIn) a.body.wakeUp();
      a.vehicle.step(DT, a === driving ? input : remoteIn, a.wet);
    }
    rw.step();
    const fellOut: Asm[] = [];
    for (const a of this.asms.values()) {
      a.prevP.copy(a.curP);
      a.prevQ.copy(a.curQ);
      if ((a.frozen && !a.scriptMoved) || a.body.isSleeping()) continue;
      v3(a.body.translation(), a.curP);
      q4(a.body.rotation(), a.curQ);
      const vy = a.body.linvel().y;
      a.soundT -= DT;
      if (a.lastVy < -8 && vy - a.lastVy > 6 && a.soundT <= 0 && this.soundsThisStep < 4) {
        sound('brick/debris_land', { at: a.curP, volume: Math.min(1, -a.lastVy / 40) });
        this.soundsThisStep++;
        a.soundT = 0.15;
      }
      a.lastVy = vy;
      if (a.curP.y < KILL_Y) fellOut.push(a);
    }
    // fell off the world: the piece despawns; the level's own bricks in it come back after the
    // regenerate delay like blasted ones (brickRegen; 0 = not while playing), bricks built in play are gone
    for (const a of fellOut) {
      const ids = a.bricks.map((b) => b.id).filter((id) => this.lifted.has(id));
      for (const o of a.occupants) if (o.who !== LOCAL) this.net?.unseated?.(o.who);
      this.destroy(a);
      const regen = activeSettings().brickRegen;
      if (ids.length && regen > 0) this.restoreQueue.push({ t: this.clock + regen + this.rand() * 3, ids });
      this.log(`fell out ${a.id} restore=${regen > 0 ? ids.length : 0}`);
    }
    this.pushPlayer();
    this.processRestores();
  }

  driveInput(pm: PlayMode, mode?: string): DriveInput {
    const i = pm.input;
    if (mode === 'plane') return this.flightInput(pm);
    // nose up / down: the vehicle bindings, read into alt / duck while driving (E or F / Q or C;
    // LT or X / B on a gamepad by default)
    const pitch = this.extra.pitch || (i.alt ? 1 : 0) - (i.duck ? 1 : 0);
    // a stick or touch pad (input/) gives analog throttle and steering; keys give full deflection
    const mx = i.moveX ?? 0;
    const my = i.moveY ?? 0;
    const analog = Math.hypot(mx, my) > 0.05;
    const throttle = analog ? THREE.MathUtils.clamp(my, -1, 1) : (i.forward ? 1 : 0) - (i.back ? 1 : 0);
    const steer = analog ? THREE.MathUtils.clamp(mx, -1, 1) : (i.right ? 1 : 0) - (i.left ? 1 : 0);
    return { throttle, steer, pitch };
  }

  /** The vehicle you sit in: its mode if you drive it, 'passenger' if not, null on foot (status bar tip). */
  seatedMode(): string | null {
    if (this.remote) return this.remote.seatedMode();
    if (this.seatId === null) return null;
    const a = this.brickAsm.get(this.seatId);
    if (!a) return null;
    return this.driverOf(a)?.who === LOCAL ? (a.vehicle?.mode ?? 'passenger') : 'passenger';
  }

  /** The mouse cursor's place on the view (-1..1 each way) while the mouse is the input, else null (main.ts). */
  pointerAim: (() => { x: number; y: number } | null) | null = null;
  /** Tests: a fixed world direction for planes to fly toward (hooks planeAim). */
  aimOverride: THREE.Vector3 | null = null;
  /** The world direction through a point of the view (-1..1 each way), from the camera (main.ts). */
  screenAim: ((x: number, y: number) => THREE.Vector3) | null = null;

  /**
   * Planes fly where the pilot points: toward the mouse cursor, or a spot the stick (or A / D and
   * E / Q) pushes off the middle of the view; the plane turns its nose there by itself (vehicles.ts).
   * W / S (the bumpers on a gamepad) speed up and slow down, and the speed stays.
   */
  private flightInput(pm: PlayMode): DriveInput {
    const i = pm.input;
    const mx = i.moveX ?? 0;
    const my = i.moveY ?? 0;
    const analog = Math.hypot(mx, my) > 0.05;
    const invert = loadOptions().invertFlight ?? true;
    // the aim pushed off the middle: the stick (pushed forward = nose down, like a pilot's stick,
    // unless Options turns that round), or A / D and E / Q (nose up / down)
    const ox = analog ? THREE.MathUtils.clamp(mx, -1, 1) : (i.right ? 1 : 0) - (i.left ? 1 : 0);
    const oy = analog ? THREE.MathUtils.clamp(invert ? -my : my, -1, 1) : (i.alt ? 1 : 0) - (i.duck ? 1 : 0);
    // The ship flies at the crosshair: the camera's ray through the middle of the view (the pilot
    // turns the view: right mouse button in third person, the mouse in first person and shoulder
    // view, the right stick on a pad); the stick / keys can nudge the aim off the middle.
    const nx = THREE.MathUtils.clamp(ox * 0.6, -0.95, 0.95);
    const ny = THREE.MathUtils.clamp(oy * 0.5 + this.extra.pitch * 0.5, -0.95, 0.95);
    const dir = this.aimOverride ?? this.screenAim?.(nx, ny) ?? null;
    const throttle = (i.forward ? 1 : 0) - (i.back ? 1 : 0);
    // go: Attack (mouse 1) or W held
    const go = !!i.attack || !!i.forward;
    return { throttle, steer: ox, pitch: oy, aim: dir ? { x: dir.x, y: dir.y, z: dir.z } : null, go };
  }
  /**
   * Hold a body still where it is: kinematic, so it no longer moves but still blocks figures and
   * shots and is still pickable (Rapier fixed bodies would leave the "bodies" queries).
   */
  private freeze(a: Asm) {
    if (a.frozen) return;
    a.frozen = true;
    a.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    a.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    a.body.setBodyType(this.R!.RigidBodyType.KinematicPositionBased, false);
  }

  private enforceCap() {
    let live = [...this.asms.values()].filter((a) => !a.frozen);
    let bricks = live.reduce((s, a) => s + a.bricks.length, 0);
    if (live.length <= MAX_BODIES && bricks <= MAX_DYNAMIC_BRICKS) return;
    const drivingAsm = this.seatId !== null ? this.brickAsm.get(this.seatId) : undefined;
    live = live.filter((a) => !a.vehicle && a !== drivingAsm).sort((x, y) => x.born - y.born || x.id - y.id);
    for (const a of live) {
      if (this.asms.size - [...this.asms.values()].filter((x) => x.frozen).length <= MAX_BODIES && bricks <= MAX_DYNAMIC_BRICKS) break;
      this.freeze(a);
      bricks -= a.bricks.length;
    }
  }

  // ---------------------------------------------------------------- water

  private updateWater() {
    const w = this.d.world;
    if (w.specialsVersion === this.waterVersion) return;
    this.waterVersion = w.specialsVersion;
    this.hasWater = [...w.specials.values()].some((b) => b.kind === 'water');
  }

  private waterTop(x: number, z: number, yLo: number, yHi: number): number | null {
    const w = this.d.world;
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    for (let py = Math.floor(yHi / PLATE_HEIGHT); py >= Math.floor(yLo / PLATE_HEIGHT) - 1; py--) {
      const b = w.brickAt(ix, py, iz);
      if (b?.kind === 'water') {
        // stacked water: climb to the top of the column
        let top = b;
        for (let k = 0; k < 64; k++) {
          const up = w.brickAt(ix, top.y + footprint(top)[1], iz);
          if (up?.kind !== 'water') break;
          top = up;
        }
        return (top.y + footprint(top)[1]) * PLATE_HEIGHT;
      }
    }
    return null;
  }

  /** Buoyancy and water drag on one body (per brick, sampled on big bodies). */
  private buoy(a: Asm) {
    const body = a.body;
    const p = v3(body.translation());
    const q = q4(body.rotation());
    const list = a.bricks.filter((b) => !a.wheels.has(b.id));
    const stride = Math.max(1, Math.ceil(list.length / 48));
    let wet = 0;
    let total = 0;
    const c = new THREE.Vector3();
    for (let i = 0; i < list.length; i += stride) {
      const b = list[i];
      const bc = brickCentre(b);
      c.set(bc[0] - a.ref.x, bc[1] - a.ref.y, bc[2] - a.ref.z).applyQuaternion(q).add(p);
      const [hx, hy, hz] = brickHalf(b);
      const vol = 8 * hx * hy * hz * stride;
      total += vol;
      const top = this.waterTop(c.x, c.z, c.y - hy, c.y + hy);
      if (top === null) continue;
      const frac = THREE.MathUtils.clamp((top - (c.y - hy)) / (2 * hy), 0, 1);
      if (frac <= 0) continue;
      wet += frac * vol;
      const f = frac * vol * WATER_DENSITY * GRAVITY * DT;
      body.applyImpulseAtPoint({ x: 0, y: f, z: 0 }, { x: c.x, y: c.y, z: c.z }, true);
    }
    a.wet = total > 0 ? wet / total : 0;
    if (a.wet > 0) {
      const k = Math.min(1, 1.6 * a.wet * DT);
      const lv = body.linvel();
      const m = body.mass();
      body.applyImpulse({ x: -lv.x * k * m, y: -lv.y * k * 1.5 * m, z: -lv.z * k * m }, true);
      const av = body.angvel();
      const ka = Math.min(1, 3 * a.wet * DT);
      body.setAngvel({ x: av.x * (1 - ka), y: av.y * (1 - ka * 0.5), z: av.z * (1 - ka) }, true);
    }
  }

  // ---------------------------------------------------------------- characters

  /** Moving brick colliders overlapping an axis-aligned box (world units). */
  private overlapping(min: THREE.Vector3, max: THREE.Vector3, fn: (a: Asm) => void) {
    if (!this.rw || this.asms.size === 0) return;
    const R = this.R!;
    const shape = new R.Cuboid((max.x - min.x) / 2, (max.y - min.y) / 2, (max.z - min.z) / 2);
    const seen = new Set<number>();
    this.rw.intersectionsWithShape(
      { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
      { x: 0, y: 0, z: 0, w: 1 },
      shape,
      (col) => {
        const info = this.colInfo.get(col.handle);
        if (info?.asm && !seen.has(info.asm.id)) {
          seen.add(info.asm.id);
          fn(info.asm);
        }
        return true;
      },
      ONLY_BODIES,
    );
  }

  /** True if a box overlaps a moving brick body (NPC controllers can call this too). */
  collideBox(min: THREE.Vector3, max: THREE.Vector3): boolean {
    let hit = false;
    this.overlapping(min, max, () => (hit = true));
    return hit;
  }

  /** Velocity of the moving body under a point (feet), or null: for riding platforms (NPCs too). */
  groundVelocity(x: number, y: number, z: number, halfWidth = PR * 0.9): THREE.Vector3 | null {
    if (this.remote) return this.remote.groundVelocity(x, y, z);
    let best: Asm | null = null;
    this.overlapping(new THREE.Vector3(x - halfWidth, y - 0.12, z - halfWidth), new THREE.Vector3(x + halfWidth, y + 0.02, z + halfWidth), (a) => {
      if (!best) best = a;
    });
    if (!best) return null;
    return v3((best as Asm).body.velocityAtPoint({ x, y, z }));
  }

  private figureBox(x: number, y: number, z: number, shrink = 0.02) {
    return [new THREE.Vector3(x - PR + shrink, y + shrink, z - PR + shrink), new THREE.Vector3(x + PR - shrink, y + PH - shrink, z + PR - shrink)] as const;
  }

  /** Hooks handed to the controller (PlayDeps.physics). */
  readonly playHooks: PhysicsHooks = {
    blocked: (x, y, z) => {
      if (this.remote) return this.remote.blocked(x, y, z);
      if (!this.rw || this.asms.size === 0) return false;
      const [lo, hi] = this.figureBox(x, y, z);
      return this.collideBox(lo, hi);
    },
    afterMove: (pm, dt) => (this.remote ? this.remote.afterMove(pm, dt) : this.afterMove(pm, dt)),
    drive: (pm, dt) => (this.remote ? this.remote.drive(pm, dt) : this.drive(pm, dt)),

    pushFrom: (x, y, z, axis, speed) => this.pushFrom(x, y, z, axis, speed),
    kickProps: (x, y, z, vx, vz) => this.kickProps(x, y, z, vx, vz),
    addProp: (obj, half, vel, spin) => this.addProp(obj, half, vel, spin),
    removeProp: (id) => this.removeProp(id),
  };

  private afterMove(pm: PlayMode, dt: number) {
    if (!this.rw) return;
    this.kickProps(pm.pos.x, pm.pos.y, pm.pos.z, pm.vel.x, pm.vel.z);
    if (this.asms.size === 0) return;
    const w = this.d.world;
    // ride what we stand on
    if (pm.grounded) {
      const gv = this.groundVelocity(pm.pos.x, pm.pos.y, pm.pos.z);
      if (gv) {
        const np = pm.pos.clone().addScaledVector(gv, dt);
        if (!this.gridBlocked(w, np.x, np.y, np.z) && !this.playHooks.blocked(np.x, np.y + 0.02, np.z)) pm.pos.copy(np);
        else if (!this.gridBlocked(w, np.x, pm.pos.y, np.z) && !this.playHooks.blocked(np.x, pm.pos.y + 0.02, np.z)) {
          pm.pos.x = np.x;
          pm.pos.z = np.z;
        }
      }
    }
    // (bodies we walk into are pushed from the controller's collision: pushFrom)
    // sit on a vehicle seat that belongs to a moving body
    this.trySit(pm);
  }

  // ---------------------------------------------------------------- pushing and hitting bricks

  /**
   * A figure with its feet at (x, y, z) walks into something while moving along world axis `axis`
   * at `speed` (studs/s, signed): play/kinematic.ts asks before it would step up or stop. Moving
   * bodies in the way are pushed toward the figure's speed scaled by the masses (mass / (mass + m)),
   * so heavy builds barely move; loose bricks held only on studs come off when their group is light
   * (UNSEAT_MASS) and are pushed too. True if what was in the way gives way (the figure then stays
   * against it instead of climbing it). Players and NPCs use it; online the host (members report).
   */
  pushFrom(x: number, y: number, z: number, axis: 0 | 2, speed: number, mass = FIGURE_MASS): boolean {
    if (this.remote) {
      this.remote.push?.(x, y, z, axis, speed);
      return false;
    }
    if (!this.rw || Math.abs(speed) < 0.5 || (this.looseInGrid === 0 && this.asms.size === 0)) return false;
    const sign = Math.sign(speed);
    const [lo, hi] = this.figureBox(x, y, z);
    lo.y = y + 0.1; // what the feet stand on is not in the way
    // loose bricks in the grid in the way: off their studs if light enough
    const w = this.d.world;
    const loose = new Map<number, Brick>();
    if (this.looseInGrid > 0)
      w.queryBox(
      { x0: Math.floor(lo.x * 5), y0: Math.floor(lo.y * 5), z0: Math.floor(lo.z * 5), x1: Math.ceil(hi.x * 5), y1: Math.ceil(hi.y * 5), z1: Math.ceil(hi.z * 5) },
      (b) => {
        if (isLoose(b) && isPhysical(b) && !b.locked) loose.set(b.id, b);
      },
    );
    let gave = false;
    for (const b of [...loose.values()].sort((p, q) => p.id - q.id)) if (w.bricks.has(b.id) && this.unseat(b)) gave = true;
    // moving bodies in the way (collected first: Rapier allows no changes inside its query callback)
    const inWay: Asm[] = [];
    this.overlapping(lo, hi, (a) => inWay.push(a));
    for (const a of inWay) {
      if (a.frozen) continue;
      const body = a.body;
      const m = body.mass();
      const target = Math.abs(speed) * (mass / (mass + m));
      const v = body.linvel();
      const along = (axis === 0 ? v.x : v.z) * sign;
      if (along < target) {
        const dv = Math.min(target - along, 40);
        const com = body.worldCom();
        // pushed at the figure's front, about waist high (a tall light part topples)
        const py = THREE.MathUtils.clamp(com.y, y + 0.5, y + 2.5);
        const px = axis === 0 ? x + sign * PR : com.x;
        const pz = axis === 2 ? z + sign * PR : com.z;
        body.applyImpulseAtPoint({ x: axis === 0 ? sign * dv * m : 0, y: 0, z: axis === 2 ? sign * dv * m : 0 }, { x: px, y: py, z: pz }, true);
      }
      if (m <= PUSH_GIVE_MASS) gave = true;
    }
    return gave;
  }

  /** Mass of a brick as a body would have it (DENSITY times its box volume). */
  private massOf(b: Brick): number {
    const [hx, hy, hz] = brickHalf(b);
    return 8 * hx * hy * hz * DENSITY;
  }

  /**
   * Walked into: a loose grid brick's rigid group comes off the studs that hold it, if no weld holds
   * it and the whole group is light. True if it came off (it is a moving body then).
   */
  private unseat(start: Brick): boolean {
    const w = this.d.world;
    const comp: Brick[] = [];
    const holds: string[] = [];
    const seen = new Set<number>([start.id]);
    const queue = [start];
    let mass = 0;
    while (queue.length) {
      const b = queue.pop()!;
      comp.push(b);
      mass += this.massOf(b);
      if (mass > UNSEAT_MASS || comp.length > 64) return false;
      for (const e of connectionsOf(w, b)) {
        const k = edgeKey(e.a, e.b);
        if (this.broken.has(k) || e.kind !== 'rigid') continue;
        const nb = w.bricks.get(e.b)!;
        if (!isLoose(nb)) {
          // held: studs may let go, a weld does not
          const f = FACE_OF_AXIS(e.axis);
          const sa = joinSurface(b, f);
          const sb = joinSurface(nb, OPPOSITE_FACE[f]);
          if (sa === Surface.Weld || sb === Surface.Weld) return false;
          holds.push(k);
          continue;
        }
        if (!seen.has(nb.id)) {
          seen.add(nb.id);
          queue.push(nb);
        }
      }
    }
    for (const k of holds) this.broken.add(k);
    const lifted = this.settle([start]);
    if (lifted.length) this.log(`unseat ${start.id} n=${lifted.length}`);
    return lifted.length > 0;
  }

  /**
   * A weapon hit brick `id` at `point` going `dir` (unit) with `impulse` (mass x studs/s): a brick of
   * a moving body takes the impulse there; a loose brick in the grid is knocked out of it first (its
   * connections break, whatever hung on it comes down) when the hit would give it KNOCK_SPEED.
   * Anchored bricks do not move. Online members report their blade hits to the host (remote.hit).
   */
  hitBrick(id: number, point: THREE.Vector3, dir: THREE.Vector3, impulse: number): boolean {
    if (this.remote) {
      this.remote.hit?.(id, point, dir, impulse);
      return false;
    }
    if (!this.rw || impulse <= 0) return false;
    const w = this.d.world;
    let a = this.brickAsm.get(id);
    if (!a) {
      const b = w.bricks.get(id);
      if (!b || !isLoose(b) || !isPhysical(b) || b.locked || impulse / this.massOf(b) < KNOCK_SPEED) return false;
      const around = this.looseAround(b);
      for (const e of connectionsOf(w, b)) this.broken.add(edgeKey(e.a, e.b));
      const relink = this.liftBrick(b);
      for (const e of relink) this.breakEdge(e);
      this.create([{ bricks: [b], rigid: new Map(), hinges: [] }]);
      this.settle(around.filter((x) => x.id !== b.id).sort((p, q) => p.id - q.id));
      this.log(`knock ${id}`);
      a = this.brickAsm.get(id);
    }
    if (!a || a.frozen) return !!a;
    const body = a.body;
    const m = body.mass();
    const dv = Math.min(impulse / m, MAX_HIT_SPEED);
    body.applyImpulseAtPoint({ x: dir.x * dv * m, y: (dir.y + 0.25) * dv * m, z: dir.z * dv * m }, { x: point.x, y: point.y, z: point.z }, true);
    return true;
  }

  private gridBlocked(w: World, px: number, py: number, pz: number): boolean {
    return w.solidBoxHit(px - PR, py, pz - PR, px + PR, py + PH, pz + PR, 1e-4);
  }

  /** Moving bodies that run into the figure push it along. */
  private pushPlayer() {
    const pm = this.play;
    if (!pm?.active || pm.dead > 0 || this.seatId !== null || this.asms.size === 0) return;
    const w = this.d.world;
    const [lo, hi] = this.figureBox(pm.pos.x, pm.pos.y + 0.1, pm.pos.z, 0.05);
    const centre = new THREE.Vector3(pm.pos.x, pm.pos.y + PH / 2, pm.pos.z);
    const hits: Asm[] = [];
    this.overlapping(lo, hi, (a) => hits.push(a));
    for (const a of hits) {
      if (a.frozen) continue;
      const v = v3(a.body.velocityAtPoint({ x: centre.x, y: centre.y, z: centre.z }));
      if (v.length() < 1.5) continue;
      const nx = pm.pos.x + v.x * DT;
      const nz = pm.pos.z + v.z * DT;
      if (!this.gridBlocked(w, nx, pm.pos.y, nz)) {
        pm.pos.x = nx;
        pm.pos.z = nz;
      }
      pm.vel.x = v.x;
      pm.vel.z = v.z;
      if (v.y > 0) pm.vel.y = Math.max(pm.vel.y, v.y);
    }
  }

  private seatTopLocal(a: Asm, seat: Brick): THREE.Vector3 {
    const c = brickCentre(seat);
    const [, hy] = brickHalf(seat);
    return new THREE.Vector3(c[0], c[1] + hy, c[2]).sub(a.ref);
  }

  private trySit(pm: PlayMode) {
    if (this.seatId !== null || pm.vel.y > 0.5 || pm.dead > 0) return;
    let touchingBlocked = false;
    for (const a of this.asms.values()) {
      if (a.frozen) continue;
      for (const seatId of a.seats) {
      if (a.occupants.some((o) => o.seat === seatId)) continue; // taken
      const seat = a.bricks.find((b) => b.id === seatId)!;
      // the feet in the body's frame
      const inv = a.curQ.clone().invert();
      const feet = pm.pos.clone().sub(a.curP).applyQuaternion(inv);
      const top = this.seatTopLocal(a, seat);
      const [hx, , hz] = brickHalf(seat);
      const over = Math.abs(feet.x - top.x) < hx + PR && Math.abs(feet.z - top.z) < hz + PR;
      const onTop = over && feet.y >= top.y - 0.35 && feet.y <= top.y + 0.12;
      if (!onTop) continue;
      if (this.seatBlocked === seat.id) {
        touchingBlocked = true;
        continue;
      }
      this.seatId = seat.id;
      a.occupants.push({ seat: seat.id, who: LOCAL });
      // the first one seated in a driving seat drives, as their seat's mode
      const driver = this.driverOf(a);
      if (driver && driver.seat !== a.seatId) this.buildVehicle(a, a.bricks.find((b) => b.id === driver.seat) ?? null);
      this.jumpWas = pm.input.jump;
      this.savedCamDist = pm.camDist;
      pm.camDist = Math.max(pm.camDist, 22);
      this.log(`sit ${seat.id}`);
      this.onSeat?.(true, seat.id);
      this.placeSeated(pm);
      return;
      }
    }
    // the seat just left takes you again only after you have stood somewhere else (not mid-jump),
    // a few studs away: landing back on the vehicle's own deck beside it (a hovering ship you
    // jumped out of) is not "somewhere else"
    if (!touchingBlocked && pm.grounded && this.seatBlocked !== null) {
      const a = this.brickAsm.get(this.seatBlocked);
      const seat = a?.bricks.find((b) => b.id === this.seatBlocked);
      if (!a || !seat) this.seatBlocked = null;
      else {
        const top = this.seatTopLocal(a, seat).applyQuaternion(a.curQ).add(a.curP);
        if (Math.hypot(pm.pos.x - top.x, pm.pos.z - top.z) > 3) this.seatBlocked = null;
      }
    }
  }

  /** Seated: the figure rides the seat; jump gets up. True = the controller skips walking. */
  private drive(pm: PlayMode, _dt: number): boolean {
    if (this.seatId === null) return false;
    if (!this.brickAsm.has(this.seatId)) {
      this.leaveSeat(true);
      return false;
    }
    const jump = pm.input.jump;
    const pressed = jump && !this.jumpWas;
    this.jumpWas = jump;
    if (pressed) {
      this.leaveSeat(true);
      return true;
    }
    this.placeSeated(pm);
    return true;
  }

  private seatFrame(a: Asm, seat: Brick, p: THREE.Vector3, q: THREE.Quaternion) {
    const top = this.seatTopLocal(a, seat).applyQuaternion(q).add(p);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const localYaw = facingOfDir(Number(prop<number>(seat, 'dir')) || 0);
    const f = new THREE.Vector3(Math.sin(localYaw), 0, Math.cos(localYaw)).applyQuaternion(q);
    return { top, up, localYaw, f, yaw: Math.atan2(f.x, f.z) };
  }

  private placeSeated(pm: PlayMode) {
    const a = this.brickAsm.get(this.seatId!)!;
    const seat = a.bricks.find((b) => b.id === this.seatId)!;
    const fr = this.seatFrame(a, seat, a.curP, a.curQ);
    pm.pos.copy(fr.top).addScaledVector(fr.up, -SIT_DROP);
    const lv = a.body.linvel();
    pm.vel.set(lv.x, lv.y, lv.z);
    pm.grounded = true;
    pm.facing = fr.yaw;
  }

  private leaveSeat(jump: boolean) {
    if (this.seatId === null) return;
    const pm = this.play;
    const a = this.brickAsm.get(this.seatId);
    const id = this.seatId;
    this.seatId = null;
    this.seatBlocked = id;
    if (a) {
      a.occupants = a.occupants.filter((o) => !(o.seat === id && o.who === LOCAL));
      // hand the vehicle to the next one seated in a driving seat (if their seat drives differently)
      const next = this.driverOf(a);
      if (next && next.seat !== a.seatId) this.buildVehicle(a, a.bricks.find((b) => b.id === next.seat) ?? null);
    }
    this.d.player.root.rotation.set(0, pm?.facing ?? 0, 0);
    if (pm) {
      pm.camDist = this.savedCamDist || pm.camDist;
      if (jump && a) {
        const seat = a.bricks.find((b) => b.id === id)!;
        const fr = this.seatFrame(a, seat, a.curP, a.curQ);
        pm.pos.set(fr.top.x, fr.top.y + 0.05, fr.top.z);
        const lv = a.body.linvel();
        pm.vel.set(lv.x, Math.max(0, lv.y) + 50, lv.z);
        pm.grounded = false;
      }
    }
    this.log(`stand ${id}`);
    if (jump && pm?.active) this.onSeat?.(false, id);
  }

  // ---------------------------------------------------------------- render

  /** Per render frame: interpolated poses, wheels, the seated figure and the follow camera. */
  frame(dt: number) {
    if (!this.rw) return;
    this.syncProps();
    const alpha = this.manual ? 1 : Math.min(1, this.acc / DT);
    for (const a of this.asms.values()) {
      a.group.position.lerpVectors(a.prevP, a.curP, alpha);
      a.group.quaternion.slerpQuaternions(a.prevQ, a.curQ, alpha);
      if (a.vehicle && a.wheelPivots.length) {
        a.wheelPivots.forEach((wp, i) => {
          const pose = a.vehicle!.wheelPose(i);
          if (!pose) return;
          wp.pivot.position.copy(wp.base).setY(wp.base.y - pose.drop);
          wp.pivot.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pose.steer);
          wp.spin.quaternion.setFromAxisAngle(wp.axle, pose.spin);
        });
      }
    }
    const pm = this.play;
    if (pm?.active && this.seatId !== null) {
      const a = this.brickAsm.get(this.seatId);
      if (!a) return;
      const seat = a.bricks.find((b) => b.id === this.seatId)!;
      const fr = this.seatFrame(a, seat, a.group.position, a.group.quaternion);
      const root = this.d.player.root;
      root.position.copy(fr.top).addScaledVector(fr.up, -SIT_DROP);
      root.quaternion.copy(a.group.quaternion).multiply(_q1.setFromAxisAngle(new THREE.Vector3(0, 1, 0), fr.localYaw));
      const j = this.d.player.joints;
      j.leftHip.quaternion.copy(E(-1.5, 0, -0.05));
      j.rightHip.quaternion.copy(E(-1.5, 0, 0.05));
      // camera: swing round behind the vehicle unless the player is looking around
      const fly = this.d.fly;
      // (a ship you pilot follows the camera, not the other way round)
      const piloting = a.vehicle?.mode === 'plane' && this.driverOf(a)?.who === LOCAL;
      if (!piloting && !fly.isLooking && !pm.frozen) {
        const want = Math.atan2(-fr.f.x, -fr.f.z);
        let diff = want - fly.yaw;
        diff -= 2 * Math.PI * Math.round(diff / (2 * Math.PI));
        fly.yaw += diff * Math.min(1, dt * 2.5);
      }
      pm.pos.copy(root.position);
      if (!pm.frozen) pm.updateCamera();
    }
  }

  /** How far 3D studs reach now (null: 3D studs off). */
  private studReach: StudReach | null = null;

  /**
   * Per render frame, after frame(): every body's 3D studs for the camera at `cam` (world), within
   * `reach` (null: 3D studs off, the texture shows).
   */
  updateStuds(cam: THREE.Vector3, reach: StudReach | null) {
    this.studReach = reach;
    for (const a of this.asms.values()) {
      if (!a.studs) continue;
      a.studs.group.visible = !!reach;
      if (!reach) continue;
      a.studs.update(_v1.copy(cam).sub(a.group.position).applyQuaternion(_q1.copy(a.group.quaternion).invert()), reach);
    }
  }

  /** 3D studs drawn on bodies now, per level of detail, and the studs they have (tests). */
  bodyStuds(): { body: number; studs: number; drawn: number[]; visible: boolean }[] {
    return [...this.asms.values()].filter((a) => a.studs).map((a) => ({ body: a.id, studs: a.studs!.count, drawn: a.studs!.drawn(), visible: a.studs!.group.visible }));
  }

  private log(e: string) {
    this.events.push(e);
    if (this.events.length > 60) this.events.shift();
  }

  // ---------------------------------------------------------------- shots

  /** First moving brick along a ray (rockets and bolts hit moving bodies too). */
  raycast(ray: THREE.Ray, maxDist: number): { point: THREE.Vector3; t: number; brickId: number } | null {
    if (!this.rw || this.asms.size === 0) return null;
    const R = this.R!;
    const r = new R.Ray({ x: ray.origin.x, y: ray.origin.y, z: ray.origin.z }, { x: ray.direction.x, y: ray.direction.y, z: ray.direction.z });
    const hit = this.rw.castRay(r, maxDist, true, ONLY_BODIES);
    if (!hit) return null;
    const info = this.colInfo.get(hit.collider.handle);
    return { point: ray.at(hit.timeOfImpact, new THREE.Vector3()), t: hit.timeOfImpact, brickId: info?.brick ?? -1 };
  }

  // ---------------------------------------------------------------- online host (netplay)

  /** Every body: id, its bricks, and whether it is moving now (asleep / frozen bodies are still). */
  netBodies(): { id: number; ids: number[]; p: THREE.Vector3; q: THREE.Quaternion; still: boolean }[] {
    return [...this.asms.values()].map((a) => ({ id: a.id, ids: a.bricks.map((b) => b.id), p: a.curP, q: a.curQ, still: a.frozen || a.body.isSleeping() }));
  }

  /** Bricks out of the grid that are in no body (fell off the world, waiting to come back). */
  netLooseLifted(): number[] {
    return [...this.lifted.keys()].filter((id) => !this.brickAsm.has(id));
  }

  /** The original records of bricks out of the grid (a late joiner's world needs them). */
  liftedBricks(): Brick[] {
    return [...this.lifted.values()];
  }

  /** A network player sits on a seat of a moving body. False if there is no such free seat. */
  netSit(who: string, seatId: number): boolean {
    const a = this.brickAsm.get(seatId);
    if (!a || !a.seats.includes(seatId) || a.occupants.some((o) => o.seat === seatId || o.who === who)) return false;
    a.occupants.push({ seat: seatId, who });
    const driver = this.driverOf(a);
    if (driver && driver.seat !== a.seatId) this.buildVehicle(a, a.bricks.find((b) => b.id === driver.seat) ?? null);
    a.body.wakeUp();
    this.log(`sit ${seatId} ${who}`);
    return true;
  }

  /** A network player gets up (or left the game). */
  netUnseat(who: string) {
    this.remoteDrive.delete(who);
    for (const a of this.asms.values()) {
      if (!a.occupants.some((o) => o.who === who)) continue;
      a.occupants = a.occupants.filter((o) => o.who !== who);
      const next = this.driverOf(a);
      if (next && next.seat !== a.seatId) this.buildVehicle(a, a.bricks.find((b) => b.id === next.seat) ?? null);
    }
  }

  /** The body a seat brick belongs to now, or null. */
  bodyOfBrick(id: number): number | null {
    return this.brickAsm.get(id)?.id ?? null;
  }

  /** The local player's seat in a moving body, or null. */
  localSeat(): { body: number; seat: number } | null {
    if (this.seatId === null) return null;
    const a = this.brickAsm.get(this.seatId);
    return a ? { body: a.id, seat: this.seatId } : null;
  }

  /** Where a figure sits on a seat of a moving body, drawn now: feet position and the figure's rotation. */
  seatPose(seatId: number): { pos: THREE.Vector3; quat: THREE.Quaternion } | null {
    const a = this.brickAsm.get(seatId);
    const seat = a?.bricks.find((b) => b.id === seatId);
    if (!a || !seat) return null;
    const fr = this.seatFrame(a, seat, a.group.position, a.group.quaternion);
    const quat = a.group.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), fr.localYaw));
    return { pos: fr.top.clone().addScaledVector(fr.up, -SIT_DROP), quat };
  }


  // ---------------------------------------------------------------- level scripts (script/host.ts)

  /** A brick's own turn (rot / tilt) as a quaternion. */
  private brickQuat(b: Brick, out = new THREE.Quaternion()): THREE.Quaternion {
    const m = orientMat(b);
    _m4.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
    return out.setFromRotationMatrix(_m4);
  }

  /**
   * Bricks of bodies that moved since the last call: [id, x, y, z, qx, qy, qz, qw, vx, vy, vz] per
   * brick (centre, rotation including the brick's own turn, velocity) appended to `out`. `all`: every
   * body brick (the scripts' first look).
   */
  scriptPoses(out: number[], all = false) {
    const c = new THREE.Vector3();
    const q = new THREE.Quaternion();
    for (const a of this.asms.values()) {
      const moved = all || !a.curP.equals(a.scriptP ?? _farV) || !a.curQ.equals(a.scriptQ ?? _idQ);
      if (!moved) continue;
      (a.scriptP ??= new THREE.Vector3()).copy(a.curP);
      (a.scriptQ ??= new THREE.Quaternion()).copy(a.curQ);
      const v = a.body.linvel();
      for (const b of a.bricks) {
        this.brickWorldCentre(a, b, c);
        q.copy(a.curQ).multiply(this.brickQuat(b));
        out.push(b.id, c.x, c.y, c.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z);
      }
    }
  }

  /** The body holding a brick, lifting it out of the grid first (alone, as `kinematic` or dynamic). */
  private scriptBody(id: number, kinematic: boolean): Asm | null {
    if (!this.rw) return null;
    const a = this.brickAsm.get(id);
    if (a) return a;
    const g = this.d.world.bricks.get(id);
    if (!g || !isPhysical(g)) return null;
    const relink = this.liftBrick(g);
    const [made] = this.create([{ bricks: [g], rigid: new Map(), hinges: [] }], relink);
    if (!made) return null;
    if (kinematic) this.freeze(made);
    return made;
  }

  /**
   * A script put a brick at a place and turn (centre, rotation including the brick's own turn).
   * Anchored grid bricks become a held (kinematic) body of their own, so they glide and turn freely;
   * bricks in a body move their body (held bodies glide there, moving ones are put there).
   */
  scriptMove(id: number, p: THREE.Vector3, q: THREE.Quaternion): boolean {
    const g = this.d.world.bricks.get(id);
    const a = this.scriptBody(id, !g || !isLoose(g));
    if (!a) return false;
    const b = a.bricks.find((x) => x.id === id)!;
    const qb = q.clone().multiply(this.brickQuat(b).invert());
    const c = brickCentre(b);
    const off = new THREE.Vector3(c[0] - a.ref.x, c[1] - a.ref.y, c[2] - a.ref.z).applyQuaternion(qb);
    const pb = p.clone().sub(off);
    if (a.frozen) {
      a.scriptMoved = true;
      a.body.setNextKinematicTranslation({ x: pb.x, y: pb.y, z: pb.z });
      a.body.setNextKinematicRotation({ x: qb.x, y: qb.y, z: qb.z, w: qb.w });
    } else {
      a.body.setTranslation({ x: pb.x, y: pb.y, z: pb.z }, true);
      a.body.setRotation({ x: qb.x, y: qb.y, z: qb.z, w: qb.w }, true);
      a.prevP.copy(pb);
      a.prevQ.copy(qb);
      a.curP.copy(pb);
      a.curQ.copy(qb);
    }
    return true;
  }

  /** A script anchored (held still where it is) or freed a brick in a body. */
  scriptAnchor(id: number, on: boolean) {
    const a = this.brickAsm.get(id);
    if (!a || !this.R) return;
    if (on) this.freeze(a);
    else if (a.frozen) {
      a.frozen = false;
      a.body.setBodyType(this.R.RigidBodyType.Dynamic, true);
    }
  }

  /** Velocity / spin of a brick's body (a loose brick in the grid comes out as a body first). */
  scriptVelocity(id: number, v: THREE.Vector3 | null, w: THREE.Vector3 | null) {
    const g = this.d.world.bricks.get(id);
    if (g && !isLoose(g)) return;
    const a = this.scriptBody(id, false);
    if (!a || a.frozen) return;
    if (v) a.body.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
    if (w) a.body.setAngvel({ x: w.x, y: w.y, z: w.z }, true);
  }

  /** An impulse (or angular impulse) on a brick's body. */
  scriptImpulse(id: number, j: THREE.Vector3, angular = false) {
    const g = this.d.world.bricks.get(id);
    if (g && !isLoose(g)) return;
    const a = this.scriptBody(id, false);
    if (!a || a.frozen) return;
    if (angular) a.body.applyTorqueImpulse({ x: j.x, y: j.y, z: j.z }, true);
    else a.body.applyImpulse({ x: j.x, y: j.y, z: j.z }, true);
  }

  /** Bricks of moving bodies whose boxes reach into [min, max] (world), for touch events. */
  scriptBodyBricksIn(min: THREE.Vector3, max: THREE.Vector3, fn: (id: number) => void) {
    const c = new THREE.Vector3();
    this.overlapping(min, max, (a) => {
      for (const b of a.bricks) {
        this.brickWorldCentre(a, b, c);
        const [hx, hy, hz] = brickHalf(b);
        const r = Math.hypot(hx, hy, hz);
        if (c.x + r > min.x && c.x - r < max.x && c.y + r > min.y && c.y - r < max.y && c.z + r > min.z && c.z - r < max.z) fn(b.id);
      }
    });
  }

  /** A brick's world box now (grid or body; a body brick's box bounds its turned shape). */
  scriptBrickBox(id: number, min: THREE.Vector3, max: THREE.Vector3): boolean {
    const a = this.brickAsm.get(id);
    if (a) {
      const b = a.bricks.find((x) => x.id === id)!;
      const c = this.brickWorldCentre(a, b, new THREE.Vector3());
      const [hx, hy, hz] = brickHalf(b);
      const r = Math.hypot(hx, hy, hz);
      min.set(c.x - r, c.y - r, c.z - r);
      max.set(c.x + r, c.y + r, c.z + r);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- test hooks

  /** World centre of a brick: in the grid, in a moving body, or null if neither. */

  brickPos(id: number): { pos: number[]; moving: boolean; asm: number | null } | null {
    const a = this.brickAsm.get(id);
    if (a) {
      const b = a.bricks.find((x) => x.id === id)!;
      return { pos: this.brickWorldCentre(a, b).toArray(), moving: true, asm: a.id };
    }
    const g = this.d.world.bricks.get(id);
    if (g) return { pos: brickCentre(g), moving: false, asm: null };
    return null;
  }

  hooks() {
    const self = this;
    return {
      physics: this,
      phys: {
        ready: () => self.ready,
        /** Step physics (and the frozen controller) by `sec` in fixed 60 Hz steps. */
        simulate(sec: number) {
          if (!self.rw) return null;
          const n = Math.max(1, Math.round(sec / DT));
          const pm = self.play;
          for (let k = 0; k < n; k++) {
            if (pm?.active && pm.frozen) pm.advance(DT);
            self.step();
          }
          self.manual = true;
          self.frame(0);
          return self.hooks().phys.stats();
        },
        stats: () => ({
          bodies: self.asms.size,
          awake: [...self.asms.values()].filter((a) => !a.frozen && !a.body.isSleeping()).length,
          frozen: [...self.asms.values()].filter((a) => a.frozen).length,
          dynamicBricks: [...self.asms.values()].reduce((s, a) => s + a.bricks.length, 0),
          lifted: self.lifted.size,
          joints: self.joints.size,
          statics: self.staticCol.size,
          restoring: self.restoreQueue.reduce((s, r) => s + r.ids.length, 0),
        }),
        brickPos: (id: number) => self.brickPos(id),
        body: (id: number) => {
          const a = self.brickAsm.get(id);
          if (!a) return null;
          const lv = a.body.linvel();
          const fwd = a.vehicle ? a.vehicle.fwdLocal.clone().applyQuaternion(a.curQ) : null;
          return {
            asm: a.id,
            bricks: [...a.ids].sort((x, y) => x - y),
            pos: a.curP.toArray(),
            quat: a.curQ.toArray(),
            vel: [lv.x, lv.y, lv.z],
            sleeping: a.body.isSleeping(),
            frozen: a.frozen,
            mode: a.vehicle?.mode ?? null,
            heading: fwd ? Math.atan2(fwd.x, fwd.z) : null,
            fwd: fwd ? fwd.toArray() : null,
            up: new THREE.Vector3(0, 1, 0).applyQuaternion(a.curQ).toArray(),
            wet: a.wet,
            wheels: a.wheels.size,
            angvel: (({ x, y, z }) => [x, y, z])(a.body.angvel()),
          };
        },
        /** Push a moving brick's body: velocity change `dv` given at the brick's centre (tests). */
        kick: (id: number, dv: number[]) => {
          const a = self.brickAsm.get(id);
          if (!a || a.frozen) return false;
          const c = self.brickWorldCentre(a, a.bricks.find((b) => b.id === id)!);
          const m = a.body.mass();
          a.body.applyImpulseAtPoint({ x: dv[0] * m, y: dv[1] * m, z: dv[2] * m }, { x: c.x, y: c.y, z: c.z }, true);
          return true;
        },
        /** World point of a body's grid-frame point (where a point of the edited level is now). */
        carried: (id: number, p: number[]) => {
          const a = self.brickAsm.get(id);
          if (!a) return null;
          return new THREE.Vector3(p[0], p[1], p[2]).sub(a.ref).applyQuaternion(a.curQ).add(a.curP).toArray();
        },
        /** Every hinge / motor stub drawn on a moving body: world point, outward normal, kind, body. */
        stubs: () => {
          const out: { asm: number; pos: number[]; n: number[]; kind: string }[] = [];
          for (const a of self.asms.values()) {
            a.group.updateMatrixWorld(true);
            for (const s of a.stubs) {
              const p = s.parent.localToWorld(s.p.clone());
              const n = s.n.clone().transformDirection(s.parent.matrixWorld);
              out.push({ asm: a.id, pos: p.toArray(), n: n.toArray(), kind: s.kind });
            }
          }
          return out;
        },
        /** Hinge / motor joints made: the edge (anchor, axis, kind, speed) per joint. */
        /** The grid connections of a brick now (connect.ts rules), e.g. stud to inlet on a tipped brick. */
        edgesOf: (id: number) => {
          const b = self.d.world.bricks.get(id);
          return b ? connectionsOf(self.d.world, b).map((e) => ({ a: e.a, b: e.b, kind: e.kind, anchor: [...e.anchor], axis: [...e.axis] })) : [];
        },
        joints: () => [...self.jointEdges.values()].map((e) => ({ a: e.a, b: e.b, kind: e.kind, owner: e.owner, anchor: [...e.anchor], axis: [...e.axis], speed: e.speed ?? null })),
        seatTop: (id: number) => {
          const a = self.brickAsm.get(id);
          if (!a) return null;
          const seat = a.bricks.find((b) => b.id === id)!;
          return self.seatTopLocal(a, seat).applyQuaternion(a.curQ).add(a.curP).toArray();
        },
        seated: () => self.seatId,
        /** How the vehicle you sit in drives ('car' / 'plane' / 'boat'), 'passenger', or null on foot. */
        seatedMode: () => self.seatedMode(),
        vehicleInput: (p: { pitch?: number }) => Object.assign(self.extra, p),
        /** Fly planes toward this world direction instead of the mouse / view (tests); null = normal. */
        planeAim: (d: [number, number, number] | null) => (self.aimOverride = d ? new THREE.Vector3(...d).normalize() : null),
        /** A Placer template's bricks (min corner at the origin), e.g. 'car', 'plane', 'boat'. */
        template: (id: string) => presetById(id).template?.() ?? null,
        events: () => [...self.events],
        /** 3D studs on moving bodies: per body its studs and how many are drawn per detail level. */
        bodyStuds: () => self.bodyStuds(),
        /** Death pieces (props): position, speed, asleep (tests). */
        props: () =>
          [...self.props.values()].map(({ body }) => {
            const t = body.translation();
            const v = body.linvel();
            return { pos: [t.x, t.y, t.z], speed: Math.hypot(v.x, v.y, v.z), sleeping: body.isSleeping(), type: body.bodyType() };
          }),
      },
    };
  }
}

/** Closest distance from a point to a brick's grid box (world units). */
function distToBrick(p: THREE.Vector3, b: Brick): number {
  const [fx, fy, fz] = footprint(b);
  const x0 = b.x;
  const y0 = b.y * PLATE_HEIGHT;
  const z0 = b.z;
  const dx = Math.max(x0 - p.x, 0, p.x - (x0 + fx));
  const dy = Math.max(y0 - p.y, 0, p.y - (y0 + fy * PLATE_HEIGHT));
  const dz = Math.max(z0 - p.z, 0, p.z - (z0 + fz));
  return Math.hypot(dx, dy, dz);
}

export function initPhysics(d: PhysicsDeps): BrickPhysics {
  return new BrickPhysics(d);
}
