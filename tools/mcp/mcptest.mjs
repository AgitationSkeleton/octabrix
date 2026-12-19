// End to end: an MCP client (this test, over stdio) -> tools/mcp/server.mjs -> the game (headless,
// agent connection allowed) and back. Lists the tools, writes a script, places bricks, plays, reads
// the Output, runs Lua, takes a screenshot, loads an example.
//   node tools/mcp/mcptest.mjs [distDir]      (distDir: a built game, default client/dist)
import { spawn } from 'node:child_process';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const dist = path.resolve(process.argv[2] || path.join(REPO, 'client', 'dist'));
const { chromium } = await import(pathToFileURL(path.join(REPO, 'client', 'node_modules', 'playwright-core', 'index.mjs')).href);
const { preview } = await import(pathToFileURL(path.join(REPO, 'client', 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
const browserPath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));

const TOKEN = 'test' + 'a1b2c3d4e5f60718293a4b5c';
const PORT = 8794;
let passed = 0;
const fails = [];
const check = (name, ok, info) => {
  if (ok) passed++;
  else fails.push(name);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && info !== undefined ? '  ' + String(typeof info === 'string' ? info : JSON.stringify(info)).slice(0, 500) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the MCP server, spoken to as an agent would (JSON-RPC lines on stdio)
const mcp = spawn(process.execPath, [path.join(HERE, 'server.mjs')], { env: { ...process.env, OCTABRIX_AGENT_TOKEN: TOKEN, OCTABRIX_AGENT_PORT: String(PORT) }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
let buf = '';
const waiting = new Map();
mcp.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    try {
      const m = JSON.parse(line);
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    } catch {
      /* not ours */
    }
  }
});
let rid = 1;
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = rid++;
    const t = setTimeout(() => reject(new Error('timeout ' + method)), 90000);
    waiting.set(id, (m) => {
      clearTimeout(t);
      resolve(m);
    });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
const tool = async (name, args = {}) => {
  const r = await rpc('tools/call', { name, arguments: args });
  const c = r.result?.content ?? [];
  return { error: r.result?.isError === true || !!r.error, text: c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'), image: c.find((x) => x.type === 'image') };
};

const server = await preview({ build: { outDir: dist }, root: path.join(REPO, 'client'), preview: { port: 5741, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcptest', version: '1' } });
  check('initialize: the server names itself and has tools', init.result?.serverInfo?.name === 'octabrix' && !!init.result?.capabilities?.tools, init);
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const list = await rpc('tools/list', {});
  const names = (list.result?.tools ?? []).map((t) => t.name);
  check('tools/list has the building and scripting tools', ['write_script', 'place_bricks', 'play', 'get_output', 'run_lua', 'screenshot', 'api_reference'].every((n) => names.includes(n)), names);
  const noGame = await tool('game_status');
  check('without a game: says how to connect', noGame.text.includes('"connected":false'), noGame.text);
  const ref = await tool('api_reference', { section: 'Tools' });
  check('api_reference returns the reference (a section)', ref.text.includes('Tool') && ref.text.length > 200, ref.text.slice(0, 200));

  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  await page.addInitScript(({ TOKEN, PORT }) => {
    navigator.getGamepads = () => [];
    localStorage.setItem('octabrix.agentLink.v1', JSON.stringify({ enabled: true, port: PORT, token: TOKEN }));
  }, { TOKEN, PORT });
  await page.goto(`${base}?cam=0,40,-40,0,-35&fresh=1`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });
  await page.evaluate(() => window.__octabrix.agent.setEnabled(true));
  let st;
  for (let i = 0; i < 40; i++) {
    st = await tool('game_status');
    if (st.text.includes('"connected": true')) break;
    await sleep(500);
  }
  check('the game connects to the bridge (token)', st.text.includes('"connected": true') && st.text.includes('"mode": "edit"'), st.text);

  await page.evaluate(() => {
    const o = window.__octabrix;
    o.resetLevel();
    o.session.enforceLocks = false;
    o.session.remove([...o.world.bricks.keys()]);
    o.session.enforceLocks = true;
    o.session.place([{ type: 'plate', x: -32, y: 0, z: -32, sx: 64, sy: 1, sz: 64, rot: 0, color: 9, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: true }]);
  });
  const placed = await tool('place_bricks', { bricks: [{ type: 'brick', x: 0, y: 0.4, z: 0, sx: 4, sy: 1.2, sz: 2, color: [196, 40, 28], name: 'RedBox' }, { type: 'plate', x: 6, y: 0.4, z: 0, sx: 4, sy: 0.4, sz: 4, color: 'Blue', name: 'Pad' }] });
  check('place_bricks makes named bricks', placed.text.includes('Workspace.RedBox') && placed.text.includes('Workspace.Pad'), placed.text);
  const w = await tool('write_script', { path: 'ServerScriptService.Hello', source: 'print("hello from the agent", workspace.RedBox.Size.X)\nworkspace.Pad.Touched:Connect(function(h) print("pad touched by", h.Parent.Name) end)' });
  check('write_script makes a Script', w.text.includes('Made Script ServerScriptService.Hello'), w.text);
  const tree = await tool('list_instances');
  check('list_instances shows the script and bricks', tree.text.includes('Hello (Script)') && tree.text.includes('RedBox (Part #'), tree.text);
  const gi = await tool('get_instance', { path: 'Workspace.RedBox' });
  check('get_instance gives a brick\'s place, size and colour', gi.text.includes('"size"') && gi.text.includes('196'), gi.text);
  const sp = await tool('set_properties', { path: 'Workspace.RedBox', properties: { Transparency: 0.5 } });
  check('set_properties on a brick', !sp.error, sp.text);
  const play = await tool('play', { on: true });
  check('play starts the scripts', play.text.includes('Scripts running'), play.text);
  let out;
  for (let i = 0; i < 30; i++) {
    out = await tool('get_output');
    if (out.text.includes('hello from the agent')) break;
    await sleep(500);
  }
  check('get_output has the script\'s print', out.text.includes('hello from the agent 4'), out.text);
  const sim = await tool('simulate', { touch: 'Workspace.Pad', wait: 3 });
  check('simulate touch moves the figure onto the pad', !sim.error && sim.text.includes('position'), sim.text);
  for (let i = 0; i < 20; i++) {
    out = await tool('get_output');
    if (out.text.includes('pad touched by')) break;
    await sleep(500);
  }
  check('the touch fired the script\'s Touched', out.text.includes('pad touched by Player'), out.text);
  const lua = await tool('run_lua', { code: 'return #workspace:GetChildren(), workspace.RedBox.Transparency' });
  check('run_lua answers from the running game', /\d+ 0\.5/.test(lua.text), lua.text);
  const shot = await tool('screenshot', { width: 320, height: 200 });
  check('screenshot returns a PNG image', shot.image && shot.image.mimeType === 'image/png' && shot.image.data.length > 1000, shot.text);
  const stop = await tool('play', { on: false });
  check('play off: back to the editor', stop.text.includes('Back in the editor'), stop.text);
  const tl = await tool('list_templates');
  check('list_templates lists the examples', tl.text.includes('tycoon') && tl.text.includes('obby'), tl.text);
  const lt = await tool('load_template', { name: 'tycoon' });
  check('load_template opens an example', lt.text.includes('Tycoon opened'), lt.text);
  const rs = await tool('read_script', { path: 'ServerScriptService.TycoonScript' });
  check('read_script reads the example\'s script', rs.text.includes('Tycoon: step on the claim pad'), rs.text.slice(0, 200));
  check('level text reaches the agent marked as untrusted data', rs.text.startsWith('<level-content'), rs.text.slice(0, 80));
  const bad = await tool('read_script', { path: 'ServerScriptService.Nope' });
  check('errors come back as tool errors', bad.error && bad.text.includes('not found'), bad.text);
} finally {
  await browser.close();
  await server.close();
  mcp.kill();
}
console.log(fails.length ? `\n${passed}/${passed + fails.length} passed\nFAILED: ${fails.join('; ')}` : `\n${passed}/${passed} passed`);
process.exit(fails.length ? 1 : 0);
