/**
 * The game protocol's wire format (docs/research/netcode.md section 2): message types, a growable
 * little-endian writer and a reader, position / angle / quaternion quantization, and splitting of
 * messages bigger than one relay frame (FRAG) with their reassembly.
 */
import { MAX_FRAME_BYTES } from '../net/protocol';

export const MSG = {
  FRAG: 0x01,
  JSON: 0x02,
  WORLD: 0x03,
  SNAP: 0x10,
  STATE: 0x11,
  FIRE: 0x12,
} as const;

/** One relay frame's payload limit, less a little room for the FRAG header. */
const FRAME = MAX_FRAME_BYTES - 64;
/** Positions travel in 1/64 stud as signed 24-bit numbers (+-131072 studs). */
export const POS_SCALE = 64;
const I24_MAX = 0x7fffff;

export class Writer {
  private buf = new Uint8Array(256);
  private dv = new DataView(this.buf.buffer);
  len = 0;

  private need(n: number) {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
    this.dv = new DataView(nb.buffer);
  }
  u8(v: number) {
    this.need(1);
    this.dv.setUint8(this.len++, v & 255);
    return this;
  }
  i8(v: number) {
    this.need(1);
    this.dv.setInt8(this.len++, Math.max(-128, Math.min(127, Math.round(v))));
    return this;
  }
  u16(v: number) {
    this.need(2);
    this.dv.setUint16(this.len, v & 0xffff, true);
    this.len += 2;
    return this;
  }
  i16(v: number) {
    this.need(2);
    this.dv.setInt16(this.len, Math.max(-32768, Math.min(32767, Math.round(v))), true);
    this.len += 2;
    return this;
  }
  u32(v: number) {
    this.need(4);
    this.dv.setUint32(this.len, v >>> 0, true);
    this.len += 4;
    return this;
  }
  i32(v: number) {
    this.need(4);
    this.dv.setInt32(this.len, v | 0, true);
    this.len += 4;
    return this;
  }
  f32(v: number) {
    this.need(4);
    this.dv.setFloat32(this.len, v, true);
    this.len += 4;
    return this;
  }
  i24(v: number) {
    const n = Math.max(-I24_MAX, Math.min(I24_MAX, Math.round(v)));
    this.need(3);
    this.dv.setUint8(this.len, n & 255);
    this.dv.setUint8(this.len + 1, (n >> 8) & 255);
    this.dv.setInt8(this.len + 2, n >> 16);
    this.len += 3;
    return this;
  }
  /** A position component in studs (1/64 stud steps). */
  pos(v: number) {
    return this.i24(v * POS_SCALE);
  }
  /** An angle in radians as a u16 turn fraction. */
  angle(a: number) {
    const t = a / (2 * Math.PI);
    return this.u16(Math.round((t - Math.floor(t)) * 65536) & 0xffff);
  }
  bytes(b: Uint8Array) {
    this.need(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
    return this;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

export class Reader {
  private dv: DataView;
  o = 0;
  constructor(private b: Uint8Array) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get left() {
    return this.b.length - this.o;
  }
  u8() {
    return this.dv.getUint8(this.o++);
  }
  i8() {
    return this.dv.getInt8(this.o++);
  }
  u16() {
    const v = this.dv.getUint16(this.o, true);
    this.o += 2;
    return v;
  }
  i16() {
    const v = this.dv.getInt16(this.o, true);
    this.o += 2;
    return v;
  }
  u32() {
    const v = this.dv.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  i32() {
    const v = this.dv.getInt32(this.o, true);
    this.o += 4;
    return v;
  }
  f32() {
    const v = this.dv.getFloat32(this.o, true);
    this.o += 4;
    return v;
  }
  i24() {
    const lo = this.dv.getUint8(this.o) | (this.dv.getUint8(this.o + 1) << 8);
    const hi = this.dv.getInt8(this.o + 2);
    this.o += 3;
    return lo + hi * 65536;
  }
  pos() {
    return this.i24() / POS_SCALE;
  }
  angle() {
    return (this.u16() / 65536) * 2 * Math.PI;
  }
  bytes(n: number) {
    const v = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return v;
  }
  rest() {
    return this.b.subarray(this.o);
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function jsonMessage(m: Record<string, unknown>): Uint8Array {
  const body = enc.encode(JSON.stringify(m));
  const out = new Uint8Array(body.length + 1);
  out[0] = MSG.JSON;
  out.set(body, 1);
  return out;
}

export function readJson(b: Uint8Array): Record<string, unknown> | null {
  try {
    const v = JSON.parse(dec.decode(b.subarray(1)));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

let fragId = 1;
/** One message as relay-sized frames: itself if it fits, else FRAG pieces. */
export function frames(msg: Uint8Array): Uint8Array[] {
  if (msg.length <= FRAME) return [msg];
  const count = Math.ceil(msg.length / FRAME);
  const id = fragId++ & 0xffff;
  const out: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const part = msg.subarray(i * FRAME, (i + 1) * FRAME);
    const f = new Uint8Array(7 + part.length);
    const dv = new DataView(f.buffer);
    f[0] = MSG.FRAG;
    dv.setUint16(1, id, true);
    dv.setUint16(3, i, true);
    dv.setUint16(5, count, true);
    f.set(part, 7);
    out.push(f);
  }
  return out;
}

/** Pieces in one message at most (each up to one relay frame), and messages half-built at once. */
const MAX_PIECES = 640;
const MAX_OPEN = 4;

/** Puts FRAG pieces from one sender back together (pieces arrive in order over the WebSocket). */
export class Reassembler {
  private parts = new Map<number, { count: number; got: Uint8Array[]; n: number }>();
  /** A FRAG frame in; the whole message out once its last piece arrived. */
  add(f: Uint8Array): Uint8Array | null {
    if (f.length < 7) return null;
    const dv = new DataView(f.buffer, f.byteOffset, f.byteLength);
    const id = dv.getUint16(1, true);
    const idx = dv.getUint16(3, true);
    const count = dv.getUint16(5, true);
    // (the biggest real message, a whole world, is a few MB: MAX_PIECES caps one message near 10 MB,
    // and only MAX_OPEN messages may be half-built at once, so a hostile peer can't fill memory)
    if (count < 1 || idx >= count || count > MAX_PIECES) return null;
    let p = this.parts.get(id);
    if (!p || p.count !== count) {
      if (!p && this.parts.size >= MAX_OPEN) this.parts.delete(this.parts.keys().next().value!);
      this.parts.set(id, (p = { count, got: new Array(count), n: 0 }));
    }
    if (!p.got[idx]) p.n++;
    p.got[idx] = f.slice(7);
    if (p.n < count) return null;
    this.parts.delete(id);
    let len = 0;
    for (const g of p.got) len += g.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const g of p.got) {
      out.set(g, o);
      o += g.length;
    }
    return out;
  }
}

/** Unit vector as three i16 (x32767). */
export function writeDir(w: Writer, x: number, y: number, z: number) {
  const l = Math.hypot(x, y, z) || 1;
  w.i16((x / l) * 32767).i16((y / l) * 32767).i16((z / l) * 32767);
}
export function readDir(r: Reader): [number, number, number] {
  return [r.i16() / 32767, r.i16() / 32767, r.i16() / 32767];
}
