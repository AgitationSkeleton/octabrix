/**
 * Automatic team setup for team games (team deathmatch and Capture the Flag), worked out at play
 * start from the level alone, so it is the same on every machine (online the host still sends its
 * result, netplay/netGame.ts). Nothing here changes the level: the result is a list of spawn team
 * overrides, extra ("virtual") spawn points and flag stands. Edit > Apply Team Setup to Level turns
 * it into real bricks (`applySetup`).
 *
 * Spawns, for N teams (team i = red, blue, green, yellow):
 *  - every team already has a spawn brick of its own: nothing changes;
 *  - otherwise the neutral spawns (and spawns of teams not in play) are grouped into natural
 *    clusters (spawns within a few studs of each other belong together), the clusters into one
 *    group per team that lacks spawns (farthest-point seeds, so groups end up far apart and far
 *    from the teams that do have spawns), and each group goes to one of those teams: west to east
 *    along the map's long axis for two teams, round the centre for three or four;
 *  - teams still without spawns get virtual spawn points: three spots on a wide flat floor, as far
 *    as possible from the other teams' spawns (two teams: the two ends of the map's long axis; three
 *    or four: round its edges), preferring spots a path leads to.
 *
 * Flag stands (CTF only): a team that has a flag stand brick of its own keeps it (the first by id).
 * Others get a virtual stand on a free 4 x 4 floor at the spawns' level, a few studs from the team's
 * spawn cluster, preferring the side away from the map's centre and a spot the spawns can walk to.
 */
import * as THREE from 'three';
import type { World } from '../world/world';
import { Brick, BrickData, PLATE_HEIGHT, Surface, footprint } from '../world/brick';
import { Col } from '../world/palette';
import { FLAG_TEAMS, TEAMS, defaultProps, prop } from '../world/specials';
import { findPath } from './npcPath';
import { gridBlockedAt } from './kinematic';

export interface SetupStand {
  team: number;
  /** Centre of the stand's top (where the flag pole stands), world units. */
  x: number;
  y: number;
  z: number;
  /** The flag stand brick, or null for a virtual one (auto setup). */
  brickId: number | null;
  /** 'team' or a hex colour. */
  color: string;
}

export interface SetupSpawn {
  team: number;
  /** Feet position. */
  x: number;
  y: number;
  z: number;
}

export interface TeamSetup {
  teams: number;
  ctf: boolean;
  /** One per team that has a place for its flag (CTF only), by team. */
  stands: SetupStand[];
  /** Spawn bricks given to a team for this game: [brick id, team index]. */
  spawnTeams: [number, number][];
  /** Spawn points that are not bricks. */
  virtualSpawns: SetupSpawn[];
}

const NO_FLOOR = new Set(['lava', 'water', 'jumppad', 'teleporter', 'healpad', 'pickup', 'spawn', 'flagstand', 'seat', 'npc', 'waypoint']);
/** Spawns closer than this (studs) belong to one cluster. */
const CLUSTER_GAP = 20;

interface P2 {
  x: number;
  z: number;
}
const dist2 = (a: P2, b: P2) => Math.hypot(a.x - b.x, a.z - b.z);

/** Team index (0..3) of a spawn brick's team prop, or -1 for neutral. */
export function spawnTeamIndex(b: Pick<Brick, 'kind' | 'props'>): number {
  return TEAMS.indexOf(prop<string>(b, 'team') as never) - 1;
}

/** Where a figure stands on a spawn brick (feet), as the spawn code puts it. */
export function spawnFeet(b: Brick): THREE.Vector3 {
  const [fx, fy, fz] = footprint(b);
  const top = b.solid === false ? b.y : b.y + fy;
  return new THREE.Vector3(b.x + fx / 2, top * PLATE_HEIGHT, b.z + fz / 2);
}

/** Centre of a flag stand brick's top. */
export function standTop(b: Brick): THREE.Vector3 {
  const [fx, fy, fz] = footprint(b);
  return new THREE.Vector3(b.x + fx / 2, (b.y + fy) * PLATE_HEIGHT, b.z + fz / 2);
}

interface Bounds {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  top: number;
}

