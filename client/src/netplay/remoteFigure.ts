/**
 * Another player's figure: a Character driven by its own Animator from the snapshots (or, on the
 * host, from the player's own STATE frames), drawn about 100 ms in the past between samples, with a
 * nameplate, team uniform, held tool, spawn glow, seated pose and a ragdoll when it dies.
 *
 * It is also an ExtFigure for the NPCs and weapons (play/npcs.ts) and a shot owner: on the host its
 * `hurt` applies damage (netGame.ts), on a member it reports the hit to the host.
 */
import * as THREE from 'three';
import { Animator, E, applyPose, restPose, toolClassOf } from '../character/animation';
import { Character, FigureMaterialPool } from '../character/character';
import type { CharacterSpec } from '../character/spec';
import { nameplates } from '../render/nameplates';
import type { SharedUniforms } from '../render/ffMaterial';
import { PropHost, Ragdoll } from '../play/deathFx';
import type { World } from '../world/world';
import { Combatant, UNIFORM_BLACK, activeSettings, teamRGB } from '../play/teams';
import type { ExtFigure, ShotOwner } from '../play/npcs';
import { FLAG, FigState, SampleBuffer, driveAnimator, readStyle } from './figState';
import { toolName } from './tables';
import { play as sound } from '../audio/sounds';

export interface RemoteDeps {
  scene: THREE.Scene;
  shared: SharedUniforms;
  world: World;
  pool: FigureMaterialPool;
  /** Where a figure sits on a seat of a moving body as drawn here (null if that body is not known). */
  seatPose(body: number, seat: number): { pos: THREE.Vector3; quat: THREE.Quaternion } | null;
  /** The figure's options (3D studs, bevels) like the local player's. */
  options(): Parameters<Character['setOptions']>[0];
  /** Physics props for its death pieces (the host's brick physics), else a simple fall. */
  props?(): PropHost | undefined;
}

export class RemoteFigure implements ExtFigure, ShotOwner {
  readonly key: string;
  readonly ch: Character;
  readonly anim: Animator;
  readonly buf = new SampleBuffer();
  readonly pos = new THREE.Vector3();
  facing = 0;
  name = '';
  peer = -1;
  team: number | null = null;
  /** Drawn alive and in play right now (from the samples). */
  shownAlive = false;
  shown = false;
  /** Health as shown (host: its own record of it). */
  health = 100;
  // ---- host's record (netGame.ts): health, alive, when it died, hits per swing, last shots
  hp = 100;
  hostAlive = true;
  diedAt = -1e9;
  readonly hitSeq = new Map<string, number>();
  readonly lastFire = new Map<string, number>();
  /** Set by netGame: apply (host) or report (member) a hit on this figure. */
  hurtFn: ExtFigure['hurt'] = () => 0;
  /** This figure as the shooter of its shots (ShotOwner). */
  readonly ext: ExtFigure = this;
  private seq = { seq: -1 };
  private ragdoll: Ragdoll | null = null;
  private unplate: () => void;
  private glowClock = 0;
  private dressKey = '';
  private specKey = '';

  constructor(
    readonly id: string,
    spec: CharacterSpec,
    private d: RemoteDeps,
  ) {
    this.key = `p:${id}`;
    this.ch = new Character(d.shared, spec, d.pool);
    this.ch.setOptions(d.options());
    this.specKey = JSON.stringify(spec);
    this.ch.root.visible = false;
    d.scene.add(this.ch.root);
    this.anim = new Animator(this.ch);
    applyPose(this.ch, restPose(spec));
    this.unplate = nameplates.add({
      object: this.ch.root,
      name: () => this.name,
      kind: 'player',
      health: () => Math.max(0, this.health) / 100,
      visible: () => this.shown && this.shownAlive && this.ch.root.visible,
      color: () => (this.team !== null && activeSettings().teams > 0 ? activeSettings().teamColors[this.team] ?? null : null),
    });
  }

  setSpec(spec: CharacterSpec) {
    const k = JSON.stringify(spec);
    if (k === this.specKey) return;
    this.specKey = k;
    const held = this.ch.heldTool;
    this.ch.setSpec(spec);
    this.ch.setHeldTool(held);
    this.dressKey = '';
  }

  get spec(): CharacterSpec {
    return this.ch.spec;
  }

  combatant(): Combatant {
    return { kind: 'player', id: this.id, team: this.team };
  }

  alive(): boolean {
    return this.shown && this.shownAlive && this.hostAlive;
  }

