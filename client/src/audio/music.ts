/**
 * Menu music: a looping playlist of the original pieces (OGG renders of the tracker modules in
 * public/music/original/). Browsers only allow playback after a user gesture, so start() is called
 * from the first click or key press and simply retries until then.
 *
 * The music plays through Web Audio (the context sounds.ts shares), not an <audio> element: on
 * phones a media element takes the system's audio focus and pauses whatever the player was
 * listening to (a music app, a video, a stream). Web Audio mixes in alongside it. One track is
 * decoded at a time, at a reduced sample rate, to keep memory low on phones. Where Web Audio is
 * missing, an <audio> element is the fallback.
 *
 *   music.start()            play the playlist from the current track (citadel first)
 *   music.setVolume(0..1), music.setMuted(bool), music.next(), music.fadeOut(ms)
 */

import { audioContext } from './sounds';

export const PLAYLIST = ['citadel', 'frostlight', 'keystone', 'lanternfall'];

/** Decoded music sample rate: ~36 MB for a 2.5-minute stereo track instead of ~50 MB at 44.1 kHz. */
const DECODE_RATE = 32000;

function trackUrl(name: string): string {
  return `${import.meta.env.BASE_URL}music/original/${name}.ogg`;
}

/** Decode at DECODE_RATE where an OfflineAudioContext can, else at the context's own rate. */
async function decode(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  try {
    const off = new OfflineAudioContext(2, 1, DECODE_RATE);
    return await off.decodeAudioData(data.slice(0));
  } catch {
    return await ctx.decodeAudioData(data);
  }
}

class Music {
  private volume = 0.6;
  private muted = false;
  private wanted = false;
  private index = 0;
  /** Last error from play() (e.g. autoplay blocked, a track failed to load); for tests and Options. */
  lastError: string | null = null;

  // ---- Web Audio path
  private gain: GainNode | null = null;
  private buffer: AudioBuffer | null = null;
  private bufferIndex = -1;
  private source: AudioBufferSourceNode | null = null;
  /** ctx.currentTime at which offset 0 of the playing track would have started. */
  private startedAt = 0;
  /** Where to resume the current track after stop(). */
  private offset = 0;
  /** Bumped on every start/stop/next, so a slow decode cannot start a stale track. */
  private token = 0;
  private fadeTimer = 0;

  // ---- <audio> fallback
  private el: HTMLAudioElement | null = null;

  private ctx(): AudioContext | null {
    const c = audioContext();
    if (c && !this.gain) {
      this.gain = c.createGain();
      this.gain.gain.value = this.level();
      this.gain.connect(c.destination);
    }
    return c;
  }

  private level(): number {
    return this.muted ? 0 : this.volume;
  }

  get track(): string {
    return PLAYLIST[this.index];
  }

  get playing(): boolean {
    if (this.el) return !this.el.paused;
    const c = audioContext();
    return !!this.source && !!c && c.state === 'running';
  }

  /** Start (or resume) the playlist. Safe to call repeatedly. */
  start() {
    this.wanted = true;
    clearTimeout(this.fadeTimer);
    const c = this.ctx();
    if (!c) return this.elStart();
    if (this.gain) {
      this.gain.gain.cancelScheduledValues(c.currentTime);
      this.gain.gain.setValueAtTime(this.level(), c.currentTime);
    }
    if (c.state === 'suspended' && !document.hidden) {
      c.resume().then(
        () => (this.lastError = null),
        (e: unknown) => (this.lastError = String((e as Error)?.message ?? e)),
      );
    }
    if (this.source) return;
    void this.playCurrent(c, ++this.token);
  }

  stop() {
    this.wanted = false;
    clearTimeout(this.fadeTimer);
    this.token++;
    if (this.el) return void this.el.pause();
    this.halt(true);
  }

  next() {
    this.index = (this.index + 1) % PLAYLIST.length;
    this.offset = 0;
    if (this.el) {
      this.el.src = trackUrl(this.track);
      if (this.wanted) void this.el.play().catch(() => {});
      return;
    }
    this.halt(false);
    const c = audioContext();
    if (this.wanted && c) void this.playCurrent(c, ++this.token);
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyLevel();
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.applyLevel();
  }

