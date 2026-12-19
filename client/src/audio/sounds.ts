/**
 * Sound player: Web Audio buffers loaded on first use from /sounds/<file>.ogg.
 *
 * Call it with a cue name from CUES (the game's own names, e.g. play('player/scream')) or with a raw
 * file path (play('weapons/blaster_shot_1')), or a list of files to pick one at random.
 *
 *   play('player/land', { volume: 0.5 })          one-shot, cue volume x 0.5
 *   play('weapon/explosion', { at: pos })         positional: quieter with distance, panned
 *   play('player/scream', { rate: [0.85, 1.2] })  random playback rate in a range
 *   const h = loop('weapon/rocket_flight', { at }); h.setPos(p); h.stop();
 *
 * The old signature play(name, volume, pitchJitter) still works. Every request is logged (soundLog),
 * even when there is no audio device, so headless tests can check which sounds were asked for.
 */
export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface PlayOpts {
  /** Multiplies the cue's volume. */
  volume?: number;
  /** Playback rate: a number, or a [min, max] range picked at random (overrides the cue's jitter). */
  rate?: number | [number, number];
  /** World position: distance attenuation and stereo pan against the listener. */
  at?: Vec3Like;
}

interface Cue {
  files: string[];
  volume: number;
  /** +/- random playback-rate jitter, or an explicit [min, max] range. */
  pitch: number | [number, number];
  /** Minimum ms between two plays of this cue (stops piles of identical sounds). */
  gap?: number;
  /** Mixer bus. */
  bus?: 'sfx' | 'ui';
}

const c = (files: string | string[], volume = 1, pitch: number | [number, number] = 0.06, gap = 25, bus: 'sfx' | 'ui' = 'sfx'): Cue => ({
  files: Array.isArray(files) ? files : [files],
  volume,
  pitch,
  gap,
  bus,
});
const n = (base: string, count: number) => Array.from({ length: count }, (_, i) => `${base}_${i + 1}`);

