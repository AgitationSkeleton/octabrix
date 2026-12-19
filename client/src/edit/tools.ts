/**
 * The eight building tools. Each reacts to the picked hit under the mouse cursor.
 *
 *  Placer   ghost brick (or copied group) snaps against the face under the cursor; click places
 *  Mover    Drag mode: drag a brick to a new place; R turns it while dragging (Shift+R the other way).
 *           Axis Pull mode: click a brick, then drag one of its red / green / blue arrows to move it
 *           along that axis.
 *  Deleter  click removes a brick
 *  Painter  click paints colour + opacity; Shift+click picks them up (eyedropper)
 *  Stretcher Pull Surface mode: drag a face outwards/inwards to resize along that axis.
 *           Axis Stretch mode: click a brick, then drag one of the six blue balls on its faces.
 *  Surface  click a face to set its surface (flat, weld, hinge, motor, studs, inlet); a motor face
 *           takes the panel's motor speed and direction. Shift+click picks a face's surface up.
 *  Copier   click copies a brick into the Placer; Shift+click copies the connected group
 *  Lock     Lock mode: click toggles locked (players cannot select or change it in play mode).
 *           Anchor mode: click toggles the gravity anchor (loose bricks are moved by physics).
 *  Configure click opens the brick's property panel: solidity, opacity and the settings of a
 *           special brick (lava damage, teleporter channel...). Author-only: not on the play hotbar.
 *
 * The Placer builds from the panel's preset (world/presets.ts): one brick, a special brick or a
 * template group such as a car.
 *
 * R turns the brick in hand (Placer, or a brick being moved). Otherwise R cycles the open tool's
 * option (Shift+R backwards): the surface type, Lock / Anchor, the Stretcher's and Mover's modes,
 * or the Painter's colour. T tips the brick in hand onto its side (Shift+T the other way) and Y
 * flips it upside down; bricks then sit on the 0.2-stud fine grid (docs/research/fine-grid.md).
 * Stretch and Axis Pull step whole studs / plates (the part's own units when it lies sideways);
 * Alt held gives 0.2-stud steps.
 */
import * as THREE from 'three';
import {
  Brick,
  BrickData,
  DEFAULT_MOTOR_SPEED,
  FACE_DIR,
  Face,
  IDENTITY,
  Mat3,
  ORIENTS,
  PLATE_HEIGHT,
  Surface,
  axisTurn,
  cloneBrickData,
  constrainSize,
  defaultSurfaces,
  faceOfDir,
  fineSize,
  footprint,
  isBox,
  localFaceOf,
  motorSpeed,
  mulMat,
  mulVec,
  orientMat,
  orientOf,
  toFine,
  worldAxisOf,
} from '../world/brick';
import { World, brickBox, fineBox } from '../world/world';
import { meshBricks } from '../render/chunkMesher';
import { EditSession } from './session';
import { Hit, pickGrid } from './picking';
import { BuildState } from './buildState';
import { presetById, presetSpecial } from '../world/presets';
import { anchorsByDefault, rotateSpecialQuarter } from '../world/specials';
import { GizmoKind, HANDLES, HandleGizmo } from './handles';
import { MoveMode, StretchMode } from './buildState';
import type { BodyPicker } from '../physics/bodyPick';

export type ToolId = 'place' | 'move' | 'delete' | 'paint' | 'stretch' | 'surface' | 'copy' | 'lock' | 'configure';

export const TOOL_ORDER: { id: ToolId; label: string; key: string; hint: string }[] = [
  { id: 'move', label: 'Mover', key: '1', hint: 'Drag a brick (R turns it while held). R changes the mode.' },
  { id: 'copy', label: 'Copier', key: '2', hint: 'Click to copy. Shift+click copies the group.' },
  { id: 'delete', label: 'Deleter', key: '3', hint: 'Click a brick to delete it.' },
  { id: 'place', label: 'Placer', key: '4', hint: 'Click to place. R turns it.' },
  { id: 'paint', label: 'Painter', key: '5', hint: 'Click to paint. Shift+click picks a colour. R: next colour.' },
  { id: 'stretch', label: 'Stretcher', key: '6', hint: 'Drag a face to resize. R changes the mode.' },
  { id: 'surface', label: 'Surface', key: '7', hint: 'Click a face to set its surface. R: next surface.' },
  { id: 'lock', label: 'Lock', key: '8', hint: 'Click to lock, or anchor in Anchor mode. R switches.' },
  { id: 'configure', label: 'Configure', key: '9', hint: 'Click a brick to edit its settings.' },
];

/** The Surface tool's choices, in the order R cycles them. */
export const SURFACE_OPTIONS: { s: Surface; label: string }[] = [
  { s: Surface.Smooth, label: 'Flat' },
  { s: Surface.Weld, label: 'Weld' },
  { s: Surface.Hinge, label: 'Hinge' },
  { s: Surface.Motor, label: 'Motor' },
  { s: Surface.Studs, label: 'Studs' },
  { s: Surface.Inlet, label: 'Inlet' },
];
/** A motor speed as the status bar and panel show it: "4 rad/s counter-clockwise". */
export function motorText(speed: number): string {
  const mag = Math.abs(speed);
  const num = Number.isInteger(mag) ? String(mag) : mag.toFixed(1);
  if (mag === 0) return '0 rad/s (holds still)';
  return `${num} rad/s ${speed > 0 ? 'counter-clockwise' : 'clockwise'}`;
}
export const STRETCH_MODES:{ m: StretchMode; label: string; tip: string }[] = [
  { m: 'pull', label: 'Pull Surface', tip: 'Drag a face of a brick to resize it.' },
  { m: 'axis', label: 'Axis Stretch', tip: 'Click a brick, then drag a blue ball on one of its faces.' },
];
export const MOVE_MODES: { m: MoveMode; label: string; tip: string }[] = [
  { m: 'drag', label: 'Drag', tip: 'Drag a brick to a new place; R turns it while held.' },
  { m: 'axis', label: 'Axis Pull', tip: 'Click a brick, then drag an arrow to move it along that axis.' },
];
export const LOCK_MODES = [
  { m: 'lock', label: 'Lock' },
  { m: 'anchor', label: 'Anchor' },
] as const;

/**
 * Tools left off the play-mode hotbar and the allowed-items lists. None now: Configure is on the
 * hotbar too (lobby guests never get it or the Lock tool, see play/hotbar.ts HOST_ONLY_TOOLS).
 */
export const AUTHOR_ONLY_TOOLS: ToolId[] = [];

/** A group of bricks relative to (0, 0, 0), with its bounding size in grid units. */
export interface Stamp {
  bricks: BrickData[];
  size: [number, number, number];
}

export function makeStamp(bricks: BrickData[]): Stamp {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const b of bricks) {
    const [fx, fy, fz] = footprint(b);
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    z0 = Math.min(z0, b.z);
    x1 = Math.max(x1, b.x + fx);
    y1 = Math.max(y1, b.y + fy);
    z1 = Math.max(z1, b.z + fz);
  }
  return {
    bricks: bricks.map((b) => ({ ...cloneBrickData(b), x: b.x - x0, y: b.y - y0, z: b.z - z0, locked: false })),
    size: [x1 - x0, y1 - y0, z1 - z0],
  };
}

/**
 * Turn a stamp by a world rotation W (one of the 24), keeping it in the positive octant. Works in
 * fine units, so tipped bricks stay exactly on the 0.2 grid. Boxes take new sizes and their
 * surfaces move to the new faces (a plate that no longer lies flat becomes a brick); slopes,
 * wheels and balls compose their orientation (rot, tilt).
 */
