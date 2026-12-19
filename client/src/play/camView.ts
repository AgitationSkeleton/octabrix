/**
 * The play camera's views of the player's own figure:
 *
 * - **Fade when close** (third person): the figure (parts, decals, hat, held tool) turns
 *   see-through as the camera comes near it, by the real camera-to-figure distance (a wall pushing
 *   the camera in counts too): solid beyond FADE_FAR, gone inside FADE_NEAR (it keeps its shadow).
 *   Other figures are never faded.
 * - **First person** (play/controller.ts switches it): the figure leaves the view (its shadow stays),
 *   the held tool and arm show as a viewmodel (play/viewmodel.ts), a small crosshair marks the
 *   middle of the view (where weapons and building tools aim), and the mouse is captured for
 *   direct look as soon as the view starts (or by a click, if the browser wants a gesture first);
 *   Esc lets it go (input/escape.ts).
 * - **Options** (menu/options.ts): view FOV (both views), viewmodel FOV, show arm.
 */
import * as THREE from 'three';
import type { Character } from '../character/character';
import type { SharedUniforms } from '../render/ffMaterial';
import type { FlyCam } from '../edit/flyCam';
import type { PlayMode } from './controller';
import { EYE_HEIGHT } from './controller';
import { Viewmodel } from './viewmodel';
import { onEscape } from '../input/escape';
import { cameraOptions, onOptions } from '../menu/options';

/** Studs from the figure: fully faded inside FADE_NEAR, solid beyond FADE_FAR. */
export const FADE_NEAR = 1.5;
export const FADE_FAR = 4;
/** The part of the figure the distance is measured to: a segment from the hips to the head's centre. */
const SEG_LOW = 2.3;
const SEG_HIGH = 4.57;

export interface CamViewDeps {
  play: PlayMode;
  player: Character;
  camera: THREE.PerspectiveCamera;
  fly: FlyCam;
  canvas: HTMLCanvasElement;
  shared: SharedUniforms;
}

/** Camera to figure distance (studs) for the fade: to the hips-to-head segment above `pos`. */
export function figureDistance(cam: THREE.Vector3, pos: THREE.Vector3): number {
  const y = Math.min(pos.y + SEG_HIGH, Math.max(pos.y + SEG_LOW, cam.y));
  return Math.hypot(cam.x - pos.x, cam.y - y, cam.z - pos.z);
}

/** Fade for a distance: 0 inside FADE_NEAR, 1 beyond FADE_FAR, smooth between. */
export function fadeFor(dist: number): number {
  return THREE.MathUtils.smoothstep(dist, FADE_NEAR, FADE_FAR);
}

export class CamView {
  readonly vm: Viewmodel;
  opts = cameraOptions();
  /** The figure's fade this frame (1 = solid; 0 in first person). */
  fade = 1;
  dist = Infinity;
  private crosshair = document.createElement('div');
  /** The pointer lock was asked for by first person (so only we let it go). */
  private ownLock = false;
  /** The last lock request failed (browser refused): clicks then act at once instead of only capturing. */
  private lockFailed = false;
  /** Clicks used up to capture the mouse (tests). */
  captureClicks = 0;
  /** Last frame's wantsLock(), to capture the mouse on the frame a locked view starts. */
  private wanted = false;

