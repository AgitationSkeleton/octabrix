// Octabrix for desktop (Electron: Windows 10 and later, macOS, Linux; older Windows: platforms/xp): the website's game from
// files that come with the app, in a window of its own, with no browser around it.
//
// - The game's files are served as app://game/... (a scheme of the app's own: pages from file://
//   may not load modules, workers or WebAssembly). The game's server allows the app://game origin.
// - No menu bar, so no browser shortcuts (Ctrl+W, Ctrl+R...): every key goes to the game.
//   F11 toggles full screen. Links open in the browser.
//
// Switches:
//   --site=DIR          serve another folder (default: the packaged game, or ../../client/dist
//                       when run with `npm start`)
//   --test-window       for tests: never shown, muted
//   --user-data=DIR     keep settings and saves in DIR (tests)

const { app, BrowserWindow, protocol, net, shell, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const arg = (name) => {
  const a = process.argv.find((x) => x === name || x.startsWith(name + '='));
  return a === undefined ? null : a.slice(name.length + 1);
};
const TEST = arg('--test-window') !== null;
if (arg('--user-data')) app.setPath('userData', path.resolve(arg('--user-data')));

const GAME = path.resolve(arg('--site') || (app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, '..', '..', 'client', 'dist')));

// Links out: only the game's own pages and its repository.
const OUTSIDE_OK = [/^https:\/\/octabrix\.viosarcade\.xyz(\/|$)/, /^https:\/\/github\.com\/AgitationSkeleton\/octabrix(\/|$)/, /^https:\/\/viosarcade\.xyz(\/|$)/];
const openOutside = (url) => {
  if (OUTSIDE_OK.some((r) => r.test(url))) shell.openExternal(url);
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const TYPES = {
  '.wasm': 'application/wasm',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ogg': 'audio/ogg',
};

function serveGame() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(GAME, rel));
    if (!file.startsWith(GAME + path.sep)) return new Response('not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const type = TYPES[path.extname(file).toLowerCase()];
    if (!type || !res.ok) return res;
    return new Response(res.body, { status: res.status, headers: { 'content-type': type } });
  });
}

let win = null;

function createWindow() {
  const icon = path.join(__dirname, 'icon.png');
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    show: false,
    backgroundColor: '#9ab4d0',
    title: 'Octabrix',
    icon: fs.existsSync(icon) ? icon : undefined,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: !TEST },
  });
  Menu.setApplicationMenu(null);
  const wc = win.webContents;
  if (TEST) wc.setAudioMuted(true);
  else win.once('ready-to-show', () => win.show());
  wc.loadURL('app://game/index.html?app=desktop');

  wc.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (url.startsWith('app://game/')) return;
    e.preventDefault();
    openOutside(url);
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  // what the game uses: full screen, the pointer lock (first person), gamepads need nothing
  const allowed = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);
  wc.session.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  wc.session.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  wc.setIgnoreMenuShortcuts(true);
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
}

if (!app.requestSingleInstanceLock() && !TEST) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    serveGame();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => app.quit());
}
