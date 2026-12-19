/**
 * Vehicle behaviour for loose assemblies that contain a vehicle seat (world/specials.ts, mode
 * car / plane / boat). Arcade handling in the spirit of the period sandbox games: easy to drive,
 * a bit floaty, nothing simulated that the player would not notice.
 *
 *  Car    raycast suspension (Rapier's ray-cast vehicle controller). The wheels are the wheel or
 *         ball bricks hinged to the chassis; they are drawn spinning and steering but have no
 *         collider of their own. W/S throttle and reverse, A/D steer the front wheels.
 *  Plane  with a pilot: a ship, gravity off. Holding Attack (mouse 1) or W flies it straight at the
 *         crosshair, the middle of the view (third person: the right mouse button turns the view;
 *         first person and shoulder view: the mouse); the nose turns there and banks into turns.
 *         Let go and it slows to a hover; S brakes. Without a pilot it is a brick again: gravity
 *         on, sliding on its belly.
 *  Boat   floats like everything else in water (buoyancy is in physics.ts); while wet, W/S push
 *         along the bow and A/D turn, with a keel against sideways drift.
 *
 * Forward is the seat's facing in the assembly's frame (the frame bricks had on the grid).
 */
import type * as RAPIER from '@dimforge/rapier3d-deterministic-compat';
import * as THREE from 'three';

export type VehicleMode = 'car' | 'plane' | 'boat';

export interface DriveInput {
  /** -1..1: forward / reverse (car, boat); throttle up / down (plane). */
  throttle: number;
  /** -1..1: + = right. */
  steer: number;
  /** -1..1: + = nose up (plane). */
  pitch: number;
  /**
   * Plane: the world direction to fly toward (unit): where the pilot points, the mouse cursor or a
   * spot the stick / keys push off the middle of the view. The plane turns its nose there itself.
   */
  aim?: { x: number; y: number; z: number } | null;
  /** Plane: fly toward the aim now (Attack / mouse 1, or W, held). */
  go?: boolean;
}

export interface WheelSpec {
  brickId: number;
  /** Wheel centre in the body frame. */
  centre: THREE.Vector3;
  /** Axle in the body frame (unit). */
  axle: THREE.Vector3;
  radius: number;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

function quatOf(b: RAPIER.RigidBody): THREE.Quaternion {
  const r = b.rotation();
  return _q.set(r.x, r.y, r.z, r.w);
}

export abstract class Vehicle {
  /** Seat facing in the body frame (unit, horizontal). */
  readonly fwdLocal: THREE.Vector3;
  /** Plane: current throttle 0..1. */
  throttle = 0;
  constructor(
    readonly mode: VehicleMode,
    readonly body: RAPIER.RigidBody,
    seatDir: number,
  ) {
    const d = [
      [0, 0, 1],
      [1, 0, 0],
      [0, 0, -1],
      [-1, 0, 0],
    ][seatDir & 3];
    this.fwdLocal = new THREE.Vector3(d[0], d[1], d[2]);
  }
  /** One fixed step. `wet` is the assembly's submerged share (0..1). */
  abstract step(dt: number, input: DriveInput | null, wet: number): void;
  /** Wheel visuals: per wheel, spin angle, steer angle and suspension drop (body frame). */
  wheelPose(_i: number): { spin: number; steer: number; drop: number } | null {
    return null;
  }
  dispose(_world: RAPIER.World) {}

  protected axes() {
    const q = quatOf(this.body);
    const f = this.fwdLocal.clone().applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const right = new THREE.Vector3().crossVectors(f, up).normalize(); // f x up = right-hand side
    return { q, f, up, right };
  }

  /** Blend the body's angular velocity toward a target given in (right, up, forward) rates. */
  protected steerRates(target: THREE.Vector3, k: number, keep = 0) {
    const w = this.body.angvel();
    const cur = new THREE.Vector3(w.x, w.y, w.z);
    cur.multiplyScalar(1 - keep).lerp(target, k);
    this.body.setAngvel({ x: cur.x, y: cur.y, z: cur.z }, true);
  }
}

// ---------------------------------------------------------------- car

const CAR_ACCEL = 70;
const CAR_TOP_SPEED = 60;
const CAR_STEER = 0.6;
/** Speed (studs/s) at which the steering lock is halved. */
const CAR_STEER_FADE = 30;

export class Car extends Vehicle {
  private vc: RAPIER.DynamicRayCastVehicleController;
  private steerNow = 0;
  private sign: number;
  private front: boolean[];
  private rest = 0.7;
  /** The wheels' common axle in the body frame (forward x up); wheel visuals spin about it. */
  get axleLocal() {
    return this.fwdLocal.clone().cross(new THREE.Vector3(0, 1, 0));
  }

