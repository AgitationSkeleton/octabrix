/**
 * Menu music: a looping playlist of the original pieces (OGG renders of the tracker modules in
 * public/music/original/). Uses one <audio> element; browsers only allow playback after a user
 * gesture, so start() is called from the first click or key press and simply retries until then.
 *
 *   music.start()            play the playlist from the current track (citadel first)
 *   music.setVolume(0..1), music.setMuted(bool), music.next(), music.fadeOut(ms)
 */

export const PLAYLIST = ['citadel', 'frostlight', 'keystone', 'lanternfall'];

class Music {
  private el: HTMLAudioElement | null = null;
  private index = 0;
  private volume = 0.6;
  private muted = false;
  private wanted = false;
  private fadeTimer = 0;
  /** Last error from play() (e.g. autoplay blocked); for tests and the Options screen. */
  lastError: string | null = null;

  private audio(): HTMLAudioElement {
    if (this.el) return this.el;
    const a = new Audio();
    a.preload = 'auto';
    a.addEventListener('ended', () => this.next());
    a.addEventListener('error', () => {
      this.lastError = `could not load ${PLAYLIST[this.index]}`;
    });
    this.el = a;
    this.load();
    return a;
  }

  private load() {
    const a = this.el!;
    a.src = `${import.meta.env.BASE_URL}music/original/${PLAYLIST[this.index]}.ogg`;
    a.volume = this.volume;
    a.muted = this.muted;
  }

  get track(): string {
    return PLAYLIST[this.index];
  }

  get playing(): boolean {
    return !!this.el && !this.el.paused;
  }

  /** Start (or resume) the playlist. Safe to call repeatedly. */
  start() {
    this.wanted = true;
    clearInterval(this.fadeTimer);
    const a = this.audio();
    a.volume = this.volume;
    if (!a.paused) return;
    a.play().then(
      () => (this.lastError = null),
      (e: unknown) => (this.lastError = String((e as Error)?.message ?? e)),
    );
  }

  stop() {
    this.wanted = false;
    clearInterval(this.fadeTimer);
    this.el?.pause();
  }

  next() {
    this.index = (this.index + 1) % PLAYLIST.length;
    if (!this.el) return;
    this.load();
    if (this.wanted) void this.el.play().catch(() => {});
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.el) this.el.volume = this.volume;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.el) this.el.muted = m;
  }

  /** Fade to silence and pause. */
  fadeOut(ms = 800) {
    this.wanted = false;
    const a = this.el;
    if (!a || a.paused) return;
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
