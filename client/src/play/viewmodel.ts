/**
 * First-person viewmodel: the held tool and the arm holding it, drawn in a pass of its own over
 * the world (its own camera and field of view, depth cleared first, so it never pokes into walls).
 *
 * It is a second figure built from the player's outfit (same colours, team uniform, weapon colour,
 * blades), with everything hidden but the tool arm. Each frame it copies the player's tool
 * shoulder and grip, so every animation the figure plays (holds, swings, recoil, the build
 * gesture, saber stances, blocks) shows from the eyes; the arm is placed low and to the side so it
 * stays out of the way, and bobs a little while walking.
 *
 * It sits in world space at the eyes, so the fixed-function lighting (sun, lamps, ambient, fog)
 * lights it exactly as the world around it; it takes no sun shadow (the player's own head would
 * shadow it).
 */
import * as THREE from 'three';
import { Character } from '../character/character';
import type { SharedUniforms } from '../render/ffMaterial';

/**
 * Where the tool shoulder sits, in camera space (x right, y up, -z ahead), for a right-handed
 * figure (mirrored for left-handers): low, to the side and a little ahead of the eyes, so the hand
 * rests near the bottom corner of the view and the tool rises into it.
 */
export const VM_SHOULDER = new THREE.Vector3(0.78, -0.92, -1.25);
/** The arm's tilt toward the middle of the view (radians about the vertical). */
const VM_TOE_IN = 0.18;
/** The arm tipped up a little (radians), so low holds (the double saber's) still show. */
const VM_LIFT = 0.3;
/** Size of the viewmodel figure: smaller than life keeps the tool from filling the view. */
export const VM_SCALE = 0.32;

export interface ViewmodelFrame {
  /** The main camera (the viewmodel camera copies its place and aspect). */
  camera: THREE.PerspectiveCamera;
  /** Draw it at all (first person, alive, with something in hand). */
  on: boolean;
  showArm: boolean;
  fov: number;
  /** Horizontal speed (bob) and whether the feet are on the ground. */
  speed: number;
  grounded: boolean;
}

export class Viewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(65, 1, 0.05, 100);
  readonly fig: Character;
  /** Follows the main camera; the figure hangs under it. */
  private anchor = new THREE.Group();
  private specRef: unknown = null;
  private overrideRef: unknown = undefined;
  private bobPhase = 0;
  private bobAmt = 0;
  private sway = new THREE.Vector2();
  private lastYaw: number | null = null;
  private lastPitch = 0;
  /** Drawn this frame (render() skips the pass otherwise). */
  visible = false;
  /** The arm is shown this frame (tests). */
  armShown = false;

  constructor(
    shared: SharedUniforms,
    private player: Character,
  ) {
    // no sun shadow on the viewmodel (it would catch the hidden head's shadow); the rest is shared
    this.fig = new Character({ ...shared, uShadowOn: { value: 0 } }, player.spec);
    this.anchor.add(this.fig.root);
    this.scene.add(this.anchor);
  }

  update(dt: number, f: ViewmodelFrame) {
    const p = this.player;
    this.visible = f.on && !!p.heldTool;
    this.anchor.visible = this.visible;
    if (!this.visible) {
      this.lastYaw = null;
      this.armShown = false;
      return;
    }
    const v = this.fig;
    // the same outfit, uniform, options and tool as the player
    if (this.specRef !== p.spec) {
      this.specRef = p.spec;
      v.setSpec(p.spec);
    }
    if (this.overrideRef !== p.override) {
      this.overrideRef = p.override;
      v.setColorOverride(p.override);
    }
    v.setOptions(p.options);
    v.setHeldTool(p.heldTool);
    if (v.secondBladeLit !== p.secondBladeLit) v.setSecondBlade(p.secondBladeLit);

    // the tool arm as the figure holds it now; everything else hidden
    const left = p.spec.handedness === 'left';
    const src = left ? p.joints.leftShoulder : p.joints.rightShoulder;
    const arm = left ? v.joints.leftShoulder : v.joints.rightShoulder;
    arm.quaternion.copy(src.quaternion);
    v.hand.quaternion.copy(p.hand.quaternion);
    for (const c of v.body.children) c.visible = c === arm;
    for (const c of arm.children) c.visible = c === v.hand || f.showArm;
    this.armShown = f.showArm;

    // its camera: the main camera's place and aspect, its own field of view
    const cam = this.camera;
    cam.position.copy(f.camera.position);
    cam.quaternion.copy(f.camera.quaternion);
    if (cam.fov !== f.fov || cam.aspect !== f.camera.aspect) {
      cam.fov = f.fov;
      cam.aspect = f.camera.aspect;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    this.anchor.position.copy(cam.position);
    this.anchor.quaternion.copy(cam.quaternion);

    // walking bob and a little lag when the view turns
    const walking = f.grounded ? Math.min(1, f.speed / 16) : 0;
    this.bobAmt += (walking - this.bobAmt) * Math.min(1, dt * 8);
    this.bobPhase += dt * Math.max(f.speed, 2) * 0.55;
    const e = new THREE.Euler().setFromQuaternion(cam.quaternion, 'YXZ');
    if (this.lastYaw !== null && dt > 0) {
      let dy = e.y - this.lastYaw;
      dy -= 2 * Math.PI * Math.round(dy / (2 * Math.PI));
      const dp = e.x - this.lastPitch;
      const k = Math.min(1, dt * 10);
      this.sway.x += (THREE.MathUtils.clamp((dy / dt) * 0.025, -0.12, 0.12) - this.sway.x) * k;
      this.sway.y += (THREE.MathUtils.clamp((-dp / dt) * 0.025, -0.08, 0.08) - this.sway.y) * k;
    }
    this.lastYaw = e.y;
    this.lastPitch = e.x;

    // place the figure (turned to face along the view) so its tool shoulder lands at VM_SHOULDER
    const side = left ? -1 : 1;
    const sh = arm.position; // shoulder in figure space; turned half round it becomes (-x, y, -z)
    const want = new THREE.Vector3(
      side * VM_SHOULDER.x + Math.sin(this.bobPhase) * 0.05 * this.bobAmt + this.sway.x,
      VM_SHOULDER.y - Math.abs(Math.cos(this.bobPhase)) * 0.07 * this.bobAmt + this.sway.y,
      VM_SHOULDER.z,
    );
    const turn = Math.PI - side * VM_TOE_IN;
    const q = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(1, 0, 0), VM_LIFT)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn));
    const shTurned = sh.clone().multiplyScalar(VM_SCALE).applyQuaternion(q);
    v.root.scale.setScalar(VM_SCALE);
    v.root.quaternion.copy(q);
    v.root.position.copy(want).sub(shTurned);
    v.body.position.set(0, 0, 0);
    v.body.quaternion.identity();
  }

  /** Draw over the frame already rendered: depth cleared, colour kept. */
  render(renderer: THREE.WebGLRenderer) {
    if (!this.visible) return;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = auto;
  }

  dispose() {
    this.fig.dispose();
  }
}
