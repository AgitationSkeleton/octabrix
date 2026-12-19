/**
 * Connection rules between touching bricks (research/physics.md §3.2), pure and grid-based.
 *
 * Two bricks connect across a face when their boxes touch face to face on the grid (area contact,
 * never just an edge; exact on the 0.2-stud fine grid, so tipped bricks join by their side studs) and the two surfaces at that face make a joint:
 *
 *   hinge or motor on either face    hinge / motor (a revolute joint about the hinge face's normal,
 *                                    pivoting at that face's centre, or at a wheel's / ball's axle)
 *   weld on either face              rigid
 *   studs + inlet, universal + any   rigid (snap)
 *   anything else                    none (contact only)
 *
 * Wheels and balls are round: their own studs and inlets never snap (they touch at a line), but a
 * weld, hinge or motor on either side still joins them. A slope's sloped face is treated as smooth.
 * Walk-through bricks (water, teleporters) never connect and are not physical at all.
 */
import { Brick, Face, PLATE_HEIGHT, Surface, footprint, localFaceOf, motorSpeed } from '../world/brick';
import type { World } from '../world/world';

/** Wheels and balls: a joint to one pivots at its axle. */
export const isRound = (b: Pick<Brick, 'type'>) => b.type === 'wheel' || b.type === 'ball';

export type EdgeKind = 'rigid' | 'hinge' | 'motor';

export interface Edge {
  a: number;
  b: number;
  kind: EdgeKind;
  /** Brick whose face is the hinge or motor (owns the spin direction); for rigid edges, a. */
  owner: number;
  /**
   * Joint point in world units (the grid placement both bricks had when the edge was found). Rigid
   * edges: the middle of the contact area. Hinge / motor: the centre of the hinge or motor face (one
   * joint per face, wherever the other brick touches it); when either brick is a wheel or ball, its
   * axle (centre) on the contact plane.
   */
  anchor: [number, number, number];
  /** Unit world axis of the contact face's normal, pointing from a to b. */
  axis: [number, number, number];
  /** Motor edges: the motor face's speed in rad/s (positive: the other part turns counter-clockwise seen looking at the face). */
  speed?: number;
}

export const FACE_DIRS: [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
const OPPOSITE = [Face.NX, Face.PX, Face.NY, Face.PY, Face.NZ, Face.PZ];

export function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** True for bricks that take part in physics at all. */
export function isPhysical(b: Pick<Brick, 'solid'>): boolean {
  return b.solid !== false;
}

export function isLoose(b: Pick<Brick, 'anchored'>): boolean {
  return b.anchored === false;
}

/** Local face of a non-box brick that points along a world face (rotation about Y only; see localFaceOf). */
export function localFace(rot: number, world: Face): Face {
  return localFaceOf({ type: 'slope', rot }, world);
}

/** The surface a brick shows on a world face, as far as joining goes. */
export function joinSurface(b: Brick, world: Face): Surface {
  const local = localFaceOf(b, world);
  const s = b.surfaces[local];
  if (s === Surface.Weld || s === Surface.Hinge || s === Surface.Motor) return s;
  if (b.type === 'wheel' || b.type === 'ball') return Surface.Smooth;
  if (b.type === 'slope' && local === Face.PZ) return Surface.Smooth;
  return s;
}

const snaps = (s: Surface) => s === Surface.Studs || s === Surface.Inlet || s === Surface.Universal;

/** What two touching surfaces make, and which side owns a hinge or motor (0 = a, 1 = b). */
export function pairKind(sa: Surface, sb: Surface): { kind: EdgeKind; owner: 0 | 1 } | null {
  if (sa === Surface.Hinge || sa === Surface.Motor) return { kind: sa === Surface.Motor ? 'motor' : 'hinge', owner: 0 };
  if (sb === Surface.Hinge || sb === Surface.Motor) return { kind: sb === Surface.Motor ? 'motor' : 'hinge', owner: 1 };
  if (sa === Surface.Weld || sb === Surface.Weld) return { kind: 'rigid', owner: 0 };
  if (!snaps(sa) || !snaps(sb)) return null;
  if (sa === Surface.Universal || sb === Surface.Universal) return { kind: 'rigid', owner: 0 };
  if ((sa === Surface.Studs && sb === Surface.Inlet) || (sa === Surface.Inlet && sb === Surface.Studs)) return { kind: 'rigid', owner: 0 };
  return null;
}

/**
 * Every connection of brick `b` to its grid neighbours in `world`, one edge per neighbour and face.
 * `accept` filters neighbours (e.g. only bricks still in the grid and physical).
 */
export function connectionsOf(world: World, b: Brick, accept: (nb: Brick) => boolean = isPhysical): Edge[] {
  if (!isPhysical(b)) return [];
  const [fx, fy, fz] = footprint(b);
  const out: Edge[] = [];
  // neighbours touching each face, with the contact rectangle (fine units, exact on the fine grid)
  for (const { nb, face, lo, hi } of world.faceNeighbours(b, (nb) => isPhysical(nb) && accept(nb))) {
    const f = face as Face;
    const d = FACE_DIRS[f];
    const pk = pairKind(joinSurface(b, f), joinSurface(nb, OPPOSITE[f]));
    if (!pk) continue;
    let c: number[];
    if (pk.kind === 'rigid') {
      // contact centre: middle of the overlap on the shared plane
      c = [((lo[0] + hi[0]) / 2) * 0.2, ((lo[1] + hi[1]) / 2) * 0.2, ((lo[2] + hi[2]) / 2) * 0.2];
    } else {
      // the joint pivots at the centre of the hinge / motor face, or at a round brick's axle
      const owner = pk.owner === 0 ? b : nb;
      const round = isRound(nb) ? nb : isRound(b) ? b : owner;
      c = brickCentre(round);
    }
    if (d[0] !== 0) c[0] = d[0] > 0 ? b.x + fx : b.x;
    if (d[1] !== 0) c[1] = (d[1] > 0 ? b.y + fy : b.y) * PLATE_HEIGHT;
    if (d[2] !== 0) c[2] = d[2] > 0 ? b.z + fz : b.z;
    const e: Edge = { a: b.id, b: nb.id, kind: pk.kind, owner: pk.owner === 0 ? b.id : nb.id, anchor: [c[0], c[1], c[2]], axis: [d[0], d[1], d[2]] };
    if (pk.kind === 'motor') {
      const owner = pk.owner === 0 ? b : nb;
      const wf = pk.owner === 0 ? f : OPPOSITE[f];
      e.speed = motorSpeed(owner, localFaceOf(owner, wf));
    }
    out.push(e);
  }
  return out;
}

/** Centre of a brick's box in world units. */
export function brickCentre(b: Brick): [number, number, number] {
  const [fx, fy, fz] = footprint(b);
  return [b.x + fx / 2, (b.y + fy / 2) * PLATE_HEIGHT, b.z + fz / 2];
}

/** Half extents of a brick's box in world units. */
export function brickHalf(b: Brick): [number, number, number] {
  const [fx, fy, fz] = footprint(b);
  return [fx / 2, (fy * PLATE_HEIGHT) / 2, fz / 2];
}