/** The game's sound names. Anyone may call play() with these. */
export const CUES: Record<string, Cue> = {
  // ---- player
  'player/jump': c(['player/jump_1'], 0.35, 0.08),
  'player/land': c('player/land_1', 0.5, 0.08, 60),
  'player/footstep': c(n('player/footstep', 4), 0.22, 0.1, 60),
  /** A scream in the style of the Wilhelm scream (not the original), CREDITS.md. Pitch varies a lot. */
  'player/scream': c('player/scream', 0.75, [0.85, 1.2], 200),
  'player/death': c(['player/death_breakapart_1', 'player/death_breakapart_2'], 0.7),
  /**
   * Hurt: the Character Setup flinch (the figure tapped on the title), for players and NPCs alike.
   * Callers keep it to a few a second per figure (lava hurts every step).
   */
  'player/hurt': c('physics/brick_hit_light_1', 0.5, 0.06, 30),
  /** An NPC's death scream: the player's scream played lower (callers pass the rate range per type). */
  'npc/scream': c('player/scream', 0.7, [0.6, 0.85], 60),
  'player/respawn': c(['player/spawn_1', 'player/spawn_2'], 0.5),
  'player/protect_end': c('ui/notify', 0.25, 0.02, 200, 'ui'),
  'player/stumble': c(['physics/brick_hit_heavy_1', 'physics/brick_hit_heavy_2'], 0.45),
  // ---- weapons
  'weapon/sword_swing': c(n('weapons/sword_swing', 3), 0.5),
  'weapon/saber_swing': c(n('weapons/saber_swing', 2), 0.5),
  'weapon/saber_ignite': c('weapons/saber_ignite', 0.45, 0.03),
  'weapon/saber_hum': c('weapons/saber_hum_loop', 0.12, 0),
  'weapon/equip': c('weapons/equip', 0.4),
  'weapon/reload_ready': c('weapons/reload_click', 0.3, 0.04, 100),
  'weapon/blaster_fire': c(n('weapons/blaster_shot', 3), 0.55),
  'weapon/bolt_hit': c(n('weapons/blaster_hit', 2), 0.4),
  'weapon/rocket_fire': c('weapons/rocket_launch', 0.8),
  'weapon/rocket_flight': c('weapons/rocket_flight_loop', 0.35, 0),
  'weapon/explosion': c(n('weapons/explosion', 3), 0.9, 0.08),
  // ---- melee against bricks
  'melee/sword_brick': c(n('weapons/sword_hit', 2), 0.6, 0.08, 80),
  'melee/saber_brick': c(['weapons/saber_clash_1', 'weapons/saber_clash_2'], 0.35, 0.1, 100),
  'melee/saber_burn': c('weapons/saber_burn', 0.35, 0.12, 100),
  // ---- bricks
  'brick/hit': c(['physics/brick_hit_light_1', 'physics/brick_hit_light_2'], 0.45, 0.1, 40),
  'brick/hit_heavy': c(['physics/brick_hit_heavy_1', 'physics/brick_hit_heavy_2'], 0.55, 0.1, 40),
  'brick/clatter': c(n('physics/brick_clatter', 3), 0.7, 0.06, 80),
  'brick/debris_land': c([...n('physics/brick_click', 3), 'physics/brick_hit_light_1', 'physics/brick_hit_light_2'], 0.4, 0.15, 30),
  'brick/break': c(n('physics/brick_break', 2), 0.6),
  // ---- building tools (editor and play mode)
  'build/place': c('build/place', 0.5, 0.06, 30),
  'build/delete': c(['build/delete_pop', 'build/delete_break'], 0.5),
  'build/move_pickup': c('build/move_pickup', 0.45),
  'build/move_drop': c('build/move_drop', 0.5),
  'build/move_cancel': c('build/move_drop', 0.25, 0.02),
  'build/paint': c('build/paint_spray', 0.4),
  'build/eyedrop': c('physics/brick_click_1', 0.4),
  'build/stretch_tick': c('build/stretch_ratchet', 0.2, 0.05, 50),
  'build/stretch_done': c('build/stretch_zip', 0.4),
  'build/surface': c('build/weld_click', 0.45),
  'build/weld': c('build/weld_clunk', 0.5),
  'build/copy': c('build/copy_sparkle', 0.4),
  'build/lock': c('build/lock', 0.45),
  'build/unlock': c('build/unlock', 0.45),
  'build/anchor': c('build/weld_clunk', 0.4),
  'build/rotate': c('physics/brick_click_2', 0.35),
  'build/undo': c('physics/brick_click_3', 0.35, 0.02),
  'build/redo': c('physics/brick_click_3', 0.35, [1.15, 1.2]),
  // ---- special bricks (play/specialFx.ts)
  /** Gap 0: the whoosh plays at both ends of one teleport in the same instant. */
  'special/teleport': c('specials/teleport_whoosh', 0.5, 0.05, 0),
  'special/jumppad': c('specials/jumppad_boing', 0.5, 0.06, 80),
  'special/heal': c('specials/heal_chime', 0.45, 0.02, 200),
  'special/heal_ready': c('specials/heal_ready', 0.3, 0.04, 100),
  'special/pickup': c('specials/pickup_take', 0.4, 0.03, 100),
  'special/pickup_return': c('specials/pickup_return', 0.35, 0.04, 50),
  'special/sit': c('specials/seat_sit', 0.55, 0.06, 100),
  'special/stand': c('specials/seat_stand', 0.45, 0.06, 100),
  'special/spawn': c('specials/spawn_pad', 0.35, 0.03, 200),
  /** Loop while the player touches lava. */
  'special/lava_burn': c('specials/lava_sizzle_loop', 0.4, 0),
  /** Ambient loops near water and lava bodies. */
  'ambient/water': c('specials/water_loop', 0.35, 0),
  'ambient/lava': c('specials/lava_loop', 0.4, 0),
  // ---- Capture the Flag (play/ctf.ts): our own tones, synthesised here (no sound files)
  'ctf/take': c('synth:take', 0.5, 0, 150),
  'ctf/drop': c('synth:drop', 0.45, 0, 150),
  'ctf/return': c('synth:return', 0.45, 0, 150),
  'ctf/capture': c('synth:capture', 0.55, 0, 300),
  'ctf/win': c('synth:win', 0.55, 0, 500),
  // ---- interface
  'ui/click': c('ui/button_click', 0.3, 0.02, 30, 'ui'),
  'ui/hover': c('ui/hover_tick', 0.12, 0.02, 30, 'ui'),
  'ui/menu_open': c('ui/menu_open', 0.3, 0.02, 30, 'ui'),
  'ui/menu_close': c('ui/menu_close', 0.25, 0.02, 30, 'ui'),
  'ui/hotbar': c('ui/hover_tick', 0.35, 0.03, 30, 'ui'),
  'ui/error': c('ui/error_buzz', 0.25, 0.02, 150, 'ui'),
  'ui/notify': c('ui/notify', 0.3, 0.02, 100, 'ui'),
};

