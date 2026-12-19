/**
 * Nameplates: a name above each player figure and NPC with a small health bar under it, period
 * style (Comic Sans with a black outline, a green bar on red). A DOM overlay: one small element
 * per target, moved with a CSS transform each frame; hidden behind the camera, off screen or
 * beyond NAMEPLATE_RANGE studs. The host setting picks all / players / NPCs / none.
 *
 * Other code (the NPC stream) registers its figures with `nameplates.add({...})`, which returns a
 * function that removes the plate again.
 */
import * as THREE from 'three';
import type { NameplateMode } from '../net/settings';

export interface NameplateTarget {
  /** The figure's root (its origin at the feet). */
  object: THREE.Object3D;
  name: string | (() => string);
  kind: 'player' | 'npc';
  /** Health 0..1 (the bar); omit for no bar. */
  health?: () => number;
  /** Height of the plate above the origin, studs (default 6.3: just above a figure's head). */
  height?: number;
  /** Extra visibility test (default: the object and its parents are visible). */
  visible?: () => boolean;
  /** CSS colour for the name (team colour); null = white. */
  color?: () => string | null;
  /** The local player's own plate: follows the setting (others see it) but is never drawn on this screen. */
  local?: boolean;
}

/** Plates further than this from the camera are not drawn. */
export const NAMEPLATE_RANGE = 140;

interface Plate {
  t: NameplateTarget;
  el: HTMLDivElement;
  name: HTMLDivElement;
  bar: HTMLDivElement | null;
  fill: HTMLDivElement | null;
  lastName: string;
  lastColor: string | null;
  lastFill: number;
  shown: boolean;
}

function onScreenVisible(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

export class Nameplates {
  mode: NameplateMode = 'all';
  /** Only drawn while true (play mode). */
  enabled = false;
  private layer: HTMLDivElement | null = null;
  private plates: Plate[] = [];
  private v = new THREE.Vector3();

  private ensureLayer(): HTMLDivElement {
    if (!this.layer) {
      this.layer = document.createElement('div');
      this.layer.id = 'nameplates';
      document.body.append(this.layer);
    }
    return this.layer;
  }

  add(t: NameplateTarget): () => void {
    const el = document.createElement('div');
    el.className = `nameplate np-${t.kind}`;
    const name = document.createElement('div');
    name.className = 'np-name';
    el.append(name);
    let bar: HTMLDivElement | null = null;
    let fill: HTMLDivElement | null = null;
    if (t.health) {
      bar = document.createElement('div');
      bar.className = 'np-bar';
      fill = document.createElement('div');
      fill.className = 'np-fill';
      bar.append(fill);
      el.append(bar);
    }
    el.style.display = 'none';
    this.ensureLayer().append(el);
    const p: Plate = { t, el, name, bar, fill, lastName: '', lastColor: null, lastFill: -1, shown: false };
    this.plates.push(p);
    return () => {
      el.remove();
      this.plates = this.plates.filter((q) => q !== p);
    };
  }

  private wanted(kind: 'player' | 'npc'): boolean {
    return this.mode === 'all' || (this.mode === 'players' && kind === 'player') || (this.mode === 'npcs' && kind === 'npc');
  }

  /** Place every plate for this camera (call once per frame, after the figures moved). */
  update(camera: THREE.Camera, width = window.innerWidth, height = window.innerHeight) {
    const camPos = camera.position;
    for (const p of this.plates) {
      const t = p.t;
      let show = this.enabled && this.wanted(t.kind) && (t.visible ? t.visible() : onScreenVisible(t.object));
      if (show) {
        t.object.getWorldPosition(this.v);
        this.v.y += t.height ?? 6.3;
        const dist = this.v.distanceTo(camPos);
        if (dist > NAMEPLATE_RANGE) show = false;
        else {
          this.v.project(camera);
          if (this.v.z > 1 || this.v.z < -1 || Math.abs(this.v.x) > 1.1 || Math.abs(this.v.y) > 1.1) show = false;
          else {
            const x = Math.round(((this.v.x + 1) / 2) * width);
            const y = Math.round(((1 - this.v.y) / 2) * height);
            p.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
            // further plates sit behind nearer ones
            p.el.style.zIndex = String(1000 - Math.round(dist));
          }
        }
      }
      if (show !== p.shown) {
        p.el.style.display = show && !t.local ? '' : 'none';
        p.shown = show;
      }
      if (!show || t.local) continue;
      const nm = typeof t.name === 'function' ? t.name() : t.name;
      if (nm !== p.lastName) p.name.textContent = p.lastName = nm;
      const col = t.color?.() ?? null;
      if (col !== p.lastColor) {
        p.name.style.color = col ?? '';
        p.lastColor = col;
      }
      if (p.fill && t.health) {
        const f = Math.round(THREE.MathUtils.clamp(t.health(), 0, 1) * 100);
        if (f !== p.lastFill) {
          p.fill.style.width = `${f}%`;
          p.lastFill = f;
        }
      }
    }
  }

  /** What is on screen (tests): name, kind and whether shown, per plate. */
  describe() {
    return this.plates.map((p) => ({ name: p.lastName || (typeof p.t.name === 'function' ? p.t.name() : p.t.name), kind: p.t.kind, shown: p.shown, drawn: p.shown && !p.t.local, fill: p.lastFill }));
  }
}

/** The one nameplate layer of the game. */
export const nameplates = new Nameplates();