export function turnStamp(s: Stamp, W: Mat3): Stamp {
  const boxes = s.bricks.map((b) => {
    const f = fineBox(b);
    const a = mulVec(W, f.x0, f.y0, f.z0);
    const c = mulVec(W, f.x1, f.y1, f.z1);
    return [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.min(a[2], c[2]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), Math.max(a[2], c[2])];
  });
  const lo = [0, 1, 2].map((i) => Math.min(...boxes.map((x) => x[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...boxes.map((x) => x[i + 3])));
  const bricks = s.bricks.map((b, i) => {
    const n = cloneBrickData(b);
    const bx = boxes[i];
    n.x = (bx[0] - lo[0]) / 5;
    n.y = (bx[1] - lo[1]) / 2;
    n.z = (bx[2] - lo[2]) / 5;
    if (isBox(b.type)) {
      n.sx = (bx[3] - bx[0]) / 5;
      n.sy = (bx[4] - bx[1]) / 2;
      n.sz = (bx[5] - bx[2]) / 5;
      const moveFaces = <T>(src: T[]): T[] => {
        const out = [...src];
        for (let f = 0; f < 6; f++) {
          const d = FACE_DIR[f];
          const w = mulVec(W, d[0], d[1], d[2]);
          out[faceOfDir(w[0], w[1], w[2])] = src[f];
        }
        return out;
      };
      n.surfaces = moveFaces(b.surfaces) as BrickData['surfaces'];
      if (b.motor) n.motor = moveFaces(b.motor);
      if (n.type === 'plate' && n.sy !== 1) n.type = 'brick';
    } else {
      const o = orientOf(mulMat(W, orientMat(b)));
      n.rot = o.rot;
      if (o.tilt) n.tilt = o.tilt;
      else delete n.tilt;
    }
    return cloneBrickData(n);
  });
  return { bricks, size: [(hi[0] - lo[0]) / 5, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 5] };
}

/** R: the quarter turn about Y (+X goes to +Z). */
const TURN_R: Mat3 = ORIENTS[1];

/** Turn a stamp a quarter turn about Y (+X goes to +Z), keeping it in the positive octant. */
export function rotateStamp(s: Stamp): Stamp {
  const t = turnStamp(s, TURN_R);
  for (const b of t.bricks) rotateSpecialQuarter(b);
  return t;
}

/** The horizontal axis (0 x, 2 z) a stamp is longest along (z on a tie). */
function longAxis(s: Stamp): 0 | 2 {
  return s.size[0] > s.size[2] ? 0 : 2;
}

/** T: the quarter turn that tips a stamp onto its side about its long horizontal axis (dir -1: the other way). */
export function tipTurn(s: Stamp, dir: 1 | -1): Mat3 {
  return axisTurn(longAxis(s), dir);
}

/**
 * Flip: half a turn about a horizontal axis, turning the stamp upside down. A lone slope (or wheel)
 * turns about its own depth axis, so an inverted slope keeps its high side at the back.
 */
export function flipTurn(s: Stamp): Mat3 {
  let axis: number = longAxis(s);
  if (s.bricks.length === 1 && !isBox(s.bricks[0].type)) {
    const b = s.bricks[0];
    const z = worldAxisOf(b, 2);
    axis = z !== 1 ? z : worldAxisOf(b, 0);
  }
  return axisTurn(axis, 2);
}

/** Special bricks (pads, liquids, seats...) work upright only. */
export function canTip(s: Stamp): boolean {
  return !s.bricks.some((b) => b.kind);
}

/**
 * Copier: special bricks (lava, water, pads, spawns, seats...) are stamped anchored, as the Placer
 * places them. The exception is a copy of a loose build (it holds loose plain bricks, e.g. a vehicle):
 * there every brick keeps its flag, or a copied car would be anchored by its own seat.
 */
export function anchorCopiedSpecials(s: Stamp): Stamp {
  const looseBuild = s.bricks.some((b) => !b.kind && b.anchored === false);
  if (looseBuild) return s;
  for (const b of s.bricks) if (anchorsByDefault(b.kind)) delete b.anchored;
  return s;
}

export function offsetStamp(s: Stamp, o: [number, number, number]): BrickData[] {
  return s.bricks.map((b) => ({ ...cloneBrickData(b), x: b.x + o[0], y: b.y + o[1], z: b.z + o[2] }));
}

/**
 * Where a stamp's minimum corner goes when placed against the hit face. Flush on the face; along it,
 * snapped to the hit brick's own lattice (its corner), so studs meet inlets even on an offset or
 * tipped brick: whole studs across, plates up and down (whole studs on a studded side face).
 * Horizontally the stamp is centred on the cell under the cursor; vertically its bottom sits at it.
 */
export function placementOrigin(hit: Hit, size: [number, number, number]): [number, number, number] {
  const S = [toFine(size[0], 0), toFine(size[1], 1), toFine(size[2], 2)];
  const n = hit.normal;
  const ax = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  const out = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    if (a === ax) {
      out[a] = n[a] > 0 ? hit.plane : hit.plane - S[a];
      continue;
    }
    const step = a === 1 ? (hit.studFace ? 5 : 2) : 5;
    const org = hit.lattice[a];
    const rel = (hit.at[a] - org) / step;
    const c = Math.floor(rel);
    const w = Math.max(1, Math.ceil(S[a] / step - 1e-9));
    // centred on the cursor: an even-width brick goes to the side of the stud the cursor is on, so it
    // overhangs either way (it used to always reach +x / +z, so overhanging -x / -z meant pointing past
    // the ledge, at the floor)
    out[a] = org + step * (a === 1 ? c : Math.round(rel - w / 2));
  }
  // a slope's top (strip or sloped face): on the strip, front edge flush with the strip's front edge
  const st = hit.slopeTop;
  if (st && st.axis !== ax) out[st.axis] = st.sign > 0 ? st.edge - S[st.axis] : st.edge;
  return [out[0] / 5, out[1] / 2, out[2] / 5];
}

/** Steps along a face fitPlacement tries, nearest first (up to four lattice steps each way). */
const SLIDES: [number, number][] = [];
for (let du = -4; du <= 4; du++) for (let dv = -4; dv <= 4; dv++) if (du || dv) SLIDES.push([du, dv]);
SLIDES.sort((p, q) => p[0] * p[0] + p[1] * p[1] - (q[0] * q[0] + q[1] * q[1]) || Math.abs(p[0]) - Math.abs(q[0]));

/** A side face hit this close below a brick's top edge (world units), looking down, places on the top. */
export const EDGE_MARGIN = 0.15;

/**
 * Placement near edges (Placer and Mover): aiming at a brick's top edge from above means its top
 * (no flicker between the top and the side as the cursor crosses the edge). A side face hit within
 * EDGE_MARGIN below the top, with the ray going down and nothing on the top there, becomes a top hit.
 */
export function edgeBias(world: World, hit: Hit, ray: THREE.Ray): Hit {
  const b = hit.brick;
  if (!b || hit.normal[1] !== 0 || hit.slopeTop || (b.type !== 'brick' && b.type !== 'plate') || ray.direction.y > -0.15) return hit;
  const f = fineBox(b);
  const top = f.y1 * 0.2;
  if (top - hit.point.y > EDGE_MARGIN) return hit;
  // a point just inside the brick's footprint, on its top
  const px = hit.point.x - hit.normal[0] * 0.05;
  const pz = hit.point.z - hit.normal[2] * 0.05;
  if (world.brickAtPoint(px, top + 0.05, pz)) return hit;
  return {
    ...hit,
    normal: [0, 1, 0],
    plane: f.y1,
    at: [px * 5, top * 5, pz * 5],
    studFace: b.surfaces[Face.PY] === Surface.Studs || b.surfaces[Face.PY] === Surface.Inlet || b.surfaces[Face.PY] === Surface.Universal,
  };
}

/**
 * Where a stamp goes against a hit, made natural: placementOrigin, and when that spot is taken, the
 * nearest spot along the face (whole lattice steps, up to four) that fits and still touches the part
 * hit, so a brick slides along a wall or off a neighbour instead of being refused. Overhangs are fine.
 */
export function fitPlacement(hit: Hit, s: Stamp, fits: (o: [number, number, number]) => boolean): { o: [number, number, number]; valid: boolean } {
  const base = placementOrigin(hit, s.size);
  if (fits(base)) return { o: base, valid: true };
  const ax = hit.normal[0] !== 0 ? 0 : hit.normal[1] !== 0 ? 1 : 2;
  const [a, c] = [0, 1, 2].filter((i) => i !== ax);
  const step = (i: number) => (i === 1 ? (hit.studFace ? 2.5 : 1) : 1); // grid units: studs, plates
  const S = s.size;
  const fb = hit.brick ? fineBox(hit.brick) : null;
  const lo = fb ? [fb.x0 / 5, fb.y0 / 2, fb.z0 / 5] : null;
  const hi = fb ? [fb.x1 / 5, fb.y1 / 2, fb.z1 / 5] : null;
  const touches = (o: number[]) => !lo || [a, c].every((i) => o[i] < hi![i] - 1e-6 && o[i] + S[i] > lo[i] + 1e-6);
  for (const [du, dv] of SLIDES) {
    const o: [number, number, number] = [base[0], base[1], base[2]];
    o[a] += du * step(a);
    o[c] += dv * step(c);
    if (touches(o) && fits(o)) return { o, valid: true };
  }
  return { o: base, valid: false };
}

export function faceFromNormal(n: [number, number, number]): Face {
  if (n[0] === 1) return Face.PX;
  if (n[0] === -1) return Face.NX;
  if (n[1] === 1) return Face.PY;
  if (n[1] === -1) return Face.NY;
  if (n[2] === 1) return Face.PZ;
  return Face.NZ;
}

// ---------------------------------------------------------------------------------------------

export interface ToolContext {
  session: EditSession;
  world: World;
  scene: THREE.Scene;
  state: BuildState;
  ghostMaterial: THREE.ShaderMaterial;
  status(msg: string): void;
  setTool(id: ToolId): void;
  /** The Deleter removed this brick (a puff of explosion, no blast); `frame`: its moving body's grid frame. */
  onDeleted?(b: Brick, frame: THREE.Matrix4 | null): void;
}

/**
 * Something the tools pick besides the brick grid (play/npcs.ts): an NPC figure, standing for its
 * spawner brick, or a waypoint's flag, standing for the waypoint brick.
 */
export interface FigureHit {
  brick: Brick;
  /** Distance along the ray. */
  t: number;
  point: THREE.Vector3;
  /** The body part under the cursor (Painter), or null (held weapon, hat, a waypoint flag). */
  part: string | null;
  /** The outline drawn round it: grid units (studs across, plates up). */
  box: { x: number; y: number; z: number; sx: number; sy: number; sz: number };
}

/** Special bricks whose look is a figure or a flag: their size and surfaces are fixed. */
const isMarker = (b: BrickData) => b.kind === 'npc' || b.kind === 'waypoint';

/** Wireframe box used for hover and selection outlines. */
class Outline {
  readonly lines: THREE.LineSegments;
  constructor(scene: THREE.Scene) {
    const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
    this.lines.renderOrder = 5000;
    this.lines.visible = false;
    scene.add(this.lines);
  }
  /** Outline a brick; `frame`: its moving body's grid frame to world (physics/bodyPick.ts). */
  show(b: BrickData | null, color: number, frame: THREE.Matrix4 | null = null) {
    if (!b) {
      this.lines.visible = false;
      return;
    }
    const [fx, fy, fz] = footprint(b);
    const pad = 0.03;
    this.lines.position.set(b.x - pad, b.y * PLATE_HEIGHT - pad, b.z - pad);
    this.lines.scale.set(fx + 2 * pad, fy * PLATE_HEIGHT + 2 * pad, fz + 2 * pad);
    setFrame(this.lines, frame);
    (this.lines.material as THREE.LineBasicMaterial).color.setHex(color);
    this.lines.visible = true;
  }
  /** Outline an arbitrary box (grid units: studs across, plates up), e.g. an NPC figure. */
  showBox(b: FigureHit['box'], color: number) {
    const pad = 0.03;
    this.lines.position.set(b.x - pad, b.y * PLATE_HEIGHT - pad, b.z - pad);
    this.lines.scale.set(b.sx + 2 * pad, b.sy * PLATE_HEIGHT + 2 * pad, b.sz + 2 * pad);
    setFrame(this.lines, null);
    (this.lines.material as THREE.LineBasicMaterial).color.setHex(color);
    this.lines.visible = true;
  }
}

/**
 * Draw an object (a child of the scene) in a moving body's grid frame: its own position / rotation /
 * scale, then the frame. Null: as usual.
 */
function setFrame(o: THREE.Object3D, frame: THREE.Matrix4 | null) {
  if (!frame) {
    o.matrixAutoUpdate = true;
    return;
  }
  o.matrixAutoUpdate = false;
  o.updateMatrix();
  o.matrix.premultiply(frame);
  o.matrixWorldNeedsUpdate = true;
}

/** Translucent preview of bricks about to be placed / moved / stretched. */
class Ghost {
  readonly mesh: THREE.Mesh;
  private key = '';
  private empty = new World();
  /** Extra preview pieces (NPC figures on spawners, waypoint flags), set by play/npcs.ts. */
  decor: { show(bricks: BrickData[], origin: [number, number, number], valid: boolean): void; hide(): void } | null = null;
  constructor(
    scene: THREE.Scene,
    private material: THREE.ShaderMaterial,
    private world: World,
  ) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.renderOrder = 4000;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
  /** Show bricks given relative to `origin` (grid units); `frame`: a moving body's grid frame. */
  show(bricks: BrickData[] | null, origin: [number, number, number], valid: boolean, frame: THREE.Matrix4 | null = null) {
    if (!bricks || bricks.length === 0) {
      this.hide();
      return;
    }
    this.decor?.show(bricks, origin, valid);
    const key = JSON.stringify(bricks);
    if (key !== this.key) {
      this.key = key;
      this.empty.palette = this.world.palette;
      const m = meshBricks(this.empty, bricks.map((b, i) => ({ ...b, id: i + 1, opacity: 1 })), false);
      const g = new THREE.BufferGeometry();
      const a = m.opaque!;
      g.setAttribute('position', new THREE.BufferAttribute(a.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(a.nrm, 3));
      g.setAttribute('aTangent', new THREE.BufferAttribute(a.tan, 3));
      g.setAttribute('aColor', new THREE.BufferAttribute(a.col, 4, true));
      g.setAttribute('aSurface', new THREE.BufferAttribute(a.surf, 1));
      g.setAttribute('aFaceUV', new THREE.BufferAttribute(a.fuv, 4));
      if (a.fx) g.setAttribute('aFx', new THREE.BufferAttribute(a.fx, 4));
      g.setIndex(new THREE.BufferAttribute(a.idx, 1));
      this.mesh.geometry.dispose();
      this.mesh.geometry = g;
    }
    this.mesh.position.set(origin[0], origin[1] * PLATE_HEIGHT, origin[2]);
    setFrame(this.mesh, frame);
    const u = this.material.uniforms;
    u.uTint.value.set(valid ? 0.3 : 1.0, valid ? 1.0 : 0.25, valid ? 0.35 : 0.2, valid ? 0.25 : 0.55);
    this.mesh.visible = true;
  }
  hide() {
    this.mesh.visible = false;
    this.decor?.hide();
  }
}

/** Outlines of every selected brick, as one line mesh (a selection may be hundreds of bricks). */
class SelectionLines {
  readonly lines: THREE.LineSegments;
  constructor(scene: THREE.Scene) {
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x40ff80, depthTest: false, transparent: true, opacity: 0.9 }));
    this.lines.renderOrder = 4999;
    this.lines.visible = false;
    this.lines.frustumCulled = false;
    scene.add(this.lines);
  }
  show(bricks: BrickData[]) {
    if (!bricks.length) {
      this.lines.visible = false;
      return;
    }
    const pad = 0.05;
    const pos = new Float32Array(bricks.length * 24 * 3);
    let o = 0;
    for (const b of bricks) {
      const [fx, fy, fz] = footprint(b);
      const x0 = b.x - pad, y0 = b.y * PLATE_HEIGHT - pad, z0 = b.z - pad;
      const x1 = b.x + fx + pad, y1 = (b.y + fy) * PLATE_HEIGHT + pad, z1 = b.z + fz + pad;
      const c = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
      for (const [a, e] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) {
        pos.set(c[a], o);
        pos.set(c[e], o + 3);
        o += 6;
      }
    }
    this.lines.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.lines.geometry = g;
    this.lines.visible = true;
  }
}

