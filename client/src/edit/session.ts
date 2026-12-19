/**
 * Edit session: the only way the world changes. Every edit is a transaction of add/remove
 * operations (an update is remove + add with the same id), which gives undo/redo for free and is
 * the same shape the collaborative op log will use in M5.
 */
import { Brick, BrickData, cloneBrickData } from '../world/brick';
import { World, brickBox } from '../world/world';
import { ChunkRenderer } from '../render/chunkRenderer';

/**
 * One change. `body`: the brick stays in its moving body (an update of a body brick: the add is its
 * new record in the body's frame). Without it, an add always puts the brick into the grid (a brick
 * picked off a body and dropped by the Mover, an undo after the body is gone...).
 */
export type Op = { k: 'add' | 'remove'; b: Brick; body?: true };

const copy = (b: Brick): Brick => ({ ...cloneBrickData(b), id: b.id });

/**
 * Bricks out of the grid in moving bodies (play-mode physics on the host, netplay's drawn bodies on
 * a member), which edits still reach: a brick of a driving car can be painted, deleted, picked up...
 * A body brick's record keeps the grid place it had when its body formed, so its body's bricks stay
 * a consistent grid build in the body's own frame (sizes and moves are checked there).
 */
export interface BodyStore {
  /** The record of a brick in a moving body, or undefined. */
  get(id: number): Brick | undefined;
  /** Take a brick out of its body (deleted, or picked up by the Mover). */
  remove(id: number): Brick | undefined;
  /** Change a brick in its body (paint, surfaces, settings, or its size / place in the body's frame). */
  replace(b: Brick): void;
  /** Would `b` fit among the other bricks of the body holding brick `id` (in the body's frame). */
  fits(id: number, b: BrickData): boolean;
}

export class EditSession {
  private undoStack: Op[][] = [];
  private redoStack: Op[][] = [];
  onChange: (() => void) | null = null;
  /** Bumped on every change; autosave compares against it. */
  revision = 0;
  /**
   * Watchers of bricks entering and leaving the world through edits (play-mode physics). Every edit
   * (a placement, a move, an undo, another player's operations...) comes between `begin()` and
   * `end()`, so a watcher can wait for the whole edit: a template placed during play is checked as
   * one build, not brick by brick.
   */
  readonly observers: { added?(b: Brick): void; removed?(b: Brick): void; reset?(): void; begin?(): void; end?(): void }[] = [];
  /** Moving bodies whose bricks edits can reach (see BodyStore). */
  readonly bodies: BodyStore[] = [];
  /** Ids for new bricks. Online every player draws from its own range (netplay), so ids never collide. */
  allocId: () => number = () => this.world.nextId++;
  /** Online: told about every change made here (an edit, an undo, a redo), as its operations in order. */
  onOps: ((ops: Op[]) => void) | null = null;
  private depth = 0;
  /** Body bricks removed in the current edit: a re-add of the same id (an update) changes them in their body. */
  private pendingBody = new Map<number, BodyStore>();

  constructor(
    readonly world: World,
    readonly renderer: ChunkRenderer,
  ) {}

  /** Run `fn` as one edit for the observers (nested calls join the outer one). */
  private edit<T>(fn: () => T): T {
    if (this.depth++ === 0) for (const o of this.observers) o.begin?.();
    try {
      return fn();
    } finally {
      if (--this.depth === 0) {
        // body bricks removed and not put back: they leave their bodies
        const gone = [...this.pendingBody];
        this.pendingBody.clear();
        for (const [id, st] of gone) st.remove(id);
        for (const o of this.observers) o.end?.();
      }
    }
  }

  private bodyStore(id: number): BodyStore | undefined {
    return this.bodies.find((s) => s.get(id));
  }

  /** A brick's record: in the grid, or in a moving body. */
  record(id: number): Brick | undefined {
    return this.world.bricks.get(id) ?? this.bodyStore(id)?.get(id);
  }

  /** True if the brick is in a moving body (out of the grid). */
  inBody(id: number): boolean {
    return !this.world.bricks.has(id) && !!this.bodyStore(id);
  }