function boundsOf(w: World): Bounds | null {
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity,
    top = 0;
  for (const b of w.bricks.values()) {
    const [fx, fy, fz] = footprint(b);
    x0 = Math.min(x0, b.x);
    z0 = Math.min(z0, b.z);
    x1 = Math.max(x1, b.x + fx);
    z1 = Math.max(z1, b.z + fz);
    top = Math.max(top, b.y + fy);
  }
  return x0 < x1 ? { x0, x1, z0, z1, top: Math.ceil(top) + 2 } : null;
}

/** Ground finder over one world, with the column heights cached. */
class Ground {
  private cache = new Map<number, number | null>();
  constructor(
    readonly w: World,
    readonly topPlate: number,
  ) {}

  /** Top of the highest solid brick in the one-stud column (x, z), or null when there is none. */
  col(x: number, z: number): number | null {
    const k = (x + 4096) * 8192 + (z + 4096);
    if (this.cache.has(k)) return this.cache.get(k)!;
    let v: number | null = this.w.groundHeight(x, z, x, z, this.topPlate);
    if (v === 0 && !this.w.brickAtPoint(x + 0.5, -0.1, z + 0.5)) v = null;
    this.cache.set(k, v);
    return v;
  }

  /**
   * A flat, plain floor of (2h x 2h) studs centred on (cx, cz) (whole studs), with `clear` studs of
   * room above it and nothing at all (not even walk-through bricks) in that room. Returns its height
   * (on the plate grid) or null.
   */
  flat(cx: number, cz: number, h: number, clear: number): number | null {
    const top = this.col(cx, cz);
    if (top === null || top < -40) return null;
    if (Math.abs(top / PLATE_HEIGHT - Math.round(top / PLATE_HEIGHT)) > 1e-6) return null;
    const pts = [-h, -1, 0, h - 1];
    for (const dx of pts)
      for (const dz of pts) {
        const t = this.col(cx + dx, cz + dz);
        if (t === null || Math.abs(t - top) > 1e-6) return null;
      }
    // plain floor: no lava, pads or other special bricks under it
    for (const [dx, dz] of [[0, 0], [-h, -h], [h - 1, -h], [-h, h - 1], [h - 1, h - 1]]) {
      const b = this.w.brickAtPoint(cx + dx + 0.5, top - 0.1, cz + dz + 0.5);
      if (!b || b.solid === false || (b.kind && NO_FLOOR.has(b.kind))) return null;
    }
    const yp = Math.round(top / PLATE_HEIGHT);
    let hit = false;
    this.w.queryBox({ x0: (cx - h) * 5, y0: yp * 2, z0: (cz - h) * 5, x1: (cx + h) * 5, y1: Math.round((top + clear) / 0.2), z1: (cz + h) * 5 }, () => {
      hit = true;
      return true;
    });
    if (hit) return null;
    return top;
  }
}

/** Single-link clusters of points (indices), in a stable order. */
function clusters(pts: P2[], gap: number): number[][] {
  const seen = new Array(pts.length).fill(false);
  const out: number[][] = [];
  for (let i = 0; i < pts.length; i++) {
    if (seen[i]) continue;
    const c = [i];
    seen[i] = true;
    for (let k = 0; k < c.length; k++)
      for (let j = 0; j < pts.length; j++)
        if (!seen[j] && dist2(pts[c[k]], pts[j]) <= gap) {
          seen[j] = true;
          c.push(j);
        }
    out.push(c.sort((a, b) => a - b));
  }
  return out;
}

const centroid = (pts: P2[]): P2 => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, z: pts.reduce((s, p) => s + p.z, 0) / pts.length });

/**
 * Order groups of points for teams: two (or with no centre to go round) along the main axis, more
 * by angle round the map's centre starting from the low end of the main axis.
 */
function orderForTeams(cs: P2[], centre: P2, axisX: boolean): number[] {
  const idx = cs.map((_, i) => i);
  if (cs.length <= 2) return idx.sort((a, b) => (axisX ? cs[a].x - cs[b].x : cs[a].z - cs[b].z) || a - b);
  const start = axisX ? Math.PI : -Math.PI / 2;
  const ang = (p: P2) => {
    let a = Math.atan2(p.z - centre.z, p.x - centre.x) - start;
    while (a < 0) a += Math.PI * 2;
    return a;
  };
  return idx.sort((a, b) => ang(cs[a]) - ang(cs[b]) || a - b);
}