/** Tools where Shift+click already means something (eyedroppers, the Copier's group): Ctrl selects there. */
const SHIFT_ACTIONS = new Set<ToolId>(['paint', 'copy', 'surface', 'place']);
/** Tools that act on the whole selection when a selected brick is clicked. */
const GROUP_TOOLS = new Set<ToolId>(['move', 'delete', 'paint', 'lock', 'copy']);
/** Tools where dragging a box over empty space selects (main.ts draws the box). */
export const BOX_SELECT_TOOLS = new Set<ToolId>(['move', 'delete', 'paint', 'lock', 'copy', 'configure']);

// ---------------------------------------------------------------------------------------------

export class ToolManager {
  /** Bricks selected for group edits: Ctrl / Shift+click, or a box dragged over empty space. */
  readonly selection = new Set<number>();
  /** Told when the selection changes (the Explorer shows it). */
  onSelection: ((ids: number[]) => void) | null = null;
  private selLines!: SelectionLines;
  private selKey = '';
  current: ToolId = 'place';
  private outline: Outline;
  private ghost: Ghost;
  private lastHit: Hit | null = null;
  private lastRay = new THREE.Ray();
  /** No previews until the mouse has given us a ray. */
  private hasRay = false;
  /** Copied group waiting in the Placer; null = build from the brick panel. */
  stamp: Stamp | null = null;
  /** The Configure tool's click: open the property panel for this brick (set by play/specials.ts). */
  onConfigure: ((b: Brick) => void) | null = null;
  /**
   * NPC figures and waypoint flags under the cursor (set by play/npcs.ts): every tool but the
   * Placer acts on the spawner / waypoint brick behind them when they are nearer than the bricks.
   */
  figurePick: ((ray: THREE.Ray) => FigureHit | null) | null = null;
  /**
   * Bricks of moving bodies (play mode: physics, or netplay's bodies on a member): every tool but the
   * Placer acts on them, one brick at a time (physics/bodyPick.ts). Hits come in the body's grid frame.
   */
  bodyPick: BodyPicker | null = null;
  /** The body's bricks when the last hit was a brick of a moving body (else null). */
  private lastBody: World | null = null;
  /** Painter on a figure: paint the part (or pick its colour up); returns a status message ('' = none). */
  figurePaint: ((h: FigureHit, color: number, pickUp: boolean) => string) | null = null;
  /** The figure hit under the cursor at the last refresh (null: a brick or nothing). */
  private lastFigure: FigureHit | null = null;
  /** The Placer's turn of the panel's preset: R, T and the flip compose here (identity = as built). */
  private placerM: Mat3 = IDENTITY;
  /** Alt held: Stretcher and Axis Pull step 0.2 studs on every axis. */
  fineSnap = false;
  // drag state
  private moving: { lifted: Brick[]; stamp: Stamp; target: BrickData[] | null } | null = null;
  /** A brick (or group) is picked up by the Mover and follows the pointer: R turns it. */
  get carrying(): boolean {
    return !!this.moving;
  }
  private stretching: { brick: Brick; axis: number; sign: number; start: THREE.Vector3; result: BrickData | null; blocked?: boolean } | null = null;
  /** Axis Pull: the brick being pulled along an axis by an arrow. */
  private pulling: { brick: Brick; axis: number; start: THREE.Vector3; result: BrickData | null; blocked: boolean } | null = null;
  /** Axis modes: the selected brick (id) that shows the handles. */
  selected: number | null = null;
  private gizmo: HandleGizmo;
  private selOutline: Outline;

