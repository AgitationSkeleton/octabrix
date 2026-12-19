/**
 * Level files.
 *
 * Binary (.octb):
 *   "OCTB"  u16 version (2)  u8 compression (0 none, 1 deflate-raw)  payload
 *   payload: u8 paletteCount, then per entry: u8 r, g, b, u8 nameLen, utf-8 name
 *            u32 brickCount, then per brick (version 2, 26 bytes; docs/research/fine-grid.md):
 *              u8 type, i32 x, i32 y, i32 z (fifths of a stud on every axis: y = plates x 2),
 *              u16 sx, u16 sy, u16 sz (fifths), u8 orientation (rot | tilt << 2), u8 color,
 *              u8 opacity, 3 bytes surfaces (6 x 4 bits, face order PX NX PY NY PZ NZ),
 *              u8 flags (bit 0 locked, bit 1 loose = not anchored, bit 2 not solid)
 *            Version 1 (still read, 17 bytes): u8 type, i16 x, i16 y, i16 z (studs, plates,
 *              studs), u8 sx, u8 sy, u8 sz (studs, plates, studs), u8 rot, then as above.
 *   Everything little-endian. Readers must ignore unknown trailing data (room for extensions)
 *   and unknown flag bits.
 *   Optional extension block after the bricks: "EXT1", u16 count, then per entry a 4-byte tag,
 *   u32 length and the bytes. Readers skip tags they do not know. Tags:
 *     "RULE" = UTF-8 JSON { allowed: string[] | null }
 *     "NPCS" = UTF-8 JSON { noTarget: boolean }: level-wide NPC settings (written only when set)
 *     "SPEC" = UTF-8 JSON array of special bricks, [brickIndex, kind, props] per special brick,
 *              brickIndex counting the brick records above from 0 (world/specials.ts). Older
 *              readers skip it and load those bricks as plain bricks.
 *     "GSET" = UTF-8 JSON of the level's game settings (net/settings.ts GameSettings: sky, time of
 *              day, items, gravity, game type, damage, teams, nameplates...). Read through
 *              validateSettings, so missing or unknown fields take defaults; files without it load
 *              with the default settings (and RULE's item list, which GSET repeats and overrides).
 *     "MOTR" = UTF-8 JSON array of [brickIndex, [6 speeds]]: motor speed per face in rad/s (face
 *              order as the surfaces), for bricks whose motor faces were given a speed. Bricks
 *              without an entry (and files without the tag) use the default speed.
 *     "INST" = UTF-8 JSON of the level's instance tree: scripts, folders, models, values...
 *              (world/scriptTree.ts). Older readers skip it: the level loads as bricks only.
 * JSON mirror: { format: "octabrix-level", version: 2, palette, rules, settings, npc?, bricks } for debugging and
 * tools; special bricks carry `kind` and `props`, walk-through bricks `solid: false`, motor speeds `motor`.
 * Version 2 bricks give x, y, z, sx, sy, sz in fifths of a stud (as the binary) and `tilt` when tipped;
 * version 1 JSON (studs and plates) still loads.
 */
import { BRICK_TYPES, Brick, BrickData, Surfaces, cleanMotor, cloneBrickData, isBox } from './brick';
import { cloneProps, isSpecialKind } from './specials';
import { PaletteEntry } from './palette';
import { World } from './world';
import { validateSettings } from '../net/settings';
import { decodeTree, encodeTree } from './scriptTree';

const MAGIC = [0x4f, 0x43, 0x54, 0x42]; // OCTB
const VERSION = 2;
const BRICK_BYTES_V1 = 17;
const BRICK_BYTES = 26;

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const s = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}