  hurt(dmg: number, from: Combatant, at: THREE.Vector3 | null, push: number, cause: 'blade' | 'bolt' | 'blast' | 'claw', tool?: string | null): number {
    return this.hurtFn(dmg, from, at, push, cause, tool);
  }

  /** Team uniform when the settings have teams (the saved outfit is untouched). */
  private dress() {
    const s = activeSettings();
    const t = this.team !== null && s.teams > 0 ? this.team : null;
    const key = `${t}|${t !== null ? s.teamColors[t] : ''}`;
    if (key === this.dressKey) return;
    this.dressKey = key;
    if (t === null) this.ch.setColorOverride(null);
    else {
      const c = teamRGB(t, s);
      const k = UNIFORM_BLACK;
      this.ch.setColorOverride({ torso: c, hips: k, leftArm: k, rightArm: k, leftLeg: k, rightLeg: k, weapon: c });
    }
  }

  /** Draw the figure as it was at time t (same clock as the samples). */
  update(t: number, dt: number, pose: boolean) {
    this.dress();
    const smp = this.buf.at(t);
    if (!smp) {
      this.ch.root.visible = false;
      this.shown = false;
      return;
    }
    const v = smp.v;
    const hidden = !!(v.flags & FLAG.HIDDEN);
    const alive = !!(v.flags & FLAG.ALIVE);
    this.shown = !hidden;
    this.health = v.health;
    if (this.ragdoll) {
      this.ragdoll.update(dt);
      if (alive || hidden) {
        this.ragdoll.dispose();
        this.ragdoll = null;
      }
    }
    if (!hidden && !alive && this.shownAlive) this.die();
    this.shownAlive = alive;
    this.pos.set(smp.x, smp.y, smp.z);
    this.facing = smp.facing;
    const root = this.ch.root;
    root.visible = this.shown && alive;
    if (!root.visible) return;
    root.position.copy(this.pos);
    root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.facing);
    // held tool, saber style and blades
    const tool = toolName(v.tool);
    if ((this.ch.heldTool ?? null) !== tool) this.ch.setHeldTool(tool);
    const st = readStyle(v.style);
    const c = this.anim.ctx;
    c.toolId = this.ch.heldTool;
    c.tool = toolClassOf(c.toolId);
    c.stance = st.stance;
    c.blades = c.tool === 'dsaber' ? st.blades : 2;
    c.dir = st.dir;
    c.left = st.left;
    this.ch.setSecondBlade(c.blades === 2);
    const before = this.anim.actionName;
    driveAnimator(this.anim, v, this.seq);
    if (this.anim.actionName && this.anim.actionName !== before) this.actionSound(this.anim.actionName);
    this.anim.update(dt);
    // spawn protection glow
    this.glowClock += dt;
    this.ch.setGlow(v.flags & FLAG.GLOW ? 0.8 : 0, this.glowClock * 0.9);
    if (!pose) return;
    this.anim.apply();
    // seated: on the seat of the moving body as drawn here, or on an anchored seat where it is
    if (v.flags & FLAG.ON_BODY && v.body !== undefined && v.seat !== undefined) {
      const sp = this.d.seatPose(v.body, v.seat);
      if (sp) {
        root.position.copy(sp.pos);
        root.quaternion.copy(sp.quat);
        this.pos.copy(sp.pos);
      }
    }
    if (v.flags & (FLAG.SEATED | FLAG.ON_BODY)) {
      const j = this.ch.joints;
      j.leftHip.quaternion.copy(E(-1.5, 0, -0.05));
      j.rightHip.quaternion.copy(E(-1.5, 0, 0.05));
    }
  }

  private actionSound(action: string) {
    const c = toolClassOf(this.ch.heldTool);
    if (action === 'recoil' || action === 'use' || action === 'stagger') return;
    if (c === 'saber' || c === 'dsaber') sound('weapon/saber_swing', { at: this.pos });
    else if (c === 'melee' || c === 'heavy') sound('weapon/sword_swing', { at: this.pos });
  }

  private die() {
    this.ch.root.updateMatrixWorld(true);
    this.ragdoll?.dispose();
    this.ragdoll = new Ragdoll(this.d.scene, this.d.world, this.ch, new THREE.Vector3(), this.d.props?.());
    sound('player/death', { at: this.pos });
    sound('player/scream', { at: this.pos });
  }

  dispose() {
    this.ragdoll?.dispose();
    this.unplate();
    this.ch.dispose();
  }
}

/** A figure's state from the local player's controller (STATE frames, and the host's own snapshot record). */
export type { FigState };