  /** Placer / Mover preview extras (NPC figures, waypoint flags), set by play/npcs.ts. */
  set ghostDecor(d: Ghost['decor']) {
    this.ghost.decor = d;
  }

  /** The Painter's colour (an eyedropper on a figure). */
  pickColor(i: number) {
    this.ctx.state.set({ color: i });
  }

  constructor(private ctx: ToolContext) {
    this.outline = new Outline(ctx.scene);
    this.selOutline = new Outline(ctx.scene);
    this.selLines = new SelectionLines(ctx.scene);
    this.ghost = new Ghost(ctx.scene, ctx.ghostMaterial, ctx.world);
    this.gizmo = new HandleGizmo(ctx.scene);
    // switching the Stretcher's or Mover's mode drops the selection
    ctx.state.listen((f) => {
      if (f.stretchMode !== undefined || f.moveMode !== undefined) {
        this.cancelDrag();
        this.refresh();
      }
    });
  }

  /** The handles the open tool shows on a selected brick, or null (not in an axis mode). */
  private axisKind(): GizmoKind | null {
    if (this.current === 'stretch' && this.ctx.state.stretchMode === 'axis') return 'balls';
    if (this.current === 'move' && this.ctx.state.moveMode === 'axis') return 'arrows';
    return null;
  }

  private selectedBrick(): Brick | null {
    if (this.selected === null) return null;
    const b = this.ctx.session.record(this.selected) ?? null;
    if (!b) this.selected = null;
    return b;
  }

  /** Grid frame to world for a brick of a moving body (null: a brick in the grid, or none). */
  private frameOf(b: { id?: number } | null | undefined): THREE.Matrix4 | null {
    if (!b || b.id === undefined || !this.bodyPick || !this.ctx.session.inBody(b.id)) return null;
    return this.bodyPick.frameOf(b.id);
  }

  /** The mouse ray in the frame brick `b` lives in (its body's grid frame, or the world). */
  private rayFor(b: { id?: number } | null | undefined): THREE.Ray {
    const f = this.frameOf(b);
    if (!f) return this.lastRay;
    return this.lastRay.clone().applyMatrix4(f.clone().invert());
  }

  /** The brick the tool works on now when that brick rides a moving body (outlines must follow it). */
  private bodySubject(): boolean {
    const b = this.stretching?.brick ?? this.pulling?.brick ?? (this.selected !== null ? this.selectedBrick() : null) ?? (this.lastBody ? this.lastHit?.brick : null);
    return !!b && this.ctx.session.inBody(b.id);
  }

  // ---------------------------------------------------------------- group selection

  /** The selected bricks that still exist. */
  selectedBricks(): Brick[] {
    const out: Brick[] = [];
    for (const id of [...this.selection]) {
      const b = this.ctx.session.record(id);
      if (b) out.push(b);
      else this.selection.delete(id);
    }
    return out;
  }

  /** Select bricks (add: to what is selected; else instead of it). */
  selectIds(ids: number[], add: boolean) {
    if (!add) this.selection.clear();
    for (const id of ids) this.selection.add(id);
    this.selectionChanged();
  }

  clearSelection() {
    if (!this.selection.size) return;
    this.selection.clear();
    this.selectionChanged();
  }

  private selectionChanged() {
    this.selKey = '';
    this.drawSelection();
    this.onSelection?.([...this.selection]);
    const n = this.selection.size;
    if (n) this.ctx.status(`${n} brick${n === 1 ? '' : 's'} selected: click one to ${this.groupVerb()} them all; Esc drops the selection.`);
  }

  private groupVerb(): string {
    return { move: 'move', delete: 'delete', paint: 'paint', lock: 'lock or anchor', copy: 'copy' }[this.current as string] ?? 'move, delete, paint or copy';
  }

  /** Redraw the selection's outlines if it (or the level) changed. */
  private drawSelection() {
    const key = this.selection.size ? `${this.ctx.session.revision}:${[...this.selection].join(',')}` : '';
    if (key === this.selKey) return;
    this.selKey = key;
    this.selLines.show(this.selection.size ? this.selectedBricks().filter((b) => !this.ctx.session.inBody(b.id)) : []);
  }

  /** Delete every selected brick that is not locked (one undo step). True if any went. */
  deleteSelection(): boolean {
    const ids = this.selectedBricks().filter((b) => !this.locked(b)).map((b) => b.id);
    if (!ids.length) return false;
    const ok = this.ctx.session.remove(ids);
    if (ok) {
      this.ctx.status(`Deleted ${ids.length} brick${ids.length === 1 ? '' : 's'}.`);
      this.selection.clear();
      this.selectionChanged();
    }
    return ok;
  }