function encodeExtensions(world: World, bricks: Brick[]): Uint8Array {
  const enc = new TextEncoder();
  const entries: [string, Uint8Array][] = [['RULE', enc.encode(JSON.stringify({ allowed: world.rules.allowed }))]];
  const spec: [number, string, unknown][] = [];
  bricks.forEach((b, i) => {
    if (b.kind) spec.push([i, b.kind, cloneProps(b.props)]);
  });
  if (spec.length) entries.push(['SPEC', enc.encode(JSON.stringify(spec))]);
  const motr: [number, number[]][] = [];
  bricks.forEach((b, i) => {
    if (b.motor) motr.push([i, [...b.motor]]);
  });
  if (motr.length) entries.push(['MOTR', enc.encode(JSON.stringify(motr))]);
  entries.push(['GSET', enc.encode(JSON.stringify(world.settings))]);
  if (world.npcSettings.noTarget) entries.push(['NPCS', enc.encode(JSON.stringify(world.npcSettings))]);
  const tree = encodeTree(world.tree, new Map(bricks.map((b, i) => [b.id, i])));
  if (tree) entries.push(['INST', enc.encode(tree)]);
  const size = 6 + entries.reduce((a, [, body]) => a + 8 + body.length, 0);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  out.set([0x45, 0x58, 0x54, 0x31], 0); // EXT1
  dv.setUint16(4, entries.length, true);
  let o = 6;
  for (const [tag, body] of entries) {
    for (let k = 0; k < 4; k++) out[o + k] = tag.charCodeAt(k);
    dv.setUint32(o + 4, body.length, true);
    out.set(body, o + 8);
    o += 8 + body.length;
  }
  return out;
}

/** Returns the INST block's text (resolved after the bricks have their ids), or null. */
function decodeExtensions(buf: Uint8Array, o: number, w: World, bricks: BrickData[]): string | null {
  let inst: string | null = null;
  if (buf.length - o < 6 || String.fromCharCode(...buf.subarray(o, o + 4)) !== 'EXT1') return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = dv.getUint16(o + 4, true);
  let p = o + 6;
  for (let i = 0; i < count && p + 8 <= buf.length; i++) {
    const tag = String.fromCharCode(...buf.subarray(p, p + 4));
    const len = dv.getUint32(p + 4, true);
    const body = buf.subarray(p + 8, p + 8 + len);
    p += 8 + len;
    if (tag === 'INST') {
      inst = new TextDecoder().decode(body);
    } else if (tag === 'RULE') {
      try {
        const j = JSON.parse(new TextDecoder().decode(body));
        w.rules = { allowed: Array.isArray(j.allowed) ? j.allowed.map(String) : null };
      } catch {
        /* ignore a bad block */
      }
    } else if (tag === 'GSET') {
      try {
        w.settings = validateSettings(JSON.parse(new TextDecoder().decode(body)));
      } catch {
        /* ignore a bad block: defaults */
      }
    } else if (tag === 'NPCS') {
      try {
        const j = JSON.parse(new TextDecoder().decode(body));
        w.npcSettings = { noTarget: j?.noTarget === true };
      } catch {
        /* ignore a bad block */
      }
    } else if (tag === 'SPEC') {
      try {
        const j = JSON.parse(new TextDecoder().decode(body));
        if (!Array.isArray(j)) continue;
        for (const e of j) {
          if (!Array.isArray(e)) continue;
          const d = bricks[e[0]];
          if (!d || !isSpecialKind(e[1])) continue;
          d.kind = e[1];
          d.props = cloneProps(e[2] && typeof e[2] === 'object' ? e[2] : {});
        }
      } catch {
        /* ignore a bad block */
      }
    } else if (tag === 'MOTR') {
      try {
        const j = JSON.parse(new TextDecoder().decode(body));
        if (!Array.isArray(j)) continue;
        for (const e of j) {
          if (!Array.isArray(e)) continue;
          const d = bricks[e[0]];
          const m = cleanMotor(e[1]);
          if (d && m) d.motor = m;
        }
      } catch {
        /* ignore a bad block: default speeds */
      }
    }
  }
  return inst;
}

