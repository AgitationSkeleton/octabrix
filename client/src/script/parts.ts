/**
 * Bricks as the scripts see them (Parts) and back: the record a VM gets for a brick, and the brick
 * a script's Part becomes. Parts are centred and turned freely; bricks sit on the fine grid in one
 * of 24 turns, so a Part's place is snapped (the host then moves it exactly as a held body if the
 * snap changed it).
 */
import * as THREE from 'three';
import { BrickData, BrickType, PLATE_HEIGHT, ORIENTS, Surface, Surfaces, cloneBrickData, constrainSize, defaultSurfaces, footprint, isBox, orientMat, orientOf } from '../world/brick';
import type { PaletteEntry } from '../world/palette';
import { prop } from '../world/specials';

/** Surface names as the runtime's Enum.SurfaceType. */
const SURFACE_NAMES: Record<number, string> = { [Surface.Smooth]: 'Smooth', [Surface.Studs]: 'Studs', [Surface.Inlet]: 'Inlet', [Surface.Weld]: 'Weld', [Surface.Hinge]: 'Hinge', [Surface.Motor]: 'Motor', [Surface.Grit]: 'Smooth', [Surface.Universal]: 'Universal' };
const SURFACE_OF: Record<string, Surface> = { Smooth: Surface.Smooth, Studs: Surface.Studs, Inlet: Surface.Inlet, Weld: Surface.Weld, Hinge: Surface.Hinge, Motor: Surface.Motor, Universal: Surface.Universal };
/** The runtime's surface properties, in face order (PX NX PY NY PZ NZ). */
export const SURFACE_PROPS = ['RightSurface', 'LeftSurface', 'TopSurface', 'BottomSurface', 'BackSurface', 'FrontSurface'];

const _m4 = new THREE.Matrix4();

export function orientQuat(b: { rot: number; tilt?: number }, out = new THREE.Quaternion()): THREE.Quaternion {
  const m = orientMat(b);
  _m4.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(_m4);
}

/** A brick's centre in world units. */
export function centreOf(b: BrickData): THREE.Vector3 {
  const [fx, fy, fz] = footprint(b);
  return new THREE.Vector3(b.x + fx / 2, (b.y + fy / 2) * PLATE_HEIGHT, b.z + fz / 2);
}

/**
 * The record a VM gets: [id, type, kind, x, y, z, qx, qy, qz, qw, sx, sy, sz, r, g, b,
 * transparency, anchored, canCollide, locked, surfaces, seat mode]. `pose`: a body brick's place now.
 */
export function partRecord(id: number, b: BrickData, palette: PaletteEntry[], pose?: { p: THREE.Vector3; q: THREE.Quaternion } | null): unknown[] {
  const c = pose ? pose.p : centreOf(b);
  const q = pose ? pose.q : orientQuat(b);
  const rgb = palette[b.color]?.rgb ?? [163, 162, 165];
  return [
    id,
    b.type,
    b.kind ?? null,
    c.x,
    c.y,
    c.z,
    q.x,
    q.y,
    q.z,
    q.w,
    b.sx,
    b.sy * PLATE_HEIGHT,
    b.sz,
    rgb[0] / 255,
    rgb[1] / 255,
    rgb[2] / 255,
    1 - b.opacity,
    b.anchored !== false,
    b.solid !== false,
    b.locked,
    b.surfaces.map((s) => SURFACE_NAMES[s] ?? 'Smooth'),
    b.kind === 'seat' ? String(prop<string>(b as never, 'mode') ?? 'none') : null,
  ];
}

