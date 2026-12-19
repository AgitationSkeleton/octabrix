-- Octabrix script runtime, part 1: the sandbox, JSON, output, signals and the task scheduler.
-- The runtime files run once, in order, with the full standard library; user scripts never see it:
-- each runs in its own environment made from SAFE (sandbox.lua builds it), and every thread runs
-- with an instruction budget per resume (a script that never waits is stopped with an error).
-- Nothing from JavaScript is ever handed to Lua: the host talks to this VM only through JSON text
-- (__init / __step in bridge.lua).

local rawget, rawset, setmetatable, getmetatable, type, pairs, ipairs, next, select, tostring, tonumber, error, pcall, xpcall =
  rawget, rawset, setmetatable, getmetatable, type, pairs, ipairs, next, select, tostring, tonumber, error, pcall, xpcall
local co_create, co_resume, co_status, co_running, co_yield, co_close = coroutine.create, coroutine.resume, coroutine.status, coroutine.running, coroutine.yield, coroutine.close
local sethook = debug.sethook
local traceback = debug.traceback
local tconcat, tinsert, tremove, tsort, tunpack, tpack = table.concat, table.insert, table.remove, table.sort, table.unpack, table.pack
local sfmt, sbyte, schar, ssub, sfind, sgsub, srep = string.format, string.byte, string.char, string.sub, string.find, string.gsub, string.rep
local floor, huge = math.floor, math.huge

RT = {}           -- the runtime's own namespace (bridge.lua and instance.lua add to it)
local RT = RT

-- ---------------------------------------------------------------- JSON
local json = {}
RT.json = json

