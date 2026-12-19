/**
 * Wires the game's sounds to what happens, without the rest of the code having to know:
 *
 *  - building tools (editor and play mode): the edit session's place / remove / update / lift / drop
 *    calls are wrapped, and the tool in use at the time picks the sound; status messages that report
 *    a refusal buzz; undo / redo / turn click;
 *  - the interface: menu titles, menu items and buttons click (one capturing listener);
 *  - play mode, watched after each pose: footsteps on the walk / run cycle's foot plants, jump,
 *    landing (louder and lower the harder the fall), hotbar picks, the saber's ignite and hum, the
 *    weapon coming off reload, spawn protection running out;
 *  - the listener follows the camera so positional sounds pan and fade with distance.
 *
 * Wrapping instance methods keeps this out of the files other work streams own (edit/, ui/).
 */
import * as THREE from 'three';
import type { EditSession } from '../edit/session';
import type { ToolManager } from '../edit/tools';
import type { PlayMode } from '../play/controller';
import { LOCO_CLIPS, toolClassOf } from '../character/animation';
import { LoopHandle, loop, play, setListener } from './sounds';

export interface GameSoundDeps {
  session: EditSession;
  tools: ToolManager;
  ui: { status(msg: string): void };
  play: PlayMode;
  camera: THREE.Camera;
  /** 0 just fired .. 1 ready, for the weapon in hand. */
  reload?: () => number;
}

type AnyFn = (...args: never[]) => unknown;
/** Replace obj[key] with a wrapper that sees the arguments and the result. */
function wrap<T extends object, K extends keyof T>(obj: T, key: K, after: (result: unknown, args: unknown[]) => void, before?: (args: unknown[]) => void) {
  const orig = obj[key] as unknown as AnyFn;
  (obj as Record<K, unknown>)[key] = function (this: unknown, ...args: unknown[]) {
    before?.(args);
    const r = (orig as (...a: unknown[]) => unknown).apply(this, args);
    after(r, args);
    return r;
  } as unknown as T[K];
}