  /** Esc / empty click: drop the selection (axis modes). */
  deselect() {
    this.selected = null;
    this.gizmo.hide();
    this.selOutline.show(null, 0);
  }

  /** Per frame: keep the handles a constant size on screen; outlines on moving bodies follow them. */
  frame(camera: THREE.PerspectiveCamera) {
    if (this.hasRay && this.bodySubject()) this.refresh();
    if (this.gizmo.visible) {
      const sel = this.selectedBrick();
      const f = this.frameOf(sel);
      this.gizmo.update(f ? camera.position.clone().applyMatrix4(f.clone().invert()) : camera.position, camera.fov);
    }
  }

  /** Test hook: the preview at the cursor (brick ghost shown, NPC figures / waypoint flags with it). */
  ghostShown(): boolean {
    return this.ghost.mesh.visible;
  }

  /** Test hook: the handles' state. */
  gizmoInfo() {
    return { ...this.gizmo.info(), selected: this.selected };
  }

  /** The open tool's current option, as shown in the status bar and panel (null: none). */
  optionLabel(id: ToolId = this.current): string | null {
    const st = this.ctx.state;
    switch (id) {
      case 'surface':
        return SURFACE_OPTIONS.find((o) => o.s === st.surface)?.label ?? null;
      case 'lock':
        return LOCK_MODES.find((o) => o.m === st.lockMode)!.label;
      case 'stretch':
        return STRETCH_MODES.find((o) => o.m === st.stretchMode)!.label;
      case 'move':
        return MOVE_MODES.find((o) => o.m === st.moveMode)!.label;
      case 'paint':
        return this.ctx.world.palette[st.color]?.name ?? null;
      default:
        return null;
    }
  }

  /** The status bar tip for a tool, with its current mode. */
  hintFor(id: ToolId = this.current): string {
    const t = TOOL_ORDER.find((x) => x.id === id);
    if (!t) return '';
    const st = this.ctx.state;
    let hint = t.hint;
    if (id === 'stretch') hint = STRETCH_MODES.find((o) => o.m === st.stretchMode)!.tip + ' R changes the mode.';
    if (id === 'move') hint = MOVE_MODES.find((o) => o.m === st.moveMode)!.tip + ' R changes the mode.';
    if (id === 'surface' && st.surface === Surface.Motor) hint = `Click a face to make it a motor at ${motorText(st.motorSpeed)} (speed in the panel). R: next surface.`;
    const opt = this.optionLabel(id);
    return `${t.label}${opt ? ` [${opt}]` : ''}: ${hint}`;
  }

  /**
   * R with nothing turnable in hand: step the open tool's option (dir 1 forwards, -1 back).
   * Returns the new option's label, or null if the tool has no option.
   */
  cycleOption(dir: 1 | -1 = 1): string | null {
    const st = this.ctx.state;
    const step = <T>(list: readonly T[], i: number) => list[(((i + dir) % list.length) + list.length) % list.length];
    switch (this.current) {
      case 'surface': {
        const i = SURFACE_OPTIONS.findIndex((o) => o.s === st.surface);
        st.set({ surface: step(SURFACE_OPTIONS, Math.max(0, i)).s });
        break;
      }
      case 'lock':
        st.set({ lockMode: st.lockMode === 'lock' ? 'anchor' : 'lock' });
        break;
      case 'stretch':
        st.set({ stretchMode: st.stretchMode === 'pull' ? 'axis' : 'pull' });
        break;
      case 'move':
        st.set({ moveMode: st.moveMode === 'drag' ? 'axis' : 'drag' });
        break;
      case 'paint': {
        const n = this.ctx.world.palette.length;
        st.set({ color: (((st.color + dir) % n) + n) % n });
        break;
      }
      default:
        return null;
    }
    const label = this.optionLabel()!;
    const t = TOOL_ORDER.find((x) => x.id === this.current)!;
    const extra = this.current === 'surface' && st.surface === Surface.Motor ? ` (${motorText(st.motorSpeed)})` : '';
    this.ctx.status(`${t.label}: ${label}${extra}`);
    return label;
  }

  setTool(id: ToolId) {
    this.cancelDrag();
    this.current = id;
    this.outline.show(null, 0);
    this.ghost.hide();
    this.refresh();
  }

  /** The stamp the Placer would place right now. */
  private placerStamp(): Stamp {
    if (this.stamp) return this.stamp;
    const st = this.ctx.state;
    const p = presetById(st.preset);
    let s: Stamp;
    if (p.template) s = makeStamp(p.template());
    else {
      const type = p.type && p.kind ? p.type : st.type;
      const [sx, sy, sz] = constrainSize(type, st.sx, type === 'plate' ? 1 : st.sy, st.sz);
      const surfaces = p.kind && p.surfaces ? p.surfaces() : defaultSurfaces();
      // single bricks, special ones included, are placed anchored (no `anchored: false`); only the
      // vehicle templates above come loose
      s = makeStamp([{ type, x: 0, y: 0, z: 0, sx, sy, sz, rot: 0, color: st.color, opacity: st.opacity, surfaces, locked: false, ...presetSpecial(p) }]);
    }
    // a turn about Y alone goes the classic way (it also turns special bricks' facing)
    const o = orientOf(this.placerM);
    if (o.tilt === 0) {
      for (let i = 0; i < o.rot; i++) s = rotateStamp(s);
      return s;
    }
    return turnStamp(s, this.placerM);
  }

  /**
   * T (dir 1) / Shift+T (dir -1): tip the brick in hand a quarter turn onto its side about its long
   * horizontal axis; flip (Y): turn it upside down. Placer stamp, copied stamp or a brick being
   * moved. Special bricks stay upright.
   */
  tip(dir: 1 | -1 = 1) {
    this.turnInHand((s) => tipTurn(s, dir), dir === 1 ? 'Tipped onto its side.' : 'Tipped the other way.');
  }

  flip() {
    this.turnInHand((s) => flipTurn(s), 'Flipped upside down.');
  }

  private turnInHand(turn: (s: Stamp) => Mat3, msg: string) {
    const held = this.moving ? this.moving.stamp : this.current === 'place' ? this.placerStamp() : null;
    if (!held) {
      this.ctx.status('Pick up a brick (Placer or Mover) to tip or flip it.');
      return;
    }
    if (!canTip(held)) {
      this.ctx.status('Special bricks work upright only.');
      return;
    }
    const W = turn(held);
    if (this.moving) this.moving.stamp = turnStamp(this.moving.stamp, W);
    else if (this.stamp) this.stamp = turnStamp(this.stamp, W);
    else this.placerM = mulMat(W, this.placerM);
    this.ctx.status(msg);
    this.refresh();
  }

  /**
   * R (and the gamepad's / touch screen's turn button): turn the brick in hand a quarter, R one way
   * (dir 1), Shift+R the other (dir -1). With no brick being placed or moved, R cycles the open
   * tool's option instead (cycleOption). During a stretch or an axis pull it does nothing.
   */
  rotate(dir: 1 | -1 = 1) {
    const turn = (s: Stamp) => (dir === 1 ? rotateStamp(s) : rotateStamp(rotateStamp(rotateStamp(s))));
    if (this.moving) {
      this.moving.stamp = turn(this.moving.stamp);
    } else if (this.current === 'place') {
      if (this.stamp) this.stamp = turn(this.stamp);
      else this.placerM = mulMat(dir === 1 ? TURN_R : mulMat(TURN_R, mulMat(TURN_R, TURN_R)), this.placerM);
    } else if (this.dragging) {
      return;
    } else {
      this.cycleOption(dir);
    }
    this.refresh();
  }

  /** Undo the Placer's turns (R / T / flip) on the panel's preset: build it as it comes (tests). */
  resetTurn() {
    this.placerM = IDENTITY;
    this.refresh();
  }

  /** Brick panel changed: go back to building from it. */
  panelChanged() {
    this.stamp = null;
    this.refresh();
  }