// ------------------------------------------------------------------ engine

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let ctxFailed = false;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
let volume = 1;
const lastPlayed = new Map<string, number>();
let voices = 0;
const MAX_VOICES = 24;

const listener = { x: 0, y: 0, z: 0, rx: 1, rz: 0 };
/** Distance (studs) at which a positional sound is at half volume. */
const HALF_DIST = 28;

/**
 * The game's audio must never interrupt what the player is already listening to (a music app, a
 * video, a stream). Web Audio does not take the phone's audio focus the way an <audio> element
 * does, so all game audio, music included, goes through this one context. iOS (Safari 16.4+) is
 * told the page's audio is 'ambient': it mixes with other apps' audio instead of pausing them.
 */
function mixWithOtherAudio() {
  try {
    const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (s) s.type = 'ambient';
  } catch {
    /* not supported */
  }
}

/** While the page is hidden (another app or tab in front) the game makes no sound at all. */
let pausedByHide = false;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.visibilityState === 'hidden') {
      if (ctx.state === 'running') {
        pausedByHide = true;
        void ctx.suspend();
      }
    } else if (pausedByHide) {
      pausedByHide = false;
      void ctx.resume();
    }
  });
}

/** The shared AudioContext (null where Web Audio is unavailable); the music player uses it too. */
export function audioContext(): AudioContext | null {
  return audio();
}

function audio(): AudioContext | null {
  if (ctx || ctxFailed) return ctx;
  mixWithOtherAudio();
  try {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.6 * volume;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
    ctxFailed = true;
  }
  return ctx;
}

function load(file: string): Promise<AudioBuffer | null> {
  let p = buffers.get(file);
  if (!p) {
    const a = audio();
    p = a && file.startsWith('synth:')
      ? Promise.resolve(synthBuffer(a, file.slice(6)))
      : a
      ? fetch(`${import.meta.env.BASE_URL}sounds/${file}.ogg`)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
          .then((b) => a.decodeAudioData(b))
          .catch(() => null)
      : Promise.resolve(null);
    buffers.set(file, p);
  }
  return p;
}

// ------------------------------------------------------------------ synthesised cues

/** A note: start (s), length (s), frequency (Hz), level, wave. */
type Note = [number, number, number, number, 'sq' | 'tri' | 'sin'];
const SYNTH: Record<string, { len: number; notes: Note[]; thump?: boolean }> = {
  // two quick rising blips
  take: { len: 0.32, notes: [[0, 0.1, 784, 0.5, 'sq'], [0.09, 0.2, 1175, 0.5, 'sq']] },
  // a falling blip over a soft thump
  drop: { len: 0.4, notes: [[0, 0.12, 587, 0.45, 'tri'], [0.1, 0.25, 392, 0.45, 'tri']], thump: true },
  // three descending chime notes
  return: { len: 0.6, notes: [[0, 0.3, 1319, 0.4, 'sin'], [0.1, 0.3, 988, 0.4, 'sin'], [0.2, 0.38, 784, 0.4, 'sin']] },
  // a rising arpeggio, the top note held
  capture: { len: 1.0, notes: [[0, 0.12, 523, 0.4, 'sq'], [0.1, 0.12, 659, 0.4, 'sq'], [0.2, 0.12, 784, 0.4, 'sq'], [0.3, 0.6, 1047, 0.45, 'sq'], [0.3, 0.6, 523, 0.25, 'tri']] },
  // a short fanfare
  win: {
    len: 1.6,
    notes: [[0, 0.15, 523, 0.4, 'sq'], [0.15, 0.15, 523, 0.4, 'sq'], [0.3, 0.15, 523, 0.4, 'sq'], [0.45, 0.4, 698, 0.45, 'sq'], [0.85, 0.15, 659, 0.4, 'sq'], [1.0, 0.55, 784, 0.45, 'sq'], [1.0, 0.55, 392, 0.25, 'tri']],
  },
};