export function installGameSounds(d: GameSoundDeps) {
  const { session, tools, play: pm } = d;

  // ---- building tools ------------------------------------------------------------------
  /** True while a tool gesture (pointer down .. up) runs: only then do edits make tool sounds. */
  let gesture = false;
  let quiet = false; // a refusal was reported during this gesture
  wrap(tools, 'pointerDown', () => (gesture = false), () => {
    gesture = true;
    quiet = false;
  });
  wrap(tools, 'pointerUp', () => (gesture = false), () => (gesture = true));
  wrap(tools, 'rotate', () => play('build/rotate'));
  wrap(session, 'place', (r) => {
    if (gesture && r) play('build/place');
  });
  wrap(session, 'remove', (r) => {
    if (gesture && r) play('build/delete');
  });
  wrap(session, 'lift', (r) => {
    if (gesture && Array.isArray(r) && r.length) play('build/move_pickup');
  });
  wrap(session, 'drop', (r) => {
    if (gesture) play(r ? 'build/move_drop' : 'build/move_cancel');
  });
  wrap(
    session,
    'update',
    (r, args) => {
      if (!gesture || !r) return;
      const id = args[0] as number;
      const b = session.world.bricks.get(id);
      switch (tools.current) {
        case 'paint':
          play('build/paint');
          break;
        case 'surface':
          play(b && b.surfaces.includes(3) ? 'build/weld' : 'build/surface');
          break;
        case 'stretch':
          play('build/stretch_done');
          break;
        case 'lock':
          if (lockBefore && b) {
            if (lockBefore.anchored !== b.anchored) play('build/anchor');
            else play(b.locked ? 'build/lock' : 'build/unlock');
          }
          break;
        default:
          play('build/place');
      }
    },
    (args) => {
      const b = session.world.bricks.get(args[0] as number);
      lockBefore = b ? { locked: b.locked, anchored: b.anchored } : null;
    },
  );
  let lockBefore: { locked: boolean; anchored?: boolean } | null = null;
  wrap(session, 'undo', (r) => r && play('build/undo'));
  wrap(session, 'redo', (r) => r && play('build/redo'));
  let lastSize = '';
  wrap(d.ui, 'status', (_r, args) => {
    const m = String(args[0] ?? '');
    if (/in the way|locked\.|cancelled|no flat faces|Nothing to (undo|redo)|failed/i.test(m)) {
      if (!quiet) play('ui/error');
      quiet = true;
    } else if (m.startsWith('Copied')) play('build/copy');
    else if (m.startsWith('Picked up the colour')) play('build/eyedrop');
    else if (m.startsWith('Size ')) {
      if (m !== lastSize) play('build/stretch_tick');
      lastSize = m;
    }
  });

  // ---- interface clicks ---------------------------------------------------------------
  document.addEventListener(
    'mousedown',
    (e) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest) return;
      if (t.closest('.menu-title')) play('ui/menu_open');
    },
    true,
  );
  document.addEventListener(
    'mouseup',
    (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('.menu-item')) play('ui/click');
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('button, input[type=checkbox], input[type=radio], select')) play('ui/click');
    },
    true,
  );
  document.addEventListener(
    'mouseover',
    (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.classList?.contains('menu-item')) play('ui/hover');
    },
    true,
  );

  // ---- play mode, after each pose ---------------------------------------------------------
  let wasGrounded = true;
  let lastVy = 0;
  let lastPhase = -1;
  let lastLoco = '';
  let lastSlot = pm.slot;
  let hum: LoopHandle | null = null;
  let lastProtect = 0;
  const tmp = new THREE.Vector3();
  pm.posedHooks.push(() => {
    const at = pm.pos;
    // footsteps: the gait clips plant a foot at a quarter and three quarters of the cycle
    const loco = pm.animator.locoName;
    if (pm.grounded && (loco === 'walk' || loco === 'run')) {
      const dur = LOCO_CLIPS[loco].duration;
      const ph = (((pm.animator.locoTime / dur) % 1) + 1) % 1;
      if (loco === lastLoco && lastPhase >= 0) {
        // phase moved by dp (wrapped); the cycle runs backwards when backing up
        let dp = ph - lastPhase;
        if (dp > 0.5) dp -= 1;
        if (dp < -0.5) dp += 1;
        const mod1 = (x: number) => ((x % 1) + 1) % 1;
        for (const plant of [0.25, 0.75]) {
          const crossed = dp > 0 ? mod1(plant - lastPhase) > 0 && mod1(plant - lastPhase) <= dp : dp < 0 && mod1(lastPhase - plant) < -dp;
          if (crossed) play('player/footstep', { volume: loco === 'run' ? 1 : 0.6, at });
        }
      }
      lastPhase = ph;
    } else lastPhase = -1;
    lastLoco = loco;
    // jump and landing
    if (wasGrounded && !pm.grounded && pm.vel.y > 10) play('player/jump', { at });
    if (!wasGrounded && pm.grounded && lastVy < -6) {
      const k = Math.min(1, (-lastVy - 6) / 70);
      play('player/land', { volume: 0.25 + 0.75 * k, rate: 1.08 - 0.25 * k + (Math.random() - 0.5) * 0.06, at });
      if (k > 0.75) play('brick/hit_heavy', { volume: 0.6 * k, at });
    }
    wasGrounded = pm.grounded;
    lastVy = pm.vel.y;
    // spawn protection running out
    if (lastProtect > 0 && pm.protect === 0) play('player/protect_end');
    lastProtect = pm.protect;
    // hotbar pick
    if (pm.slot !== lastSlot) {
      lastSlot = pm.slot;
      const cls = toolClassOf(pm.slot === 'none' ? null : pm.slot.startsWith('w:') ? pm.slot.slice(2) : 'build-x');
      if (cls === 'saber' || cls === 'dsaber') play('weapon/saber_ignite', { at });
      else if (pm.slot.startsWith('w:')) play('weapon/equip', { at });
      else if (pm.slot !== 'none') play('ui/hotbar');
    }
    // saber hum while a saber is held in play mode
    const cls = pm.animator.ctx.tool;
    const wantHum = pm.active && pm.dead <= 0 && (cls === 'saber' || cls === 'dsaber');
    if (wantHum && !hum) hum = loop('weapon/saber_hum', { at });
    else if (!wantHum && hum) {
      hum.stop();
      hum = null;
    }
    hum?.setPos(tmp.copy(at).setY(at.y + 3));
  });

  // ---- per frame: listener, reload, spawn protection, hum off when leaving play -----------
  let lastReload = 1;
  const right = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const tick = () => {
    d.camera.getWorldPosition(pos);
    right.set(1, 0, 0).applyQuaternion(d.camera.quaternion);
    setListener(pos, right.x, right.z);
    if (pm.active) {
      const r = d.reload?.() ?? 1;
      if (lastReload < 1 && r >= 1) play('weapon/reload_ready');
      lastReload = r;
    } else {
      lastReload = 1;
      if (hum) {
        hum.stop();
        hum = null;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
