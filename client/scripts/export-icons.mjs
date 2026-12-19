// Renders every tool/weapon as a transparent hotbar icon (128 px and 64 px) plus a labelled
// sheet with hotbar-style number slots, into review/renders/tool-icons/, and every hat the same
// way (plus a selector-style sheet) into review/renders/hat-icons/.
//   npm run build && node scripts/export-icons.mjs [outDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/tool-icons');
mkdirSync(`${outDir}/64`, { recursive: true });
const hatDir = resolve(outDir, '../hat-icons');
mkdirSync(`${hatDir}/64`, { recursive: true });
const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: 5186, strictPort: false }, logLevel: 'warn' });
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await page.goto(`${server.resolvedUrls.local[0]}?cam=0,10,0,0,-30&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.frames > 1, null, { timeout: 90000 });

const files = await page.evaluate(async () => {
  await document.fonts.ready;
  const o = window.__octabrix;
  const tools = o.catalog.ACCESSORIES.filter((a) => a.slot === 'tool');
  const out = {};
  const imgs = [];
  for (const t of tools) {
    const url = o.renderToolIcon(t.id, 128);
    out[`${t.id}.png`] = url;
    out[`64/${t.id}.png`] = o.renderToolIcon(t.id, 64);
    const im = new Image();
    im.src = url;
    await im.decode();
    imgs.push([t, im]);
  }
  // hotbar-style sheet: grey bevelled slots with the key number, the icon, and the name
  const slot = 128;
  const c = Object.assign(document.createElement('canvas'), { width: slot * tools.length + 12, height: slot + 40 });
  const g = c.getContext('2d');
  g.fillStyle = '#7f7f7f';
  g.fillRect(0, 0, c.width, c.height);
  imgs.forEach(([t, im], i) => {
    const x = 6 + i * slot;
    const y = 6;
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(x + 3, y + 3, slot - 6, slot - 6);
    g.strokeStyle = '#d8d8d8';
    g.lineWidth = 2;
    g.strokeRect(x + 3, y + 3, slot - 6, slot - 6);
    g.drawImage(im, x + 8, y + 8, slot - 16, slot - 16);
    g.fillStyle = '#ffffff';
    g.font = 'bold 16px "Comic Sans MS", "Comic Neue", cursive';
    g.fillText(String(i + 1), x + 9, y + 23);
    g.font = '12px "Comic Sans MS", "Comic Neue", cursive';
    g.fillText(t.name.slice(0, 20), x + 6, y + slot + 16);
  });
  out['sheet_hotbar.png'] = c.toDataURL('image/png');

  // hats: same icons, sheet laid out like the editor's selector
  const hats = o.catalog.ACCESSORIES.filter((a) => a.slot === 'hat');
  const hc = Object.assign(document.createElement('canvas'), { width: 128 * hats.length + 12, height: 128 + 40 });
  const hg = hc.getContext('2d');
  hg.fillStyle = '#c0c0c0';
  hg.fillRect(0, 0, hc.width, hc.height);
  for (let i = 0; i < hats.length; i++) {
    const h = hats[i];
    const url = o.renderToolIcon(h.id, 128);
    out[`hat:${h.id}.png`] = url;
    out[`hat:64/${h.id}.png`] = o.renderToolIcon(h.id, 64);
    const im = new Image();
    im.src = url;
    await im.decode();
    const x = 6 + i * 128;
    hg.fillStyle = '#8a8a8a';
    hg.fillRect(x + 3, 9, 122, 122);
    hg.drawImage(im, x + 6, 12, 116, 116);
    hg.fillStyle = '#000';
    hg.font = '12px "Comic Sans MS", "Comic Neue", cursive';
    hg.fillText(h.name.slice(0, 20), x + 6, 128 + 22);
  }
  out['hat:sheet_hats.png'] = hc.toDataURL('image/png');
  return out;
});
for (const [name, url] of Object.entries(files)) {
  const path = name.startsWith('hat:') ? `${hatDir}/${name.slice(4)}` : `${outDir}/${name}`;
  writeFileSync(path, Buffer.from(url.split(',')[1], 'base64'));
}
console.log(`wrote ${Object.keys(files).length} files to ${outDir}`);
await browser.close();
await server.close();
