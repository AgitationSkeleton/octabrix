/**
 * Touch controls, shown once the player touches the screen:
 *
 *  Play mode   left thumb stick to move; drag anywhere else on the view to look; tap the view to
 *              attack toward that point (or use the building tool in hand there); pinch to zoom
 *              the camera; Jump and Attack buttons (Style with a saber in hand, Kick with the double saber's two blades lit); the hotbar slots are tappable.
 *  Editor      a piloted first-person camera: drag one finger to look around (the camera turns where
 *              it is), the stick flies where you look, Up / Down rise and sink; pinch to move forward
 *              or back, two fingers to slide sideways. Tap to use the current tool where you tap
 *              (Mover and Stretcher: drag from a brick).
 *  Both        Menu, Play / Edit, set swap and Rotate along the top.
 *
 * Touch events (not pointer events) so the same code works for real and dispatched touches.
 */
import * as THREE from 'three';
import { pickGrid } from '../edit/picking';
import type { GameBridge } from './index';
import { applyLayout, customizeTouch, loadLayout } from './touchLayout';

export type TouchAction =
  | 'menu' | 'play' | 'swap' | 'rotate' | 'stance' | 'undo' | 'redo' | 'panel'
  | 'rotateBack' | 'tip' | 'flip' | 'cancel' | 'view' | 'shoulder' | 'scores' | 'chat';

export interface TouchHost {
  game(): GameBridge | null;
  action(a: TouchAction): void;
}

/** Held touch buttons and the stick, read by the input manager every frame. */
export interface TouchState {
  stick: { x: number; y: number };
  jump: boolean;
  attack: boolean;
  /** Kick (the staff's alt attack). */
  alt: boolean;
  up: boolean;
  down: boolean;
}

/** A tap: shorter than this and moved less than TAP_SLOP pixels. */
const TAP_TIME = 350;
const TAP_SLOP = 12;
/** Radians per pixel of look drag. */
const LOOK_RATE = 0.006;