/** `version` 1 writes the old 17-byte records (studs and plates; tests of the v1 -> v2 conversion only). */
function encodePayload(world: World, version = VERSION): Uint8Array {
  const enc = new TextEncoder();
  const names = world.palette.map((p) => enc.encode(p.name).slice(0, 255));
  const bricks = [...world.bricks.values()];
  const ext = encodeExtensions(world, bricks);
  const per = version >= 2 ? BRICK_BYTES : BRICK_BYTES_V1;
  const size = 1 + names.reduce((a, n) => a + 4 + n.length, 0) + 4 + bricks.length * per + ext.length;
  const buf = new Uint8Array(size);
  const dv = new DataView(buf.buffer);
  let o = 0;
  buf[o++] = world.palette.length;
  world.palette.forEach((p, i) => {
    buf[o++] = p.rgb[0];
    buf[o++] = p.rgb[1];
    buf[o++] = p.rgb[2];
    buf[o++] = names[i].length;
    buf.set(names[i], o);
    o += names[i].length;
  });
  dv.setUint32(o, bricks.length, true);
  o += 4;
  for (const b of bricks) {
    buf[o++] = BRICK_TYPES.indexOf(b.type);
    if (version < 2) {
      dv.setInt16(o, b.x, true);
      dv.setInt16(o + 2, b.y, true);
      dv.setInt16(o + 4, b.z, true);
      buf[o + 6] = b.sx;
      buf[o + 7] = b.sy;
      buf[o + 8] = b.sz;
      buf[o + 9] = b.rot & 3;
      o += 10;
    } else {
      dv.setInt32(o, Math.round(b.x * 5), true);
      dv.setInt32(o + 4, Math.round(b.y * 2), true);
      dv.setInt32(o + 8, Math.round(b.z * 5), true);
      dv.setUint16(o + 12, Math.round(b.sx * 5), true);
      dv.setUint16(o + 14, Math.round(b.sy * 2), true);
      dv.setUint16(o + 16, Math.round(b.sz * 5), true);
      o += 18;
      buf[o++] = (b.rot & 3) | (((b.tilt ?? 0) & 7) << 2);
    }
    buf[o++] = b.color;
    buf[o++] = Math.round(b.opacity * 255);
    const s = b.surfaces;
    buf[o++] = (s[0] & 15) | ((s[1] & 15) << 4);
    buf[o++] = (s[2] & 15) | ((s[3] & 15) << 4);
    buf[o++] = (s[4] & 15) | ((s[5] & 15) << 4);
    buf[o++] = (b.locked ? 1 : 0) | (b.anchored === false ? 2 : 0) | (b.solid === false ? 4 : 0);
  }
  buf.set(ext, o);
  return buf;
}

/** Version 1 grid record fields (studs, plates, studs) at offset o (after the type byte). */
function readV1(dv: DataView, buf: Uint8Array, o: number) {
  return { x: dv.getInt16(o, true), y: dv.getInt16(o + 2, true), z: dv.getInt16(o + 4, true), sx: buf[o + 6], sy: buf[o + 7], sz: buf[o + 8], rot: buf[o + 9] & 3, tilt: 0, next: o + 10 };
}

/** Version 2 grid record fields (fifths of a stud) at offset o (after the type byte). */
function readV2(dv: DataView, buf: Uint8Array, o: number) {
  const or = buf[o + 18];
  return {
    x: dv.getInt32(o, true) / 5,
    y: dv.getInt32(o + 4, true) / 2,
    z: dv.getInt32(o + 8, true) / 5,
    sx: dv.getUint16(o + 12, true) / 5,
    sy: dv.getUint16(o + 14, true) / 2,
    sz: dv.getUint16(o + 16, true) / 5,
    rot: or & 3,
    tilt: Math.min(5, (or >> 2) & 7),
    next: o + 19,
  };
}

function decodePayload(buf: Uint8Array, version = VERSION): World {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = new TextDecoder();
  const w = new World();
  let o = 0;
  const pc = buf[o++];
  const palette: PaletteEntry[] = [];
  for (let i = 0; i < pc; i++) {
    const rgb: [number, number, number] = [buf[o], buf[o + 1], buf[o + 2]];
    const len = buf[o + 3];
    o += 4;
    palette.push({ name: dec.decode(buf.subarray(o, o + len)), rgb });
    o += len;
  }
  if (palette.length) w.palette = palette;
  const n = dv.getUint32(o, true);
  o += 4;
  const bytes = version >= 2 ? BRICK_BYTES : BRICK_BYTES_V1;
  if (o + n * bytes > buf.length) throw new Error('Level file is truncated');
  const datas: BrickData[] = [];
  for (let i = 0; i < n; i++) {
    const type = BRICK_TYPES[buf[o]] ?? 'brick';
    const g = version >= 2 ? readV2(dv, buf, o + 1) : readV1(dv, buf, o + 1);
    const p = g.next;
    const d: BrickData = {
      type,
      x: g.x,
      y: g.y,
      z: g.z,
      sx: g.sx,
      sy: g.sy,
      sz: g.sz,
      rot: g.rot,
      ...(g.tilt && !isBox(type) ? { tilt: g.tilt } : {}),
      color: buf[p],
      opacity: buf[p + 1] / 255,
      surfaces: [buf[p + 2] & 15, buf[p + 2] >> 4, buf[p + 3] & 15, buf[p + 3] >> 4, buf[p + 4] & 15, buf[p + 4] >> 4] as Surfaces,
      locked: (buf[p + 5] & 1) === 1,
      ...((buf[p + 5] & 2) === 2 ? { anchored: false } : {}),
      ...((buf[p + 5] & 4) === 4 ? { solid: false } : {}),
    };
    o += bytes;
    datas.push(d);
  }
  const inst = decodeExtensions(buf, o, w, datas);
  const ids = datas.map((d) => w.add(d).id);
  if (inst) w.tree = decodeTree(inst, ids);
  return w;
}