  /** Fade to silence and pause. */
  fadeOut(ms = 800) {
    this.wanted = false;
    if (this.el) return this.elFadeOut(ms);
    const c = audioContext();
    if (!c || !this.source || !this.gain) return this.stop();
    clearTimeout(this.fadeTimer);
    const g = this.gain.gain;
    g.cancelScheduledValues(c.currentTime);
    g.setValueAtTime(g.value, c.currentTime);
    g.linearRampToValueAtTime(0, c.currentTime + ms / 1000);
    const token = this.token;
    this.fadeTimer = window.setTimeout(() => {
      if (token !== this.token || this.wanted) return;
      this.halt(true);
      g.cancelScheduledValues(c.currentTime);
      g.setValueAtTime(this.level(), c.currentTime);
    }, ms);
  }

  // ------------------------------------------------------------ Web Audio

  private applyLevel() {
    if (this.el) {
      this.el.volume = this.volume;
      this.el.muted = this.muted;
    }
    const c = audioContext();
    if (c && this.gain && this.wanted) {
      this.gain.gain.cancelScheduledValues(c.currentTime);
      this.gain.gain.setValueAtTime(this.level(), c.currentTime);
    }
  }

  /** Stop the playing source; keep the position when `keep` (stop/fade), else forget it. */
  private halt(keep: boolean) {
    const s = this.source;
    if (!s) return;
    this.source = null;
    const c = audioContext();
    if (keep && c && this.buffer) {
      this.offset = (c.currentTime - this.startedAt) % this.buffer.duration;
    }
    s.onended = null;
    try {
      s.stop();
    } catch {
      /* already stopped */
    }
    s.disconnect();
  }

  private async load(c: AudioContext, i: number): Promise<AudioBuffer | null> {
    if (this.bufferIndex === i && this.buffer) return this.buffer;
    this.buffer = null; // one decoded track in memory at a time
    this.bufferIndex = -1;
    try {
      const r = await fetch(trackUrl(PLAYLIST[i]));
      if (!r.ok) throw new Error(r.statusText);
      const b = await decode(c, await r.arrayBuffer());
      this.buffer = b;
      this.bufferIndex = i;
      return b;
    } catch {
      this.lastError = `could not load ${PLAYLIST[i]}`;
      return null;
    }
  }

  private async playCurrent(c: AudioContext, token: number) {
    const i = this.index;
    const buf = await this.load(c, i);
    if (token !== this.token || !this.wanted || this.source || i !== this.index) return;
    if (!buf) {
      // skip a track that will not load, but do not spin through a playlist that is all broken
      if (this.index !== PLAYLIST.length - 1) this.next();
      return;
    }
    const s = c.createBufferSource();
    s.buffer = buf;
    s.connect(this.gain!);
    const at = this.offset < buf.duration ? this.offset : 0;
    s.start(0, at);
    this.startedAt = c.currentTime - at;
    this.offset = 0;
    this.source = s;
    s.onended = () => {
      if (this.source === s) {
        this.source = null;
        if (this.wanted) this.next();
      }
    };
  }

  // ------------------------------------------------------------ <audio> fallback

  private elStart() {
    let a = this.el;
    if (!a) {
      a = this.el = new Audio();
      a.preload = 'auto';
      a.addEventListener('ended', () => this.next());
      a.addEventListener('error', () => (this.lastError = `could not load ${this.track}`));
      a.src = trackUrl(this.track);
    }
    a.volume = this.volume;
    a.muted = this.muted;
    if (!a.paused) return;
    a.play().then(
      () => (this.lastError = null),
      (e: unknown) => (this.lastError = String((e as Error)?.message ?? e)),
    );
  }

  private elFadeOut(ms: number) {
    const a = this.el!;
    if (a.paused) return;
    clearInterval(this.fadeTimer);
    const v0 = a.volume;
    const t0 = performance.now();
    this.fadeTimer = window.setInterval(() => {
      const k = (performance.now() - t0) / ms;
      if (k >= 1) {
        clearInterval(this.fadeTimer);
        a.pause();
        a.volume = this.volume;
      } else a.volume = v0 * (1 - k);
    }, 40);
  }
}

export const music = new Music();