  /** Would brick `b` (a change to brick `id`, or a new one) fit: in the grid, or in its body's frame. */
  fits(b: BrickData, id: number | null, ignore?: Set<number>): boolean {
    if (id !== null && this.inBody(id)) return this.bodyStore(id)!.fits(id, b);
    return this.world.fits(brickBox(b), ignore ?? (id !== null ? new Set([id]) : undefined));
  }

  private applyOp(op: Op) {
    if (op.k === 'add') {
      const b = copy(op.b);
      const st = this.pendingBody.get(b.id) ?? (this.world.bricks.has(b.id) ? undefined : this.bodyStore(b.id));
      this.pendingBody.delete(b.id);
      if (st && op.body && st.get(b.id)) {
        // a brick of a moving body: changed there
        st.replace(b);
        return;
      }
      // going into the grid: out of its body first
      if (st?.get(b.id)) st.remove(b.id);
      // (online, another player may have put a brick with this id back already: replace it)
      const old = this.world.bricks.has(b.id) ? this.world.remove(b.id) : undefined;
      if (old) {
        this.renderer.removed(old);
        for (const o of this.observers) o.removed?.(old);
      }
      this.world.insert(b);
      this.renderer.inserted(op.b);
      for (const o of this.observers) o.added?.(b);
    } else {
      const b = this.world.remove(op.b.id);
      if (b) {
        this.renderer.removed(b);
        for (const o of this.observers) o.removed?.(b);
      } else {
        const st = this.bodyStore(op.b.id);
        if (st) this.pendingBody.set(op.b.id, st);
      }
    }
  }

  private commit(ops: Op[]) {
    if (ops.length === 0) return;
    this.undoStack.push(ops);
    if (this.undoStack.length > 500) this.undoStack.shift();
    this.redoStack.length = 0;
    this.changed();
    this.onOps?.(ops);
  }

  /**
   * Operations from another player (online): applied as they are, kept off this player's undo and
   * redo, and not reported back. An add over a brick with the same id replaces it.
   */
  applyRemote(ops: Op[]) {
    if (!ops.length) return;
    this.edit(() => {
      for (const op of ops) this.applyOp(op);
    });
    this.changed();
  }

  /**
   * Operations from level scripts (script/host.ts): applied like another player's (kept off undo and
   * redo), but reported (onOps), so online they reach the other players as the host's edits.
   */
  applyScripted(ops: Op[]) {
    if (!ops.length) return;
    this.edit(() => {
      for (const op of ops) this.applyOp(op);
    });
    this.changed();
    this.onOps?.(ops);
  }

  /** Take back operations made here that the host refused (online): applied in reverse, dropped from undo. */
  revert(ops: Op[]) {
    const inv: Op[] = [];
    for (let i = ops.length - 1; i >= 0; i--) inv.push({ k: ops[i].k === 'add' ? 'remove' : 'add', b: ops[i].b, ...(ops[i].body ? { body: true } : {}) });
    this.applyRemote(inv);
    const last = this.undoStack[this.undoStack.length - 1];
    if (last && last.length === ops.length && last.every((o, i) => o.k === ops[i].k && o.b.id === ops[i].b.id)) this.undoStack.pop();
  }

  /** Mark the level changed without a brick edit (settings), so it autosaves. */
  touch() {
    this.changed();
  }

  private changed() {
    this.revision++;
    this.onChange?.();
  }

  /** Place bricks if all of them fit. Returns the new bricks, or null if blocked. */
  place(datas: BrickData[]): Brick[] | null {
    for (const d of datas) if (!this.world.fits(brickBox(d))) return null;
    return this.edit(() => {
      const ops: Op[] = [];
      const out: Brick[] = [];
      for (const d of datas) {
        const b: Brick = { ...cloneBrickData(d), id: this.allocId() };
        const op: Op = { k: 'add', b };
        this.applyOp(op);
        ops.push(op);
        out.push(b);
      }
      this.commit(ops);
      return out;
    });
  }

