/**
 * Editor fly camera, Studio style: hold the right mouse button to look around (the cursor is
 * captured while held), WASD to move, E/Space up, Q down, Shift faster, Left / Right arrows turn
 * (the Editor bindings, input/actions.ts), mouse wheel = zoom toward the cursor (`zoom`, set by
 * main.ts), Shift + wheel = flying speed. The left button stays free for tools.
 *
 * Play mode's first person (play/camView.ts) sets `fpMode`: then the mouse looks whenever the
 * pointer is locked to the view (no button needed), and the right button only captures it.
 */
import * as THREE from 'three';
import { keyHeld, usesCode } from '../input/actions';

export class FlyCam {
  yaw = 0;
  pitch = 0;
  speed = 24; // studs per second
  /** Mouse look multiplier (Options > Mouse sensitivity). */
  sensitivity = 1;
  /** Analog flying from a stick or the touch controls (input/): x right, y up, z forward, -1..1. */
  readonly analog = new THREE.Vector3();
  /** Speed multiplier for analog flying (a held button for faster). */
  analogBoost = 1;
  private looking = false;
  /** First person in play mode: mouse look while the pointer is locked; the right button just locks it. */
  fpMode = false;
  /** The mouse wheel without Shift (main.ts: the editor zooms toward the cursor; play has its own). */
  zoom: ((e: WheelEvent) => void) | null = null;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    dom: HTMLElement,
  ) {
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        if (this.fpMode) {
          lockPointer(dom);
          return;
        }
        this.looking = true;
        lockPointer(dom);
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2 && this.looking) {
        this.looking = false;
        if (document.pointerLockElement) document.exitPointerLock();
      }
    });
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement) this.looking = false;
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.looking && !(this.fpMode && document.pointerLockElement === dom)) return;
      this.yaw -= e.movementX * 0.0025 * this.sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0025 * this.sensitivity, -1.55, 1.55);
    });
    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.shiftKey || !this.zoom) this.speed = THREE.MathUtils.clamp(this.speed * ((e.deltaY || e.deltaX) > 0 ? 0.85 : 1.18), 4, 200);
        else this.zoom(e);
      },
      { passive: false },
    );
    // the fly keys are the Editor bindings (input/actions.ts tracks what is held)
    window.addEventListener('keydown', (e) => {
      if (isTyping(e) || e.ctrlKey || e.metaKey) return;
      if (e.code === 'Space' || usesCode('edit.up', e.code)) e.preventDefault();
    });
  }

  get isLooking() {
    return this.looking;
  }

  setPose(pos: THREE.Vector3, yaw: number, pitch: number) {
    this.camera.position.copy(pos);
    this.yaw = yaw;
    this.pitch = pitch;
    this.apply();
  }

  update(dt: number) {
    const k = keyHeld;
    this.yaw += ((k('edit.turnLeft') ? 1 : 0) - (k('edit.turnRight') ? 1 : 0)) * TURN_RATE * dt;
    // free flight: forward is where the camera looks, up and down included (aim down and push
    // forward to descend); the up / down keys and buttons still rise and sink straight
    const cp = Math.cos(this.pitch);
    const fwd = new THREE.Vector3(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const move = new THREE.Vector3();
    if (k('edit.forward')) move.addScaledVector(fwd, 1);
    if (k('edit.back')) move.addScaledVector(fwd, -1);
    if (k('edit.right')) move.addScaledVector(right, 1);
    if (k('edit.left')) move.addScaledVector(right, -1);
    if (k('edit.up')) move.y += 1;
    if (k('edit.down')) move.y -= 1;
    if (move.lengthSq() > 0) {
      const boost = k('edit.fast') ? 3 : 1;
      this.camera.position.addScaledVector(move.normalize(), this.speed * boost * dt);
    } else if (this.analog.lengthSq() > 0) {
      const a = this.analog;
      move.addScaledVector(right, a.x).addScaledVector(fwd, a.z);
      move.y += a.y;
      const len = Math.min(1, move.length());
      this.camera.position.addScaledVector(move.normalize(), this.speed * this.analogBoost * len * dt);
    }
    this.apply();
  }

  private apply() {
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
  }
}

/** Camera turn speed of the turn keys (Left / Right arrows by default), radians per second. */
export const TURN_RATE = 2.4;

/** Ask for the pointer lock; browsers that refuse (or return a promise that rejects) are ignored. */
export function lockPointer(dom: HTMLElement) {
  try {
    const r = dom.requestPointerLock?.() as unknown as Promise<void> | undefined;
    r?.catch?.(() => {});
  } catch {
    /* not allowed here */
  }
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}
