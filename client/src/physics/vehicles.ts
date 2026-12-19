/**
 * Vehicle behaviour for loose assemblies that contain a vehicle seat (world/specials.ts, mode
 * car / plane / boat). Arcade handling in the spirit of the period sandbox games: easy to drive,
 * a bit floaty, nothing simulated that the player would not notice.
 *
 *  Car    raycast suspension (Rapier's ray-cast vehicle controller). The wheels are the wheel or
 *         ball bricks hinged to the chassis; they are drawn spinning and steering but have no
 *         collider of their own. W/S throttle and reverse, A/D steer the front wheels.
 *  Plane  flies toward where the pilot points (mouse cursor, or the stick / keys pushing the aim
 *         off the middle of the view): the nose turns there by itself and the wings bank into
 *         the turn. W/S speed up / slow down (the throttle stays where you leave it). Thrust along
 *         the nose, lift growing with airspeed, drag, and the velocity following the nose.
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
 * Wing-cap style flight (arcade, energy based): the velocity follows the nose, diving turns height
 * into speed and climbing turns it back, and the wings hold the plane up once it is fast enough.
 * Too slow and it stalls: the nose drops so it dives and picks up speed again.
 */
const PLANE_THRUST = 70; // cruise push at full engine (studs/s^2)
const PLANE_DRAG = 0.009; // speed^2 drag: top level speed about sqrt(THRUST / DRAG) = 88
const PLANE_DIVE = 90; // how much a dive speeds it up (and a climb slows it), studs/s^2 per unit of nose slope
const PLANE_FLY_SPEED = 34; // at and above this the wings carry the full weight
const PLANE_FOLLOW = 3.2; // how fast the velocity swings round to the nose (1/s)
const PLANE_CRUISE = 0.75; // the throttle a pilot gets on sitting in
const PLANE_TURN_GAIN = 2.6; // turn rate per radian off the aim (1/s)
const PLANE_TURN_MAX = 1.6; // fastest turn (rad/s)

export class Plane extends Vehicle {
  /** The throttle is still opening to cruise after the pilot sat in (W / S take over at once). */
  private throttleOpening = true;
  constructor(body: RAPIER.RigidBody, seatDir: number) {
    super('plane', body, seatDir);
  }

  /** Whether a pilot has sat in since the engine was last off (the throttle opens to cruise once). */
  private started = false;

  step(dt: number, input: DriveInput | null, wet: number) {
    const b = this.body;
    const { f, up, right } = this.axes();
    // throttle: opens to cruise when a pilot sits in, then W / S (or the bumpers) move it up and down
    // and it stays where it is left; without a pilot the engine winds down
    if (input) {
      if (!this.started) {
        this.started = true;
        this.throttle = Math.max(this.throttle, 0.05);
      }
      const cruise = PLANE_CRUISE;
      if (input.throttle !== 0) this.throttle = THREE.MathUtils.clamp(this.throttle + input.throttle * dt * 0.5, 0, 1);
      else if (this.throttle < cruise && this.throttleOpening) this.throttle = Math.min(cruise, this.throttle + dt * 0.6);
      if (this.throttle >= cruise || input.throttle !== 0) this.throttleOpening = false;
    } else {
      this.throttle = Math.max(0, this.throttle - dt * 0.5);
      if (this.throttle === 0) {
        this.started = false;
        this.throttleOpening = true;
      }
    }
    const lv = b.linvel();
    const v = new THREE.Vector3(lv.x, lv.y, lv.z);
    const air = Math.max(0, v.dot(f));
    const grounded = wet > 0.3;
    // speed along the nose: engine, drag, and the dive / climb exchange
    let s = air + (PLANE_THRUST * this.throttle * (grounded ? 0.3 : 1) - PLANE_DRAG * air * air - PLANE_DIVE * f.y) * dt;
    s = Math.max(0, s);
    // wings: lift cancels gravity in proportion to speed (full at flying speed and above)
    // a little more than its weight when fast, so it lifts off the ground by itself at speed
    const carry = Math.min(1.2, (s / PLANE_FLY_SPEED) ** 2);
    const g = 196.2;
    v.y += g * carry * dt; // lift goes into the velocity set below (an impulse would be overwritten)
    // the speed along the nose becomes s; the rest of the velocity (slip) swings round to the nose
    // as the plane picks up speed, so it flies where it points and keeps its speed through turns
    const slip = v.clone().addScaledVector(f, -v.dot(f));
    const k = Math.min(1, PLANE_FOLLOW * dt * Math.min(1, s / 15));
    const nv = f.clone().multiplyScalar(s).addScaledVector(slip, 1 - k);
    b.setLinvel({ x: nv.x, y: nv.y, z: nv.z }, true);
    if (!input) return;
    const roll = Math.asin(THREE.MathUtils.clamp(right.y, -1, 1)); // > 0 = right wing up
    const authority = Math.min(1, 0.3 + s / 30);
    const stall = Math.max(0, 1 - carry); // 0 flying .. 1 stalled
    if (input.aim && s > 4) {
      // point-to-fly: turn the nose toward the aim at a rate that grows with how far off it is,
      // and bank into the turn (the bank is for looks and feel; the turn itself is direct)
      const d = new THREE.Vector3(input.aim.x, input.aim.y, input.aim.z);
      if (d.lengthSq() > 1e-6) {
        d.normalize();
        // stalled: the aim is pulled down so the nose drops and it picks up speed
        if (stall > 0) d.y -= stall * 0.6;
        d.normalize();
        const axis = new THREE.Vector3().crossVectors(f, d);
        const angle = Math.atan2(axis.length(), f.dot(d));
        const turn = axis.lengthSq() > 1e-9 ? axis.normalize().multiplyScalar(Math.min(PLANE_TURN_MAX, angle * PLANE_TURN_GAIN) * authority) : new THREE.Vector3();
        // bank: lean into the horizontal part of the turn. A right turn has a negative yaw rate and
        // wants the right wing down, a negative roll (roll > 0 = right wing up), so they share a sign
        const yawRate = turn.y;
        const wantRoll = THREE.MathUtils.clamp(yawRate * 0.55, -1.1, 1.1);
        const rollRate = (roll - wantRoll) * 2.2; // + about forward rolls the right wing down
        turn.addScaledVector(f, rollRate);
        this.steerRates(turn, 0.18);
      }
      return;
    }
    // (no aim given: the older direct controls, A/D bank and turn, pitch up / down)
    const rollRate = (input.steer !== 0 ? input.steer * 1.8 : roll * 1.5) * authority;
    // stalled: the nose drops by itself so it dives and recovers
    const pitchRate = (input.pitch * 1.2 - stall * 0.9 * Math.max(0, f.y + 0.3)) * authority;
    const yawRate = -input.steer * 0.6 * authority;
    // + rate about forward rolls the right wing down; about right pitches the nose up
    const target = new THREE.Vector3().addScaledVector(f, rollRate).addScaledVector(right, pitchRate).addScaledVector(up, yawRate);
    // banked turns: a bank also swings the nose round
    target.addScaledVector(new THREE.Vector3(0, 1, 0), Math.sin(roll) * 0.9 * Math.min(1, s / 30));
    this.steerRates(target, 0.12);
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
