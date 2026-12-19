/**
 * The game's side of the agent connection (tools/mcp/server.mjs): when the player allows it
 * (Script > Agent Connection), the game connects to the MCP server on this machine
 * (ws://127.0.0.1:<port>, with the token shown in the dialog) and answers its tool calls: the
 * level's tree and scripts, bricks, play, Output, Lua commands, simulated input, screenshots.
 *
 * Paths: "Workspace.Tycoon.Dropper", "ServerScriptService.Main"; a brick by its name, or
 * "Workspace.Part#57" for brick 57.
 */
import * as THREE from 'three';
import type { World } from '../world/world';
import type { EditSession } from '../edit/session';
import { Brick, BrickData, BrickType, PLATE_HEIGHT, cloneBrickData, defaultSurfaces } from '../world/brick';
import { SERVICES, hasScripts, type ScriptNode, type WireValue } from '../world/scriptTree';
import { isSpecialKind, defaultProps, type SpecialKind } from '../world/specials';
import type { ScriptHost } from './host';
import type { ScriptStudio } from './studio';
import { centreOf, paletteIndex } from './parts';
import { footprint } from '../world/brick';

const KEY = 'octabrix.agentLink.v1';
export interface AgentSettings {
  enabled: boolean;
  port: number;
  token: string;
}
export function loadAgentSettings(): AgentSettings {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    // (allowing an agent lasts one session: it is off again after a reload)
    return { enabled: false, port: Number(j.port) || 8791, token: typeof j.token === 'string' && j.token.length >= 16 ? j.token : newToken() };
  } catch {
    return { enabled: false, port: 8791, token: newToken() };
  }
}
export function saveAgentSettings(s: AgentSettings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
export function newToken(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export interface AgentDeps {
  world: World;
  session: EditSession;
  host: ScriptHost;
  studio: ScriptStudio;
  playing(): boolean;
  setPlaying(on: boolean): void;
  teleport(x: number, y: number, z: number): void;
  playerPos(): THREE.Vector3;
  health(): number;
  /** A PNG (base64, no prefix) of the view; camera: look from pos toward look. */
  screenshot(w: number, h: number, camera?: { pos: number[]; look: number[] }): Promise<string>;
  templates(): { id: string; name: string; about: string }[];
  loadTemplate(id: string, insert: boolean): Promise<string>;
  save(): Promise<{ bytes: number }>;
  levelName(): string;
  /** Hotbar: hold the script tool with this name (null: put away), and press / release its button. */
  equip(name: string | null): boolean;
  activate(down: boolean): void;
}

type Target = { kind: 'service'; name: string } | { kind: 'node'; node: ScriptNode } | { kind: 'brick'; brick: Brick } | { kind: 'game' };

export class AgentLink {
  private ws: WebSocket | null = null;
  /** The bridge proved it knows the token (HMAC of our nonce): only then are its calls answered. */
  private trusted = false;
  private nonce = '';
  private timer = 0;
  settings = loadAgentSettings();
  status = 'off';
  onStatus: ((s: string) => void) | null = null;

  constructor(private d: AgentDeps) {
    saveAgentSettings(this.settings);
    if (this.settings.enabled) this.connect();
  }

  setEnabled(on: boolean) {
    this.settings.enabled = on;
    saveAgentSettings(this.settings);
    if (on) this.connect();
    else this.disconnect('off');
  }

  setPort(p: number) {
    this.settings.port = Math.max(1024, Math.min(65535, Math.round(p) || 8791));
    saveAgentSettings(this.settings);
    if (this.settings.enabled) {
      this.disconnect('reconnecting');
      this.connect();
    }
  }

  regenerate() {
    this.settings.token = newToken();
    saveAgentSettings(this.settings);
    if (this.settings.enabled) {
      this.disconnect('reconnecting');
      this.connect();
    }
  }

  private setStatus(s: string) {
    this.status = s;
    this.onStatus?.(s);
  }

  private disconnect(status: string) {
    clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    this.setStatus(status);
  }

  private connect() {
    clearTimeout(this.timer);
    if (this.ws || !this.settings.enabled) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(`ws://127.0.0.1:${this.settings.port}/?token=${this.settings.token}`);
    } catch {
      this.setStatus('cannot connect (blocked)');
      return;
    }
    this.ws = ws;
    this.setStatus('looking for the agent bridge...');
    ws.onopen = () => {
      this.trusted = false;
      this.nonce = newToken() + newToken();
      this.setStatus('checking the agent bridge...');
      ws.send(JSON.stringify({ t: 'hello', nonce: this.nonce, info: { game: 'Octabrix', level: this.d.levelName() } }));
    };
    ws.onmessage = (m) => void this.onCall(String(m.data));
    ws.onclose = () => {
      this.ws = null;
      if (!this.settings.enabled) return;
      this.setStatus('waiting for the agent bridge (start your agent with the Octabrix MCP server)');
      this.timer = window.setTimeout(() => this.connect(), 3000);
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private async onCall(text: string) {
    let m: { t: string; id: number; method: string; params: Record<string, unknown> };
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if ((m as { t: string }).t === 'proof') {
      const ok = await this.verify(String((m as unknown as { mac?: string }).mac ?? ''));
      this.trusted = ok;
      this.setStatus(ok ? 'connected' : 'refused: that program does not know the token');
      if (!ok) this.ws?.close();
      return;
    }
    if (m.t !== 'call' || !this.trusted) return;
    let reply: Record<string, unknown>;
    try {
      reply = { t: 'reply', id: m.id, result: await this.call(m.method, m.params ?? {}) };
    } catch (e) {
      reply = { t: 'reply', id: m.id, error: String((e as Error)?.message ?? e) };
    }
    this.ws?.send(JSON.stringify(reply));
  }

  /** Is mac the HMAC-SHA256 of our nonce under the token? */
  private async verify(mac: string): Promise<boolean> {
    try {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey('raw', enc.encode(this.settings.token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(this.nonce)));
      const want = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
      if (want.length !== mac.length) return false;
      let diff = 0;
      for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ mac.charCodeAt(i);
      return diff === 0;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- paths
  private get tree() {
    return this.d.world.tree;
  }

  resolve(path: string): Target {
    const segs = String(path ?? '').split('.').map((s) => s.trim()).filter(Boolean);
    if (segs[0] === 'game' || segs[0] === 'Game') segs.shift();
    if (!segs.length) return { kind: 'game' };
    let first = segs.shift()!;
    if (first === 'workspace') first = 'Workspace';
    if (first === 'StarterPlayer' && segs.length && (segs[0] === 'StarterPlayerScripts' || segs[0] === 'StarterCharacterScripts')) first = segs.shift()!;
    if (!(SERVICES as readonly string[]).includes(first)) throw new Error(`No service "${first}". Services: ${SERVICES.join(', ')}`);
    let cur: Target = { kind: 'service', name: first };
    for (const s of segs) {
      const parent: number | string = cur.kind === 'service' ? cur.name : cur.kind === 'node' ? cur.node.id : cur.kind === 'brick' ? cur.brick.id : 'Workspace';
      const byId = /^(.*)#(\d+)$/.exec(s);
      if (byId) {
        const b = this.d.world.bricks.get(Number(byId[2])) ?? this.d.session.record(Number(byId[2]));
        if (!b) throw new Error(`No brick #${byId[2]}`);
        const node = this.tree.find((n) => n.ref && n.id === b.id);
        cur = node ? { kind: 'node', node } : { kind: 'brick', brick: b };
        continue;
      }
      const node: ScriptNode | undefined = this.tree.find((n) => n.parent === parent && n.name === s);
      if (!node) throw new Error(`"${s}" not found in ${this.pathOf(cur)}`);
      cur = { kind: 'node', node };
    }
    return cur;
  }

  private pathOf(t: Target): string {
    if (t.kind === 'game') return 'game';
    if (t.kind === 'service') return t.name;
    if (t.kind === 'brick') return `Workspace.Part#${t.brick.id}`;
    return this.d.studio.pathOf(t.node.id) + (t.node.ref ? `#${t.node.id}` : '');
  }

  private parentKey(t: Target): number | string {
    if (t.kind === 'service') return t.name;
    if (t.kind === 'node') return t.node.id;
    if (t.kind === 'brick') return this.d.studio.refOf(t.brick).id;
    return 'Workspace';
  }

  private brickOf(t: Target): Brick | null {
    if (t.kind === 'brick') return t.brick;
    if (t.kind === 'node' && t.node.ref) return this.d.session.record(t.node.id) ?? null;
    return null;
  }

  private describeBrick(b: Brick) {
    const c = centreOf(b);
    const [fx, fy, fz] = footprint(b);
    const rgb = this.d.world.palette[b.color]?.rgb ?? [0, 0, 0];
    return {
      id: b.id,
      type: b.type,
      kind: b.kind ?? null,
      position: [c.x, c.y, c.z].map((v) => Math.round(v * 100) / 100),
      size: [fx, fy * PLATE_HEIGHT, fz].map((v) => Math.round(v * 100) / 100),
      min: [b.x, b.y * PLATE_HEIGHT, b.z],
      color: rgb,
      transparency: Math.round((1 - b.opacity) * 100) / 100,
      anchored: b.anchored !== false,
      canCollide: b.solid !== false,
      locked: b.locked,
      ...(b.props ? { props: b.props } : {}),
    };
  }

  // ---------------------------------------------------------------- the tools
  private async call(method: string, p: Record<string, unknown>): Promise<unknown> {
    const w = this.d.world;
    switch (method) {
      case 'game_status':
        return {
          mode: this.d.playing() ? 'play' : 'edit',
          level: this.d.levelName(),
          bricks: w.bricks.size,
          instances: this.tree.filter((n) => !n.ref).length,
          namedBricks: this.tree.filter((n) => n.ref).length,
          scripts: this.tree.filter((n) => n.source !== undefined).map((n) => this.d.studio.pathOf(n.id)),
          scripted: hasScripts(this.tree),
          scriptsRunning: this.d.host.active,
        };
      case 'list_instances': {
        const t = this.resolve(String(p.path ?? ''));
        const depth = Math.max(1, Math.min(10, Number(p.depth) || 3));
        const lines: string[] = [];
        const walk = (key: number | string, d: number, indent: string) => {
          if (d > depth) return;
          for (const n of this.tree.filter((x) => x.parent === key)) {
            const b = n.ref ? this.d.session.record(n.id) : null;
            lines.push(`${indent}${n.name} (${n.ref ? `Part #${n.id}${b ? '' : ' MISSING'}` : n.cls})${n.source !== undefined ? ` [${n.source.split('\n').length} lines]` : ''}`);
            walk(n.id, d + 1, indent + '  ');
          }
        };
        if (t.kind === 'game') {
          for (const s of SERVICES) {
            lines.push(s);
            if (s === 'Workspace') lines.push(`  (${w.bricks.size - this.tree.filter((n) => n.ref).length} unnamed bricks: find_bricks lists them)`);
            walk(s, 1, '  ');
          }
        } else {
          lines.push(this.pathOf(t));
          walk(this.parentKey(t), 1, '  ');
        }
        return lines.join('\n');
      }
      case 'get_instance': {
        const t = this.resolve(String(p.path));
        const b = this.brickOf(t);
        if (t.kind === 'node') {
          const n = t.node;
          return {
            path: this.pathOf(t),
            class: n.ref ? 'Part' : n.cls,
            name: n.name,
            properties: n.props ?? {},
            attributes: n.attrs ?? {},
            tags: n.tags ?? [],
            children: this.tree.filter((x) => x.parent === n.id).map((x) => `${x.name} (${x.ref ? 'Part' : x.cls})`),
            ...(n.source !== undefined ? { sourceLines: n.source.split('\n').length } : {}),
            ...(b ? { brick: this.describeBrick(b) } : {}),
          };
        }
        if (b) return { path: this.pathOf(t), class: 'Part', name: 'Part', brick: this.describeBrick(b) };
        return { path: this.pathOf(t), class: t.kind === 'service' ? t.name : 'DataModel', children: this.tree.filter((x) => x.parent === (t.kind === 'service' ? t.name : '')).map((x) => x.name) };
      }
      case 'read_script': {
        const t = this.resolve(String(p.path));
        if (t.kind !== 'node' || t.node.source === undefined) throw new Error('Not a script: ' + p.path);
        return t.node.source;
      }
      case 'write_script': {
        const path = String(p.path);
        const source = String(p.source ?? '');
        if (source.length > 200_000) throw new Error('Scripts are at most 200 KB.');
        let t: Target | null = null;
        try {
          t = this.resolve(path);
        } catch {
          t = null;
        }
        if (t && t.kind === 'node' && t.node.source !== undefined) {
          t.node.source = source;
          this.d.studio.reloadEditor(t.node.id);
          this.touched();
          return `Updated ${this.pathOf(t)} (${source.split('\n').length} lines). Scripts run when play starts.`;
        }
        if (t) throw new Error(`${path} exists and is not a script.`);
        const cut = path.lastIndexOf('.');
        if (cut < 0) throw new Error('Give the parent too: "ServerScriptService.Main".');
        const parent = this.resolve(path.slice(0, cut));
        const cls = ['Script', 'LocalScript', 'ModuleScript'].includes(String(p.class)) ? String(p.class) : 'Script';
        const n = this.d.studio.insert(cls, this.parentKey(parent), path.slice(cut + 1), undefined, source);
        return `Made ${cls} ${this.d.studio.pathOf(n.id)}.`;
      }
      case 'create_instance': {
        const parent = this.resolve(String(p.parent));
        const cls = String(p.class);
        const props = (p.properties && typeof p.properties === 'object' ? p.properties : {}) as Record<string, WireValue>;
        const n = this.d.studio.insert(cls, this.parentKey(parent), p.name ? String(p.name) : undefined, props);
        return { path: this.d.studio.pathOf(n.id), id: n.id };
      }
      case 'set_properties': {
        const t = this.resolve(String(p.path));
        const props = (p.properties && typeof p.properties === 'object' ? p.properties : {}) as Record<string, unknown>;
        const b = this.brickOf(t);
        const notes: string[] = [];
        if (props.Parent !== undefined) {
          const np = this.resolve(String(props.Parent));
          const node = t.kind === 'node' ? t.node : b ? this.d.studio.refOf(b) : null;
          if (!node || !this.d.studio.reparent(node.id, this.parentKey(np))) throw new Error('Cannot move it there.');
          delete props.Parent;
        }
        if (props.Name !== undefined) {
          const node = t.kind === 'node' ? t.node : b ? this.d.studio.refOf(b) : null;
          if (node) node.name = String(props.Name).slice(0, 100);
          delete props.Name;
        }
        if (b) {
          const ok = this.d.session.update(b.id, (d) => applyBrickProps(d, props, w, notes));
          if (!ok) notes.push('The brick could not change that way (blocked or locked).');
        } else if (t.kind === 'node') {
          t.node.props = { ...(t.node.props ?? {}), ...(props as Record<string, WireValue>) };
        }
        if (t.kind === 'node' || b) {
          const node = t.kind === 'node' ? t.node : this.d.studio.refOf(b!);
          if (p.attributes && typeof p.attributes === 'object') node.attrs = { ...(node.attrs ?? {}), ...(p.attributes as Record<string, WireValue>) };
          if (Array.isArray(p.tags)) node.tags = (p.tags as unknown[]).map(String);
        }
        this.touched();
        return notes.length ? notes.join(' ') : 'Done.';
      }
      case 'delete_instance': {
        const t = this.resolve(String(p.path));
        if (t.kind === 'service' || t.kind === 'game') throw new Error('Services cannot be deleted.');
        const b = this.brickOf(t);
        if (t.kind === 'node') this.d.studio.remove(t.node.id);
        if (b) {
          this.d.session.enforceLocks = false;
          this.d.session.remove([b.id]);
          this.d.session.enforceLocks = true;
        }
        this.touched();
        return 'Deleted.';
      }
      case 'place_bricks': {
        const list = Array.isArray(p.bricks) ? (p.bricks as Record<string, unknown>[]) : [];
        if (list.length > 2000) throw new Error('At most 2000 bricks at once.');
        const datas: { data: BrickData; name?: string; parent?: string }[] = list.map((r) => ({ data: brickFromSpec(r, w), name: r.name ? String(r.name) : undefined, parent: r.parent ? String(r.parent) : undefined }));
        const made: string[] = [];
        const blocked: number[] = [];
        datas.forEach((x, i) => {
          const r = this.d.session.place([x.data]);
          if (!r) {
            blocked.push(i);
            return;
          }
          const brick = r[0];
          if (x.name || x.parent) {
            const node = this.d.studio.refOf(brick, x.name);
            if (x.parent) this.d.studio.reparent(node.id, this.parentKey(this.resolve(x.parent)));
          }
          made.push(this.pathOf(this.tree.some((n) => n.ref && n.id === brick.id) ? { kind: 'node', node: this.tree.find((n) => n.ref && n.id === brick.id)! } : { kind: 'brick', brick }));
        });
        this.touched();
        return { placed: made, blocked: blocked.length ? `${blocked.length} did not fit (overlapping other bricks): indexes ${blocked.join(', ')}` : undefined };
      }
      case 'find_bricks': {
        const limit = Math.max(1, Math.min(500, Number(p.limit) || 100));
        const out: unknown[] = [];
        const min = Array.isArray(p.min) ? (p.min as number[]) : null;
        const max = Array.isArray(p.max) ? (p.max as number[]) : null;
        const near = Array.isArray(p.near) ? new THREE.Vector3(...(p.near as [number, number, number])) : null;
        const r = Number(p.radius) || 20;
        const hits: { b: Brick; d: number }[] = [];
        for (const b of w.bricks.values()) {
          const c = centreOf(b);
          if (min && max && !(c.x >= min[0] && c.x <= max[0] && c.y >= min[1] && c.y <= max[1] && c.z >= min[2] && c.z <= max[2])) continue;
          const dd = near ? c.distanceTo(near) : 0;
          if (near && dd > r) continue;
          hits.push({ b, d: dd });
        }
        hits.sort((a, b) => a.d - b.d);
        for (const h of hits.slice(0, limit)) {
          const node = this.tree.find((n) => n.ref && n.id === h.b.id);
          out.push({ path: node ? this.pathOf({ kind: 'node', node }) : `Workspace.Part#${h.b.id}`, ...this.describeBrick(h.b) });
        }
        return { count: hits.length, bricks: out };
      }
      case 'play': {
        const on = p.on !== false;
        if (on !== this.d.playing()) this.d.setPlaying(on);
        await sleep(on ? 600 : 200);
        return on ? `Playing. Scripts ${this.d.host.active ? 'running' : 'not running (the level has none)'}.` : 'Back in the editor: the level is as it was built.';
      }
      case 'get_output': {
        const lines = this.d.host.outputSince(Number(p.since) || 0, Math.max(1, Math.min(500, Number(p.limit) || 100)));
        return { last: lines.length ? lines[lines.length - 1].n : Number(p.since) || 0, lines: lines.map((l) => `[${l.kind}] ${l.source ? l.source + ': ' : ''}${l.text}`) };
      }
      case 'run_lua': {
        if (!this.d.host.active) throw new Error('Start play first (play with on: true): commands run in the running game\'s server scripts.');
        const since = this.d.host.output.length ? this.d.host.output[this.d.host.output.length - 1].n : 0;
        this.d.host.runLua(String(p.code ?? ''));
        await sleep(400);
        const lines = this.d.host.outputSince(since, 100).filter((l) => l.source === 'Command' || l.kind === 'error');
        return lines.length ? lines.map((l) => `[${l.kind}] ${l.text}`).join('\n') : '(no output)';
      }
      case 'simulate': {
        if (!this.d.playing()) throw new Error('Start play first.');
        if (Array.isArray(p.teleport)) {
          const [x, y, z] = p.teleport as number[];
          this.d.teleport(x, y, z);
        }
        if (p.touch) {
          const b = this.brickOf(this.resolve(String(p.touch)));
          if (!b) throw new Error('Not a brick: ' + p.touch);
          const c = centreOf(b);
          const [, fy] = footprint(b);
          this.d.teleport(c.x, c.y + (fy * PLATE_HEIGHT) / 2, c.z);
        }
        if (p.click) {
          const b = this.brickOf(this.resolve(String(p.click)));
          if (!b) throw new Error('Not a brick: ' + p.click);
          if (!this.d.host.simulateClick(b.id)) throw new Error('Nothing clickable there (no ClickDetector in it, or scripts are not running).');
        }
        if (p.equip !== undefined) if (!this.d.equip(p.equip ? String(p.equip) : null)) throw new Error('No tool named ' + p.equip + ' in the backpack.');
        if (p.activate !== undefined) this.d.activate(p.activate !== false);
        await sleep(Math.max(100, Math.min(30000, (Number(p.wait) || 0.3) * 1000)));
        if (p.activate === true) this.d.activate(false);
        const pos = this.d.playerPos();
        return { position: [pos.x, pos.y, pos.z].map((v) => Math.round(v * 100) / 100), health: Math.round(this.d.health()) };
      }
      case 'screenshot': {
        const png = await this.d.screenshot(Math.min(1600, Number(p.width) || 800), Math.min(1200, Number(p.height) || 500), p.camera as { pos: number[]; look: number[] } | undefined);
        return { png };
      }
      case 'list_templates':
        return this.d.templates();
      case 'load_template':
        return await this.d.loadTemplate(String(p.name), p.insert === true);
      case 'save_level': {
        const r = await this.d.save();
        return { ...r, scripted: hasScripts(this.tree) };
      }
      default:
        throw new Error('Unknown method ' + method);
    }
  }

  private touched() {
    this.d.session.touch();
    this.d.studio.refresh();
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

const TYPES: BrickType[] = ['brick', 'plate', 'slope', 'wheel', 'ball'];

function rgbOf(v: unknown, w: World): number | null {
  if (Array.isArray(v) && v.length >= 3) {
    const a = v.map(Number);
    const scale = a.some((x) => x > 1) ? 1 : 255;
    return paletteIndex(w.palette, [Math.round(a[0] * scale), Math.round(a[1] * scale), Math.round(a[2] * scale)]);
  }
  if (typeof v === 'string') {
    const i = w.palette.findIndex((p) => p.name.toLowerCase() === v.toLowerCase());
    if (i >= 0) return i;
    const m = /^#?([\da-f]{6})$/i.exec(v);
    if (m) {
      const n = parseInt(m[1], 16);
      return paletteIndex(w.palette, [(n >> 16) & 255, (n >> 8) & 255, n & 255]);
    }
  }
  return null;
}

/** A brick from the agent's description (min corner in studs; sizes in studs). */
function brickFromSpec(r: Record<string, unknown>, w: World): BrickData {
  const type = TYPES.includes(r.type as BrickType) ? (r.type as BrickType) : 'brick';
  const d: BrickData = {
    type,
    x: Number(r.x) || 0,
    y: (Number(r.y) || 0) / PLATE_HEIGHT,
    z: Number(r.z) || 0,
    sx: Number(r.sx) || 2,
    sy: (Number(r.sy) || (type === 'plate' ? 0.4 : 1.2)) / PLATE_HEIGHT,
    sz: Number(r.sz) || 4,
    rot: (Number(r.rot) || 0) & 3,
    color: rgbOf(r.color, w) ?? 0,
    opacity: 1 - Math.max(0, Math.min(1, Number(r.transparency) || 0)),
    surfaces: defaultSurfaces(),
    locked: r.locked === true,
    ...(r.anchored === false ? { anchored: false } : {}),
    ...(r.canCollide === false ? { solid: false } : {}),
  };
  if (typeof r.kind === 'string' && isSpecialKind(r.kind)) {
    d.kind = r.kind as SpecialKind;
    d.props = { ...defaultProps(d.kind), ...((r.props as Record<string, number | string | boolean>) ?? {}) };
  }
  return cloneBrickData(d);
}

/** Agent property changes on a brick record. */
function applyBrickProps(d: BrickData, props: Record<string, unknown>, w: World, notes: string[]) {
  for (const [k, v] of Object.entries(props)) {
    switch (k) {
      case 'Position': {
        if (!Array.isArray(v)) break;
        const [fx, fy, fz] = footprint(d);
        d.x = Number(v[0]) - fx / 2;
        d.y = (Number(v[1]) - (fy * PLATE_HEIGHT) / 2) / PLATE_HEIGHT;
        d.z = Number(v[2]) - fz / 2;
        break;
      }
      case 'Size':
        if (!Array.isArray(v)) break;
        d.sx = Number(v[0]) || d.sx;
        d.sy = (Number(v[1]) || d.sy * PLATE_HEIGHT) / PLATE_HEIGHT;
        d.sz = Number(v[2]) || d.sz;
        break;
      case 'Color': {
        const c = rgbOf(v, w);
        if (c !== null) d.color = c;
        break;
      }
      case 'Transparency':
        d.opacity = 1 - Math.max(0, Math.min(1, Number(v) || 0));
        break;
      case 'Anchored':
        if (v === false) d.anchored = false;
        else delete d.anchored;
        break;
      case 'CanCollide':
        if (v === false) d.solid = false;
        else delete d.solid;
        break;
      case 'Locked':
        d.locked = v === true;
        break;
      default:
        notes.push(`(${k} is not a brick property: Name, Position, Size, Color, Transparency, Anchored, CanCollide, Locked)`);
    }
  }
  Object.assign(d, cloneBrickData(d));
}
