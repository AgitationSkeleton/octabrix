/**
 * Graphics defaults that suit the machine. On a fresh profile the game guesses how strong the
 * computer is (GPU name, cores, memory, phone or PC) and picks one of three tiers; the tier only
 * fills in defaults, so anything the player sets in Options or the View menu wins.
 *
 * A guess from names can be wrong, so the first session also watches the frame rate for a few
 * seconds (see `FrameCheck`) and steps down one tier if the game runs slowly.
 *
 * Automated browsers (navigator.webdriver) get no tier unless the URL asks for one with
 * ?gfxtier=low|medium|high, so headless tests render as before.
 */

import type { GraphicsOptions } from '../menu/options';

export type Tier = 'low' | 'medium' | 'high';

const KEY = 'octabrix.gfxtier.v1';

interface Stored {
  tier: Tier;
  /** The GPU the tier was worked out for (for a bug report). */
  gpu: string;
  /** The first-session frame check has run. */
  checked?: boolean;
}

/** The defaults each tier brings. 'high' keeps the game's own defaults and adds anti-aliasing. */
export function tierGraphics(t: Tier): GraphicsOptions {
  if (t === 'low') return { shadows: false, studs3d: false, bevels: false, perPixel: false, antialias: false, studDistance: 'near' };
  if (t === 'medium') return { antialias: false, studDistance: 'near' };
  return { antialias: true };
}

export function lowerTier(t: Tier): Tier {
  return t === 'high' ? 'medium' : 'low';
}

function forced(): Tier | null {
  try {
    const v = new URLSearchParams(location.search).get('gfxtier');
    return v === 'low' || v === 'medium' || v === 'high' ? v : null;
  } catch {
    return null;
  }
}

function automated(): boolean {
  return typeof navigator !== 'undefined' && navigator.webdriver === true;
}

/** The GPU's name as WebGL reports it ('' when unknown). */
export function gpuName(): string {
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return 'none';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return `${name}|${maxTex}`;
  } catch {
    return '';
  }
}

export interface MachineInfo {
  gpu: string;
  cores: number;
  memoryGB: number;
  mobile: boolean;
}

/** Work out a tier from what the browser tells us (pure: unit-testable). */
export function guessTier(m: MachineInfo): Tier {
  const [name = '', texStr = '0'] = m.gpu.split('|');
  const g = name.toLowerCase();
  const maxTex = Number(texStr) || 0;
  if (m.gpu === 'none') return 'low';
  // software rendering: the CPU draws everything
  if (/swiftshader|llvmpipe|softpipe|basic render|gdi generic|software/.test(g)) return 'low';
  if (maxTex && maxTex < 4096) return 'low';
  if ((m.cores && m.cores <= 2) || (m.memoryGB && m.memoryGB <= 2)) return 'low';
  // old integrated graphics
  if (/intel/.test(g) && /gma|g4[15]|q4[35]/.test(g)) return 'low';
  const hd = /intel.*\bhd graphics\b\s*(\d+)?/.exec(g);
  // "HD Graphics" alone or 2000-5000 / 400-500 (2011-2015 chips); 520/620 and newer are fine
  if (hd && !/uhd|iris/.test(g)) {
    const n = Number(hd[1] ?? 0);
    if (!n || n >= 1000 || n < 510) return 'low';
  }
  if (/mali-[2-4]\d{2}|mali-t[67]|adreno[^0-9]*[2-4]\d{2}|powervr|sgx|videocore|geforce (fx|[2-9]\d{3}\b)|radeon (x|hd [2-5])/.test(g)) return 'low';
  // phones and tablets: never 'high' (heat, battery, small screens)
  if (m.mobile) return m.memoryGB && m.memoryGB <= 3 ? 'low' : 'medium';
  // dedicated GPUs and recent Apple chips
  if (/nvidia|geforce|rtx|gtx|quadro|radeon (rx|pro)|radeon\(tm\) rx|apple m\d|apple gpu/.test(g)) return m.cores && m.cores < 4 ? 'medium' : 'high';
  // everything else, including Intel UHD / Iris and AMD integrated graphics
  return 'medium';
}

function machine(): MachineInfo {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;
  const mobile = nav.userAgentData?.mobile ?? (coarse || /android|iphone|ipad|mobile/i.test(nav.userAgent));
  return { gpu: gpuName(), cores: nav.hardwareConcurrency || 0, memoryGB: nav.deviceMemory || 0, mobile };
}

/** A fresh profile took its defaults from this tier: remember it for the frame check. */
export function adoptTier(t: Tier) {
  writeStored({ tier: t, gpu: lastGpu });
}

function readStored(): Stored | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
    return s && (s.tier === 'low' || s.tier === 'medium' || s.tier === 'high') ? s : null;
  } catch {
    return null;
  }
}

function writeStored(s: Stored) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full: guess again next time */
  }
}

let cached: Tier | null | undefined;
let lastGpu = '';

/** This machine's tier, or null when the game's own defaults apply (automated browsers). */
export function machineTier(): Tier | null {
  if (cached !== undefined) return cached;
  const f = forced();
  if (f) return (cached = f);
  if (automated()) return (cached = null);
  const m = machine();
  lastGpu = m.gpu;
  return (cached = guessTier(m));
}

/** The tier for this machine on request (Options > Suit this computer), automated or not. */
export function detectTier(): Tier {
  return forced() ?? guessTier(machine());
}

/**
 * The first session's frame check: after the scene settles, average the frame rate for a few
 * seconds; if it is low, step the tier down once. Runs once, and only for a profile whose
 * graphics came from the tier (adoptTier): players who set things up before are left alone.
 */
export class FrameCheck {
  private t = 0;
  private frames = 0;
  private done: boolean;
  private readonly lower: (to: Tier) => void;
  private readonly warmup: number;
  private readonly window: number;
  private readonly minFps: number;
  // plain fields (no parameter properties): Node's type stripping runs this file in tests
  constructor(lower: (to: Tier) => void, warmup = 4, window = 6, minFps = 24) {
    this.lower = lower;
    this.warmup = warmup;
    this.window = window;
    this.minFps = minFps;
    const s = readStored();
    this.done = !s || s.checked === true || s.tier === 'low';
  }
  /** Call each frame with its length in seconds (and whether the tab is in view). */
  tick(dt: number, visible = true) {
    if (this.done) return;
    if (!visible || dt > 0.5) return; // a hidden tab or a hitch says nothing about speed
    this.t += dt;
    if (this.t < this.warmup) return;
    this.frames++;
    if (this.t < this.warmup + this.window) return;
    this.done = true;
    const fps = this.frames / (this.t - this.warmup);
    const s = readStored();
    if (!s) return;
    s.checked = true;
    if (fps < this.minFps && s.tier !== 'low') {
      s.tier = lowerTier(s.tier);
      cached = s.tier;
      writeStored(s);
      this.lower(s.tier);
    } else writeStored(s);
  }
}