  /**
   * New bricks and changes to existing ones as one undo step (bricks that do not fit and refused
   * changes are skipped). Returns the new bricks.
   */
  batch(adds: BrickData[], updates: [number, (b: BrickData) => void][] = []): Brick[] {
    return this.edit(() => {
      const ops: Op[] = [];
      const out: Brick[] = [];
      for (const d of adds) {
        if (!this.world.fits(brickBox(d))) continue;
        const b: Brick = { ...cloneBrickData(d), id: this.allocId() };
        const op: Op = { k: 'add', b };
        this.applyOp(op);
        ops.push(op);
        out.push(b);
      }
      for (const [id, fn] of updates) {
        const cur = this.record(id);
        if (!cur) continue;
        const next = cloneBrickData(cur);
        fn(next);
        const after: Brick = { ...cloneBrickData(next), id };
        if (!this.fits(after, id)) continue;
        const body = this.inBody(id) ? ({ body: true } as const) : {};
        const pair: Op[] = [
          { k: 'remove', b: copy(cur), ...body },
          { k: 'add', b: after, ...body },
        ];
        pair.forEach((o) => this.applyOp(o));
        ops.push(...pair);
      }
      this.commit(ops);
      return out;
    });
  }

  /**
   * Locked bricks refuse removal and changes, in edit and play mode alike: unlock first with the
   * Lock tool (baseplates start locked so they can't be grabbed by accident). Tests may turn it off.
   */
  enforceLocks = true;

  remove(ids: number[]): boolean {
    return this.edit(() => {
      const ops: Op[] = [];
      for (const id of ids) {
        const b = this.record(id);
        if (!b || (b.locked && this.enforceLocks)) continue;
        const op: Op = { k: 'remove', b: copy(b) };
        this.applyOp(op);
        ops.push(op);
      }
      this.commit(ops);
      return ops.length > 0;
    });
  }

  /**
   * Change one brick. `fn` edits a copy; the change is refused if the new box overlaps another
   * brick. A locked brick only takes changes to its lock and anchor flags (the Lock tool). A brick in
   * a moving body changes there (its box is checked against its body's other bricks).
   */
  update(id: number, fn: (b: BrickData) => void): boolean {
    const cur = this.record(id);
    if (!cur) return false;
    let next = cloneBrickData(cur);
    fn(next);
    next = cloneBrickData(next); // keep positions and sizes on the fine grid (canonical values)
    const flagsOnly = onlyFlagsChanged(cur, next);
    if (this.enforceLocks && cur.locked && next.locked && !flagsOnly) return false;
    // (locking or unlocking moves nothing: a brick that already overlaps another, such as a
    // template's baseplate under sunk scenery, can still be unlocked)
    if (!flagsOnly && !this.fits(next, id)) return false;
    const before = copy(cur);
    const after: Brick = { ...next, id };
    const body = this.inBody(id) ? ({ body: true } as const) : {};
    const ops: Op[] = [
      { k: 'remove', b: before, ...body },
      { k: 'add', b: after, ...body },
    ];
    this.edit(() => {
      ops.forEach((o) => this.applyOp(o));
      this.commit(ops);
    });
    return true;
  }

  /**
   * Take bricks out of the world while the Mover drags them (recorded by drop()). A brick of a moving
   * body comes out of its body: dropped, it goes into the grid like any other brick.
   */
  lift(ids: number[]): Brick[] {
    return this.edit(() => {
      const out: Brick[] = [];
      for (const id of ids) {
        const b = this.world.remove(id);
        if (b) {
          this.renderer.removed(b);
          out.push(b);
          for (const o of this.observers) o.removed?.(b);
          continue;
        }
        const fromBody = this.bodyStore(id)?.remove(id);
        if (fromBody) out.push(fromBody);
      }
      return out;
    });
  }

  /**
   * Put lifted bricks down at their new places (or back where they were) as one undoable move. A
   * brick picked off a moving body goes back to its place in the level if that is free, else it is
   * gone (recorded, so undo brings it back).
   */
  drop(lifted: Brick[], moved: BrickData[] | null): boolean {
    const target = moved && moved.every((d) => this.world.fits(brickBox(d))) ? moved : null;
    const put = (b: Brick) => {
      const c = copy(b);
      this.world.insert(c);
      this.renderer.inserted(b);
      for (const o of this.observers) o.added?.(c);
    };
    return this.edit(() => {
      if (!target) {
        const lost: Op[] = [];
        for (const b of lifted) {
          if (this.world.bricks.has(b.id) || !this.world.fits(brickBox(b))) lost.push({ k: 'remove', b: copy(b) });
          else put(b);
        }
        if (lost.length) this.commit(lost);
        return false;
      }
      const finals: Brick[] = lifted.map((b, i) => ({ ...cloneBrickData(target[i]), id: b.id }));
      for (const b of finals) put(b);
      this.commit([...lifted.map((b): Op => ({ k: 'remove', b: copy(b) })), ...finals.map((b): Op => ({ k: 'add', b: copy(b) }))]);
      return true;
    });
  }