/** The palette entry nearest a colour, adding one (up to 255) when none is close. */
export function paletteIndex(palette: PaletteEntry[], rgb: [number, number, number]): number {
  let best = 0;
  let bd = Infinity;
  palette.forEach((p, i) => {
    const d = (p.rgb[0] - rgb[0]) ** 2 + (p.rgb[1] - rgb[1]) ** 2 + (p.rgb[2] - rgb[2]) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  if (bd > 64 && palette.length < 255) {
    palette.push({ name: 'Script colour', rgb: [rgb[0], rgb[1], rgb[2]] });
    return palette.length - 1;
  }
  return best;
}

/** A size from a script (or a host): a finite positive number, else 1. */
const sizeN = (v: unknown) => {
  const n = Math.abs(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : 1;
};
const toRgb = (c: unknown): [number, number, number] | null =>
  Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every((x) => Number.isFinite(Number(x))) ? [Math.round(Math.max(0, Math.min(1, Number(c[0]))) * 255), Math.round(Math.max(0, Math.min(1, Number(c[1]))) * 255), Math.round(Math.max(0, Math.min(1, Number(c[2]))) * 255)] : null;

/** The nearest of the 24 grid turns to a rotation, and how far off it is (0 = exactly one of them). */
export function nearestTurn(q: THREE.Quaternion): { rot: number; tilt: number; off: number } {
  _m4.makeRotationFromQuaternion(q);
  const e = _m4.elements; // column-major
  const m = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
  let best = 0;
  let bs = -Infinity;
  ORIENTS.forEach((o, i) => {
    let s = 0;
    for (let k = 0; k < 9; k++) s += o[k] * m[k];
    if (s > bs) {
      bs = s;
      best = i;
    }
  });
  const { rot, tilt } = orientOf(ORIENTS[best]);
  return { rot, tilt, off: 3 - bs };
}

const TYPE_OF: Record<string, BrickType> = { Block: 'brick', Plate: 'plate', Wedge: 'slope', Cylinder: 'wheel', Ball: 'ball' };

/**
 * A script's Part as a brick (class and wire properties from the VM's 'new'), and whether the
 * brick's place differs from the Part's (the host moves it there exactly: a held body).
 */
export function brickFromPart(cls: string, a: Record<string, unknown>, palette: PaletteEntry[]): { data: BrickData; exact: boolean } {
  const type: BrickType = cls === 'WedgePart' ? 'slope' : (TYPE_OF[String(a.Shape ?? 'Block')] ?? 'brick');
  const size = Array.isArray(a.Size) ? [sizeN((a.Size as unknown[])[0]), sizeN((a.Size as unknown[])[1]), sizeN((a.Size as unknown[])[2])] : [4, 1.2, 2];
  const cf = Array.isArray(a.CFrame) ? (a.CFrame as number[]) : [0, 0, 0, 0, 0, 0, 1];
  const q = new THREE.Quaternion(cf[3], cf[4], cf[5], cf[6]).normalize();
  const turn = nearestTurn(q);
  let [sx, sy, sz] = constrainSize(type, Math.abs(size[0]), Math.abs(size[1]) / PLATE_HEIGHT, Math.abs(size[2]), true);
  if (type === 'wheel' || type === 'ball' || type === 'slope') [sx, sy, sz] = constrainSize(type, Math.abs(size[0]), Math.abs(size[1]) / PLATE_HEIGHT, Math.abs(size[2]));
  let rot = turn.rot;
  let tilt = turn.tilt;
  if (isBox(type)) {
    // boxes never turn: their sizes do (the world extent of the turned box)
    const m = ORIENTS[rot + 4 * tilt];
    const ex = Math.abs(m[0]) * sx + Math.abs(m[1]) * sy * PLATE_HEIGHT + Math.abs(m[2]) * sz;
    const ey = Math.abs(m[3]) * sx + Math.abs(m[4]) * sy * PLATE_HEIGHT + Math.abs(m[5]) * sz;
    const ez = Math.abs(m[6]) * sx + Math.abs(m[7]) * sy * PLATE_HEIGHT + Math.abs(m[8]) * sz;
    [sx, sy, sz] = constrainSize(type, ex, ey / PLATE_HEIGHT, ez, true);
    rot = 0;
    tilt = 0;
  }
  const rgb = toRgb(a.Color) ?? [163, 162, 165];
  const surfaces = defaultSurfaces();
  SURFACE_PROPS.forEach((n, i) => {
    const s = SURFACE_OF[String(a[n] ?? '')];
    if (s !== undefined) surfaces[i] = s;
  });
  const data: BrickData = {
    type,
    x: 0,
    y: 0,
    z: 0,
    sx,
    sy,
    sz,
    rot,
    ...(tilt ? { tilt } : {}),
    color: paletteIndex(palette, rgb),
    opacity: 1 - Math.max(0, Math.min(1, Number(a.Transparency ?? 0))),
    surfaces: surfaces as Surfaces,
    locked: a.Locked === true,
    ...(a.Anchored === false ? { anchored: false } : {}),
    ...(a.CanCollide === false ? { solid: false } : {}),
  };
  if (cls === 'SpawnLocation') {
    data.kind = 'spawn';
    data.props = {};
  } else if (cls === 'Seat' || cls === 'VehicleSeat') {
    data.kind = 'seat';
    const mode = cls === 'VehicleSeat' ? String(a.Mode ?? 'Car').toLowerCase() : 'none';
    data.props = { mode: mode === 'passenger' ? 'none' : mode };
  }
  // the min corner from the centre, on the fine grid
  const [fx, fy, fz] = footprint(data);
  data.x = cf[0] - fx / 2;
  data.y = (cf[1] - (fy * PLATE_HEIGHT) / 2) / PLATE_HEIGHT;
  data.z = cf[2] - fz / 2;
  const snapped = cloneBrickData(data);
  const c = centreOf(snapped);
  const exact = turn.off < 1e-4 && Math.abs(c.x - cf[0]) < 1e-3 && Math.abs(c.y - cf[1]) < 1e-3 && Math.abs(c.z - cf[2]) < 1e-3;
  return { data: snapped, exact };
}

/** A part property change applied to a brick record (false: nothing the brick keeps). */
export function applyPartProp(b: BrickData, key: string, v: unknown, palette: PaletteEntry[]): boolean {
  switch (key) {
    case 'Color': {
      const rgb = toRgb(v);
      if (!rgb) return false;
      b.color = paletteIndex(palette, rgb);
      return true;
    }
    case 'Transparency':
      b.opacity = 1 - Math.max(0, Math.min(1, Number(v) || 0));
      return true;
    case 'Anchored':
      if (v === false) b.anchored = false;
      else delete b.anchored;
      return true;
    case 'CanCollide':
      if (v === false) b.solid = false;
      else delete b.solid;
      return true;
    case 'Locked':
      b.locked = v === true;
      return true;
    case 'Size': {
      if (!Array.isArray(v)) return false;
      const c = centreOf(b);
      const fine = isBox(b.type);
      const [sx, sy, sz] = constrainSize(b.type, sizeN(v[0]), sizeN(v[1]) / PLATE_HEIGHT, sizeN(v[2]), fine);
      b.sx = sx;
      b.sy = sy;
      b.sz = sz;
      const [fx, fy, fz] = footprint(b);
      b.x = c.x - fx / 2;
      b.y = (c.y - (fy * PLATE_HEIGHT) / 2) / PLATE_HEIGHT;
      b.z = c.z - fz / 2;
      Object.assign(b, cloneBrickData(b));
      return true;
    }
    case 'Shape': {
      const t = TYPE_OF[String(v)];
      if (!t || t === b.type) return false;
      b.type = t;
      const [sx, sy, sz] = constrainSize(t, b.sx, b.sy, b.sz, isBox(t));
      b.sx = sx;
      b.sy = sy;
      b.sz = sz;
      if (isBox(t)) {
        b.rot = 0;
        delete b.tilt;
      }
      Object.assign(b, cloneBrickData(b));
      return true;
    }
    default: {
      const i = SURFACE_PROPS.indexOf(key);
      if (i >= 0) {
        const s = SURFACE_OF[String(v)];
        if (s === undefined) return false;
        b.surfaces[i] = s;
        return true;
      }
      return false;
    }
  }
}

/** A grid move: the brick's place for a centre (snapped), keeping its size and turn. */
export function movedTo(b: BrickData, p: THREE.Vector3, q: THREE.Quaternion): { data: BrickData; exact: boolean } {
  const turn = nearestTurn(q);
  const d = cloneBrickData(b);
  if (!isBox(d.type)) {
    d.rot = turn.rot;
    if (turn.tilt) d.tilt = turn.tilt;
    else delete d.tilt;
  }
  const [fx, fy, fz] = footprint(d);
  d.x = p.x - fx / 2;
  d.y = (p.y - (fy * PLATE_HEIGHT) / 2) / PLATE_HEIGHT;
  d.z = p.z - fz / 2;
  const s = cloneBrickData(d);
  const c = centreOf(s);
  const boxTurned = isBox(d.type) && turn.off > 1e-4 ? true : isBox(d.type) && !(turn.rot === 0 && turn.tilt === 0);
  const exact = !boxTurned && turn.off < 1e-4 && c.distanceTo(p) < 1e-3;
  return { data: s, exact };
}
