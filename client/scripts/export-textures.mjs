// Exports every face (normal + inverted) and torso print as PNGs, plus labelled contact sheets,
// into review/textures/ for review. Uses the game's own drawing code in a headless browser.
//   npm run build && node scripts/export-textures.mjs [outDir]   (default ../review/textures)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/textures');
for (const d of ['faces', 'prints', 'faces/transparent', 'prints/transparent']) mkdirSync(`${outDir}/${d}`, { recursive: true });
const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: 5185, strictPort: false }, logLevel: 'warn' });
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await page.goto(`${server.resolvedUrls.local[0]}?cam=0,10,0,0,-30&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.frames > 1, null, { timeout: 90000 });

const out = await page.evaluate(async () => {
  await document.fonts.ready;
  const { FACES, PRINTS } = window.__octabrix.catalog;
  const files = {};
  const png = (c) => c.toDataURL('image/png');
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const YELLOW = '#f5cd30';
  const DARK = '#583927';

  // single textures: transparent originals, plus a version over a typical head/torso colour
  for (const f of FACES) {
    for (const inv of [false, true]) {
      const c = canvas(256, 256);
      const g = c.getContext('2d');
      g.fillStyle = inv ? DARK : YELLOW;
      g.fillRect(0, 0, 256, 256);
      f.draw(g, 256, { inverted: inv });
      files[`faces/${f.id}${inv ? '_inverted' : ''}.png`] = png(c);
    }
  }
  for (const p of PRINTS) {
    const c = canvas(256, 224);
    const g = c.getContext('2d');
    const t = p.suggested?.torso ?? [13, 105, 172];
    g.fillStyle = `rgb(${t.join(',')})`;
    g.fillRect(0, 0, 256, 224);
    p.draw(g, 256, 224);
    files[`prints/${p.id}.png`] = png(c);
  }

  // transparent versions: only the printed ink, so they work over any head or torso colour
  for (const f of FACES) {
    for (const inv of [false, true]) {
      const c = canvas(256, 256);
      f.draw(c.getContext('2d'), 256, { inverted: inv });
      files[`faces/transparent/${f.id}${inv ? '_inverted' : ''}.png`] = png(c);
    }
  }
  for (const p of PRINTS) {
    const c = canvas(256, 224);
    p.draw(c.getContext('2d'), 256, 224);
    files[`prints/transparent/${p.id}.png`] = png(c);
  }

  // contact sheets with labels
  function sheet(items, cw, ch, draw) {
    const cols = 6;
    const pad = 22;
    const rows = Math.ceil(items.length / cols);
    const c = canvas(cols * cw, rows * (ch + pad));
    const g = c.getContext('2d');
    g.fillStyle = '#c0c0c0';
    g.fillRect(0, 0, c.width, c.height);
    items.forEach((it, i) => {
      const x = (i % cols) * cw;
      const y = Math.floor(i / cols) * (ch + pad);
      g.save();
      g.translate(x + 4, y + 4);
      draw(g, it, cw - 8, ch - 8);
      g.restore();
      g.fillStyle = '#000';
      g.font = '13px "Comic Sans MS", "Comic Neue", cursive';
      g.fillText(`${it.name} (${it.id})`.slice(0, 30), x + 6, y + ch + 14);
    });
    return png(c);
  }
  const faceCell = (inv) => (g, f, w, h) => {
    g.fillStyle = inv ? DARK : YELLOW;
    g.fillRect(0, 0, w, h);
    g.scale(w / 256, h / 256);
    f.draw(g, 256, { inverted: inv });
  };
  files['sheet_faces.png'] = sheet(FACES, 200, 200, faceCell(false));
  files['sheet_faces_inverted.png'] = sheet(FACES, 200, 200, faceCell(true));
  // transparent sheets: a checkerboard behind each cell shows what is see-through
  const checker = (g, w, h) => {
    for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
      g.fillStyle = ((x + y) / 16) % 2 ? '#bdbdbd' : '#ececec';
      g.fillRect(x, y, Math.min(16, w - x), Math.min(16, h - y));
    }
  };
  for (const inv of [false, true]) {
    files[`sheet_faces_transparent${inv ? '_inverted' : ''}.png`] = sheet(FACES, 200, 200, (g, f, w, h) => {
      checker(g, w, h);
      g.scale(w / 256, h / 256);
      f.draw(g, 256, { inverted: inv });
    });
  }
  files['sheet_prints_transparent.png'] = sheet(PRINTS, 232, 204, (g, p, w, h) => {
    checker(g, w, h);
    g.scale(w / 256, h / 224);
    p.draw(g, 256, 224);
  });
  files['sheet_prints.png'] = sheet(PRINTS, 232, 204, (g, p, w, h) => {
    const t = p.suggested?.torso ?? [13, 105, 172];
    g.fillStyle = `rgb(${t.join(',')})`;
    g.fillRect(0, 0, w, h);
    g.scale(w / 256, h / 224);
    p.draw(g, 256, 224);
  });
  return files;
});

for (const [name, url] of Object.entries(out)) writeFileSync(`${outDir}/${name}`, Buffer.from(url.split(',')[1], 'base64'));
console.log(`wrote ${Object.keys(out).length} files to ${outDir}`);
await browser.close();
await server.close();