  constructor(private d: CamViewDeps) {
    this.vm = new Viewmodel(d.shared, d.player);
    this.crosshair.id = 'fp-crosshair';
    this.crosshair.style.display = 'none';
    document.body.append(this.crosshair);
    this.applyOptions();
    onOptions(() => {
      this.opts = cameraOptions();
      this.applyOptions();
    });

    // in first person a click on the view captures the mouse; that click does nothing else
    window.addEventListener(
      'mousedown',
      (e) => {
        if (e.target !== d.canvas || !this.wantsLock() || document.pointerLockElement === d.canvas) return;
        const swallow = !this.lockFailed;
        this.requestLock();
        if (swallow) {
          this.captureClicks++;
          e.stopPropagation();
        }
      },
      true,
    );
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === d.canvas) this.lockFailed = false;
      else this.ownLock = false;
    });
    document.addEventListener('pointerlockerror', () => {
      this.lockFailed = true;
      this.ownLock = false;
    });
    // Esc first lets the mouse go (input/escape.ts keeps every global Esc use in one place)
    onEscape(() => {
      if (document.pointerLockElement !== d.canvas || !this.ownLock) return false;
      document.exitPointerLock();
      return true;
    }, 100);
  }

  private requestLock() {
    this.ownLock = true;
    try {
      const r = this.d.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      r?.catch?.(() => {
        this.lockFailed = true;
        this.ownLock = false;
      });
    } catch {
      this.lockFailed = true;
      this.ownLock = false;
    }
  }

  /** First person and the shoulder view want the mouse: on foot, alive, not paused, keys not locked by a picker. */
  private wantsLock() {
    const p = this.d.play;
    return (p.viewFirstPerson || p.viewShoulder) && !p.frozen && !p.inputLocked;
  }

  /** View FOV on the game camera (both views; default = the old fixed 70). */
  applyOptions() {
    const cam = this.d.camera;
    if (cam.fov !== this.opts.viewFov) {
      cam.fov = this.opts.viewFov;
      cam.updateProjectionMatrix();
    }
  }

  /** After the camera has its final place for the frame: fade, first-person state, viewmodel. */
  frame(dt: number) {
    const { play, player, camera, fly, canvas } = this.d;
    const fp = play.viewFirstPerson;
    // the locked views look with the mouse directly (edit/flyCam.ts)
    fly.fpMode = fp || play.viewShoulder;
    if (fp && document.pointerLockElement === canvas) this.ownLock = true;
    // entering a locked view captures the mouse at once (no extra click); browsers that refuse
    // without a gesture (e.g. after the player freed it with Esc) fall back to click-to-capture
    const wants = this.wantsLock();
    if (wants && !this.wanted && document.pointerLockElement !== canvas && document.hasFocus()) this.requestLock();
    this.wanted = wants;
    if (this.ownLock && document.pointerLockElement === canvas && !wants) {
      this.ownLock = false;
      document.exitPointerLock();
    }

    let a = 1;
    this.dist = Infinity;
    if (fp) a = 0;
    else if (play.active && play.dead <= 0) {
      this.dist = figureDistance(camera.position, player.root.position);
      a = fadeFor(this.dist);
    }
    this.fade = a;
    player.setFade(a);

    this.vm.update(dt, {
      camera,
      on: fp && play.dead <= 0,
      showArm: this.opts.showArm,
      fov: this.opts.viewmodelFov,
      speed: Math.hypot(play.vel.x, play.vel.z),
      grounded: play.grounded,
    });
    // a crosshair wherever weapons aim at the middle of the view: first person, the shoulder view, a pad
    // (a ship's pilot too: the ship flies at the crosshair)
    const centre = play.centreAim && (!play.seated || play.shipPilot) && !document.body.classList.contains('editing-character');
    this.crosshair.style.display = centre ? '' : 'none';
    document.body.classList.toggle('first-person', fp);
    document.body.classList.toggle('centre-aim', centre);
  }

  /** The viewmodel pass, after the world has been drawn. */
  render(renderer: THREE.WebGLRenderer) {
    this.vm.render(renderer);
  }

  hooks() {
    return {
      state: () => ({
        firstPerson: this.d.play.viewFirstPerson,
        fade: this.fade,
        dist: this.dist,
        playerFade: this.d.player.fade,
        viewmodel: this.vm.visible,
        arm: this.vm.visible && this.vm.armShown,
        crosshair: this.crosshair.style.display !== 'none',
        fov: this.d.camera.fov,
        vmFov: this.vm.camera.fov,
        opts: { ...this.opts },
        locked: document.pointerLockElement === this.d.canvas,
        captureClicks: this.captureClicks,
        eyeHeight: EYE_HEIGHT,
      }),
      /** Override the camera options without saving them (tests). */
      setOptions: (o: Partial<ReturnType<typeof cameraOptions>>) => {
        this.opts = { ...this.opts, ...o };
        this.applyOptions();
      },
    };
  }
}
