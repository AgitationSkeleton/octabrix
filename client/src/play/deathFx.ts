/**
 * Death: the figure falls apart. Each body part (with whatever it carries: the hat rides on the
 * head, the tool stays in the hand) becomes a loose piece thrown outward, tumbling under gravity
 * and bouncing on the bricks below, until the player respawns. The real figure is hidden meanwhile.
 */
import * as THREE from 'three';
import type { Character } from '../character/character';
import type { World } from '../world/world';

const GRAVITY = 196.2; // same as the movement code (studs/s²)

/** Physics props (physics/physics.ts): real tumbling boxes when the physics engine is running. */
export interface PropHost {
  addProp?(obj: THREE.Object3D, half: THREE.Vector3, vel: THREE.Vector3, spin: THREE.Vector3): number | null;
  removeProp?(id: number): void;
}

interface Piece {
  obj: THREE.Group;
  /** Physics prop id, when the engine moves this piece (else the simple fall below). */
  prop: number | null;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  /** Half height, roughly: how far the centre stays above the ground. */
  r: number;
}

export class Ragdoll {
  private pieces: Piece[] = [];
  /** The piece holding the head (the camera follows it). */
  private headPiece: Piece | null = null;

  constructor(
    scene: THREE.Object3D,
    private world: World,
    player: Character,
    /** Extra velocity for every piece (knockback from the killing blow). */
    push = new THREE.Vector3(),
    private host?: PropHost,
  ) {
    player.root.updateWorldMatrix(true, true);
    const j = player.joints;
    const sources: THREE.Object3D[] = [...player.partMeshes.filter((m) => m.parent === player.body), j.neck, j.leftShoulder, j.rightShoulder, j.leftHip, j.rightHip];
    const centre = new THREE.Box3().setFromObject(player.body).getCenter(new THREE.Vector3());
    for (const src of sources) {
      const box = new THREE.Box3().setFromObject(src);
      if (box.isEmpty()) continue;
      const c = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      // copy the part in world space, then hang it under a group at its centre so it tumbles about that
      const copy = src.clone(true);
      src.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
      copy.position.sub(c);
      const g = new THREE.Group();
      g.position.copy(c);
      g.add(copy);
      scene.add(g);
      const out = c.clone().sub(centre).setY(0);
      if (out.lengthSq() < 1e-4) out.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      out.normalize();
      const vel = out.multiplyScalar(8 + Math.random() * 8).add(push);
      vel.y += 18 + Math.random() * 14;
      const spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(14);
      // a box the size of the part: tumbles and settles flat like the part would (falls back to a
      // simple bounce when the physics engine is not running)
      const prop = host?.addProp?.(g, size.clone().multiplyScalar(0.5), vel, spin) ?? null;
      const piece = { obj: g, prop, vel, spin, r: Math.max(0.25, Math.min(size.x, size.y, size.z) / 2) };
      this.pieces.push(piece);
      if (src === j.neck) this.headPiece = piece;
    }
  }

  /** Where the head is now (the death camera looks at it). */
  headPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.headPiece ? this.headPiece.obj.position : this.pieces[0]?.obj.position ?? out);
  }

  update(dt: number) {
    const q = new THREE.Quaternion();
    const axis = new THREE.Vector3();
    for (const p of this.pieces) {
      if (p.prop !== null) continue; // moved by the physics engine
      p.vel.y -= GRAVITY * dt;
      p.obj.position.addScaledVector(p.vel, dt);
      // land on whatever brick is under the piece's centre
      const x = Math.floor(p.obj.position.x);
      const z = Math.floor(p.obj.position.z);
      const floor = this.world.groundHeight(x, z, x, z, Math.floor((p.obj.position.y + p.r) / 0.4)) + p.r;
      const onGround = p.obj.position.y <= floor + 0.02;
      if (p.obj.position.y < floor) {
        p.obj.position.y = floor;
        if (p.vel.y < 0) p.vel.y *= -0.35;
        if (Math.abs(p.vel.y) < 3) p.vel.y = 0;
      }
      if (onGround) {
        // rolls and slides to a stop over a second or so (not at once): friction per second, and the
        // spin follows the roll
        const k = Math.exp(-2.5 * dt);
        p.vel.x *= k;
        p.vel.z *= k;
        const hs = Math.hypot(p.vel.x, p.vel.z);
        if (hs > 0.3) {
          axis.set(p.vel.z, 0, -p.vel.x).divideScalar(hs);
          p.spin.lerp(axis.multiplyScalar(hs / Math.max(0.25, p.r)), Math.min(1, dt * 6));
        } else p.spin.multiplyScalar(Math.exp(-6 * dt));
      } else p.spin.multiplyScalar(Math.exp(-0.3 * dt));
      const s = p.spin.length();
      if (s > 1e-3) p.obj.quaternion.premultiply(q.setFromAxisAngle(axis.copy(p.spin).divideScalar(s), s * dt));
    }
  }

  dispose() {
    for (const p of this.pieces) {
      if (p.prop !== null) this.host?.removeProp?.(p.prop);
      p.obj.removeFromParent(); // geometry and materials are the figure's own
    }
    this.pieces = [];
    this.headPiece = null;
  }
}
