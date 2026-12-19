// Cube-face orientation check: loads a sky's six faces with three.js CubeTextureLoader as a scene
// background, renders the six 90-degree views skygen.py renders (same look / up vectors), and
// compares each with its source image. Every face should match (small difference); a mirrored or
// rotated face shows a large one. Run after changing FACES in skygen.py:
//
//   blender -b --factory-startup --python tools/skygen/skygen.py -t 4 -- --only debug --size 256 --out <dir>
//   node tools/skygen/facecheck.mjs <dir>/debug
import http from 'node:http';
import { existsSync, createReadStream } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const client = resolve(here, '../../client');
const { chromium } = await import(pathToFileURL(join(client, 'node_modules/playwright-core/index.mjs')).href);
const faces = resolve(process.argv[2] ?? '');
if (!existsSync(join(faces, 'px.jpg'))) throw new Error('usage: node tools/skygen/facecheck.mjs <folder with px.jpg ... nz.jpg>');
const threeDir = join(client, 'node_modules/three/build');

const page = `<!doctype html><canvas id="c" width="256" height="256"></canvas>
<script type="importmap">{"imports":{"three":"/three/three.module.js"}}</script>
<script type="module">
import * as THREE from 'three';
const r = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), preserveDrawingBuffer: true });
r.outputColorSpace = THREE.LinearSRGBColorSpace;
const scene = new THREE.Scene();
const names = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
const tex = await new THREE.CubeTextureLoader().setPath('/faces/').loadAsync(names.map((n) => n + '.jpg'));
tex.colorSpace = THREE.NoColorSpace;
scene.background = tex;
const cam = new THREE.PerspectiveCamera(90, 1, 0.1, 100);
// skygen.py FACES: name, look, up (three.js axes)
const F = [['px', [-1, 0, 0], [0, 1, 0]], ['nx', [1, 0, 0], [0, 1, 0]], ['py', [0, 1, 0], [0, 0, -1]], ['ny', [0, -1, 0], [0, 0, 1]], ['pz', [0, 0, 1], [0, 1, 0]], ['nz', [0, 0, -1], [0, 1, 0]]];
const c2 = document.createElement('canvas'); c2.width = c2.height = 256;
const g2 = c2.getContext('2d', { willReadFrequently: true });
const grab = (src) => { g2.drawImage(src, 0, 0, 256, 256); return g2.getImageData(0, 0, 256, 256).data; };
const out = {};
for (const [n, l, u] of F) {
  cam.up.set(...u); cam.lookAt(...l); r.render(scene, cam);
  const a = grab(r.domElement);
  const img = new Image(); img.src = '/faces/' + n + '.jpg'; await img.decode();
  const b = grab(img);
  let d = 0, dm = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) for (let k = 0; k < 3; k++) {
    const i = (y * 256 + x) * 4 + k;
    d += Math.abs(a[i] - b[i]);
    dm += Math.abs(a[i] - b[(y * 256 + 255 - x) * 4 + k]);
  }
  out[n] = { diff: d / (256 * 256 * 3), mirrored: dm / (256 * 256 * 3) };
}
window.result = out;
</script>`;

const srv = http.createServer((q, s) => {
  const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end(page); }
  const f = p.startsWith('/three/') ? join(threeDir, p.slice(7)) : p.startsWith('/faces/') ? join(faces, p.slice(7)) : '';
  if (!f || !existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'image/jpeg' });
  createReadStream(f).pipe(s);
}).listen(0);
const port = srv.address().port;
const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const pg = await browser.newPage();
await pg.goto(`http://localhost:${port}/`);
await pg.waitForFunction(() => window.result, null, { timeout: 60000 });
const res = await pg.evaluate(() => window.result);
await browser.close();
srv.close();
let ok = true;
for (const [n, r] of Object.entries(res)) {
  const good = r.diff < 3 && r.mirrored > r.diff * 3;
  ok &&= good;
  console.log(`${good ? 'ok  ' : 'BAD '} ${n}: difference ${r.diff.toFixed(2)} (mirrored ${r.mirrored.toFixed(2)})`);
}
console.log(ok ? 'faces match three.js' : 'face orientation is wrong');
process.exit(ok ? 0 : 1);