/** Save as .octb (version 2). `version` 1 is for tests of the old format only (whole-grid levels). */
export async function saveBinary(world: World, version = VERSION): Promise<Uint8Array> {
  const payload = await pipe(encodePayload(world, version), new CompressionStream('deflate-raw'));
  const out = new Uint8Array(7 + payload.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint16(4, version, true);
  out[6] = 1;
  out.set(payload, 7);
  return out;
}

export async function loadBinary(data: Uint8Array): Promise<World> {
  if (data.length < 7 || MAGIC.some((m, i) => data[i] !== m)) throw new Error('Not an Octabrix level file');
  const version = new DataView(data.buffer, data.byteOffset).getUint16(4, true);
  if (version > VERSION) throw new Error(`Level file version ${version} is newer than this game`);
  const body = data.subarray(7);
  const payload = data[6] === 1 ? await pipe(body, new DecompressionStream('deflate-raw')) : body;
  return decodePayload(payload, version);
}

export function toJSON(world: World): string {
  return JSON.stringify(
    {
      format: 'octabrix-level',
      version: VERSION,
      palette: world.palette,
      rules: world.rules,
      settings: world.settings,
      ...(world.npcSettings.noTarget ? { npc: world.npcSettings } : {}),
      ...(() => {
        const t = encodeTree(world.tree, new Map([...world.bricks.keys()].map((id, i) => [id, i])));
        return t ? { tree: JSON.parse(t) } : {};
      })(),
      // positions and sizes in fifths of a stud (y: plates x 2), as the binary
      bricks: [...world.bricks.values()].map(({ id: _id, ...d }) => ({
        ...d,
        x: Math.round(d.x * 5),
        y: Math.round(d.y * 2),
        z: Math.round(d.z * 5),
        sx: Math.round(d.sx * 5),
        sy: Math.round(d.sy * 2),
        sz: Math.round(d.sz * 5),
      })),
    },
    null,
    1,
  );
}

export function fromJSON(text: string): World {
  const j = JSON.parse(text);
  if (j.format !== 'octabrix-level') throw new Error('Not an Octabrix level JSON');
  const w = new World();
  if (Array.isArray(j.palette) && j.palette.length) w.palette = j.palette;
  if (j.rules && (j.rules.allowed === null || Array.isArray(j.rules.allowed))) w.rules = { allowed: j.rules.allowed };
  if (j.settings && typeof j.settings === 'object') w.settings = validateSettings(j.settings);
  if (j.npc && typeof j.npc === 'object') w.npcSettings = { noTarget: j.npc.noTarget === true };
  const fifths = typeof j.version === 'number' && j.version >= 2;
  const ids: number[] = [];
  for (const raw of j.bricks as BrickData[]) {
    // version 2 gives fifths of a stud; version 1 studs and plates (the same as in memory)
    const d: BrickData = fifths ? { ...raw, x: raw.x / 5, y: raw.y / 2, z: raw.z / 5, sx: raw.sx / 5, sy: raw.sy / 2, sz: raw.sz / 5 } : raw;
    const c = cloneBrickData(d);
    if (isBox(c.type)) delete c.tilt;
    else if (c.tilt !== undefined && !(Number.isInteger(c.tilt) && c.tilt > 0 && c.tilt <= 5)) delete c.tilt;
    const m = cleanMotor(d.motor);
    if (m) c.motor = m;
    else delete c.motor;
    if (c.kind && !isSpecialKind(c.kind)) {
      delete c.kind;
      delete c.props;
    }
    ids.push(w.add(c).id);
  }
  if (j.tree && typeof j.tree === 'object') w.tree = decodeTree(JSON.stringify(j.tree), ids);
  return w;
}

export function toBase64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