export interface SetupOptions {
  /** Path search budget for the reachability checks (0 = skip them). */
  pathNodes?: number;
}

/** Work out the team setup for `teams` teams (0 = none) and CTF on / off. */
export function computeSetup(w: World, teams: number, ctf: boolean, opts: SetupOptions = {}): TeamSetup {
  const out: TeamSetup = { teams, ctf, stands: [], spawnTeams: [], virtualSpawns: [] };
  if (teams < 2) return out;
  const bounds = boundsOf(w);
  if (!bounds) return out;
  const pathNodes = opts.pathNodes ?? 2500;
  const g = new Ground(w, bounds.top);
  const centre: P2 = { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2 };
  const axisX = bounds.x1 - bounds.x0 >= bounds.z1 - bounds.z0;
  const size = Math.max(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0);

  // ---------------------------------------------------------------- spawns
  const spawns = [...w.specials.values()].filter((b) => b.kind === 'spawn').sort((a, b) => a.id - b.id);
  const feet = new Map(spawns.map((b) => [b.id, spawnFeet(b)]));
  /** Spawn feet per team (bricks and virtual). */
  const teamPts: THREE.Vector3[][] = Array.from({ length: teams }, () => []);
  const free: Brick[] = [];
  for (const b of spawns) {
    const t = spawnTeamIndex(b);
    if (t >= 0 && t < teams) teamPts[t].push(feet.get(b.id)!);
    else free.push(b);
  }
  let missing = [...Array(teams).keys()].filter((t) => teamPts[t].length === 0);
  if (missing.length && free.length) {
    const pts = free.map((b) => feet.get(b.id)!);
    const cl = clusters(pts, Math.max(CLUSTER_GAP, size * 0.08));
    const cc = cl.map((c) => centroid(c.map((i) => pts[i])));
    const fixed = [...Array(teams).keys()].filter((t) => teamPts[t].length).map((t) => centroid(teamPts[t]));
    const k = Math.min(missing.length, cl.length);
    // farthest-point seeds over the cluster centres, away from the teams that have spawns
    const seeds: number[] = [];
    for (let s = 0; s < k; s++) {
      let best = -1;
      let bestScore = -Infinity;
      for (let i = 0; i < cc.length; i++) {
        if (seeds.includes(i)) continue;
        const anchors = [...fixed, ...seeds.map((j) => cc[j])];
        const score = anchors.length ? Math.min(...anchors.map((a) => dist2(a, cc[i]))) : -(axisX ? cc[i].x : cc[i].z);
        if (score > bestScore + 1e-9) {
          bestScore = score;
          best = i;
        }
      }
      seeds.push(best);
    }
    // each cluster joins its nearest seed (a few rounds of k-means over the clusters)
    let centres = seeds.map((i) => cc[i]);
    let assign: number[] = [];
    for (let round = 0; round < 6; round++) {
      assign = cc.map((p) => {
        let bi = 0;
        for (let j = 1; j < centres.length; j++) if (dist2(p, centres[j]) < dist2(p, centres[bi]) - 1e-9) bi = j;
        // a cluster that sits by a team that already has spawns stays neutral
        const nearFixed = fixed.length ? Math.min(...fixed.map((f) => dist2(f, p))) : Infinity;
        return nearFixed < dist2(p, centres[bi]) && round === 5 ? -1 : bi;
      });
      centres = centres.map((c, j) => {
        const mine = cl.flatMap((c2, i) => (assign[i] === j ? c2.map((x) => pts[x]) : []));
        return mine.length ? centroid(mine) : c;
      });
    }
    const order = orderForTeams(centres, centre, axisX);
    // with teams already placed, give each group to the missing team whose usual corner it is
    // nearest to; otherwise in map order
    order.forEach((gi, n) => {
      const team = missing[n];
      cl.forEach((c, i) => {
        if (assign[i] !== gi) return;
        for (const x of c) {
          out.spawnTeams.push([free[x].id, team]);
          teamPts[team].push(pts[x]);
        }
      });
    });
    out.spawnTeams.sort((a, b) => a[0] - b[0]);
    missing = missing.filter((t) => teamPts[t].length === 0);
  }

  // virtual spawns for teams that still have none
  if (missing.length) {
    const cands: { x: number; z: number; y: number }[] = [];
    const inset = Math.min(8, size * 0.05);
    for (let x = Math.ceil(bounds.x0 + inset + 6); x <= bounds.x1 - inset - 6; x += 6)
      for (let z = Math.ceil(bounds.z0 + inset + 6); z <= bounds.z1 - inset - 6; z += 6) {
        const y = g.flat(x, z, 6, 7);
        if (y !== null && !gridBlockedAt(w, x, y + 0.01, z)) cands.push({ x, z, y });
      }
    for (const team of missing) {
      if (!cands.length) break;
      const placed = teamPts.filter((p) => p.length);
      const anchors = placed.map((p) => centroid(p));
      // other bases' floor height: a new base on the same level is fairer (3 studs of distance per stud of height)
      const level = placed.length ? placed.flat().reduce((s, p) => s + p.y, 0) / placed.flat().length : 0;
      const scored = cands.map((c) => ({
        c,
        // with nothing placed yet: the low end of the long axis (closest to the axis line)
        s: anchors.length ? Math.min(...anchors.map((a) => dist2(a, c))) - 3 * Math.abs(c.y - level) : -(axisX ? c.x : c.z) * 4 - Math.abs(axisX ? c.z - centre.z : c.x - centre.x),
      }));
      scored.sort((a, b) => b.s - a.s || a.c.x - b.c.x || a.c.z - b.c.z);
      let pick = scored[0].c;
      if (pathNodes > 0) {
        const from = teamPts.find((p) => p.length)?.[0];
        for (const { c } of scored.slice(0, 4)) {
          const at = new THREE.Vector3(c.x, c.y, c.z);
          if (!from || findPath(w, at, from, { maxNodes: pathNodes })?.complete || findPath(w, from, at, { maxNodes: pathNodes })?.complete) {
            pick = c;
            break;
          }
        }
      }
      // three spots across the flat floor, across the line to the centre
      const dx = centre.x - pick.x;
      const dz = centre.z - pick.z;
      const l = Math.hypot(dx, dz) || 1;
      const px = Math.round((-dz / l) * 4);
      const pz = Math.round((dx / l) * 4);
      for (const k of [-1, 0, 1]) {
        const v = { team, x: pick.x + 0.5 + k * px, y: pick.y, z: pick.z + 0.5 + k * pz };
        out.virtualSpawns.push(v);
        teamPts[team].push(new THREE.Vector3(v.x, v.y, v.z));
      }
    }
  }

  if (!ctf) return out;

  // ---------------------------------------------------------------- flag stands
  const standBricks = [...w.specials.values()].filter((b) => b.kind === 'flagstand').sort((a, b) => a.id - b.id);
  const taken: P2[] = [];
  for (let t = 0; t < teams; t++) {
    const b = standBricks.find((s) => prop<string>(s, 'team') === FLAG_TEAMS[t]);
    if (b) {
      const p = standTop(b);
      out.stands.push({ team: t, x: p.x, y: p.y, z: p.z, brickId: b.id, color: String(prop<string>(b, 'flagColor') ?? 'team') });
      taken.push(p);
    }
  }
  const others = [...w.specials.values()].filter((b) => b.kind !== 'spawn').map((b) => {
    const [fx, , fz] = footprint(b);
    return { x: b.x + fx / 2, z: b.z + fz / 2 };
  });
  for (let t = 0; t < teams; t++) {
    if (out.stands.some((s) => s.team === t)) continue;
    const pts = teamPts[t];
    if (!pts.length) continue;
    const c = centroid(pts);
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const away = { x: c.x - centre.x, z: c.z - centre.z };
    const al = Math.hypot(away.x, away.z) || 1;
    const cands: { x: number; z: number; y: number; s: number }[] = [];
    const R = 36;
    for (let dx = -R; dx <= R; dx += 2)
      for (let dz = -R; dz <= R; dz += 2) {
        const x = Math.round(c.x + dx);
        const z = Math.round(c.z + dz);
        const near = Math.min(...pts.map((p) => dist2(p, { x: x, z: z })));
        if (near < 5.5 || near > R) continue;
        if (others.some((o) => dist2(o, { x, z }) < 5) || taken.some((o) => dist2(o, { x, z }) < 20)) continue;
        // spawn bricks (6 x 6) keep a margin
        if (spawns.some((sb) => x + 3 > sb.x - 1 && x - 3 < sb.x + 7 && z + 3 > sb.z - 1 && z - 3 < sb.z + 7)) continue;
        const y = g.flat(x, z, 3, 10);
        if (y === null || Math.abs(y - cy) > 1.3) continue;
        // a few studs from the spawns, behind them (away from the centre) rather than in front
        const along = ((x - c.x) * away.x + (z - c.z) * away.z) / al;
        const s = Math.abs(near - 9) + (along < 0 ? -along * 0.25 : 0) + Math.abs(y - cy) * 2;
        cands.push({ x, z, y, s });
      }
    cands.sort((a, b) => a.s - b.s || a.x - b.x || a.z - b.z);
    if (!cands.length) continue;
    let pick = cands[0];
    if (pathNodes > 0) {
      const from = pts[0];
      for (const cnd of cands.slice(0, 6)) {
        if (findPath(w, from, new THREE.Vector3(cnd.x, cnd.y, cnd.z), { maxNodes: pathNodes })?.complete) {
          pick = cnd;
          break;
        }
      }
    }
    // a virtual stand stands on the floor; the flag sits where a placed stand's top would be
    out.stands.push({ team: t, x: pick.x, y: pick.y + 2 * PLATE_HEIGHT, z: pick.z, brickId: null, color: 'team' });
    taken.push(pick);
  }
  out.stands.sort((a, b) => a.team - b.team);
  return out;
}