function synthBuffer(a: AudioContext, name: string): AudioBuffer | null {
  const def = SYNTH[name];
  if (!def) return null;
  const sr = a.sampleRate;
  const n = Math.ceil(def.len * sr);
  const buf = a.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  for (const [t0, len, f, lvl, wave] of def.notes) {
    const i0 = Math.floor(t0 * sr);
    const m = Math.min(n - i0, Math.floor(len * sr));
    for (let i = 0; i < m; i++) {
      const t = i / sr;
      const ph = (t * f) % 1;
      const w = wave === 'sq' ? (ph < 0.5 ? 1 : -1) * 0.6 : wave === 'tri' ? 4 * Math.abs(ph - 0.5) - 1 : Math.sin(ph * Math.PI * 2) + 0.3 * Math.sin(ph * Math.PI * 6);
      // short attack, exponential decay, short release
      const env = Math.min(1, t / 0.005) * Math.exp(-t * (wave === 'sin' ? 6 : 3)) * Math.min(1, (len - t) / 0.02);
      d[i0 + i] += w * env * lvl * 0.5;
    }
  }
  if (def.thump) for (let i = 0; i < Math.min(n, sr * 0.15); i++) d[i] += Math.sin((i / sr) * Math.PI * 2 * (90 - i / sr * 300)) * Math.exp(-(i / sr) * 25) * 0.5;
  for (let i = 0; i < n; i++) d[i] = Math.max(-1, Math.min(1, d[i]));
  return buf;
}

// ------------------------------------------------------------------ test instrumentation

export interface SoundRequest {
  name: string;
  file: string;
  volume: number;
  rate: number;
  t: number;
  loop?: boolean;
  /** A loop started with loop() was stopped (logged under the loop's name). */
  stop?: boolean;
  /** Asked for too soon after the same cue (in real time) and not played. */
  dropped?: boolean;
}
const log: SoundRequest[] = [];
const listeners: ((r: SoundRequest) => void)[] = [];
/** Every sound asked for (newest last, capped). Tests read this. */
export function soundLog(): SoundRequest[] {
  return log;
}
export function clearSoundLog() {
  log.length = 0;
}
/** Be told about every sound request (tests, debug overlays). */
export function onSound(fn: (r: SoundRequest) => void) {
  listeners.push(fn);
}
function record(r: SoundRequest) {
  log.push(r);
  if (log.length > 500) log.splice(0, log.length - 500);
  for (const f of listeners) f(r);
}

// ------------------------------------------------------------------ public API

/** Where the ears are (camera position) and which way is right (for panning). */
export function setListener(pos: Vec3Like, rightX: number, rightZ: number) {
  listener.x = pos.x;
  listener.y = pos.y;
  listener.z = pos.z;
  const l = Math.hypot(rightX, rightZ) || 1;
  listener.rx = rightX / l;
  listener.rz = rightZ / l;
}

function spatial(at: Vec3Like | undefined): { gain: number; pan: number } {
  if (!at) return { gain: 1, pan: 0 };
  const dx = at.x - listener.x;
  const dy = at.y - listener.y;
  const dz = at.z - listener.z;
  const d = Math.hypot(dx, dy, dz);
  const gain = 1 / (1 + (d / HALF_DIST) * (d / HALF_DIST));
  const pan = d > 0.5 ? Math.max(-1, Math.min(1, ((dx * listener.rx + dz * listener.rz) / d) * 0.7)) : 0;
  return { gain, pan };
}

function resolve(name: string | string[]): { key: string; cue: Cue } {
  if (Array.isArray(name)) return { key: name.join('|'), cue: c(name, 1, 0.06, 0) };
  return { key: name, cue: CUES[name] ?? c(name, 1, 0.06, 0) };
}

function pickRate(cue: Cue, o: PlayOpts): number {
  const r = o.rate ?? cue.pitch;
  if (typeof r === 'number') return o.rate !== undefined ? r : 1 + (Math.random() * 2 - 1) * r;
  return r[0] + Math.random() * (r[1] - r[0]);
}

/**
 * Play a cue or file once. play(name, opts) or the old play(name, volume, pitchJitter).
 * Returns false when the request was dropped (same cue too soon, too many voices).
 */
