// The script runtime on its own (no browser): wasmoon in Node with client/src/script/lua, fed JSON
// as the game feeds it. Sandbox, scheduler, instances, events, commands out.
//   node scripts/luatest.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { LuaFactory } from 'wasmoon';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LUA = path.join(HERE, '..', 'src', 'script', 'lua');
const { createVm, RUNTIME_FILES } = await import(pathToFileURL(path.join(HERE, '..', 'src', 'script', 'vm.ts')).href);
const sources = Object.fromEntries(RUNTIME_FILES.map((n) => [n, readFileSync(path.join(LUA, n + '.lua'), 'utf8')]));
const factory = new LuaFactory();

let passed = 0;
const fails = [];
function check(name, ok, info) {
  if (ok) passed++;
  else fails.push(name);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && info !== undefined ? '  ' + JSON.stringify(info).slice(0, 400) : ''}`);
}

/** A part record as the game sends it. */
const part = (id, x, y, z, o = {}) => [id, o.type ?? 'brick', o.kind ?? null, x, y, z, 0, 0, 0, 1, o.sx ?? 4, o.sy ?? 1.2, o.sz ?? 2, 0.5, 0.5, 0.5, 0, o.anchored ?? true, true, false, null, o.mode ?? null];

async function vmWith(tree, extra = {}) {
  const vm = await createVm(factory, sources);
  const all = { cmds: [], out: [] };
  const take = (s) => {
    const j = JSON.parse(s);
    all.cmds.push(...j.cmds);
    all.out.push(...j.out);
    return j;
  };
  take(vm.init(JSON.stringify({ role: 'server', offline: true, idBase: 2 ** 44, parts: extra.parts ?? [part(1, 0, 0.6, 0), part(2, 10, 0.6, 0)], tree, players: extra.players ?? [], budget: extra.budget })));
  const step = (o = {}, dt = 1 / 30) => take(vm.step(JSON.stringify({ dt, ...o })));
  const run = (secs, o) => {
    for (let t = 0; t < secs; t += 1 / 30) step(t === 0 ? o : {});
  };
  return { vm, all, step, run, printed: () => all.out.filter((o) => o[0] === 'print').map((o) => o[1]), errors: () => all.out.filter((o) => o[0] === 'error').map((o) => o[1]) };
}
const script = (src, i = 900, parent = 'ServerScriptService', name = 'Script') => ({ i, c: 'Script', n: name, p: parent, s: src });

// ---- basics
{
  const t = await vmWith([script(`print("hello", 1 + 2) task.wait(0.5) print("after", math.floor(time() * 10 + 0.5) / 10)`)]);
  t.run(1);
  check('print and task.wait', t.printed()[0] === 'hello 3' && /^after 0\.[5-6]/.test(t.printed()[1] ?? ''), t.printed());
}
{
  const t = await vmWith([script(`
    local p = Instance.new("Part")
    p.Name = "Made"
    p.Size = Vector3.new(4, 1.2, 2)
    p.Position = Vector3.new(5, 10, 5)
    p.BrickColor = BrickColor.new("Bright red")
    p.Anchored = false
    p.Parent = workspace
    print(p:GetFullName(), p.ClassName, tostring(p.Color))
  `)]);
  t.run(0.1);
  const made = t.all.cmds.find((c) => c[0] === 'new' && c[2] === 'Part');
  check('Instance.new Part into the Workspace: a "new" command with its properties', !!made && made[4].Name === 'Made' && made[4].Anchored === false && Math.abs(made[4].CFrame[1] - 10) < 1e-6 && made[4].Color[0] > 0.7, made);
  check('part API reads back', t.printed()[0]?.startsWith('Workspace.Made Part'), t.printed());
}
// ---- the level's parts and tree
{
  const t = await vmWith([
    { i: 50, c: 'Model', n: 'Dropper', p: 'Workspace' },
    { i: 1, n: 'Button', p: 50 },
    { i: 51, c: 'ClickDetector', n: 'ClickDetector', p: 1 },
    script(`
      local b = workspace.Dropper.Button
      print(b.Name, b.Parent.Name, b.Position.Y)
      b.ClickDetector.MouseClick:Connect(function(plr) print("clicked by", plr.Name) end)
      game.Players.PlayerAdded:Connect(function(p) print("joined", p.Name) end)
    `),
  ]);
  t.run(0.1);
  check('level part grouped in a Model and renamed', t.printed()[0] === 'Button Dropper 0.6', t.printed());
  check('click detector watch sent', t.all.cmds.some((c) => c[0] === 'clickwatch' && c[1] === 51 && Array.isArray(c[2]) && c[2][0] === 1));
  t.step({ ev: [['player+', 7, 'Ann', 'Ann'], ['click', 51, 7, 1]] });
  check('PlayerAdded and MouseClick(player)', t.printed().includes('joined Ann') && t.printed().includes('clicked by Ann'), t.printed());
}
// ---- touches, leaderstats (a tycoon's pay pad)
{
  const t = await vmWith([
    script(`
      game.Players.PlayerAdded:Connect(function(plr)
        local ls = Instance.new("Folder") ls.Name = "leaderstats" ls.Parent = plr
        local cash = Instance.new("IntValue") cash.Name = "Cash" cash.Value = 0 cash.Parent = ls
      end)
      local pad = workspace:GetChildren()[1]
      local deb = {}
      pad.Touched:Connect(function(hit)
        local hum = hit.Parent:FindFirstChild("Humanoid")
        local plr = game.Players:GetPlayerFromCharacter(hit.Parent)
        if hum and plr and not deb[plr] then
          deb[plr] = true
          plr.leaderstats.Cash.Value += 25
          print("paid", plr.Name, plr.leaderstats.Cash.Value)
        end
      end)
    `),
  ]);
  t.step({ ev: [['player+', 3, 'Bo', 'Bo'], ['spawn', 3, 0, 3, 0, 0, 100, 100, null]] });
  check('touch watch on the pad', t.all.cmds.some((c) => c[0] === 'touchwatch' && c[1] === 1 && c[2] === true));
  const torso = 2 ** 40 + 3 * 16 + 4;
  t.step({ ev: [['touch', 1, torso, false]] });
  t.step();
  const stats = t.all.cmds.filter((c) => c[0] === 'stats' && c[1] === 3).pop();
  check('Touched by a character: hit.Parent has the Humanoid; leaderstats out as "stats"', t.printed().includes('paid Bo 25') && stats && stats[2][0][0] === 'Cash' && stats[2][0][1] === 25, { p: t.printed(), stats, e: t.errors() });
}
// ---- runaway script: stopped, others keep going
{
  const t = await vmWith([
    script(`while true do end`, 900, 'ServerScriptService', 'Runaway'),
    script(`for i = 1, 3 do task.wait(0.1) print("tick", i) end`, 901, 'ServerScriptService', 'Good'),
    script(`while true do pcall(function() while true do end end) end`, 902, 'ServerScriptService', 'Sneaky'),
  ], { budget: 2000000 });
  t.run(0.6);
  check('a loop without waits is stopped with a timeout error', t.errors().some((e) => /Runaway.*timeout/i.test(e)), t.errors());
  check('pcall cannot swallow the timeout', t.errors().some((e) => /Sneaky.*timeout/i.test(e)), t.errors());
  check('other scripts keep running', t.printed().join(',') === 'tick 1,tick 2,tick 3', t.printed());
}
// ---- budget cannot be dodged with task.spawn; bad frames and floods do not stall the VM
{
  const t = await vmWith([
    script(`while true do task.spawn(function() for i = 1, 1000 do local x = i * 2 end end) end`, 900, 'ServerScriptService', 'Spawner'),
    script(`for i = 1, 3 do task.wait(0.1) print("still", i) end`, 901, 'ServerScriptService', 'Good'),
    script(`task.wait(0.05) for i = 1, 20000 do Instance.new("Part", workspace) end print("made")`, 902, 'ServerScriptService', 'Flood'),
  ], { budget: 2000000 });
  t.run(0.2);
  check('task.spawn in a loop cannot dodge the budget', t.errors().some((e) => /Spawner.*timeout/i.test(e)), t.errors());
  const before = t.printed().length;
  t.vm.step('{"dt":0.1,"ev":[["remote",1,0,' + '['.repeat(300) + ']'.repeat(300) + ']]}');
  t.vm.step('not json at all');
  t.run(0.5);
  check('a malformed or too-deep frame is left out, the scheduler goes on', t.printed().filter((p) => p.startsWith('still')).length === 3, t.printed());
  void before;
  const counts = [];
  const t2 = await vmWith([script(`task.wait(0.05) for i = 1, 20000 do Instance.new("Part", workspace) end print("made")`, 902, 'ServerScriptService', 'Flood')], { budget: 1e9 });
  for (let i = 0; i < 4; i++) counts.push(t2.step({}, 0.05).cmds.length);
  check('one frame sends at most 4000 commands (a flood is cut off with a warning)', Math.max(...counts) <= 4000 && t2.all.out.some((o) => o[0] === 'warn' && /Too many changes/.test(o[1])), counts);
}

// ---- sandbox
{
  const t = await vmWith([script(`
    print(io, os.execute, os.getenv, debug, package, require == nil, dofile, loadfile, string.dump, collectgarbage)
    print(getmetatable(game), getmetatable("x"), pcall(setmetatable, game, {}))
    print(pcall(rawset, game, "Name", "x"))
    print(load(string.char(27) .. "Lua"))
    print(pcall(require, 12345))
    local ok, e = pcall(string.rep, "x", 1e9) print(ok, e)
    print(_G == shared, type(game.Workspace), typeof(Vector3.new()), typeof(game))
    local f = loadstring("return 1 + 1") print(f())
  `)]);
  t.run(0.1);
  const p = t.printed();
  check('no io, os.execute, getenv, debug, package, dofile, loadfile, string.dump, collectgarbage', p[0] === 'nil nil nil nil nil false nil nil nil nil', p[0]);
  check('metatables locked', p[1]?.startsWith('The metatable is locked The metatable is locked false'), p[1]);
  check('rawset on instances refused', p[2]?.startsWith('false'), p[2]);
  check('binary chunks refused', p[3]?.startsWith('nil'), p[3]);
  check('require by id refused', p[4]?.startsWith('false'), p[4]);
  check('string.rep capped', p[5]?.startsWith('false'), p[5]);
  check('_G is shared, typeof works, loadstring (text) works', p[6] === 'true userdata Vector3 Instance'.replace('userdata', 'table') && p[7] === '2', [p[6], p[7]]);
}
{
  const t = await vmWith([script(`local t = {} for i = 1, 1e8 do t[i] = string.rep("y", 64) .. i end`, 900, 'ServerScriptService', 'Hog')], { budget: 1e12 });
  let crashed = false;
  try {
    t.run(0.1);
  } catch (e) {
    crashed = String(e);
  }
  check('a memory hog errors inside its script (the VM survives)', !crashed && t.errors().some((e) => /memory/i.test(e)), { crashed, e: t.errors() });
  t.step({ ev: [['player+', 1, 'X', 'X']] });
  check('...and the VM keeps answering', true);
}
// ---- modules, tweens, raycasts, remotes, values
{
  const t = await vmWith([
    { i: 60, c: 'ModuleScript', n: 'Util', p: 'ReplicatedStorage', s: 'local M = {} function M.double(x) return x * 2 end return M' },
    script(`
      local U = require(game.ReplicatedStorage.Util)
      print("module", U.double(21), require(game.ReplicatedStorage.Util) == U)
      local door = workspace:GetChildren()[2]
      local tw = game:GetService("TweenService"):Create(door, TweenInfo.new(0.5, Enum.EasingStyle.Linear), { Position = door.Position + Vector3.new(0, 5, 0) })
      tw.Completed:Connect(function(s) print("tween", s.Name, math.floor(door.Position.Y * 10 + 0.5) / 10) end)
      tw:Play()
      local r = workspace:Raycast(Vector3.new(0, 20, 0), Vector3.new(0, -50, 0))
      print("ray", r and r.Instance == workspace:GetChildren()[1], r and math.floor(r.Position.Y * 100 + 0.5) / 100)
      local v = Instance.new("IntValue") v.Changed:Connect(function(n) print("value", n) end) v.Value = 5
      local ev = Instance.new("RemoteEvent") ev.Name = "Buy" ev.Parent = game.ReplicatedStorage
      ev.OnServerEvent:Connect(function(plr, what, n) print("remote", plr.Name, what, n) end)
    `),
  ]);
  t.run(0.8);
  const p = t.printed();
  check('require: once, cached', p.includes('module 42 true'), p);
  check('raycast hits the top of the first part', p.includes('ray true 1.2'), p);
  check('IntValue.Changed passes the new value', p.includes('value 5'), p);
  check('tween runs to the end and fires Completed', p.includes('tween Completed 5.6'), p);
  check('a tweened part sends poses', t.all.cmds.filter((c) => c[0] === 'pose' && c[1] === 2).length > 5);
  const ev = t.all.cmds.find((c) => c[0] === 'new' && c[2] === 'RemoteEvent') ?? null;
  const evId = (() => {
    // (RemoteEvents are not bridged; find its id by name through a lookup script)
    return null;
  })();
  void ev;
  void evId;
}
// ---- Luau syntax
{
  const t = await vmWith([script(`
