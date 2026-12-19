/**
 * Player options from the title screen's Options menu: graphics (the View menu's toggles), audio
 * and mouse. Stored in this browser. Graphics fields left undefined keep the game's defaults, so a
 * fresh profile (and every headless test) renders exactly as before.
 */

import { adoptTier, machineTier, tierGraphics } from '../render/machineTier';

export interface GraphicsOptions {
  look?: number;
  env?: number;
  shadows?: boolean;
  studs3d?: boolean;
  bevels?: boolean;
  perPixel?: boolean;
  vertexFog?: boolean;
  dither?: boolean;
  lowres?: boolean;
  /** Mirrors the editor's own reload-time key (octabrix.antialias). */
  antialias?: boolean;
  /** How far 3D studs reach (render/studs3d.ts STUD_DISTANCES); undefined = 'normal'. */
  studDistance?: 'near' | 'normal' | 'far' | 'unlimited';
}

export interface Options {
  musicVolume: number;
  musicMuted: boolean;
  soundVolume: number;
  /** Keep the music playing in the game (editor and play), not only on the title screen. Default off. */
  musicInGame?: boolean;
  /** Multiplier on mouse look speed (fly camera, play mode, orbiting). */
  mouseSensitivity: number;
  /** Planes: pushing forward (W) noses down, like a pilot's yoke. Default on. */
  invertFlight?: boolean;
  /** First person: show the arm holding the tool (the tool always shows). Default on. */
  showArm?: boolean;
  /** First person: field of view of the held tool / arm pass, degrees (50-90). */
  viewmodelFov?: number;
  /** Vertical field of view of the game camera in both views, degrees (60-110). */
  viewFov?: number;
  graphics: GraphicsOptions;
}

/** The camera's field of view before it was an option: the default, so nothing changes. */
export const DEFAULT_VIEW_FOV = 70;
export const DEFAULT_VIEWMODEL_FOV = 65;
export const VIEW_FOV_RANGE: [number, number] = [60, 110];
export const VIEWMODEL_FOV_RANGE: [number, number] = [50, 90];

/** The camera options with their defaults filled in and clamped to their ranges. */
export function cameraOptions(o: Options = loadOptions()) {
  const c = (v: number | undefined, d: number, r: [number, number]) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(r[1], Math.max(r[0], v)) : d);
  return {
    showArm: o.showArm ?? true,
    viewmodelFov: c(o.viewmodelFov, DEFAULT_VIEWMODEL_FOV, VIEWMODEL_FOV_RANGE),
    viewFov: c(o.viewFov, DEFAULT_VIEW_FOV, VIEW_FOV_RANGE),
  };
}

const KEY = 'octabrix.options.v1';
const AA_KEY = 'octabrix.antialias';

/**
 * Light defaults for old PCs: the Windows XP launcher opens the game with ?app=xp (or anyone with
 * ?lowspec=1). Only defaults: whatever the player sets in Options wins.
 */
export function lowSpec(): boolean {
  try {
    const q = new URLSearchParams(location.search);
    return q.get('app') === 'xp' || q.get('lowspec') === '1';
  } catch {
    return false;
  }
}

export function defaultOptions(): Options {
  const graphics: GraphicsOptions = lowSpec() ? tierGraphics('low') : {};
  return { musicVolume: 0.6, musicMuted: false, soundVolume: 1, mouseSensitivity: 1, graphics };
}

let cache: Options | null = null;
const listeners = new Set<(o: Options) => void>();

export function loadOptions(): Options {
  if (cache) return cache;
  const d = defaultOptions();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw) as Partial<Options>;
      cache = { ...d, ...o, graphics: { ...d.graphics, ...(o.graphics ?? {}) } };
    }
  } catch {
    /* defaults */
  }
  if (!cache) {
    cache = d;
    // a fresh profile: start from graphics that suit this machine (render/machineTier.ts), kept
    // as the player's own settings so the guess never changes under them later
    const tier = lowSpec() ? null : machineTier();
    if (tier && localStorage.getItem(AA_KEY) === null) {
      cache.graphics = { ...tierGraphics(tier) };
      adoptTier(tier);
      try {
        localStorage.setItem(KEY, JSON.stringify(cache));
        localStorage.setItem(AA_KEY, cache.graphics.antialias ? '1' : '0');
      } catch {
        /* storage off: defaults for this session only */
      }
    }
  }
  const aa = localStorage.getItem(AA_KEY);
  if (aa !== null) cache.graphics.antialias = aa === '1';
  return cache;
}

export function saveOptions(change: Partial<Options>) {
  const o = loadOptions();
  Object.assign(o, change);
  if (change.graphics) o.graphics = { ...change.graphics };
  if (o.graphics.antialias !== undefined) localStorage.setItem(AA_KEY, o.graphics.antialias ? '1' : '0');
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    /* storage full: keep for this session */
  }
  for (const l of listeners) l(o);
}

export function setGraphics(change: GraphicsOptions) {
  saveOptions({ graphics: { ...loadOptions().graphics, ...change } });
}

export function onOptions(fn: (o: Options) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