  constructor(world: RAPIER.World, body: RAPIER.RigidBody, seatDir: number, readonly wheels: WheelSpec[]) {
    super('car', body, seatDir);
    const vc = world.createVehicleController(body);
    vc.indexUpAxis = 1;
    const axis = this.fwdLocal.x !== 0 ? 0 : 2;
    vc.setIndexForwardAxis = axis;
    this.sign = this.fwdLocal.x + this.fwdLocal.z;
    const mass = body.mass();
    // front wheels (ahead of the centre along forward) steer
    const along = wheels.map((w) => w.centre.dot(this.fwdLocal));
    const mid = along.length ? (Math.min(...along) + Math.max(...along)) / 2 : 0;
    this.front = along.map((a) => a > mid + 0.01);
    // Rapier drives a wheel along up x axle, so every axle is set to forward x up (a wheel brick's
    // own axle may point either way; mirrored wheels would otherwise push backwards)
    const axle = this.axleLocal;
    for (const w of wheels) {
      const conn = w.centre.clone().add(new THREE.Vector3(0, this.rest * 0.6, 0));
      vc.addWheel({ x: conn.x, y: conn.y, z: conn.z }, { x: 0, y: -1, z: 0 }, { x: axle.x, y: axle.y, z: axle.z }, this.rest, w.radius);
      const i = vc.numWheels() - 1;
      vc.setWheelSuspensionStiffness(i, 60);
      vc.setWheelSuspensionCompression(i, 4.5);
      vc.setWheelSuspensionRelaxation(i, 5.5);
      vc.setWheelMaxSuspensionTravel(i, 0.8);
      vc.setWheelMaxSuspensionForce(i, mass * 2000);
      vc.setWheelFrictionSlip(i, 2.2);
      vc.setWheelSideFrictionStiffness(i, 1.2);
    }
    this.vc = vc;
  }

  step(dt: number, input: DriveInput | null, _wet: number) {
    const vc = this.vc;
    const n = vc.numWheels();
    const mass = this.body.mass();
    const t = input?.throttle ?? 0;
    const speed = vc.currentVehicleSpeed() * this.sign; // + = along the seat's facing
    let force = (mass * CAR_ACCEL * t) / Math.max(1, n);
    if (t > 0 && speed > CAR_TOP_SPEED) force = 0;
    if (t < 0 && speed < -CAR_TOP_SPEED * 0.5) force = 0;
    // reversing: brake first (harder), then reverse
    if (t !== 0 && Math.sign(t) !== Math.sign(speed) && Math.abs(speed) > 2) force *= 1.6;
    // less lock at speed (arcade style): full lock at 60 studs/s just slides the front wheels
    const wantSteer = (-(input?.steer ?? 0) * CAR_STEER) / (1 + Math.abs(speed) / CAR_STEER_FADE);
    this.steerNow += (wantSteer - this.steerNow) * Math.min(1, dt * 8);
    for (let i = 0; i < n; i++) {
      vc.setWheelEngineForce(i, force * this.sign);
      vc.setWheelSteering(i, this.front[i] ? this.steerNow : 0);
      // a little rolling resistance so a parked car stays put
      vc.setWheelBrake(i, t === 0 ? mass * 0.02 : 0);
    }
    if (input || this.body.isSleeping() === false) vc.updateVehicle(dt);
  }

  wheelPose(i: number) {
    const vc = this.vc;
    if (i >= vc.numWheels()) return null;
    const len = vc.wheelSuspensionLength(i) ?? this.rest;
    return { spin: vc.wheelRotation(i) ?? 0, steer: vc.wheelSteering(i) ?? 0, drop: len - this.rest * 0.6 };
  }

  dispose(world: RAPIER.World) {
    world.removeVehicleController(this.vc);
  }
}

// ---------------------------------------------------------------- plane

/**
 * A ship while piloted: no gravity, it goes where the crosshair points while Attack / W is held,
 * slows to a hover when let go, and its nose follows the aim. Unpiloted, gravity comes back.
 */
const SHIP_SPEED = 70; // cruise (studs/s) while going
const SHIP_ACCEL = 2.2; // how fast the velocity reaches the aim's speed and direction (1/s)
const SHIP_HOVER = 1.4; // how fast it slows to a hover when let go (1/s)
const SHIP_BRAKE = 4; // S held (1/s)
const SHIP_TURN_GAIN = 3.2; // nose turn rate per radian off the aim (1/s)
const SHIP_TURN_MAX = 3; // fastest nose turn (rad/s)

export class Plane extends Vehicle {
  private piloted = false;
  constructor(body: RAPIER.RigidBody, seatDir: number) {
    super('plane', body, seatDir);
  }