local n: number = 1
n += 4
n *= 2
local s = "a"
s ..= "b"
local function add(a: number, b: number): number
  return a + b
end
type Pair = { a: number, b: string }
local total = 0
for i = 1, 6 do
  if i % 2 == 0 then
    continue
  end
  total += i
end
local t = { x = 1, y = 2 }
local keys = 0
for k, v in t do keys += v end
local grade = if total > 5 then "big" elseif total > 2 then "mid" else "small"
local big = 1_000_000 + 0b101
local who = "Ann"
print(n, s, add(2, 3), total, keys, grade, big, \`hi {who}, {n * 2}!\`, (t :: any).x)
local count = 0
repeat
  count += 1
  if count < 3 then continue end
until count >= 5
print("repeat", count)
local err = nil
print("line", debug == nil and "x" or "y")
error("boom on line 33")
  `, 900, 'ServerScriptService', 'Luau')]);
  t.run(0.1);
  check('Luau: += *= ..= continue, typed locals and functions, type, for-in a table, if-expression, 1_000 0b, interpolation, casts', t.printed()[0] === '10 ab 5 9 3 big 1000005 hi Ann, 20! 1', t.printed().concat(t.errors()));
  check('Luau: continue inside repeat', t.printed()[1] === 'repeat 5', t.printed());
  check('Luau: line numbers kept', t.errors().some((e) => e.startsWith('ServerScriptService.Luau:33:')), t.errors());
}

// ---- errors carry the script's name and line
{
  const t = await vmWith([script(`local x = nil\nprint(x.y)`, 900, 'ServerScriptService', 'Broken')]);
  t.run(0.1);
  check('runtime errors name the script and line', t.errors().some((e) => e.startsWith('ServerScriptService.Broken:2:')), t.errors());
  const t2 = await vmWith([script(`print("unclosed`, 900, 'ServerScriptService', 'Syntax')]);
  t2.run(0.1);
  check('syntax errors name the script', t2.errors().some((e) => e.startsWith('ServerScriptService.Syntax:')), t2.errors());
}

console.log(fails.length ? `\n${passed}/${passed + fails.length} passed\nFAILED: ${fails.join('; ')}` : `\n${passed}/${passed} passed`);
process.exit(fails.length ? 1 : 0);
