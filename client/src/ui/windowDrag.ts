/**
 * Draggable windows, like a desktop window: grab any window's title bar (.dialog-title) and move
 * it. The offset lives on the window element itself (CSS `translate`, which adds to whatever
 * positioning the window already has), so a window that is closed and opened again, or rebuilt
 * when a menu changes, comes back at its usual place. A window whose title bar ends up outside the
 * page (dragged off, or the browser shrank) jumps back to its usual place too.
 */

/** Keep at least this much of the title bar on screen sideways (px). */
const GRIP = 48;

export function installWindowDrag() {
  let drag: { win: HTMLElement; x: number; y: number; dx: number; dy: number } | null = null;

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    // phones lay their windows out as fixed pages (input/input.css body.mobile): nothing to drag
    if (document.body.classList.contains('mobile')) return;
    const t = e.target as HTMLElement;
    const bar = t.closest('.dialog-title') as HTMLElement | null;
    if (!bar || t.closest('button, input, select, textarea, a')) return;
    const win = bar.parentElement;
    if (!win) return;
    const [dx, dy] = offset(win);
    drag = { win, x: e.clientX, y: e.clientY, dx, dy };
    bar.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    setOffset(drag.win, drag.dx + e.clientX - drag.x, drag.dy + e.clientY - drag.y);
  });
  const end = () => {
    if (!drag) return;
    keepInside(drag.win);
    drag = null;
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  window.addEventListener('resize', () => document.querySelectorAll<HTMLElement>('[data-drag]').forEach(keepInside));

  const style = document.createElement('style');
  style.textContent = 'body:not(.mobile) .dialog-title { cursor: move; user-select: none; touch-action: none; }';
  document.head.append(style);
}

/** Put a window back where it normally sits (e.g. when a menu window switches to another page). */
export function resetWindowPosition(win: HTMLElement) {
  delete win.dataset.drag;
  win.style.translate = '';
}

function offset(win: HTMLElement): [number, number] {
  const [x, y] = (win.dataset.drag ?? '0,0').split(',').map(Number);
  return [x || 0, y || 0];
}

function setOffset(win: HTMLElement, x: number, y: number) {
  win.dataset.drag = `${Math.round(x)},${Math.round(y)}`;
  win.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
}

/** Back to the usual place if the title bar is no longer on screen enough to grab. */
function keepInside(win: HTMLElement) {
  if (!win.isConnected) return;
  const bar = win.querySelector('.dialog-title') ?? win;
  const r = bar.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight || r.right < GRIP || r.left > innerWidth - GRIP) resetWindowPosition(win);
}
