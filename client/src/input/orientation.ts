/**
 * Phones play sideways. Held upright, a phone shows a "turn it sideways" screen (CSS:
 * input/input.css #rotate-hint, portrait and narrow only) with "Play anyway" for those who want
 * to. On a phone's first touch the page asks for full screen and a landscape lock, which Android
 * browsers allow (iPhones ignore both; the hint covers them). The Android app is locked to
 * landscape in its manifest, and the installed web app's manifest asks for landscape too.
 */

const KEY = 'octabrix.allowPortrait.v1';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A phone or small tablet (touch, short side under 600 CSS px). */
export function isPhone(): boolean {
  // a finger is the main pointer, and the window's short side is phone-sized
  const coarse = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
  return coarse && Math.min(innerWidth, innerHeight) < 600;
}

let started = false;

export function initOrientation() {
  if (started) return;
  started = true;
  // body.mobile: phones get their own layout (input/input.css): fixed pages and side sheets instead
  // of floating windows, a tidy top row, controls sized for the screen
  const mark = () => document.body.classList.toggle('mobile', isPhone());
  mark();
  window.addEventListener('resize', mark);
  let allow = false;
  try {
    allow = localStorage.getItem(KEY) === '1';
  } catch {
    /* no storage */
  }
  document.body.classList.toggle('allow-portrait', allow);

  const hint = el('div');
  hint.id = 'rotate-hint';
  const phone = el('div', 'rh-phone');
  const text = el('div', '', 'Turn your phone sideways to play.');
  const anyway = el('button', '', 'Play anyway');
  anyway.type = 'button';
  anyway.addEventListener('click', () => {
    document.body.classList.add('allow-portrait');
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* this time only */
    }
  });
  hint.append(phone, text, anyway);
  document.body.append(hint);

  // the first touch: full screen and landscape where the browser allows it (not inside the apps,
  // which have their own window and orientation)
  const inApp = 'Capacitor' in window || /[?&]app=(android|desktop|xp)\b/.test(location.search) || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  if (inApp) return;
  const first = () => {
    window.removeEventListener('touchend', first, true);
    if (!isPhone() || document.fullscreenElement) return;
    const de = document.documentElement as HTMLElement & { requestFullscreen?: (o?: FullscreenOptions) => Promise<void> };
    const lock = () => {
      const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      o?.lock?.('landscape').catch(() => {});
    };
    try {
      const r = de.requestFullscreen?.({ navigationUI: 'hide' });
      if (r) r.then(lock, () => {});
      else lock();
    } catch {
      /* not allowed here */
    }
  };
  // (touchend: browsers count it as the user's gesture that full screen needs)
  window.addEventListener('touchend', first, true);
}