  step(dt: number, input: DriveInput | null, _wet: number) {
    const b = this.body;
    if (!input) {
      // nobody flying: a brick again (it falls, slides and settles)
      if (this.piloted) {
        this.piloted = false;
        b.setGravityScale(1, true);
      }
      this.throttle = Math.max(0, this.throttle - dt * 0.5);
      return;
    }
    if (!this.piloted) {
      this.piloted = true;
      b.setGravityScale(0, true);
      b.setLinearDamping(0);
    }
    b.wakeUp();
    const { f, right } = this.axes();
    const lv = b.linvel();
    const v = new THREE.Vector3(lv.x, lv.y, lv.z);
    const aim = input.aim ? new THREE.Vector3(input.aim.x, input.aim.y, input.aim.z) : null;
    if (aim && aim.lengthSq() > 1e-6) aim.normalize();
    const go = !!input.go || input.throttle > 0;
    this.throttle = go ? 1 : 0;
    // velocity: toward the aim at cruise speed while going; else a smooth stop to a hover
    if (go && aim) {
      const want = aim.clone().multiplyScalar(SHIP_SPEED);
      v.lerp(want, 1 - Math.exp(-SHIP_ACCEL * dt));
    } else {
      v.multiplyScalar(Math.exp(-(input.throttle < 0 ? SHIP_BRAKE : SHIP_HOVER) * dt));
    }
    b.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
    // nose: turn toward the aim (always, so the pilot lines up before going), banking into turns
    const roll = Math.asin(THREE.MathUtils.clamp(right.y, -1, 1)); // > 0 = right wing up
    const turn = new THREE.Vector3();
    if (aim) {
      const axis = new THREE.Vector3().crossVectors(f, aim);
      const angle = Math.atan2(axis.length(), f.dot(aim));
      if (axis.lengthSq() > 1e-9) turn.copy(axis.normalize().multiplyScalar(Math.min(SHIP_TURN_MAX, angle * SHIP_TURN_GAIN)));
    }
    // bank: lean into the horizontal part of the turn (a right turn has a negative yaw rate and
    // wants the right wing down, a negative roll); level out otherwise
    const wantRoll = THREE.MathUtils.clamp(turn.y * 0.45, -0.9, 0.9);
    turn.addScaledVector(f, (roll - wantRoll) * 2.4);
    this.steerRates(turn, 0.25);
  }
}
// ---------------------------------------------------------------- boat

const BOAT_THRUST = 55;

export class Boat extends Vehicle {
  constructor(body: RAPIER.RigidBody, seatDir: number) {
    super('boat', body, seatDir);
  }

  step(dt: number, input: DriveInput | null, wet: number) {
    if (wet <= 0.01) return;
    const b = this.body;
    const m = b.mass();
    const { f } = this.axes();
    const flat = new THREE.Vector3(f.x, 0, f.z);
    if (flat.lengthSq() < 1e-4) return;
    flat.normalize();
    const side = new THREE.Vector3(-flat.z, 0, flat.x);
    const lv = b.linvel();
    const v = _v.set(lv.x, lv.y, lv.z);
    const imp = new THREE.Vector3();
    if (input) imp.addScaledVector(flat, BOAT_THRUST * input.throttle);
    imp.addScaledVector(side, -v.dot(side) * 2.5); // keel
    b.applyImpulse({ x: imp.x * m * dt * wet, y: 0, z: imp.z * m * dt * wet }, true);
    if (input) {
      const fwdSpeed = v.dot(flat);
      const dir = fwdSpeed < -1 ? -1 : 1;
      const w = b.angvel();
      const yaw = -input.steer * 1.4 * dir;
      b.setAngvel({ x: w.x * 0.95, y: w.y + (yaw - w.y) * 0.15, z: w.z * 0.95 }, true);
    }
  }
}

export function quatToThree(r: { x: number; y: number; z: number; w: number }, out = new THREE.Quaternion()) {
  return out.set(r.x, r.y, r.z, r.w);
}