export function play(name: string | string[], opts: PlayOpts | number = {}, pitchJitter?: number): boolean {
  const o: PlayOpts = typeof opts === 'number' ? { volume: opts } : opts;
  const { key, cue: base } = resolve(name);
  const cue = typeof opts === 'number' && pitchJitter !== undefined ? { ...base, pitch: pitchJitter } : base;
  const now = performance.now();
  const file = cue.files[Math.floor(Math.random() * cue.files.length)];
  if (cue.gap && now - (lastPlayed.get(key) ?? -1e9) < cue.gap) {
    record({ name: key, file, volume: 0, rate: 1, t: now, dropped: true });
    return false;
  }
  lastPlayed.set(key, now);
  const rate = pickRate(cue, o);
  const sp = spatial(o.at);
  const volume = cue.volume * (o.volume ?? 1) * sp.gain;
  record({ name: key, file, volume, rate, t: now });
  if (volume < 0.003 || voices >= MAX_VOICES) return false;
  const a = audio();
  if (!a || !master) return true;
  if (a.state === 'suspended' && !document.hidden) void a.resume();
  voices++;
  void load(file).then((buf) => {
    if (!buf || !master) {
      voices--;
      return;
    }
    const src = a.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = a.createGain();
    g.gain.value = volume;
    let node: AudioNode = src.connect(g);
    if (sp.pan !== 0 && a.createStereoPanner) {
      const p = a.createStereoPanner();
      p.pan.value = sp.pan;
      node = node.connect(p);
    }
    node.connect(master);
    src.onended = () => voices--;
    src.start();
  });
  return true;
}

export interface LoopHandle {
  setPos(at: Vec3Like): void;
  setVolume(v: number): void;
  stop(fade?: number): void;
}

/** Start a looping cue. Keep the handle; call stop() when done. */
export function loop(name: string, opts: PlayOpts = {}): LoopHandle {
  const { key, cue } = resolve(name);
  const file = cue.files[0];
  let at = opts.at;
  let vol = opts.volume ?? 1;
  let stopped = false;
  let src: AudioBufferSourceNode | null = null;
  let g: GainNode | null = null;
  let pan: StereoPannerNode | null = null;
  const rate = pickRate(cue, opts);
  record({ name: key, file, volume: cue.volume * vol, rate, t: performance.now(), loop: true });
  const level = () => cue.volume * vol * spatial(at).gain;
  const a = audio();
  if (a && master) {
    if (a.state === 'suspended' && !document.hidden) void a.resume();
    void load(file).then((buf) => {
      if (!buf || !master || stopped) return;
      src = a.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = rate;
      g = a.createGain();
      g.gain.value = level();
      pan = a.createStereoPanner ? a.createStereoPanner() : null;
      if (pan) {
        pan.pan.value = spatial(at).pan;
        src.connect(g).connect(pan).connect(master);
      } else src.connect(g).connect(master);
      src.start();
    });
  }
  const update = () => {
    if (!g || !a) return;
    g.gain.setTargetAtTime(level(), a.currentTime, 0.03);
    if (pan) pan.pan.setTargetAtTime(spatial(at).pan, a.currentTime, 0.03);
  };
  return {
    setPos(p) {
      at = { x: p.x, y: p.y, z: p.z };
      update();
    },
    setVolume(v) {
      vol = v;
      update();
    },
    stop(fade = 0.08) {
      if (stopped) return;
      stopped = true;
      record({ name: key, file, volume: 0, rate, t: performance.now(), stop: true });
      if (src && g && a) {
        g.gain.setTargetAtTime(0, a.currentTime, fade / 3);
        src.stop(a.currentTime + fade);
      }
    },
  };
}

/** Warm the cache so the first shot isn't silent (cue names or files). */
const lastHurt = new Map<string, number>();
/**
 * A figure was hurt: the hurt sound at `at`, at most four times a second per figure (`who`), so
 * lava (damage every step) does not machine-gun it. Returns whether it played.
 */
export function hurtSound(who: string, at: Vec3Like, volume = 1): boolean {
  const now = performance.now();
  if (now - (lastHurt.get(who) ?? -1e9) < 250) return false;
  lastHurt.set(who, now);
  if (lastHurt.size > 500) lastHurt.clear();
  return play('player/hurt', { at, volume });
}

export function preload(names: string[]) {
  for (const nm of names) for (const f of CUES[nm]?.files ?? [nm]) void load(f);
}

/** Overall sound effect volume, 0..1 (Options). */
export function setVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.value = 0.6 * volume;
}