  pointerMove(ray: THREE.Ray) {
    this.lastRay.copy(ray);
    this.hasRay = true;
    this.refresh();
  }

  /** Hide the ghost, outlines and handles (play mode with no building tool in hand). */
  hidePreviews() {
    this.outline.show(null, 0);
    this.selOutline.show(null, 0);
    this.ghost.hide();
    this.gizmo.hide();
  }

  /** Re-pick with the last ray and update previews (also after edits / panel changes). */
  refresh() {
    const ctx = this.ctx;
    if (!this.hasRay) return;
    const ignore = this.moving ? new Set<number>() : undefined;
    let hit = pickGrid(ctx.world, this.lastRay, 400, ignore);
    // an NPC figure or waypoint flag in front of the bricks stands for its brick (not for the Placer
    // or a brick in hand, which go against brick faces)
    this.lastFigure = null;
    this.lastBody = null;
    if (this.bodyPick && !this.moving && !this.stretching && !this.pulling && this.current !== 'place') {
      // a brick of a moving body in front of the grid (its hit is in the body's grid frame)
      const bh = this.bodyPick.pick(this.lastRay, hit ? hit.t : 400);
      if (bh && (!hit || bh.hit.t < hit.t)) {
        hit = bh.hit;
        this.lastBody = bh.world;
      }
    }
    if (this.figurePick && !this.moving && !this.stretching && !this.pulling && this.current !== 'place') {
      const f = this.figurePick(this.lastRay);
      if (f && (!hit || f.t < hit.t)) {
        this.lastFigure = f;
        this.lastBody = null;
        hit = figureAsHit(f);
      }
    }
    this.lastHit = hit;
    this.outline.show(null, 0);
    this.ghost.hide();
    this.drawSelection();

    // axis modes: handles on the selected brick
    const kind = this.axisKind();
    const sel = kind ? this.selectedBrick() : null;
    if (kind && sel) {
      const sf = this.frameOf(sel);
      this.gizmo.show(kind, sel);
      this.gizmo.setFrame(sf);
      this.selOutline.show(sel, kind === 'balls' ? 0x3c78ff : 0xffd040, sf);
      if (!this.dragging) this.gizmo.setHover(this.gizmo.pick(this.rayFor(sel)));
    } else {
      this.gizmo.hide();
      this.selOutline.show(null, 0);
    }

    if (this.stretching) return this.previewStretch();
    if (this.pulling) return this.previewPull();
    if (this.moving) {
      const m = this.moving;
      if (!hit) {
        m.target = null;
        return;
      }
      const { o, valid } = this.placeAt(hit, m.stamp);
      m.target = valid ? offsetStamp(m.stamp, o) : null;
      this.ghost.show(m.stamp.bricks, o, valid);
      return;
    }

    const fig = this.lastFigure;
    const outline = (b: Brick | null | undefined, color: number) => {
      if (fig && b === fig.brick) this.outline.showBox(fig.box, color);
      else this.outline.show(b ?? null, color, this.lastBody ? this.frameOf(b) : null);
    };
    switch (this.current) {
      case 'place': {
        if (!hit) return;
        const s = this.placerStamp();
        const { o, valid } = this.placeAt(hit, s);
        this.ghost.show(s.bricks, o, valid);
        break;
      }
      case 'delete':
        outline(hit?.brick, hit?.brick?.locked ? 0xffaa00 : 0xff3030);
        break;
      case 'configure':
        outline(hit?.brick, hit?.brick?.locked && this.ctx.session.enforceLocks ? 0xffaa00 : 0x40e0ff);
        break;
      case 'lock': {
        const hb = hit?.brick;
        const c = !hb ? 0 : ctx.state.lockMode === 'anchor' ? (hb.anchored === false ? 0x30e0e0 : 0x3060ff) : hb.locked ? 0xffaa00 : 0x30a0ff;
        outline(hb, c);
        break;
      }
      default:
        // axis modes: no hover outline while a handle is under the cursor or on the selected brick
        if (kind && sel && (this.gizmo.pick(this.rayFor(sel)) >= 0 || hit?.brick?.id === sel.id)) break;
        outline(hit?.brick, hit?.brick?.locked ? 0xffaa00 : 0xffffff);
    }
  }

  /** Where a stamp goes against a hit (Placer, Mover): top-edge bias, then the nearest spot that fits. */
  private placeAt(hit: Hit, s: Stamp): { o: [number, number, number]; valid: boolean } {
    const h = edgeBias(this.ctx.world, hit, this.lastRay);
    return fitPlacement(h, s, (o) => offsetStamp(s, o).every((d) => this.ctx.world.fits(brickBox(d))));
  }

  /** Locks only bind players in play mode; the author can always edit. */
  private locked(b: Brick | null | undefined): boolean {
    return !!b?.locked && this.ctx.session.enforceLocks;
  }