  private playSnap: Map<number, Brick> | null = null;
  private playUndoDepth = 0;

  /** Play mode starts: remember the level exactly as edited. */
  beginPlay() {
    this.playSnap = new Map([...this.world.bricks].map(([id, b]) => [id, copy(b)]));
    this.playUndoDepth = this.undoStack.length;
  }

  /** True if any brick differs from when play started (bricks built, moved or destroyed in play). */
  playChanged(): boolean {
    const snap = this.playSnap;
    if (!snap) return false;
    if (snap.size !== this.world.bricks.size) return true;
    for (const b of this.world.bricks.values()) {
      const s = snap.get(b.id);
      if (!s || JSON.stringify(copy(s)) !== JSON.stringify(copy(b))) return true;
    }
    return false;
  }

  /** Play mode ends and its changes stay (they remain undoable step by step). */
  keepPlay() {
    this.playSnap = null;
  }

  /**
   * Play mode ends: put the level back exactly as it was when play started (bricks built, moved,
   * blasted or destroyed while playing are all undone), and drop the play-time undo steps.
   */
  endPlay() {
    const snap = this.playSnap;
    if (!snap) return;
    this.playSnap = null;
    const same = (a: Brick, b: Brick) => JSON.stringify(copy(a)) === JSON.stringify(copy(b));
    let changed = false;
    this.edit(() => {
      for (const b of [...this.world.bricks.values()]) {
        const s = snap.get(b.id);
        if (s && same(s, b)) continue;
        this.applyOp({ k: 'remove', b: copy(b) });
        changed = true;
      }
      for (const s of snap.values()) {
        if (this.world.bricks.has(s.id)) continue;
        this.applyOp({ k: 'add', b: copy(s) });
        changed = true;
      }
    });
    this.undoStack.length = Math.min(this.undoStack.length, this.playUndoDepth);
    this.redoStack.length = 0;
    if (changed) this.changed();
  }

  undo() {
    const ops = this.undoStack.pop();
    if (!ops) return false;
    const inv: Op[] = [];
    this.edit(() => {
      for (let i = ops.length - 1; i >= 0; i--) {
        const o = ops[i];
        const r: Op = { k: o.k === 'add' ? 'remove' : 'add', b: o.b, ...(o.body ? { body: true } : {}) };
        this.applyOp(r);
        inv.push(r);
      }
    });
    this.redoStack.push(ops);
    this.changed();
    this.onOps?.(inv);
    return true;
  }

  redo() {
    const ops = this.redoStack.pop();
    if (!ops) return false;
    this.edit(() => ops.forEach((o) => this.applyOp(o)));
    this.undoStack.push(ops);
    this.changed();
    this.onOps?.(ops);
    return true;
  }


  /** Swap in a whole new world's contents (new level, load). Clears history. */
  loadFrom(src: World) {
    this.world.clear();
    this.world.palette = src.palette;
    this.world.settings = structuredClone(src.settings); // includes the item rules
    this.world.npcSettings = { ...src.npcSettings };
    // (the tree's ref nodes point at brick ids, which insert() keeps)
    this.world.tree = src.tree.map((n) => JSON.parse(JSON.stringify(n)));
    for (const b of src.bricks.values()) this.world.insert(copy(b));
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.renderer.reset();
    for (const o of this.observers) o.reset?.();
    this.changed();
  }
}

/** True if `next` differs from `cur` only in the Lock tool's flags (locked, anchored). */
function onlyFlagsChanged(cur: BrickData, next: BrickData): boolean {
  const strip = (b: BrickData) => JSON.stringify({ ...cloneBrickData(b), locked: false, anchored: undefined });
  return strip(cur) === strip(next);
}