/** The setup as bricks for the level (Edit > Apply Team Setup to Level): new bricks and spawn team changes. */
export function setupBricks(s: TeamSetup): { add: BrickData[]; retag: [number, string][] } {
  const add: BrickData[] = [];
  const S = Surface;
  for (const st of s.stands) {
    if (st.brickId !== null) continue;
    add.push({
      type: 'brick',
      x: Math.round(st.x - 2),
      y: Math.round(st.y / PLATE_HEIGHT) - 2,
      z: Math.round(st.z - 2),
      sx: 4,
      sy: 2,
      sz: 4,
      rot: 0,
      color: Col.DarkGray,
      opacity: 1,
      surfaces: [S.Smooth, S.Smooth, S.Smooth, S.Smooth, S.Smooth, S.Smooth],
      locked: false,
      anchored: true,
      kind: 'flagstand',
      props: { ...defaultProps('flagstand'), team: FLAG_TEAMS[st.team] },
    });
  }
  for (const v of s.virtualSpawns)
    add.push({
      type: 'brick',
      x: Math.round(v.x - 3),
      y: Math.round(v.y / PLATE_HEIGHT),
      z: Math.round(v.z - 3),
      sx: 6,
      sy: 3,
      sz: 6,
      rot: 0,
      color: Col.LightGray,
      opacity: 1,
      surfaces: [S.Weld, S.Weld, S.Smooth, S.Weld, S.Weld, S.Weld],
      locked: false,
      anchored: true,
      kind: 'spawn',
      props: { ...defaultProps('spawn'), team: FLAG_TEAMS[v.team] },
    });
  return { add: dedupeSpawns(add), retag: s.spawnTeams.map(([id, t]) => [id, FLAG_TEAMS[t]]) };
}

/** Virtual spawns are 4 studs apart; as 6 x 6 bricks only every other one fits. */
function dedupeSpawns(list: BrickData[]): BrickData[] {
  const out: BrickData[] = [];
  for (const b of list) {
    if (b.kind === 'spawn' && out.some((o) => o.kind === 'spawn' && Math.abs(o.x - b.x) < 6 && Math.abs(o.z - b.z) < 6 && o.y === b.y)) continue;
    out.push(b);
  }
  return out;
}

