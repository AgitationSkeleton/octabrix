// Test of the machine-based graphics defaults (src/render/machineTier.ts): the tier guesses for
// real GPU names, the first-session frame check, and (headless browser) that a fresh profile takes
// the tier's settings while an existing profile and plain automated runs are left alone.
//
//   npx vite build --outDir dist-s && OCTABRIX_DIST=dist-s node scripts/gfxtiertest.mjs
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';

const out = [];
const check = (name, ok, info = '') => {
  out.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
};

// ---- 1. guesses (Node runs the TypeScript directly) ---------------------------------------------
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const T = await import('../src/render/machineTier.ts');
const pc = (gpu, cores = 8, memoryGB = 8) => ({ gpu: `${gpu}|16384`, cores, memoryGB, mobile: false });
const phone = (gpu, memoryGB = 8) => ({ gpu: `${gpu}|8192`, cores: 8, memoryGB, mobile: true });
const cases = [
  ['SwiftShader', pc('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'), 'low'],
  ['Microsoft Basic Render', pc('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'low'],
  ['no WebGL', { gpu: 'none', cores: 8, memoryGB: 8, mobile: false }, 'low'],
  ['2 cores', pc('ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Direct3D11 vs_5_0 ps_5_0, D3D11)', 2), 'low'],
  ['2 GB memory', pc('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 4, 2), 'low'],
  ['small textures', { gpu: 'Some GPU|2048', cores: 8, memoryGB: 8, mobile: false }, 'low'],
  ['Intel HD 4000', pc('ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11)', 4), 'low'],
  ['Intel HD (no number)', pc('ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 4), 'low'],
  ['Intel GMA', pc('Intel(R) GMA 950', 2), 'low'],
  ['GeForce 9800 GT', pc('ANGLE (NVIDIA, NVIDIA GeForce 9800 GT Direct3D9Ex vs_3_0 ps_3_0)', 4), 'low'],
  ['Radeon HD 4850', pc('ANGLE (AMD, ATI Radeon HD 4850 Direct3D9Ex vs_3_0 ps_3_0)', 4), 'low'],
  ['Intel HD 520', pc('ANGLE (Intel, Intel(R) HD Graphics 520 Direct3D11 vs_5_0 ps_5_0, D3D11)', 4), 'medium'],
  ['Intel UHD 620', pc('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'medium'],
  ['Intel Iris Xe', pc('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'medium'],
  ['AMD integrated', pc('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'medium'],
  ['unknown GPU', pc('Something New 9000'), 'medium'],
  ['RTX 3060', pc('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 12, 16), 'high'],
  ['GTX 1060', pc('ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'high'],
  ['Radeon RX 6600', pc('ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'high'],
  ['Apple M1', pc('Apple M1'), 'high'],
  ['Mac Safari', pc('Apple GPU'), 'high'],
  ['iPhone', phone('Apple GPU', 0), 'medium'],
  ['Adreno 640', phone('Adreno (TM) 640'), 'medium'],
  ['Mali-400', phone('Mali-400 MP'), 'low'],
  ['3 GB phone', phone('Mali-G52', 3), 'low'],
];
for (const [name, m, want] of cases) {
  const got = T.guessTier(m);
  check(`guess: ${name} -> ${want}`, got === want, got === want ? '' : `got ${got}`);
}
check('low tier turns the heavy effects off', (() => { const g = T.tierGraphics('low'); return !g.shadows && !g.studs3d && !g.bevels && !g.antialias && g.studDistance === 'near'; })());
check('high tier keeps the game defaults, adds anti-aliasing', (() => { const g = T.tierGraphics('high'); return g.antialias === true && g.shadows === undefined && g.studs3d === undefined; })());

// frame check: slow steps down once, fast keeps, unadopted profiles are never touched
const KEY = 'octabrix.gfxtier.v1';
const run = (fps, secs = 12) => {
  let lowered = null;
  const fc = new T.FrameCheck((to) => (lowered = to));
  for (let t = 0; t < secs; t += 1 / fps) fc.tick(1 / fps);
  return lowered;
};
store.clear();
check('frame check: no adopted tier -> nothing', run(10) === null);
T.adoptTier('high');
check('frame check: 10 fps on high -> medium', run(10) === 'medium');
check('frame check: runs only once', run(10) === null && JSON.parse(store.get(KEY)).checked === true);
store.clear();
T.adoptTier('medium');
check('frame check: 60 fps on medium -> stays', run(60) === null && JSON.parse(store.get(KEY)).tier === 'medium');
store.clear();
T.adoptTier('low');
check('frame check: low tier has nowhere to go', run(5) === null);
store.clear();
T.adoptTier('high');
{
  let lowered = null;
  const fc = new T.FrameCheck((to) => (lowered = to));
  for (let i = 0; i < 400; i++) fc.tick(1 / 10, false); // hidden tab: says nothing
  check('frame check: ignores a hidden tab', lowered === null && !JSON.parse(store.get(KEY)).checked);
}

// ---- 2. the game, headless ---------------------------------------------------------------------
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));
const port = Number(process.env.OCTABRIX_PORT ?? 5911);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
/** Open the title screen in a new profile (optionally with stored options) and read storage back. */
async function visit(query, preset) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
  if (preset) await ctx.addInitScript((p) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v); } }, preset);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}${query}`);
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => ({ opts: localStorage.getItem('octabrix.options.v1'), aa: localStorage.getItem('octabrix.antialias'), tier: localStorage.getItem('octabrix.gfxtier.v1') }));
  await ctx.close();
  return { ...r, g: r.opts ? JSON.parse(r.opts).graphics : null };
}
const plain = await visit('');
check('automated browser: no tier, defaults unchanged', !plain.tier && (!plain.g || (plain.g.shadows === undefined && plain.g.studs3d === undefined)), JSON.stringify(plain.g));
const low = await visit('?gfxtier=low');
check('fresh profile, low tier: low settings stored', low.g && low.g.shadows === false && low.g.studs3d === false && low.g.bevels === false && low.aa === '0', JSON.stringify(low.g));
check('fresh profile, low tier: tier remembered', low.tier && JSON.parse(low.tier).tier === 'low');
const high = await visit('?gfxtier=high');
check('fresh profile, high tier: anti-aliasing on', high.aa === '1' && high.g?.shadows === undefined, `aa=${high.aa}`);
const kept = await visit('?gfxtier=low', { 'octabrix.options.v1': JSON.stringify({ musicVolume: 0.5, musicMuted: false, soundVolume: 1, mouseSensitivity: 1, graphics: { shadows: true, studs3d: true } }) });
check('existing profile: settings left alone', kept.g?.shadows === true && kept.g?.studs3d === true && !kept.tier, JSON.stringify(kept.g));
// Options > Suit this computer: applies the tier on request, and the boxes follow
{
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 } });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('octabrix.options.v1', JSON.stringify({ musicVolume: 0.5, musicMuted: false, soundVolume: 1, mouseSensitivity: 1, graphics: { shadows: true, studs3d: true, bevels: true } })); } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}?gfxtier=low`);
  await page.getByText('Options', { exact: true }).first().click({ timeout: 30000 });
  await page.locator('[data-option="suitMachine"]').click();
  const r = await page.evaluate(() => ({ g: JSON.parse(localStorage.getItem('octabrix.options.v1')).graphics, box: document.querySelector('[data-option="shadows"] input')?.checked, dist: document.querySelector('select[data-option="studDistance"]')?.value }));
  check('Suit this computer: low settings saved', r.g.shadows === false && r.g.studs3d === false && r.g.bevels === false, JSON.stringify(r.g));
  check('Suit this computer: the boxes follow', r.box === false && r.dist === 'near', `box=${r.box} dist=${r.dist}`);
  await ctx.close();
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
await server.close();
const failed = out.filter((o) => !o.ok).length;
console.log(failed ? `${failed} FAILED of ${out.length}` : `${out.length}/${out.length} passed`);
process.exit(failed ? 1 : 0);