  pointerDown(shift: boolean, ctrl = false) {
    const ctx = this.ctx;
    const hit = this.lastHit;
    const b = hit?.brick ?? null;
    const lockedMsg = () => ctx.status('That brick is locked.');

    // Ctrl+click (and Shift+click where Shift means nothing else) adds bricks to the selection
    const selectClick = ctrl || (shift && !SHIFT_ACTIONS.has(this.current));
    if (selectClick && this.current !== 'place' && !this.axisKind()) {
      if (b && !this.lastFigure) {
        if (ctrl && this.selection.has(b.id)) this.selection.delete(b.id);
        else this.selection.add(b.id);
        this.selectionChanged();
        if (!this.selection.size) ctx.status('Nothing selected.');
      }
      return;
    }
    // a click on a selected brick: the tool works on the whole selection
    if (b && this.selection.size > 1 && this.selection.has(b.id) && GROUP_TOOLS.has(this.current) && !(this.current === 'move' && this.axisKind()) && !shift) {
      if (this.groupAction(b)) return;
    } else if (this.selection.size && !selectClick) {
      // a plain click elsewhere drops the selection (then the tool does its usual thing)
      this.clearSelection();
    }

    // axis modes: grab a handle of the selected brick, or select / deselect with a click
    const kind = this.axisKind();
    if (kind) {
      const sel = this.selectedBrick();
      const h = sel ? this.gizmo.pick(this.rayFor(sel)) : -1;
      if (sel && h >= 0) {
        if (this.locked(sel)) return lockedMsg();
        const { axis, sign } = HANDLES[h];
        // the drag measures from where the handle was grabbed, projected onto its axis
        const start = this.gizmo.anchor(h);
        start.setComponent(axis, start.getComponent(axis) + this.axisDist(start, axis, this.rayFor(sel)));
        if (kind === 'balls') this.stretching = { brick: sel, axis, sign, start, result: null };
        else this.pulling = { brick: sel, axis, start, result: null, blocked: false };
        this.gizmo.setActive(h);
        this.refresh();
        return;
      }
      if (!b) {
        this.deselect();
      } else if (this.locked(b)) {
        this.deselect();
        lockedMsg();
      } else if (kind === 'balls' && isMarker(b)) {
        this.deselect();
        ctx.status(b.kind === 'npc' ? 'NPCs cannot be stretched.' : 'Waypoints cannot be stretched.');
      } else {
        this.selected = b.id;
        ctx.status(kind === 'balls' ? 'Selected: drag a blue ball to stretch it.' : 'Selected: drag an arrow to move it.');
      }
      this.refresh();
      return;
    }

    switch (this.current) {
      case 'place': {
        if (!hit) return;
        const s = this.placerStamp();
        const placed = ctx.session.place(offsetStamp(s, this.placeAt(hit, s).o));
        if (!placed) ctx.status('Something is in the way.');
        break;
      }
      case 'delete': {
        if (!b) return;
        if (this.locked(b)) return lockedMsg();
        // the puff goes where the brick is drawn (a brick of a moving body: in its body's frame)
        const f = this.frameOf(b);
        if (ctx.session.remove([b.id])) ctx.onDeleted?.(b, f);
        break;
      }
      case 'paint':
        if (!b) return;
        if (this.lastFigure && this.figurePaint) {
          // a figure: its body part takes the colour (its spawner's outfit)
          if (this.locked(b) && !shift) return lockedMsg();
          const msg = this.figurePaint(this.lastFigure, ctx.state.color, shift);
          if (msg) ctx.status(msg);
          break;
        }
        if (shift) {
          ctx.state.set({ color: b.color, opacity: b.opacity });
          ctx.status('Picked up the colour.');
          return;
        }
        if (this.locked(b)) return lockedMsg();
        ctx.session.update(b.id, (d) => {
          d.color = ctx.state.color;
          d.opacity = ctx.state.opacity;
        });
        break;
      case 'surface': {
        if (!b || !hit) return;
        if (isMarker(b)) return ctx.status(b.kind === 'npc' ? 'NPCs have no surfaces to set. Configure changes how they look and act.' : 'Waypoints have no surfaces to set.');
        if (this.locked(b)) return lockedMsg();
        const worldFace = faceFromNormal(hit.normal);
        if (b.type === 'wheel' || b.type === 'ball') return ctx.status('Round bricks have no flat faces to paint.');
        // turn the world normal back into the slope's local frame (boxes: the same face)
        const face = localFaceOf(b, worldFace);
        if (shift) {
          // eyedropper: pick up the face's surface (and a motor's speed)
          const s = b.surfaces[face];
          if (!SURFACE_OPTIONS.some((o) => o.s === s)) return;
          ctx.state.set(s === Surface.Motor ? { surface: s, motorSpeed: motorSpeed(b, face) } : { surface: s });
          ctx.status(`Picked up the surface: ${this.optionLabel()}${s === Surface.Motor ? ` ${motorText(ctx.state.motorSpeed)}` : ''}.`);
          return;
        }
        const surf = ctx.state.surface;
        const speed = ctx.state.motorSpeed;
        ctx.session.update(b.id, (d) => {
          d.surfaces[face] = surf;
          if (surf === Surface.Motor) {
            const m = d.motor ? [...d.motor] : new Array<number>(6).fill(DEFAULT_MOTOR_SPEED);
            m[face] = speed;
            d.motor = m;
          } else if (d.motor && !d.surfaces.includes(Surface.Motor)) delete d.motor;
        });
        if (surf === Surface.Motor) ctx.status(`Motor: ${motorText(speed)}.`);
        break;
      }
      case 'copy': {
        if (!b) return;
        const group = shift ? connectedGroup(this.lastBody ?? ctx.world, b) : [b];
        this.stamp = anchorCopiedSpecials(makeStamp(group));
        ctx.status(group.length > 1 ? `Copied ${group.length} bricks.` : b.kind === 'npc' ? 'Copied the NPC.' : b.kind === 'waypoint' ? 'Copied the waypoint.' : 'Copied the brick.');
        ctx.setTool('place');
        break;
      }
      case 'lock':
        if (!b) return;
        if (ctx.state.lockMode === 'anchor') {
          const loose = b.anchored !== false; // becomes loose
          ctx.session.update(b.id, (d) => {
            if (loose) d.anchored = false;
            else delete d.anchored;
          });
          ctx.status(loose ? 'Loose: gravity will move it.' : 'Anchored.');
        } else {
          const wasLocked = !!b.locked;
          const done = ctx.session.update(b.id, (d) => {
            d.locked = !wasLocked;
          });
          if (!done) ctx.status(wasLocked ? 'Could not unlock that brick.' : 'Could not lock that brick.');
          else ctx.status(wasLocked ? 'Unlocked.' : 'Locked: players cannot pick it up or change it.');
        }
        break;
      case 'configure':
        if (!b) return;
        if (this.locked(b)) return lockedMsg();
        this.onConfigure?.(b);
        break;
      case 'move': {
        if (!b) return;
        if (this.locked(b)) return lockedMsg();
        const lifted = ctx.session.lift([b.id]);
        const stamp = makeStamp(lifted);
        this.moving = { lifted, stamp, target: null };
        break;
      }
      case 'stretch': {
        if (!b || !hit) return;
        if (isMarker(b)) return ctx.status(b.kind === 'npc' ? 'NPCs cannot be stretched: Configure sets their health, speed and patrol.' : 'Waypoints cannot be stretched.');
        if (this.locked(b)) return lockedMsg();
        const axis = hit.normal[0] !== 0 ? 0 : hit.normal[1] !== 0 ? 1 : 2;
        const sign = hit.normal[axis];
        this.stretching = { brick: b, axis, sign, start: hit.point.clone(), result: null };
        break;
      }
    }
    this.refresh();
  }

  /** A tool on every selected brick (clicked: one of them). False: nothing done (the usual click goes on). */
  private groupAction(clicked: Brick): boolean {
    const ctx = this.ctx;
    const all = this.selectedBricks();
    const free = all.filter((x) => !this.locked(x));
    // (the Lock tool works on locked bricks: that is how they are unlocked)
    if (!free.length && this.current !== 'lock') {
      ctx.status('Those bricks are locked.');
      return true;
    }
    switch (this.current) {
      case 'move': {
        const lifted = ctx.session.lift(free.map((x) => x.id));
        this.moving = { lifted, stamp: makeStamp(lifted), target: null };
        this.refresh();
        return true;
      }
      case 'delete': {
        const f = this.frameOf(clicked);
        if (ctx.session.remove(free.map((x) => x.id))) {
          ctx.onDeleted?.(clicked, f);
          ctx.status(`Deleted ${free.length} bricks.`);
          this.selection.clear();
          this.selectionChanged();
        }
        return true;
      }
      case 'paint': {
        const color = ctx.state.color;
        const opacity = ctx.state.opacity;
        ctx.session.batch([], free.map((x) => [x.id, (d: BrickData) => {
          d.color = color;
          d.opacity = opacity;
        }] as [number, (d: BrickData) => void]));
        ctx.status(`Painted ${free.length} bricks.`);
        return true;
      }
      case 'lock': {
        if (ctx.state.lockMode === 'anchor') {
          const loose = clicked.anchored !== false;
          ctx.session.batch([], all.map((x) => [x.id, (d: BrickData) => {
            if (loose) d.anchored = false;
            else delete d.anchored;
          }] as [number, (d: BrickData) => void]));
          ctx.status(loose ? `${all.length} bricks loose.` : `${all.length} bricks anchored.`);
        } else {
          const lock = !clicked.locked;
          ctx.session.batch([], all.map((x) => [x.id, (d: BrickData) => {
            d.locked = lock;
          }] as [number, (d: BrickData) => void]));
          ctx.status(lock ? `Locked ${all.length} bricks.` : `Unlocked ${all.length} bricks.`);
        }
        return true;
      }
      case 'copy': {
        this.stamp = anchorCopiedSpecials(makeStamp(all));
        ctx.status(`Copied ${all.length} bricks.`);
        ctx.setTool('place');
        return true;
      }
    }
    return false;
  }

  /** The brick under the cursor now (null: nothing, or a figure). */
  hoverBrick(): Brick | null {
    return this.lastFigure ? null : (this.lastHit?.brick ?? null);
  }

  pointerUp() {
    const ctx = this.ctx;
    if (this.moving) {
      const m = this.moving;
      this.moving = null;
      if (!ctx.session.drop(m.lifted, m.target)) ctx.status('Move cancelled.');
    }
    if (this.stretching) {
      const s = this.stretching;
      this.stretching = null;
      if (s.result) {
        const r = s.result;
        if (!ctx.session.update(s.brick.id, (d) => Object.assign(d, r))) ctx.status('Something is in the way.');
      } else if (s.blocked) ctx.status('Something is in the way.');
    }
    if (this.pulling) {
      const p = this.pulling;
      this.pulling = null;
      if (p.result) {
        const r = p.result;
        const ok = ctx.session.update(p.brick.id, (d) => {
          d.x = r.x;
          d.y = r.y;
          d.z = r.z;
        });
        if (!ok) ctx.status('Something is in the way.');
      } else if (p.blocked) ctx.status('Something is in the way.');
    }
    this.gizmo.setActive(-1);
    this.refresh();
  }

