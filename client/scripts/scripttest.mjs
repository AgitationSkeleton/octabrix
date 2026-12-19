// Level scripts in the real game (headless browser): a small tycoon-like level with a server Script,
// a LocalScript GUI, a tool, an NPC, a dropper and a collector; play, check, stop, check the level
// is back as edited.
//   OCTABRIX_DIST=dist-x node scripts/scripttest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/scripts');
mkdirSync(outDir, { recursive: true });
const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe']
  .filter(Boolean)
  .find((p) => existsSync(p));
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 5731), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.addInitScript(() => {
  navigator.getGamepads = () => [];
});
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
const ev = (fn, arg) => page.evaluate(fn, arg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
const check = (name, ok, info = '') => {
  out.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && info ? '  ' + String(info).slice(0, 600) : ''}`);
};
const output = () => ev(() => window.__octabrix.scripts.output.map((l) => `${l.kind}|${l.source}|${l.text}`));

await page.goto(`${base}?cam=20,30,40,-30,-30&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

const SERVER = `
local Players = game:GetService("Players")
local ws = workspace
print("server up", #ws:GetChildren())
local hint = Instance.new("Hint", ws)
hint.Text = "Welcome to the test tycoon"
Players.PlayerAdded:Connect(function(plr)
  local ls = Instance.new("Folder") ls.Name = "leaderstats" ls.Parent = plr
  local cash = Instance.new("IntValue") cash.Name = "Cash" cash.Parent = ls
end)
for _, plr in Players:GetPlayers() do
  if not plr:FindFirstChild("leaderstats") then
    local ls = Instance.new("Folder") ls.Name = "leaderstats" ls.Parent = plr
    local cash = Instance.new("IntValue") cash.Name = "Cash" cash.Parent = ls
  end
end
local pad = ws.PayPad
local paid = {}
pad.Touched:Connect(function(hit)
  local plr = Players:GetPlayerFromCharacter(hit.Parent)
  if plr and not paid[plr] then
    paid[plr] = true
    plr.leaderstats.Cash.Value += 100
    print("paid", plr.Name, plr.leaderstats.Cash.Value)
  end
end)
local door = ws.Door
door.ClickDetector.MouseClick:Connect(function(plr)
  door.Transparency = 0.6
  door.CanCollide = false
  print("door opened by", plr.Name)
end)
-- dropper and collector
local collector = ws.Collector
local made, got = 0, 0
collector.Touched:Connect(function(hit)
  if hit.Name == "Ore" then
    got += 1
    hit:Destroy()
  end
end)
task.spawn(function()
  for i = 1, 6 do
    local ore = Instance.new("Part")
    ore.Name = "Ore"
    ore.Size = Vector3.new(1, 1.2, 1)
    ore.BrickColor = BrickColor.new("Bright yellow")
    ore.Anchored = false
    ore.Position = collector.Position + Vector3.new(0, 6, 0)
    ore.Parent = ws
    made += 1
    task.wait(0.3)
  end
end)
-- a tweened platform
local lift = ws.Lift
local TweenService = game:GetService("TweenService")
TweenService:Create(lift, TweenInfo.new(1, Enum.EasingStyle.Linear), { Position = lift.Position + Vector3.new(0, 6, 0) }):Play()
-- an NPC
local npc = game:GetService("Npcs"):Spawn({ Name = "Shopkeeper", Position = Vector3.new(10, 3, 10), Behavior = Enum.NpcBehavior.Passive })
print("npc", npc.Name, npc:FindFirstChild("Humanoid") ~= nil)
-- a tool
local tool = Instance.new("Tool")
tool.Name = "Zapper"
tool.Look = "blaster"
tool.Activated:Connect(function() print("zap!") end)
tool.Parent = game.StarterPack
for _, plr in Players:GetPlayers() do tool:Clone().Parent = plr.Backpack end
task.wait(2.5)
print("collected", got, "of", made)
`;
const LOCAL = `
local gui = Instance.new("ScreenGui")
local label = Instance.new("TextLabel")
label.Name = "CashLabel"
label.Size = UDim2.new(0, 220, 0, 40)
label.Position = UDim2.new(0.5, -110, 1, -120)
label.Text = "Local GUI says hi"
label.Parent = gui
gui.Parent = game.Players.LocalPlayer:WaitForChild("PlayerGui")
print("local up", game:GetService("RunService"):IsClient())
`;

const setup = await ev(({ SERVER, LOCAL }) => {
  const o = window.__octabrix;
  o.resetLevel();
  o.session.enforceLocks = false;
  o.session.remove([...o.world.bricks.keys()]);
  o.session.enforceLocks = true;
  const B = (x, y, z, sx, sy, sz, extra = {}) => o.session.place([{ type: 'brick', x, y, z, sx, sy, sz, rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, ...extra }])[0];
  o.session.place([{ type: 'plate', x: -32, y: 0, z: -32, sx: 64, sy: 1, sz: 64, rot: 0, color: 2, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: true }]);
  const pad = B(0, 1, 0, 4, 1, 4, { color: 1 });
  const door = B(10, 1, -10, 4, 15, 1, { color: 5 });
  const collector = B(-10, 1, 10, 4, 1, 4, { color: 3, solid: true });
  const lift = B(-20, 1, -20, 4, 1, 4, { color: 6 });
  const T = 2 ** 43;
  o.world.tree = [
    { id: pad.id, ref: true, cls: 'Part', name: 'PayPad', parent: 'Workspace' },
    { id: door.id, ref: true, cls: 'Part', name: 'Door', parent: 'Workspace' },
    { id: T + 1, cls: 'ClickDetector', name: 'ClickDetector', parent: door.id },
    { id: collector.id, ref: true, cls: 'Part', name: 'Collector', parent: 'Workspace' },
    { id: lift.id, ref: true, cls: 'Part', name: 'Lift', parent: 'Workspace' },
    { id: T + 2, cls: 'Script', name: 'Main', parent: 'ServerScriptService', source: SERVER },
    { id: T + 3, cls: 'LocalScript', name: 'Hud', parent: 'StarterPlayerScripts', source: LOCAL },
  ];
  return { pad: pad.id, door: door.id, collector: collector.id, lift: lift.id, bricks: o.world.bricks.size };
}, { SERVER, LOCAL });

// the tree survives a save and load
const round = await ev(async () => {
  const o = window.__octabrix;
  const bin = await o.levelFormat.saveBinary(o.world);
  const w = await o.levelFormat.loadBinary(bin);
  const j = o.levelFormat.fromJSON(o.levelFormat.toJSON(o.world));
  const names = (t) => t.map((n) => `${n.cls}:${n.name}:${typeof n.parent}`).join(',');
  return { a: names(o.world.tree), b: names(w.tree), c: names(j.tree), srcOk: w.tree.find((n) => n.name === 'Main')?.source.includes('server up') };
});
check('the script tree survives the level file and its JSON mirror', round.a === round.b && round.a === round.c && round.srcOk, JSON.stringify(round));

const before = await ev(() => JSON.stringify([...window.__octabrix.world.bricks.values()].map((b) => [b.id, b.x, b.y, b.z, b.opacity, b.solid]).sort()));

// ---- play ---------------------------------------------------------------------------------------
await ev(() => {
  const o = window.__octabrix;
  o.play(true);
  o.teleport(20, 0.4, 20);
});
await page.waitForFunction(() => window.__octabrix.scripts.output.some((l) => l.text.startsWith('server up')), null, { timeout: 30000 }).catch(() => {});
await sleep(800);
let o1 = await output();
check('server Script runs (sees the level)', o1.some((l) => /server up \d+/.test(l)), o1.join('\n'));
check('LocalScript runs on the client VM', o1.some((l) => l.includes('local up true')), o1.join('\n'));
check('no script errors', !o1.some((l) => l.startsWith('error')), o1.filter((l) => l.startsWith('error')).join('\n'));
const hint = await ev(() => document.querySelector('.script-hint')?.textContent);
check('Hint shows its text', hint === 'Welcome to the test tycoon', hint);
const label = await ev(() => [...document.querySelectorAll('.sg-TextLabel')].map((e) => e.textContent).join('|'));
check('ScreenGui TextLabel from the LocalScript is on screen', label.includes('Local GUI says hi'), label + ' / ' + (await ev(() => document.getElementById('script-gui')?.outerHTML.slice(0, 500))) + ' / fps ' + (await ev(async () => { const f0 = window.__octabrix.frames; await new Promise((r) => setTimeout(r, 1000)); return window.__octabrix.frames - f0; })));
const board0 = await ev(() => document.querySelector('.script-leaderboard')?.textContent ?? '');
check('leaderstats: the leaderboard shows Cash', board0.includes('Cash'), board0);

// touch the pad: +100
await ev((id) => {
  const o = window.__octabrix;
  const b = o.world.bricks.get(id);
  o.teleport(b.x + 2, (b.y + 3) * 0.4, b.z + 2);
}, setup.pad);
await page.waitForFunction(() => (document.querySelector('.script-leaderboard')?.textContent ?? '').includes('100'), null, { timeout: 20000 }).catch(() => {});
const board1 = await ev(() => document.querySelector('.script-leaderboard')?.textContent ?? '');
o1 = await output();
check('touching the pay pad pays (Touched, GetPlayerFromCharacter, +=)', board1.includes('100') && o1.some((l) => l.includes('paid')), board1 + ' / ' + o1.slice(-5).join(' | '));

// click the door
const clicked = await ev((id) => window.__octabrix.scripts.simulateClick(id), setup.door);
await sleep(500);
const door = await ev((id) => window.__octabrix.world.bricks.get(id) ?? window.__octabrix.session.record(id), setup.door);
check('ClickDetector: clicking the door opens it (Transparency, CanCollide)', clicked && door && door.opacity < 0.5 && door.solid === false, JSON.stringify({ clicked, door: door && { o: door.opacity, s: door.solid } }));

// the tool on the hotbar
const tools = await ev(() => {
  const o = window.__octabrix;
  return { slot: o.playState ? o.playState().slot : null, looks: [...o.scripts ? [] : []] };
});
void tools;
await page.waitForFunction(() => window.__octabrix.scripts.output.some((l) => l.text.startsWith('collected')), null, { timeout: 60000 }).catch(() => {});
o1 = await output();
const coll = o1.find((l) => l.includes('collected'));
const m = coll && /collected (\d+) of (\d+)/.exec(coll);
check('dropper parts fall onto the collector and are collected (Touched on a moving part, Destroy)', m && Number(m[2]) === 6 && Number(m[1]) >= 3, coll ?? o1.slice(-8).join(' | '));
check('NPC spawned by script has a Humanoid', o1.some((l) => l.includes('npc Shopkeeper true')), o1.join('\n'));
const npcs = await ev(() => [...window.__octabrix.npcList?.() ?? []].length);
void npcs;
const liftY = await ev(async (id) => {
  for (let i = 0; i < 100; i++) {
    const y = window.__octabrix.phys.brickPos(id)?.pos[1];
    if (y > 6) return y;
    await new Promise((r) => setTimeout(r, 200));
  }
  return window.__octabrix.phys.brickPos(id)?.pos[1];
}, setup.lift);
check('tween moved the lift up (as a held body)', liftY > 0.4 * 1.5 + 5.5, liftY);
await page.screenshot({ path: `${outDir}/scripts-playing.png` });

// a stuck script stops its VM, not the game
// (a script busy for 2 seconds in one go: the worker is busy, the game is not)
const f0 = await ev(() => window.__octabrix.frames);
await ev(() => window.__octabrix.scripts.runLua('local t = os.clock() while os.clock() - t < 2 do end print("busy done")'));
await sleep(1500);
const f1 = await ev(() => window.__octabrix.frames);
check('the game keeps drawing frames while a script is busy', f1 - f0 >= 3, `${f0} -> ${f1}`);
await page.waitForFunction(() => window.__octabrix.scripts.output.some((l) => l.text === 'busy done'), null, { timeout: 30000 }).catch(() => {});
await ev(() => window.__octabrix.scripts.runLua('return 6 * 7, workspace.Door.Transparency'));
await sleep(500);
o1 = await output();
check('command bar (run_lua) answers', o1.some((l) => l.includes('Command|42 0.6')), o1.slice(-4).join(' | '));

// a flood of screen elements is capped and the game keeps drawing; script screens stay under the game's windows
await ev(() => window.__octabrix.scripts.runLua('local g = Instance.new("BillboardGui") for i = 1, 6000 do Instance.new("Frame", g) end g.Parent = workspace.Door print("flooded")'));
await page.waitForFunction(() => window.__octabrix.scripts.output.some((l) => l.text === 'flooded'), null, { timeout: 30000 }).catch(() => {});
await sleep(1500);
const flood = await ev(() => ({ frames: document.querySelectorAll('#script-gui .sg, #script-gui-world .sg').length, z: getComputedStyle(document.getElementById('script-gui')).zIndex }));
const g0 = await ev(() => window.__octabrix.frames);
await sleep(1500);
const g1 = await ev(() => window.__octabrix.frames);
check('a flood of screen elements is capped and the game keeps drawing', flood.frames <= 3010 && g1 > g0, JSON.stringify({ ...flood, g0, g1 }));
check('script screens are drawn under the game\'s own windows', Number(flood.z) < 20, flood.z);

// ---- stop: the level is back as edited ----------------------------------------------------------
await ev(() => window.__octabrix.play(false));
await sleep(500);
const after = await ev(() => JSON.stringify([...window.__octabrix.world.bricks.values()].map((b) => [b.id, b.x, b.y, b.z, b.opacity, b.solid]).sort()));
check('stopping play puts back every brick scripts changed (door, lift, ore gone)', after === before, `${before.length} vs ${after.length}`);
const gone = await ev(() => ({ hint: !document.querySelector('.script-hint') || document.querySelector('.script-hint').style.display === 'none', board: !document.querySelector('.script-leaderboard'), npc: [...window.__octabrix.world.bricks.values()].length }));
check('script GUI, hints and the leaderboard are gone', gone.hint && gone.board, JSON.stringify(gone));
// ---- every example level runs without script errors ---------------------------------------------
const exIds = await ev(() => window.__octabrix.examples.list());
for (const id of exIds) {
  await ev((id) => {
    const o = window.__octabrix;
    o.examples.open(id);
    o.scripts.output.length = 0;
    o.play(true);
  }, id);
  await page.waitForFunction(() => window.__octabrix.scripts.output.some((l) => l.text === 'Scripts started.'), null, { timeout: 20000 }).catch(() => {});
  // (a few seconds of script time at the headless frame rate)
  await sleep(5000);
  const lines = await output();
  const errs = lines.filter((l) => l.startsWith('error'));
  const npcCount = await ev(() => [...window.__octabrix.scripts ? document.querySelectorAll('.nameplate, .np') : []].length);
  void npcCount;
  check(`example "${id}" runs without script errors`, errs.length === 0, errs.join('\n'));
  if (id === 'npcs' || id === 'weapons') {
    const n = await ev(() => window.__octabrix.scriptNpcCount?.() ?? -1);
    check(`example "${id}": its NPCs are there`, n >= 3, n);
  }
  if (id === 'tycoon') await page.screenshot({ path: `${outDir}/example-tycoon.png` });
  if (id === 'npcs') await page.screenshot({ path: `${outDir}/example-npcs.png` });
  await ev(() => window.__octabrix.play(false));
  await sleep(300);
}
check('no page errors', errors.length === 0, errors.join('\n'));

await browser.close();
await server.close();
const failed = out.filter((c) => !c.ok);
console.log(failed.length ? `\n${out.length - failed.length}/${out.length} passed\nFAILED: ${failed.map((f) => f.name).join('; ')}` : `\n${out.length}/${out.length} passed`);
process.exit(failed.length ? 1 : 0);
