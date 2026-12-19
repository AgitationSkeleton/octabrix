/**
 * Automated test browsers (navigator.webdriver) never take the real pointer lock: on a desktop,
 * a headless browser's lock can grab the machine's own mouse cursor, and tests run while someone
 * works at that machine. Here the lock is emulated inside the page instead: requestPointerLock /
 * exitPointerLock / document.pointerLockElement / 'pointerlockchange' behave as usual for the
 * game's code, and nothing outside the page is touched. Real players are not affected.
 */
export {};

if (typeof navigator !== 'undefined' && navigator.webdriver === true && typeof document !== 'undefined') {
  let locked: Element | null = null;
  const change = () => document.dispatchEvent(new Event('pointerlockchange'));
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => locked });
  Element.prototype.requestPointerLock = function (this: Element) {
    if (locked !== this) {
      locked = this;
      queueMicrotask(change);
    }
    return Promise.resolve() as unknown as void;
  } as Element['requestPointerLock'];
  Document.prototype.exitPointerLock = function () {
    if (locked) {
      locked = null;
      queueMicrotask(change);
    }
  };
}