  /** Esc, a tool change or play mode: put a dragged brick back, and drop the selection. */
  cancelDrag() {
    if (this.moving) {
      this.ctx.session.drop(this.moving.lifted, null);
      this.moving = null;
    }
    this.stretching = null;
    this.pulling = null;
    this.ghost.hide();
    this.deselect();
  }

  get dragging() {
    return !!(this.moving || this.stretching || this.pulling);
  }

  /** How far along `axis` (world units) the mouse ray has dragged from `start`. */
  private axisDist(start: THREE.Vector3, axis: number, ray = this.lastRay): number {
    // closest point on the drag axis to the mouse ray
    const axisDir = new THREE.Vector3();
    axisDir.setComponent(axis, 1);
    const w0 = start.clone().sub(ray.origin);
    const d = ray.direction;
    const a = axisDir.dot(axisDir);
    const bb = axisDir.dot(d);
    const c = d.dot(d);
    const dd = axisDir.dot(w0);
    const e = d.dot(w0);
    const den = a * c - bb * bb;
    const t = Math.abs(den) < 1e-6 ? 0 : (bb * e - c * dd) / den;
    return t;
  }

  /** The drag step on a world axis (world units): see stepFor; Alt held gives 0.2. */
  private step(b: BrickData, axis: number): number {
    return this.fineSnap ? 0.2 : stepFor(b, axis);
  }

  private previewPull() {
    const p = this.pulling!;
    const ctx = this.ctx;
    const st = this.step(p.brick, p.axis);
    const dist = Math.round(this.axisDist(p.start, p.axis, this.rayFor(p.brick)) / st) * st;
    // in grid units (studs, plates up)
    const delta = p.axis === 1 ? dist / PLATE_HEIGHT : dist;
    const r = cloneBrickData(p.brick);
    if (p.axis === 0) r.x += delta;
    else if (p.axis === 1) r.y += delta;
    else r.z += delta;
    Object.assign(r, cloneBrickData(r));
    const moved = Math.abs(dist) > 1e-6;
    const frame = this.frameOf(p.brick);
    const valid = moved && (r.y >= 0 || !!frame) && ctx.session.fits(r, p.brick.id);
    p.result = valid ? r : null;
    p.blocked = moved && !valid;
    if (moved) this.ghost.show([{ ...r, x: 0, y: 0, z: 0 }], [r.x, r.y, r.z], valid, frame);
    this.gizmo.setBox(r);
    const unit = p.axis === 1 ? 'plates' : 'studs';
    const shown = Math.round(delta * 10) / 10;
    ctx.status(!moved ? 'Pull an arrow to move the brick.' : `${valid ? 'Move' : 'Blocked:'} ${shown > 0 ? '+' : ''}${shown} ${unit} along ${'XYZ'[p.axis]}`);
  }

  private previewStretch() {
    const s = this.stretching!;
    const ctx = this.ctx;
    const st = this.step(s.brick, s.axis);
    const delta = Math.round((this.axisDist(s.start, s.axis, this.rayFor(s.brick)) * s.sign) / st) * st;
    const result = stretched(s.brick, s.axis, s.sign, delta, this.fineSnap);
    const valid = !!result && ctx.session.fits(result, s.brick.id);
    s.result = valid ? result : null;
    s.blocked = !!result && !valid;
    const shown = result ?? cloneBrickData(s.brick);
    this.ghost.show([{ ...shown, x: 0, y: 0, z: 0 }], [shown.x, shown.y, shown.z], valid, this.frameOf(s.brick));
    if (this.gizmo.visible) this.gizmo.setBox(shown);
    ctx.status(`Size ${shown.sx} x ${shown.sz} studs, ${shown.sy} plates`);
  }
}

/** A figure hit as a brick hit on its spawner / waypoint brick (top face, at the point hit). */
function figureAsHit(f: FigureHit): Hit {
  const fb = fineBox(f.brick);
  const p = f.point;
  return {
    brick: f.brick,
    cell: [Math.floor(p.x), Math.floor(p.y / PLATE_HEIGHT), Math.floor(p.z)],
    normal: [0, 1, 0],
    point: p.clone(),
    t: f.t,
    plane: fb.y1,
    at: [p.x * 5, p.y * 5, p.z * 5],
    lattice: [fb.x0, fb.y0, fb.z0],
    studFace: false,
  };
}

/** True if a brick's sizes are whole studs and plates (no fine-grid part). */
const wholeSized = (b: BrickData) => Number.isInteger(b.sx) && Number.isInteger(b.sy) && Number.isInteger(b.sz);

/**
 * The default drag step (world units) for Stretch / Axis Stretch / Axis Pull along a world axis:
 * a stud across and a plate up, following a sideways part: along a slope's (or wheel's) local
 * height axis a plate, and along a box side that is not whole studs, a plate (or 0.2).
 */
export function stepFor(b: BrickData, axis: number): number {
  if (!isBox(b.type)) return worldAxisOf(b, 1) === axis ? PLATE_HEIGHT : 1;
  if (axis === 1) return PLATE_HEIGHT;
  const ext = fineSize(b)[axis];
  return ext % 5 === 0 ? 1 : ext % 2 === 0 ? PLATE_HEIGHT : 0.2;
}

/**
 * New brick data after dragging the face on `axis` (sign = which side) by `delta` world units
 * (a whole number of fine units). `fine`: boxes may take 0.2-stud sizes.
 */
export function stretched(b: Brick, axis: number, sign: number, delta: number, fine = false): BrickData | null {
  const fp = footprint(b);
  const dF = Math.round(delta * 5);
  let sx: number;
  let sy: number;
  let sz: number;
  if (b.type === 'ball') {
    const d = b.sx + delta;
    [sx, sy, sz] = constrainSize('ball', d, 0, d);
  } else if (b.type === 'wheel') {
    if (axis === worldAxisOf(b, 0)) [sx, sy, sz] = constrainSize('wheel', b.sx + delta, b.sy, b.sz);
    else [sx, sy, sz] = constrainSize('wheel', b.sx, 0, b.sz + delta);
  } else if (isBox(b.type)) {
    const nf = fineSize(b);
    nf[axis] += dF;
    [sx, sy, sz] = constrainSize(b.type, nf[0] / 5, nf[1] / 2, nf[2] / 5, fine || !wholeSized(b) || dF % (axis === 1 ? 2 : 5) !== 0);
  } else {
    // a slope: the local axis along this world axis grows (local sizes stay whole studs / plates)
    const li = [0, 1, 2].find((l) => worldAxisOf(b, l) === axis)!;
    const loc = [b.sx, b.sy, b.sz];
    loc[li] += li === 1 ? dF / 2 : dF / 5;
    [sx, sy, sz] = constrainSize(b.type, loc[0], loc[1], loc[2]);
  }
  const out = cloneBrickData(b);
  out.sx = sx;
  out.sy = sy;
  out.sz = sz;
  const after = footprint(out);
  if (sign < 0) {
    if (axis === 0) out.x = b.x + fp[0] - after[0];
    if (axis === 1) out.y = b.y + fp[1] - after[1];
    if (axis === 2) out.z = b.z + fp[2] - after[2];
  }
  const same = (u: number, v: number) => Math.abs(u - v) < 1e-6;
  if (same(after[0], fp[0]) && same(after[1], fp[1]) && same(after[2], fp[2])) return null;
  return cloneBrickData(out);
}

/**
 * Bricks connected to `start` through touching faces. Very large bricks (footprint of 256 studs
 * or more, i.e. baseplates) are neither copied nor walked through, so copying a house does not
 * copy the whole map.
 */
export function connectedGroup(world: World, start: Brick, limit = 2000): Brick[] {
  const seen = new Set<number>([start.id]);
  const out: Brick[] = [start];
  const isBase = (b: Brick) => {
    const [fx, , fz] = footprint(b);
    return fx * fz >= 256;
  };
  for (let i = 0; i < out.length && out.length < limit; i++) {
    // face neighbours only: touching with some area, not just an edge
    for (const { nb } of world.faceNeighbours(out[i])) {
      if (seen.has(nb.id) || isBase(nb)) continue;
      seen.add(nb.id);
      out.push(nb);
    }
  }
  return out;
}

export { Surface };
