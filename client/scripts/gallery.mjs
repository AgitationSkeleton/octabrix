// Character gallery: renders rows of figures (base model, colours, faces incl. inverted, torso
// prints, hats, tools) headlessly via the page's test hooks, and saves screenshots.
//   npm run build && node scripts/gallery.mjs <outDir>
//   (parallel: npx vite build --outDir dist-x && OCTABRIX_DIST=dist-x node scripts/gallery.mjs <outDir>)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/figures');
mkdirSync(outDir, { recursive: true });
const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
// OCTABRIX_DIST lets parallel workers each build/preview their own folder (vite build --outDir X)
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: 5184, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

// an empty baseplate world far from the test builds: x 80.., use the test world but stand at z=-56
await page.goto(`${base}?cam=0,10,0,0,-30&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

async function shot(name, setup) {
  if (process.env.SHOTS && !new RegExp(process.env.SHOTS).test(name)) return; // e.g. SHOTS='tools|editor'
  await page.evaluate(setup);
  await page.waitForFunction(() => window.__octabrix.idle, null, { timeout: 60000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: `${outDir}/${name}.png` });
  console.log('shot', name);
}

// rows stand on the open grass in front of the house: y 0.4, z -56 .. ; camera looks -Z at them
const ROW = { x: -20, y: 0.4, z: -56 };
const camFor = (n, spacing = 4.5, dist = 13) => `o.setCam(${ROW.x} + ${(n - 1) * spacing / 2}, 4.2, ${ROW.z} + ${dist}, 0, -8)`;

await shot('base_front', `(() => { const o = window.__octabrix; o.player.root.visible = false;
  o.lineup([o.catalog.defaultSpec()], ${ROW.x}, ${ROW.y}, ${ROW.z}); o.setCam(${ROW.x}, 3.4, ${ROW.z} + 7.5, 0, -6); })()`);
await shot('base_threequarter', `(() => { const o = window.__octabrix; o.setCam(${ROW.x} + 5, 4.0, ${ROW.z} + 6, 40, -10); })()`);
await shot('face_closeup', `(() => { const o = window.__octabrix; o.setCam(${ROW.x}, 4.8, ${ROW.z} + 2.6, 0, -2); })()`);

await shot('colours', `(() => { const o = window.__octabrix; const d = o.catalog.defaultSpec; const C = (r,g,b) => [r,g,b];
  const sets = [
    {}, { head: C(236,200,160), torso: C(196,40,28), hips: C(27,42,53), leftArm: C(196,40,28), rightArm: C(196,40,28), leftLeg: C(27,42,53), rightLeg: C(27,42,53) },
    { head: C(140,90,60), torso: C(40,127,71), hips: C(124,92,70), leftArm: C(40,127,71), rightArm: C(40,127,71), leftLeg: C(124,92,70), rightLeg: C(124,92,70) },
    { head: C(242,243,242), torso: C(163,162,165), hips: C(99,95,98), leftArm: C(242,243,242), rightArm: C(242,243,242), leftLeg: C(99,95,98), rightLeg: C(99,95,98) },
    { head: C(27,42,53), torso: C(107,50,124), hips: C(27,42,53), leftArm: C(232,160,190), rightArm: C(232,160,190), leftLeg: C(27,42,53), rightLeg: C(27,42,53) },
  ];
  o.lineup(sets.map((c, i) => { const s = d(); Object.assign(s.colors, c); if (i === 4) s.faceInverted = true; return s; }), ${ROW.x}, ${ROW.y}, ${ROW.z});
  ${camFor(5)}; })()`);

// faces: one row normal, one row inverted on dark heads
const faceRow = (inv) => `(() => { const o = window.__octabrix; const ids = o.catalog.FACES.map(f => f.id).slice(0, 6);
  o.lineup(ids.map(id => { const s = o.catalog.defaultSpec(); s.face = id; s.faceInverted = ${inv};
    if (${inv}) s.colors.head = [88,57,39]; return s; }), ${ROW.x}, ${ROW.y}, ${ROW.z}, 4);
  o.setCam(${ROW.x} + (ids.length - 1) * 2, 4.9, ${ROW.z} + 13, 0, -3); })()`;
await shot('faces', faceRow(false));
await shot('faces_inverted', faceRow(true));
for (let page_ = 1; page_ < 7; page_++) {
  await shot(`faces_p${page_ + 1}`, `(() => { const o = window.__octabrix; const ids = o.catalog.FACES.map(f => f.id).slice(${page_ * 6}, ${page_ * 6 + 6});
    if (!ids.length) { o.lineup([], 0, 0, 0); return; }
    o.lineup(ids.map(id => { const s = o.catalog.defaultSpec(); s.face = id; return s; }), ${ROW.x}, ${ROW.y}, ${ROW.z}, 4);
    o.setCam(${ROW.x} + (ids.length - 1) * 2, 4.9, ${ROW.z} + 13, 0, -3); })()`);
}
for (let p = 0; p < 3; p++) {
  await shot(`prints_p${p + 1}`, `(() => { const o = window.__octabrix; const ps = o.catalog.PRINTS.slice(${p * 6}, ${p * 6 + 6});
    if (!ps.length) { o.lineup([], 0, 0, 0); return; }
    o.lineup(ps.map(pr => { const s = o.catalog.defaultSpec(); s.torsoPrint = pr.id; Object.assign(s.colors, pr.suggested ?? {}); return s; }), ${ROW.x}, ${ROW.y}, ${ROW.z}, 3.4);
    o.setCam(${ROW.x} + (ps.length - 1) * 1.7, 3.6, ${ROW.z} + 10, 0, -4); })()`);
}
for (const slot of ['hat', 'tool']) for (let p = 0; p < 3; p++) {
  const sel = `const as = o.catalog.ACCESSORIES.filter(a => a.slot === '${slot}').slice(${p * 5}, ${p * 5 + 5});`;
  await shot(`${slot}s_p${p + 1}`, `(() => { const o = window.__octabrix; ${sel}
    if (!as.length) { o.lineup([], 0, 0, 0); return; }
    o.lineup(as.map(a => { const s = o.catalog.defaultSpec(); s['${slot}'] = a.id; return s; }), ${ROW.x}, ${ROW.y}, ${ROW.z}, 5.5);
    o.setCam(${ROW.x} + (as.length - 1) * 2.75, 5.0, ${ROW.z} + 15, 0, -6); })()`);
  // side view from the figures' right, so forward-pointing tools read properly
  await shot(`${slot}s_p${p + 1}_side`, `(() => { const o = window.__octabrix; ${sel}
    if (!as.length) return;
    o.setCam(${ROW.x} + (as.length - 1) * 5.5 + 9, 5.2, ${ROW.z} + 7, 55, -8); })()`);
}

await shot('ranged_closeup', `(() => { const o = window.__octabrix;
  const mk = (id) => { const s = o.catalog.defaultSpec(); s.tool = id; return s; };
  o.lineup([mk('tool-megaphone-blaster'), mk('tool-rocket-launcher')], ${ROW.x}, ${ROW.y}, ${ROW.z}, 5);
  o.setCam(${ROW.x} + 9.5, 5.3, ${ROW.z} + 3.2, 72, -10); })()`);
await shot('ranged_closeup_front', `(() => { const o = window.__octabrix; o.setCam(${ROW.x} + 4.5, 5.4, ${ROW.z} + 6.5, 25, -12); })()`);

await shot('blaster_plate_studs_on', `(() => { const o = window.__octabrix; const s = o.catalog.defaultSpec(); s.tool = 'tool-megaphone-blaster';
  o.lineup([s], ${ROW.x}, ${ROW.y}, ${ROW.z}); for (const c of [o.player]) void c; o.lineupOptions({ studs3d: true, bevels: true });
  o.setCam(${ROW.x} + 3.2, 5.0, ${ROW.z} + 2.4, 62, -12); })()`);
await shot('blaster_plate_studs_off', `(() => { const o = window.__octabrix; o.lineupOptions({ studs3d: false, bevels: true }); })()`);
await shot('weapon_colours', `(() => { const o = window.__octabrix;
  const cols = [null, [255,42,26], [40,230,70], [170,60,255], [255,220,40]];
  o.lineup(cols.map((c, i) => { const s = o.catalog.defaultSpec(); s.tool = i % 2 ? 'tool-double-beam-saber' : 'tool-beam-saber'; s.weaponColor = c; return s; }), ${ROW.x}, ${ROW.y}, ${ROW.z}, 5.5);
  o.setCam(${ROW.x} + 11, 5.0, ${ROW.z} + 15, 0, -6); })()`);

await shot('hat_colours', `(() => { const o = window.__octabrix; const mk = (hat, col, sec, opaque) => { const s = o.catalog.defaultSpec(); s.hat = hat; s.hatColor = col; s.hatSecondary = sec; s.hatSecondaryOpaque = !!opaque; return s; };
  o.lineup([mk('hat-crown', [163,162,165]), mk('hat-tricorne', [33,50,110]), mk('hat-visor-helmet', [242,243,242], [27,42,53], true), mk('hat-visor-helmet-raised', [40,127,71], [255,220,40]), mk('hat-hood', [107,50,124])], ${ROW.x}, ${ROW.y}, ${ROW.z}, 5);
  o.setCam(${ROW.x} + 10, 5.2, ${ROW.z} + 13, 0, -5); })()`);
await shot('visor_raised_closeup', `(() => { const o = window.__octabrix; const mk = (hat) => { const s = o.catalog.defaultSpec(); s.hat = hat; return s; };
  const gold = mk('hat-visor-helmet-raised'); gold.hatColor = [242,243,242]; gold.hatSecondary = [226,177,60];
  o.lineup([mk('hat-visor-helmet'), mk('hat-visor-helmet-raised'), gold], ${ROW.x}, ${ROW.y}, ${ROW.z}, 3);
  o.setCam(${ROW.x} + 4.5, 5.8, ${ROW.z} + 7.5, 8, -12); })()`);
await shot('visor_raised_side', `(() => { const o = window.__octabrix; o.setCam(${ROW.x} + 14, 5.3, ${ROW.z} + 0.2, 90, -4); })()`);
// hat audit close-ups: front three-quarter and side for selected hats
for (const hat of ['hat-bicorne', 'hat-crown', 'hat-grille-helmet', 'hat-hood', 'hat-forest', 'hat-forest-plumed', 'hat-grille-helmet-plumed', 'hat-wizard', 'hat-bandana']) {
  await shot(`audit_${hat}`, `(() => { const o = window.__octabrix; const s = o.catalog.defaultSpec(); s.hat = '${hat}';
    o.lineup([s, s, s], ${ROW.x}, ${ROW.y}, ${ROW.z}, 30); o.setCam(${ROW.x} + 2.6, 5.6, ${ROW.z} + 3.6, 34, -12); })()`);
  await shot(`audit_${hat}_side`, `(() => { const o = window.__octabrix; o.setCam(${ROW.x} + 4.6, 5.4, ${ROW.z} - 0.2, 90, -8); })()`);
  await shot(`audit_${hat}_back`, `(() => { const o = window.__octabrix; o.setCam(${ROW.x} - 2.2, 5.4, ${ROW.z} - 3.8, 210, -10); })()`);
}
await shot('figure_surfaces', `(() => { const o = window.__octabrix; const s = o.catalog.defaultSpec(); s.tool = 'tool-sword';
  const b = o.catalog.defaultSpec(); b.colors.torso = [242,243,242];
  o.lineup([s, b], ${ROW.x}, ${ROW.y}, ${ROW.z}, 3); o.setCam(${ROW.x} + 1.5, 9.6, ${ROW.z} + 3.4, 0, -58); })()`);
await shot('part_variants', `(() => { const o = window.__octabrix; const W = [242,243,242];
  const skel = o.catalog.defaultSpec(); skel.face = 'skull-grin'; for (const k of Object.keys(skel.colors)) skel.colors[k] = W;
  skel.variants = { torso: 'skeleton', hips: 'skeleton', leftArm: 'skeleton', rightArm: 'skeleton', leftLeg: 'skeleton', rightLeg: 'skeleton' };
  const pirate = o.catalog.defaultSpec(); pirate.face = 'sea-dog'; pirate.torsoPrint = 'pirate-stripes'; pirate.hat = 'hat-bicorne';
  Object.assign(pirate.colors, { torso: [13,105,172], leftArm: [13,105,172], rightArm: [13,105,172], hips: [124,92,70], leftLeg: [124,92,70], rightLeg: [124,92,70] });
  pirate.variants = { rightArm: 'hook', leftLeg: 'peg' };
  const lady = o.catalog.defaultSpec(); lady.face = 'sweet'; lady.variants = { torso: 'narrow' };
  Object.assign(lady.colors, { torso: [107,50,124], leftArm: [107,50,124], rightArm: [107,50,124] });
  const mix = o.catalog.defaultSpec(); mix.variants = { leftArm: 'skeleton', rightLeg: 'peg', torso: 'narrow' }; mix.tool = 'tool-cutlass';
  o.lineup([skel, pirate, lady, mix], ${ROW.x}, ${ROW.y}, ${ROW.z}, 4.5);
  o.setCam(${ROW.x} + 6.75, 4.6, ${ROW.z} + 12, 0, -6); })()`);
await shot('part_variants_side', `(() => { const o = window.__octabrix; o.setCam(${ROW.x} + 6.75 + 7, 4.6, ${ROW.z} + 8, 40, -8); })()`);
for (let p = 0; p < 2; p++) {
  await shot(`build_tools_p${p + 1}`, `(() => { const o = window.__octabrix; const ids = o.catalog.ACCESSORIES.filter(a => a.buildTool).slice(${p * 4}, ${p * 4 + 4});
    o.lineup(ids.map(a => { const s = o.catalog.defaultSpec(); s.tool = a.id; return s; }), ${ROW.x}, ${ROW.y}, ${ROW.z}, 4.5);
    o.setCam(${ROW.x} + 6.75, 5.0, ${ROW.z} + 10.5, 8, -8); })()`);
}
await shot('editor', `(() => { const o = window.__octabrix; o.lineup([], 0, 0, 0); o.player.root.visible = true; o.charEditor.open(); })()`);
await shot('editor_items', `(() => { const b = document.querySelector('.char-body'); b.scrollTop = b.scrollHeight; })()`);
await shot('editor_hat_colours', `(() => { const o = window.__octabrix; o.charEditor.close(); const s = o.player.spec; s.hat = 'hat-visor-helmet'; o.player.setSpec(s);
  o.charEditor.open(); const b = document.querySelector('.char-body'); const fs = [...b.querySelectorAll('legend')].find(l => l.textContent === 'Hat').parentElement; b.scrollTop = fs.offsetTop - 10; })()`);

await browser.close();
await server.close();
if (errors.length) console.log('--- console errors ---\n' + [...new Set(errors)].join('\n'));