interface Track {
  id: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  t0: number;
  moved: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class TouchControls {
  readonly state: TouchState = { stick: { x: 0, y: 0 }, jump: false, attack: false, alt: false, up: false, down: false };
  readonly root = el('div');
  private knob = el('div', 'tc-knob');
  private base = el('div', 'tc-stick');
  private stickId: number | null = null;
  /** Touches that started on the game view. */
  private tracks = new Map<number, Track>();
  private mode: 'none' | 'look' | 'pending' | 'tool' | 'two' = 'none';
  private readonly bound = new WeakSet<HTMLCanvasElement>();
  private pinch0 = 0;
  private mid0 = { x: 0, y: 0 };
  /** Seconds left of a tap's attack pulse. */
  attackPulse = 0;
  /** Group (like Shift): the next tool use acts on the connected group / picks up a colour; then off. */
  shift = false;
  /** Fine (like Alt): 0.2-stud steps for the Stretcher and Axis Pull, until switched off. */
  fine = false;
  private groupBtn: HTMLElement | null = null;
  private rotBtn: HTMLElement | null = null;
  private edgeObserver: ResizeObserver | null = null;
  private toolbarSeen = false;
  private rotLabel = '';
  private buildBtns: Record<string, HTMLElement> = {};
  private buildKey = '';

  constructor(private host: TouchHost) {
    this.root.id = 'touch-ui';
    this.base.append(this.knob);
    this.base.dataset.mode = 'both';
    const top = el('div', 'tc-top');
    const mk = (label: string, cls: string, mode: 'play' | 'edit' | 'both' | 'build', title: string, ctl?: string) => {
      const b = el('button', 'tc-btn ' + cls, label);
      b.dataset.mode = mode;
      b.dataset.ctl = ctl ?? cls.split(' ')[0].replace('tc-', '');
      b.title = title;
      b.type = 'button';
      return b;
    };
    const tap = (b: HTMLElement, a: TouchAction) => {
      b.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.add('down');
        this.host.action(a);
      }, { passive: false });
      const up = (e: TouchEvent) => {
        e.preventDefault();
        b.classList.remove('down');
      };
      b.addEventListener('touchend', up, { passive: false });
      b.addEventListener('touchcancel', up, { passive: false });
      b.addEventListener('click', () => this.host.action(a)); // mouse (or a test click) still works
    };
    const hold = (b: HTMLElement, key: keyof Omit<TouchState, 'stick'>, onDown?: () => void) => {
      b.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.add('down');
        this.state[key] = true;
        onDown?.();
      }, { passive: false });
      const up = (e: TouchEvent) => {
        e.preventDefault();
        if ([...e.touches].some((t) => t.target === b)) return;
        b.classList.remove('down');
        this.state[key] = false;
      };
      b.addEventListener('touchend', up, { passive: false });
      b.addEventListener('touchcancel', up, { passive: false });
    };
    const menu = mk('Menu', 'tc-menu', 'both', 'Game menu');
    const play = mk('Play', 'tc-play', 'both', 'Play / Edit');
    const swap = mk('Set', 'tc-swap', 'play', 'Swap building tools / weapons');
    const rot = mk('Turn', 'tc-rotate', 'both', 'Turn the brick, or change the tool\'s option');
    const undo = mk('Undo', 'tc-undo', 'edit', 'Undo');
    const redo = mk('Redo', 'tc-redo', 'edit', 'Redo');
    const panel = mk('Brick', 'tc-panel', 'edit', 'Show the brick panel');
    tap(menu, 'menu');
    tap(play, 'play');
    tap(swap, 'swap');
    tap(rot, 'rotate');
    this.rotBtn = rot;
    tap(undo, 'undo');
    tap(redo, 'redo');
    tap(panel, 'panel');
    // play: the views and the scoreboard
    const view = mk('View', 'tc-view', 'play', 'First / third person');
    const shoulder = mk('Aim', 'tc-shoulder', 'play', 'Over-the-shoulder view');
    const scores = mk('Scores', 'tc-scores', 'play', 'Show / hide the scoreboard');
    tap(view, 'view');
    tap(shoulder, 'shoulder');
    tap(scores, 'scores');
    const chat = mk('Chat', 'tc-chat', 'play', 'Safe Chat: pick something to say');
    tap(chat, 'chat');
    top.append(menu, play, swap, rot, undo, redo, panel, view, shoulder, scores, chat);

    // building (a building tool in use, editor or play): what the keyboard does with R, T, Y, Shift, Alt, Esc
    const build = el('div', 'tc-build');
    const rotBack = mk('Turn <', 'tc-rotback', 'build', 'Turn the other way');
    const tip = mk('Tip', 'tc-tip', 'build', 'Tip the brick onto its side');
    const flip = mk('Flip', 'tc-flip', 'build', 'Flip the brick upside down');
    const group = mk('Group', 'tc-group', 'build', 'Next use acts on the connected group (Copier) / picks up a colour (Painter), like Shift');
    const fine = mk('Fine', 'tc-fine', 'build', 'Fine steps: 0.2 studs (Stretcher, Axis Pull), like Alt');
    const cancel = mk('Cancel', 'tc-cancel', 'build', 'Cancel a drag');
    tap(rotBack, 'rotateBack');
    tap(tip, 'tip');
    tap(flip, 'flip');
    tap(cancel, 'cancel');
    this.toggle(group, (on) => (this.shift = on));
    this.toggle(fine, (on) => {
      this.fine = on;
      const g = this.host.game();
      if (g) g.tools.fineSnap = on;
    });
    this.groupBtn = group;
    this.buildBtns = { rotback: rotBack, tip, flip, group, fine, cancel };
    build.append(rotBack, tip, flip, group, fine, cancel);

    const btns = el('div', 'tc-buttons');
    this.base.dataset.ctl = 'stick';
    const jump = mk('Jump', 'tc-jump big', 'play', 'Jump');
    const attack = mk('Attack', 'tc-attack big', 'play', 'Attack / use tool');
    const alt = mk('Kick', 'tc-alt', 'play', 'Kick (double saber, both blades): with the stick pushed, or with Attack standing still for the kata');
    const stance = mk('Style', 'tc-stance', 'play', 'Saber stance / second blade');
    const upB = mk('Up', 'tc-up big', 'edit', 'Fly up');
    const downB = mk('Down', 'tc-down big', 'edit', 'Fly down');
    hold(jump, 'jump');
    hold(attack, 'attack', () => this.attackDown());
    hold(alt, 'alt');
    tap(stance, 'stance');
    hold(upB, 'up');
    hold(downB, 'down');
    btns.append(attack, jump, alt, stance, upB, downB);

    this.root.append(top, build, this.base, btns);
    document.body.append(this.root);
    // where the top button row ends (it wraps on narrow screens, grows with the size setting): the
    // scoreboard sits under it (input.css)
    // ... and where it starts (the editor's tool bar may use the width up to it), and where the
    // editor's tool bar ends (the tool's options box sits under it)
    const ro = new ResizeObserver(() => this.edges());
    ro.observe(top);
    window.addEventListener('resize', () => this.edges());
    this.edgeObserver = ro;
    applyLayout(this.root, loadLayout()); // the player's own layout (input/touchLayout.ts)
    this.bindStick();
  }

  /** A latching button: each tap flips it (shown pressed while on). */
  private toggle(b: HTMLElement, set: (on: boolean) => void) {
    const flipIt = () => {
      const on = !b.classList.contains('on');
      b.classList.toggle('on', on);
      set(on);
    };
    b.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      flipIt();
    }, { passive: false });
    b.addEventListener('click', flipIt);
  }

  /** Group is one-shot: used once, it lets go. */
  private takeShift(): boolean {
    const s = this.shift;
    if (s) {
      this.shift = false;
      this.groupBtn?.classList.remove('on');
    }
    return s;
  }

  /** Customize mode: move, hide and size the controls (input/touchLayout.ts). */
  customize(onDone?: () => void) {
    this.reset();
    customizeTouch(this.root, onDone);
  }

  /** Publish the top row's and the tool bar's edges as CSS variables (input.css places things by them). */
  private edges() {
    const s = document.documentElement.style;
    const t = this.root.querySelector('.tc-top')!.getBoundingClientRect();
    s.setProperty('--tc-top-bottom', `${Math.ceil(t.height ? t.bottom : 0)}px`);
    s.setProperty('--tc-top-left', `${Math.floor(t.width ? t.left : innerWidth)}px`);
    const tb = document.getElementById('toolbar');
    if (tb) {
      const r = tb.getBoundingClientRect();
      s.setProperty('--tb-bottom', `${Math.ceil(r.height ? r.bottom : 0)}px`);
    }
  }

  /** Per frame: show the building row while a building tool is in use. */
  sync(building: boolean, saber = false, armed = true, staff = false) {
    if (!this.toolbarSeen) {
      const tb = document.getElementById('toolbar');
      if (tb) {
        this.toolbarSeen = true;
        this.edgeObserver?.observe(tb);
        this.edges();
      }
    }
    this.root.classList.toggle('tc-building', building);
    // Attack only with something in hand (empty hands have no attack)
    this.root.classList.toggle('tc-armed', armed);
    // Style only does something with a saber in hand; Kick only with the double saber's two blades
    this.root.classList.toggle('tc-saber', saber);
    this.root.classList.toggle('tc-staff', staff);
  }

  /**
   * What the Turn key does for the tool in use, as the button's label: it turns a brick (Placer, a
   * brick the Mover carries), switches the mode (Mover, Stretcher, Lock), the surface, or steps the
   * Painter's colour; with nothing to do the button goes (null).
   */
  setTurnLabel(label: string | null) {
    const l = label ?? '';
    if (l === this.rotLabel || !this.rotBtn) return;
    this.rotLabel = l;
    if (label) this.rotBtn.textContent = label;
    this.rotBtn.classList.toggle('tc-off', !label);
    this.rotBtn.title = label === 'Turn' ? 'Turn the brick (like R)' : label ? `Next ${label.toLowerCase()} (like R)` : '';
  }

  /**
   * The building row shows only what does something for the tool in use: Turn back / Tip / Flip
   * with a brick in hand (Placer, or one the Mover carries), Group where Shift acts on a group
   * (Copier, Deleter, Mover) and as Pick for the Painter (picks up a colour), Fine for the
   * Stretcher and Mover, Cancel for the tools that drag.
   */
  setBuildTool(tool: string | null, carrying: boolean) {
    const key = `${tool}:${carrying}`;
    if (key === this.buildKey) return;
    this.buildKey = key;
    const inHand = carrying || tool === 'place';
    const on: Record<string, boolean> = {
      rotback: inHand,
      tip: inHand,
      flip: inHand,
      group: !carrying && (tool === 'copy' || tool === 'delete' || tool === 'move' || tool === 'paint'),
      fine: tool === 'stretch' || tool === 'move',
      cancel: tool === 'place' || tool === 'move' || tool === 'stretch' || tool === 'copy',
    };
    for (const [k, b] of Object.entries(this.buildBtns)) b.classList.toggle('tc-off', !on[k]);
    const g = this.buildBtns.group;
    if (g) {
      g.textContent = tool === 'paint' ? 'Pick' : 'Group';
      g.title = tool === 'paint' ? 'Next tap picks up the colour of the brick you tap (like Shift + click)' : 'Next use acts on the connected group, like Shift + click';
    }
  }

  /** The Attack button: with a building tool in hand, use it at the middle of the view. */
  private attackDown() {
    const g = this.host.game();
    if (!g || !g.play.active) return;
    g.pointAt(0, 0);
    if (g.play.buildTool) {
      this.state.attack = false;
      g.play.useGesture();
      g.tools.pointerDown(this.takeShift());
      if (g.tools.dragging) g.tools.pointerUp();
    }
  }

  private bindStick() {
    const b = this.base;
    const update = (t: Touch) => {
      const r = b.getBoundingClientRect();
      const rad = r.width / 2;
      let x = (t.clientX - (r.left + rad)) / rad;
      let y = (t.clientY - (r.top + rad)) / rad;
      const m = Math.hypot(x, y);
      if (m > 1) ((x /= m), (y /= m));
      this.state.stick = { x, y: -y };
      this.knob.style.transform = `translate(${x * rad * 0.6}px, ${y * rad * 0.6}px)`;
    };
    b.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const t = e.changedTouches[0];
      this.stickId = t.identifier;
      b.classList.add('down');
      update(t);
    }, { passive: false });
    b.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === this.stickId) update(t);
    }, { passive: false });
    const end = (e: TouchEvent) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === this.stickId) this.releaseStick();
    };
    b.addEventListener('touchend', end, { passive: false });
    b.addEventListener('touchcancel', end, { passive: false });
  }

  private releaseStick() {
    this.stickId = null;
    this.state.stick = { x: 0, y: 0 };
    this.knob.style.transform = '';
    this.base.classList.remove('down');
  }

  /** Let go of everything (switched to another input, or a menu opened). */
  reset() {
    this.releaseStick();
    for (const k of ['jump', 'attack', 'alt', 'up', 'down'] as const) this.state[k] = false;
    this.root.querySelectorAll('.down').forEach((e) => e.classList.remove('down'));
    this.cancelGesture();
  }

  private cancelGesture() {
    const g = this.host.game();
    if (this.mode === 'tool' && g) g.tools.cancelDrag();
    this.tracks.clear();
    this.mode = 'none';
  }

  // ---- gestures on the game view -------------------------------------------------------------

  /** Hook the game canvas (called when the game starts). */
  bindCanvas(canvas: HTMLCanvasElement) {
    if (this.bound.has(canvas)) return; // once per canvas
    this.bound.add(canvas);
    canvas.addEventListener('touchstart', (e) => this.onStart(e), { passive: false });
    canvas.addEventListener('touchmove', (e) => this.onMove(e), { passive: false });
    canvas.addEventListener('touchend', (e) => this.onEnd(e), { passive: false });
    canvas.addEventListener('touchcancel', (e) => this.onEnd(e, true), { passive: false });
  }

  private ndc(x: number, y: number, canvas: HTMLElement) {
    const r = canvas.getBoundingClientRect();
    return { x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1 };
  }

  private onStart(e: TouchEvent) {
    e.preventDefault(); // no emulated mouse events (they would use the tool a second time)
    const g = this.host.game();
    if (!g) return;
    for (const t of e.changedTouches) this.tracks.set(t.identifier, { id: t.identifier, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, t0: performance.now(), moved: false });
    if (this.tracks.size >= 2) {
      if (this.mode === 'tool') g.tools.cancelDrag();
      this.mode = 'two';
      const [a, b] = [...this.tracks.values()];
      this.pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
      this.mid0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    const t = [...this.tracks.values()][0];
    if (g.play.active) {
      this.mode = 'look';
      return;
    }
    if (!g.editorPointer()) {
      this.mode = 'look';
      return;
    }
    // drag tools start on the brick under the finger
    const tool = g.tools.current;
    if (tool === 'move' || tool === 'stretch') {
      const p = this.ndc(t.x, t.y, g.canvas);
      g.pointAt(p.x, p.y);
      g.tools.pointerDown(this.shift);
      if (g.tools.dragging) {
        this.takeShift();
        this.mode = 'tool';
        return;
      }
    }
    this.mode = 'pending';
  }

  private onMove(e: TouchEvent) {
    e.preventDefault();
    const g = this.host.game();
    if (!g) return;
    const prev = new Map([...this.tracks].map(([k, v]) => [k, { x: v.x, y: v.y }]));
    for (const t of e.changedTouches) {
      const tr = this.tracks.get(t.identifier);
      if (!tr) continue;
      tr.x = t.clientX;
      tr.y = t.clientY;
      if (Math.hypot(tr.x - tr.x0, tr.y - tr.y0) > TAP_SLOP) tr.moved = true;
    }
    if (this.mode === 'two' && this.tracks.size >= 2) {
      const [a, b] = [...this.tracks.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scale = this.pinch0 > 0 ? d / this.pinch0 : 1;
      const dmx = mid.x - this.mid0.x;
      const dmy = mid.y - this.mid0.y;
      this.pinch0 = d;
      this.mid0 = mid;
      if (g.play.active) {
        g.play.zoomBy(1 / scale); // pinching in all the way switches to first person
      } else {
        const cam = g.fly.camera;
        const fwd = new THREE.Vector3();
        cam.getWorldDirection(fwd);
        const right = new THREE.Vector3().crossVectors(fwd, cam.up).normalize();
        const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
        const k = Math.max(0.02, this.pivotDistance(g) / 500);
        cam.position.addScaledVector(fwd, (scale - 1) * this.pivotDistance(g) * 0.9);
        cam.position.addScaledVector(right, -dmx * k).addScaledVector(up, dmy * k);
      }
      return;
    }
    const tr = [...this.tracks.values()][0];
    if (!tr) return;
    const p = prev.get(tr.id) ?? { x: tr.x, y: tr.y };
    const dx = tr.x - p.x;
    const dy = tr.y - p.y;
    if (this.mode === 'look') this.look(g, dx, dy);
    else if (this.mode === 'tool') {
      const q = this.ndc(tr.x, tr.y, g.canvas);
      g.pointAt(q.x, q.y);
    } else if (this.mode === 'pending' && tr.moved) {
      this.mode = 'look';
      this.look(g, tr.x - tr.x0, tr.y - tr.y0);
    }
  }

  /** Turn the camera where it is (play and the editor alike): a piloted first-person view. */
  private look(g: GameBridge, dx: number, dy: number) {
    g.fly.yaw -= dx * LOOK_RATE * g.fly.sensitivity;
    g.fly.pitch = THREE.MathUtils.clamp(g.fly.pitch - dy * LOOK_RATE * 0.8 * g.fly.sensitivity, -1.55, 1.55);
  }

  /** Distance to what is in the middle of the view (sets how far a pinch moves the camera). */
  private pivotDistance(g: GameBridge): number {
    const cam = g.fly.camera;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), cam);
    const hit = pickGrid(g.world, ray.ray, 300);
    return hit ? Math.max(4, hit.point.distanceTo(cam.position)) : 30;
  }


  private onEnd(e: TouchEvent, cancel = false) {
    e.preventDefault();
    const g = this.host.game();
    for (const t of e.changedTouches) {
      const tr = this.tracks.get(t.identifier);
      this.tracks.delete(t.identifier);
      if (!tr || !g) continue;
      const tapped = !cancel && !tr.moved && performance.now() - tr.t0 < TAP_TIME;
      if (this.mode === 'tool') {
        if (cancel) g.tools.cancelDrag();
        else g.tools.pointerUp();
      } else if (this.mode === 'pending' && tapped) this.tap(g, tr.x, tr.y);
      else if (this.mode === 'look' && tapped && g.play.active) this.tap(g, tr.x, tr.y);
    }
    if (this.tracks.size === 0) {
      this.mode = 'none';
    } else if (this.mode === 'two' && this.tracks.size === 1) this.mode = 'none'; // the last finger does nothing until lifted
  }

  /** A tap on the view: use the tool there, or attack toward it. */
  private tap(g: GameBridge, x: number, y: number) {
    const p = this.ndc(x, y, g.canvas);
    g.pointAt(p.x, p.y);
    if (g.play.active && !g.play.buildTool) {
      this.attackPulse = 0.12;
      return;
    }
    if (!g.editorPointer()) return;
    if (g.play.active) g.play.useGesture();
    g.tools.pointerDown(this.takeShift());
    if (g.tools.dragging) g.tools.pointerUp();
  }
}