local escapes = { ['"'] = '\\"', ['\\'] = '\\\\', ['\b'] = '\\b', ['\f'] = '\\f', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
local function escstr(s)
  return '"' .. sgsub(s, '[%c"\\]', function(c) return escapes[c] or sfmt('\\u%04x', sbyte(c)) end) .. '"'
end

local NULL = setmetatable({}, { __tostring = function() return 'null' end })
json.null = NULL

local function encode(v, out, depth)
  local t = type(v)
  if v == nil or v == NULL then out[#out + 1] = 'null'
  elseif t == 'boolean' then out[#out + 1] = v and 'true' or 'false'
  elseif t == 'number' then
    if v ~= v or v == huge or v == -huge then out[#out + 1] = '0'
    elseif math.type(v) == 'integer' then out[#out + 1] = sfmt('%d', v)
    else out[#out + 1] = sfmt('%.10g', v) end
  elseif t == 'string' then out[#out + 1] = escstr(v)
  elseif t == 'table' then
    if depth > 60 then error('json: too deep') end
    local n = #v
    if n > 0 or next(v) == nil then
      out[#out + 1] = '['
      for i = 1, n do
        if i > 1 then out[#out + 1] = ',' end
        encode(v[i], out, depth + 1)
      end
      out[#out + 1] = ']'
    else
      out[#out + 1] = '{'
      local first = true
      for k, x in pairs(v) do
        if type(k) == 'string' or type(k) == 'number' then
          if not first then out[#out + 1] = ',' end
          first = false
          out[#out + 1] = escstr(tostring(k))
          out[#out + 1] = ':'
          encode(x, out, depth + 1)
        end
      end
      out[#out + 1] = '}'
    end
  else
    out[#out + 1] = 'null'
  end
end

function json.encode(v)
  local out = {}
  encode(v, out, 0)
  return tconcat(out)
end

local function decode_error(s, i, what) error(sfmt('json: %s at %d', what, i), 0) end

local function skip(s, i)
  local _, e = sfind(s, '^[ \n\r\t]*', i)
  return e + 1
end

local decode_value
local function decode_string(s, i)
  local out, j = {}, i + 1
  while true do
    local a, b = sfind(s, '["\\]', j)
    if not a then decode_error(s, i, 'unterminated string') end
    out[#out + 1] = ssub(s, j, a - 1)
    if ssub(s, a, a) == '"' then return tconcat(out), a + 1 end
    local c = ssub(s, a + 1, a + 1)
    if c == 'u' then
      local code = tonumber(ssub(s, a + 2, a + 5), 16) or 63
      if code >= 0xD800 and code <= 0xDBFF and ssub(s, a + 6, a + 7) == '\\u' then
        local lo = tonumber(ssub(s, a + 8, a + 11), 16) or 0
        code = 0x10000 + ((code - 0xD800) << 10) + (lo - 0xDC00)
        j = a + 12
      else
        j = a + 6
      end
      out[#out + 1] = utf8.char(code)
    else
      local map = { b = '\b', f = '\f', n = '\n', r = '\r', t = '\t' }
      out[#out + 1] = map[c] or c
      j = a + 2
    end
  end
end

decode_value = function(s, i, depth)
  if depth > 200 then decode_error(s, i, 'too deep') end
  i = skip(s, i)
  local c = ssub(s, i, i)
  if c == '{' then
    local t = {}
    i = skip(s, i + 1)
    if ssub(s, i, i) == '}' then return t, i + 1 end
    while true do
      if ssub(s, i, i) ~= '"' then decode_error(s, i, 'expected key') end
      local k
      k, i = decode_string(s, i)
      i = skip(s, i)
      if ssub(s, i, i) ~= ':' then decode_error(s, i, 'expected :') end
      local v
      v, i = decode_value(s, i + 1, depth + 1)
      t[k] = v
      i = skip(s, i)
      local d = ssub(s, i, i)
      if d == '}' then return t, i + 1 end
      if d ~= ',' then decode_error(s, i, 'expected , or }') end
      i = skip(s, i + 1)
    end
  elseif c == '[' then
    local t, n = {}, 0
    i = skip(s, i + 1)
    if ssub(s, i, i) == ']' then return t, i + 1 end
    while true do
      local v
      v, i = decode_value(s, i, depth + 1)
      n = n + 1
      t[n] = v
      i = skip(s, i)
      local d = ssub(s, i, i)
      if d == ']' then return t, i + 1 end
      if d ~= ',' then decode_error(s, i, 'expected , or ]') end
      i = i + 1
    end
  elseif c == '"' then
    return decode_string(s, i)
  elseif c == 't' and ssub(s, i, i + 3) == 'true' then return true, i + 4
  elseif c == 'f' and ssub(s, i, i + 4) == 'false' then return false, i + 5
  elseif c == 'n' and ssub(s, i, i + 3) == 'null' then return nil, i + 4
  else
    local a, b = sfind(s, '^-?%d+%.?%d*[eE]?[-+]?%d*', i)
    if not a then decode_error(s, i, 'unexpected character') end
    return tonumber(ssub(s, a, b)), b + 1
  end
end

function json.decode(s)
  if type(s) ~= 'string' then error('json: expected a string', 2) end
  local v, i = decode_value(s, 1, 0)
  return v
end

-- ---------------------------------------------------------------- output
-- Lines for the Output window: {kind, text, source}. kind: 'print' | 'warn' | 'error' | 'info'.
local outbox = {}
local outCount = 0
RT.MAX_OUT_PER_STEP = 200

function RT.out(kind, text, source)
  outCount = outCount + 1
  if outCount > RT.MAX_OUT_PER_STEP then
    if outCount == RT.MAX_OUT_PER_STEP + 1 then outbox[#outbox + 1] = { 'warn', 'Too much output this frame; the rest is left out.', '' } end
    return
  end
  if #text > 2000 then text = ssub(text, 1, 2000) .. '...' end
  outbox[#outbox + 1] = { kind, text, source or '' }
end

function RT.takeOutput()
  local o = outbox
  outbox = {}
  outCount = 0
  return o
end

-- ---------------------------------------------------------------- budget
-- Every resume of a script thread gets an instruction budget. The count hook adds up; past the
-- budget the thread errors ("timeout") and keeps erroring (pcall cannot swallow it: the sandbox's
-- pcall rethrows it), so the whole resume unwinds. A C function that runs long (string.rep...) is
-- not counted: the host's watchdog stops the whole VM if a step takes too long.
local HOOK_EVERY = 1000
RT.BUDGET = 10000000
local used = 0
local timedOut = false
RT.TIMEOUT = 'Script timeout: exhausted allowed execution time (a loop without task.wait?)'
local TIMEOUT = RT.TIMEOUT

local function hook()
  used = used + HOOK_EVERY
  if used > RT.BUDGET then
    timedOut = true
    error(TIMEOUT, 0)
  end
end
RT.hook = hook
RT.HOOK_EVERY = HOOK_EVERY

function RT.isTimedOut() return timedOut end

--- Resume a thread with the budget on. Returns ok, ...
-- how many script threads are running inside each other right now (0: the runtime itself)
local nesting = 0
local function resume(co, ...)
  -- (a thread resumed from inside another, by task.spawn or an event, spends the outer one's budget)
  if nesting == 0 then
    used = 0
    timedOut = false
  end
  sethook(co, hook, '', HOOK_EVERY)
  nesting = nesting + 1
  local r = tpack(co_resume(co, ...))
  nesting = nesting - 1
  return tunpack(r, 1, r.n)
end
RT.resume = resume

-- ---------------------------------------------------------------- threads and scripts
-- threadScript[co] = the Script instance whose code runs in it (nil for runtime threads)
local threadScript = setmetatable({}, { __mode = 'k' })
RT.threadScript = threadScript
local deadThreads = setmetatable({}, { __mode = 'k' })

function RT.currentScript()
  local co = co_running()
  return co and threadScript[co] or nil
end

local function fullName(inst)
  if inst and RT.fullName then return RT.fullName(inst) end
  return '?'
end

--- Report an error from a thread (message already has "Name:line:" from the chunk name).
local function report(co, err)
  local s = threadScript[co]
  local msg = tostring(err)
  if msg == TIMEOUT and s then msg = fullName(s) .. ': ' .. TIMEOUT end
  local tb = traceback(co, '', 1) or ''
  -- keep only the script frames (chunk names that are instance paths, never the runtime's)
  local lines = {}
  for line in tb:gmatch('[^\n]+') do
    local l = line:match('^%s*(.-)%s*$')
    if l ~= '' and l ~= 'stack traceback:' and not l:find('^%[') and not l:find('^%(') and not l:find('runtime') then lines[#lines + 1] = l end
  end
  RT.out('error', msg, s and fullName(s) or '')
  if #lines > 0 then RT.out('info', 'Stack: ' .. tconcat(lines, ' | '), s and fullName(s) or '') end
end
RT.report = report

--- Run fn(...) in a new thread now (task.spawn). The thread belongs to `script` (or the current one).
function RT.spawnThread(script, fn, ...)
  local co = type(fn) == 'thread' and fn or co_create(fn)
  if script then threadScript[co] = script end
  RT.resumeThread(co, ...)
  return co
end

--- Resume a waiting/new thread, reporting errors. Skips dead and killed threads.
function RT.resumeThread(co, ...)
  if deadThreads[co] or co_status(co) ~= 'suspended' then return end
  local ok, err = resume(co, ...)
  if not ok then report(co, err) end
  -- (a nested thread that ran out of budget stops its parent too)
  if timedOut and nesting > 0 then error(TIMEOUT, 0) end
end

--- A script stopped (Disabled, destroyed, removed from the game): its threads never run again.
function RT.killScriptThreads(script)
  for co, s in pairs(threadScript) do
    if s == script then deadThreads[co] = true end
  end
end

-- ---------------------------------------------------------------- scheduler
local now = 0           -- seconds since the game started (time())
local waiting = {}      -- {co, at, args...}
local deferred = {}
RT.FRAME = 1 / 60

function RT.now() return now end

local function schedule(co, at, ...)
  waiting[#waiting + 1] = { co = co, at = at, args = tpack(...) }
end
RT.schedule = schedule

--- task.wait / wait: yield the running thread for `t` seconds (at least one frame).
function RT.wait(t)
  local co = co_running()
  if not co or nesting == 0 then error('wait can only be called from a script thread', 2) end
  t = tonumber(t) or 0
  if t ~= t or t < 0 then t = 0 end
  schedule(co, now + math.max(t, RT.FRAME * 0.5), '__wait', now)
  return co_yield()
end

function RT.defer(co, ...)
  deferred[#deferred + 1] = { co = co, args = tpack(...) }
end

--- Advance time and resume what is due. Called by __step after the incoming events fired.
function RT.runScheduler(dt)
  now = now + dt
  -- due threads (in time order; new waits made now wait for a later step)
  local due, keep = {}, {}
  for _, w in ipairs(waiting) do
    if w.at <= now + 1e-9 then due[#due + 1] = w else keep[#keep + 1] = w end
  end
  waiting = keep
  tsort(due, function(a, b) return a.at < b.at end)
  for _, w in ipairs(due) do
    if w.args[1] == '__wait' then
      RT.resumeThread(w.co, now - w.args[2], now)
    else
      RT.resumeThread(w.co, tunpack(w.args, 1, w.args.n))
    end
  end
  RT.runDeferred()
end

function RT.runDeferred()
  for _ = 1, 10 do
    if #deferred == 0 then return end
    local d = deferred
    deferred = {}
    for _, w in ipairs(d) do RT.resumeThread(w.co, tunpack(w.args, 1, w.args.n)) end
  end
end

function RT.cancelThread(co)
  deadThreads[co] = true
  for i = #waiting, 1, -1 do if waiting[i].co == co then tremove(waiting, i) end end
end

-- ---------------------------------------------------------------- signals
-- RBXScriptSignal-like: :Connect(fn) -> connection {Connected, :Disconnect()}, :Once, :Wait.
-- Handlers run each in its own thread (owned by the script that connected), so one that waits or
-- errors does not hold up the others.
local Signal = {}
Signal.__index = Signal
RT.Signal = Signal

local Connection = {}
Connection.__index = function(c, k)
  if k == 'Connected' then return rawget(c, '_on') == true end
  return Connection[k]
end
function Connection:Disconnect()
  if not rawget(self, '_on') then return end
  rawset(self, '_on', false)
  local sig = rawget(self, '_sig')
  for i, c in ipairs(sig._conns) do
    if c == self then tremove(sig._conns, i) break end
  end
  if sig._onEmpty and #sig._conns == 0 then sig._onEmpty() end
end
Connection.disconnect = Connection.Disconnect
Connection.__tostring = function() return 'Connection' end
RT.Connection = Connection

function RT.newSignal(name, onFirst, onEmpty)
  return setmetatable({ _conns = {}, _waiters = {}, _name = name, _onFirst = onFirst, _onEmpty = onEmpty }, Signal)
end

function Signal:Connect(fn)
  if type(fn) ~= 'function' then error('Attempt to connect failed: Passed value is not a function', 2) end
  local c = setmetatable({ _on = true, _fn = fn, _sig = self, _script = RT.currentScript() }, Connection)
  local first = #self._conns == 0
  self._conns[#self._conns + 1] = c
  if first and self._onFirst then self._onFirst() end
  return c
end
Signal.connect = Signal.Connect

function Signal:Once(fn)
  local c
  c = self:Connect(function(...)
    c:Disconnect()
    return fn(...)
  end)
  return c
end

function Signal:Wait()
  local co = co_running()
  if not co then error('Wait must be called from a script thread', 2) end
  self._waiters[#self._waiters + 1] = co
  if self._onFirst and #self._conns == 0 and #self._waiters == 1 then self._onFirst() end
  return co_yield()
end
Signal.wait = Signal.Wait

function Signal:Fire(...)
  local conns = { tunpack(self._conns) }
  for _, c in ipairs(conns) do
    if rawget(c, '_on') then
      local s = rawget(c, '_script')
      if s and RT.scriptStopped and RT.scriptStopped(s) then
        c:Disconnect()
      else
        RT.spawnThread(s, rawget(c, '_fn'), ...)
      end
    end
  end
  if #self._waiters > 0 then
    local ws = self._waiters
    self._waiters = {}
    for _, co in ipairs(ws) do RT.resumeThread(co, ...) end
  end
end

function Signal:HasConnections() return #self._conns > 0 or #self._waiters > 0 end
function Signal:DisconnectAll()
  for _, c in ipairs({ tunpack(self._conns) }) do c:Disconnect() end
end
Signal.__tostring = function(s) return 'Signal ' .. (s._name or '') end

-- ---------------------------------------------------------------- helpers
function RT.pack(...) return tpack(...) end
RT.unpack = tunpack
RT.NULL = NULL

--- An error with the caller's position, as the engine's own API errors read.
function RT.argError(n, fname, expected, got)
  error(sfmt('invalid argument #%d to \'%s\' (%s expected, got %s)', n, fname, expected, RT.typeof and RT.typeof(got) or type(got)), 3)
end
