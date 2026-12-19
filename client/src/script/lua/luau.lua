-- Octabrix script runtime: Luau syntax to Lua 5.4, before a script is loaded. Scripts may be written
-- the way most game scripts are written: compound assignment (x += 1, ..=), continue, string
-- interpolation (`Cash: {n}`), if-expressions (local v = if a then b else c), iterating a table
-- directly (for k, v in t do), type annotations (local n: number, function f(a: T): R, type X = ...,
-- casts x :: T), and number literals with _ and 0b. Line numbers are kept (errors point at the
-- script's own lines): removed text leaves its newlines behind.

local RT = RT
local sfind, ssub, sbyte, sgsub, sfmt, srep = string.find, string.sub, string.byte, string.gsub, string.format, string.rep
local tconcat = table.concat

local KEYWORDS = {
  ['and'] = true, ['break'] = true, ['do'] = true, ['else'] = true, ['elseif'] = true, ['end'] = true, ['false'] = true,
  ['for'] = true, ['function'] = true, ['goto'] = true, ['if'] = true, ['in'] = true, ['local'] = true, ['nil'] = true,
  ['not'] = true, ['or'] = true, ['repeat'] = true, ['return'] = true, ['then'] = true, ['true'] = true, ['until'] = true, ['while'] = true,
}
local OPS = { '...', '..=', '//=', '::', '->', '..', '==', '~=', '<=', '>=', '//', '+=', '-=', '*=', '/=', '%=', '^=', '<<', '>>' }
local COMPOUND = { ['+='] = '+', ['-='] = '-', ['*='] = '*', ['/='] = '/', ['//='] = '//', ['%='] = '%', ['^='] = '^', ['..='] = '..' }

-- ---------------------------------------------------------------- tokens
-- {k = kind, v = text}; kinds: ws, comment, string, bt (backtick string), name, number, op
local function tokenize(src)
  local toks = {}
  local i, n = 1, #src
  local function add(k, v) toks[#toks + 1] = { k = k, v = v } end
  while i <= n do
    local c = ssub(src, i, i)
    if sfind(c, '%s') then
      local _, e = sfind(src, '^%s+', i)
      add('ws', ssub(src, i, e))
      i = e + 1
    elseif ssub(src, i, i + 1) == '--' then
      local lvl = src:match('^%-%-%[(=*)%[', i)
      if lvl then
        local _, e = sfind(src, ']' .. lvl .. ']', i, true)
        e = e or n
        add('comment', ssub(src, i, e))
        i = e + 1
      else
        local e = sfind(src, '\n', i, true)
        e = e and e - 1 or n
        add('comment', ssub(src, i, e))
        i = e + 1
      end
    elseif c == '"' or c == "'" then
      local j = i + 1
      while j <= n do
        local d = ssub(src, j, j)
        if d == '\\' then j = j + 2
        elseif d == c or d == '\n' then break
        else j = j + 1 end
      end
      add('string', ssub(src, i, j))
      i = j + 1
    elseif c == '`' then
      local j = i + 1
      local depth = 0
      while j <= n do
        local d = ssub(src, j, j)
        if d == '\\' then j = j + 2
        elseif d == '{' then depth = depth + 1 j = j + 1
        elseif d == '}' then depth = depth - 1 j = j + 1
        elseif d == '`' and depth <= 0 then break
        else j = j + 1 end
      end
      add('bt', ssub(src, i, j))
      i = j + 1
    elseif c == '[' and src:match('^%[=*%[', i) then
      local lvl = src:match('^%[(=*)%[', i)
      local _, e = sfind(src, ']' .. lvl .. ']', i, true)
      e = e or n
      add('string', ssub(src, i, e))
      i = e + 1
    elseif sfind(c, '[%a_]') then
      local _, e = sfind(src, '^[%w_]+', i)
      add('name', ssub(src, i, e))
      i = e + 1
    elseif sfind(c, '%d') or (c == '.' and sfind(ssub(src, i + 1, i + 1), '%d')) then
      local s, e = sfind(src, '^0[xX][%x_]+', i)
      if not s then s, e = sfind(src, '^0[bB][01_]+', i) end
      if not s then
        s, e = sfind(src, '^[%d_]*%.?[%d_]*', i)
        local _, e2 = sfind(src, '^[eE][-+]?%d+', e + 1)
        if e2 then e = e2 end
      end
      add('number', ssub(src, i, e))
      i = e + 1
    else
      local found
      for _, op in ipairs(OPS) do
        if ssub(src, i, i + #op - 1) == op then found = op break end
      end
      found = found or c
      add('op', found)
      i = i + #found
    end
  end
  return toks
end

-- ---------------------------------------------------------------- helpers over the significant tokens
local function sig(toks)
  local s = {}
  for idx, t in ipairs(toks) do
    if t.k ~= 'ws' and t.k ~= 'comment' then s[#s + 1] = idx end
  end
  return s
end

local function newlinesOf(text)
  local _, k = sgsub(text, '\n', '')
  return srep('\n', k)
end

-- (blank a token, keeping its newlines)
local function blank(t) t.v = newlinesOf(t.v) t.k = 'ws' end

local OPEN = { ['('] = ')', ['['] = ']', ['{'] = '}' }
local CLOSE = { [')'] = '(', [']'] = '[', ['}'] = '{' }
local BINOPS = { ['+'] = true, ['-'] = true, ['*'] = true, ['/'] = true, ['//'] = true, ['%'] = true, ['^'] = true, ['..'] = true,
  ['=='] = true, ['~='] = true, ['<'] = true, ['>'] = true, ['<='] = true, ['>='] = true, ['and'] = true, ['or'] = true,
  ['&'] = true, ['|'] = true, ['<<'] = true, ['>>'] = true, ['~'] = true, ['.'] = true, [':'] = true, [','] = false }
local STMT_END = { ['end'] = true, ['else'] = true, ['elseif'] = true, ['until'] = true, ['local'] = true, ['return'] = true,
  ['if'] = true, ['for'] = true, ['while'] = true, ['repeat'] = true, ['do'] = true, ['then'] = true, ['break'] = true, ['continue'] = true, ['goto'] = true }

local function isBin(t) return t and (t.k == 'op' or t.k == 'name') and BINOPS[t.v] == true end

-- ---------------------------------------------------------------- types (skipped)
-- skipType(S, toks, j): the significant-index after a type starting at S[j]
local function skipType(S, toks, j)
  local function tv(k) local idx = S[k] return idx and toks[idx].v or nil end
  local function balanced(k)
    local open = tv(k)
    local close = OPEN[open] or (open == '<' and '>')
    local depth = 0
    while S[k] do
      local v = tv(k)
      if v == open then depth = depth + 1 elseif v == close then depth = depth - 1 if depth == 0 then return k + 1 end end
      k = k + 1
    end
    return k
  end
  local function primary(k)
    local v = tv(k)
    if v == nil then return k end
    if v == '(' then
      k = balanced(k)
      if tv(k) == '->' then return skipType(S, toks, k + 1) end
      return k
    end
    if v == '{' then return balanced(k) end
    if v == '...' then return primary(k + 1) end
    if v == 'typeof' and tv(k + 1) == '(' then return balanced(k + 1) end
    local tk = toks[S[k]]
    if tk.k == 'string' or v == 'nil' or v == 'true' or v == 'false' then return k + 1 end
    if tk.k == 'name' and not KEYWORDS[v] then
      k = k + 1
      while tv(k) == '.' and toks[S[k + 1]] and toks[S[k + 1]].k == 'name' do k = k + 2 end
      if tv(k) == '<' then k = balanced(k) end
      return k
    end
    return k
  end
  while true do
    j = primary(j)
    while tv(j) == '?' do j = j + 1 end
    if tv(j) == '|' or tv(j) == '&' then j = j + 1 else return j end
  end
end

-- ---------------------------------------------------------------- the passes
local function stripTypes(toks)
  local S = sig(toks)
  local function tv(k) local idx = S[k] return idx and toks[idx].v or nil end
  local function tk(k) local idx = S[k] return idx and toks[idx] or nil end
  local function blankRange(a, b) -- significant indexes a .. b-1 and the whitespace between
    if not S[a] then return end
    local last = S[b - 1] or S[a]
    for idx = S[a], last do blank(toks[idx]) end
  end
  local k = 1
  while S[k] do
    local t = tk(k)
    local v = t.v
    local prev = tk(k - 1)
    local atStmt = not prev or STMT_END[prev.v] or prev.v == ';' or prev.v == ')' or prev.k == 'name' or prev.k == 'number' or prev.k == 'string' or prev.v == ']' or prev.v == '}'
    -- type X = ... / export type X = ...
    if t.k == 'name' and (v == 'type' or (v == 'export' and tv(k + 1) == 'type')) and atStmt then
      local s = v == 'export' and k + 1 or k
      if tk(s + 1) and tk(s + 1).k == 'name' and (tv(s + 2) == '=' or tv(s + 2) == '<') then
        local j = s + 2
        if tv(j) == '<' then
          local depth = 0
          while S[j] do
            if tv(j) == '<' then depth = depth + 1 elseif tv(j) == '>' then depth = depth - 1 if depth == 0 then j = j + 1 break end end
            j = j + 1
          end
        end
        if tv(j) == '=' then
          local e = skipType(S, toks, j + 1)
          blankRange(k, e)
          k = e
          goto continue
        end
      end
    end
    -- local a: T, b: U
    if v == 'local' and tk(k + 1) and tk(k + 1).k == 'name' and tv(k + 1) ~= 'function' then
      local j = k + 1
      while tk(j) and tk(j).k == 'name' do
        j = j + 1
        if tv(j) == '<' and (tv(j + 1) == 'const' or tv(j + 1) == 'close') then j = j + 3 end
        if tv(j) == ':' then
          local e = skipType(S, toks, j + 1)
          blankRange(j, e)
          j = e
        end
        if tv(j) == ',' then j = j + 1 else break end
      end
      k = j
      goto continue
    end
    -- function name<T>(a: T, ...: U): R
    if v == 'function' then
      local j = k + 1
      while tk(j) and (tk(j).k == 'name' or tv(j) == '.' or tv(j) == ':') do j = j + 1 end
      if tv(j) == '<' then
        local e = j
        local depth = 0
        while S[e] do
          if tv(e) == '<' then depth = depth + 1 elseif tv(e) == '>' then depth = depth - 1 if depth == 0 then e = e + 1 break end end
          e = e + 1
        end
        blankRange(j, e)
        j = e
      end
      if tv(j) == '(' then
        j = j + 1
        while S[j] and tv(j) ~= ')' do
          if tk(j).k == 'name' or tv(j) == '...' then
            j = j + 1
            if tv(j) == ':' then
              local e = skipType(S, toks, j + 1)
              blankRange(j, e)
              j = e
            end
          end
          if tv(j) == ',' then j = j + 1 elseif tv(j) ~= ')' then j = j + 1 end
        end
        if tv(j) == ')' and tv(j + 1) == ':' then
          local e = skipType(S, toks, j + 2)
          blankRange(j + 1, e)
          j = e
        end
      end
      k = j
      goto continue
    end
    -- expr :: T
    if v == '::' and t.k == 'op' then
      -- (a goto label ::name:: has a name and another :: right after)
      if tk(k + 1) and tk(k + 1).k == 'name' and tv(k + 2) == '::' then
        k = k + 3
        goto continue
      end
      local e = skipType(S, toks, k + 1)
      blankRange(k, e)
      k = e
      goto continue
    end
    k = k + 1
    ::continue::
  end
end

local translate -- (for nested interpolations)

--- `a {x} b` -> ("a " .. tostring(x) .. " b")
local function interpolate(text)
  local body = ssub(text, 2, -2)
  local parts = {}
  local i, n = 1, #body
  local lit = {}
  local function flush()
    if #lit > 0 then parts[#parts + 1] = sfmt('%q', tconcat(lit)) lit = {} end
  end
  while i <= n do
    local c = ssub(body, i, i)
    if c == '\\' then
      local d = ssub(body, i + 1, i + 1)
      local map = { n = '\n', t = '\t', r = '\r', ['\\'] = '\\', ['`'] = '`', ['{'] = '{', ['}'] = '}', ['"'] = '"', ["'"] = "'", ['0'] = '\0' }
      lit[#lit + 1] = map[d] or d
      i = i + 2
    elseif c == '{' then
      flush()
      local depth, j = 1, i + 1
      while j <= n and depth > 0 do
        local d = ssub(body, j, j)
        if d == '{' then depth = depth + 1 elseif d == '}' then depth = depth - 1 end
        j = j + 1
      end
      local expr = ssub(body, i + 1, j - 2)
      parts[#parts + 1] = 'tostring(' .. translate(expr) .. ')'
      i = j
    else
      lit[#lit + 1] = c
      i = i + 1
    end
  end
  flush()
  if #parts == 0 then return '""' end
  -- (newlines inside the literal are escaped by %q as "\<newline>": keep the line count)
  return '(' .. tconcat(parts, ' .. ') .. ')'
end

--- The significant-index where an expression starting at j ends (exclusive), at bracket depth 0.
local function exprEnd(S, toks, j)
  local depth = 0
  local k = j
  local lastSig = nil
  -- (an expression this long is not one to rewrite: stop, so hostile sources stay linear)
  local limit = j + 600
  while S[k] and k < limit do
    local t = toks[S[k]]
    local v = t.v
    if depth == 0 then
      if v == ';' or v == ',' or CLOSE[v] or (t.k == 'name' and (STMT_END[v] and v ~= 'then' and not (v == 'if' and lastSig and (isBin(lastSig) or lastSig.v == '=' or lastSig.v == '(' or lastSig.v == ',')))) or v == 'then' or v == 'else' or v == 'elseif' then
        return k
      end
      -- a line break ends it unless an operator joins the lines
      if lastSig and S[k - 1] then
        local between = false
        for idx = S[k - 1] + 1, S[k] - 1 do if sfind(toks[idx].v, '\n', 1, true) then between = true break end end
        if between and not isBin(lastSig) and not isBin(t) and lastSig.v ~= '=' and not OPEN[lastSig.v] and v ~= '(' and v ~= '[' and v ~= '{' and v ~= '.' and v ~= ':' then return k end
      end
    end
    if OPEN[v] then depth = depth + 1 elseif CLOSE[v] then depth = depth - 1 end
    lastSig = t
    k = k + 1
  end
  return k
end

local function rewrite(toks)
  -- backtick strings, number literals
  for _, t in ipairs(toks) do
    if t.k == 'bt' then
      t.v = interpolate(t.v)
      t.k = 'string'
    elseif t.k == 'number' then
      local v = sgsub(t.v, '_', '')
      local b = v:match('^0[bB]([01]+)$')
      if b then v = tostring(tonumber(b, 2)) end
      t.v = v
    end
  end
  stripTypes(toks)
  local S = sig(toks)
  local function tv(k) local idx = S[k] return idx and toks[idx].v or nil end
  local function tk(k) local idx = S[k] return idx and toks[idx] or nil end

  -- if-expressions: (c and {a} or (c2 and {b} or {c}))[1]
  for k = #S, 1, -1 do
    local t = tk(k)
    if t.k == 'name' and t.v == 'if' then
      local p = tk(k - 1)
      local isExpr = p and (p.v == '=' or p.v == '(' or p.v == ',' or p.v == '{' or p.v == '[' or p.v == 'return' or isBin(p) or p.v == 'not' or p.v == 'in')
      if isExpr then
        -- if c then a {elseif c then a} else b
        local parts = {}
        local j = k
        local ok = true
        while tv(j) == 'if' or tv(j) == 'elseif' do
          local cEnd = exprEnd(S, toks, j + 1)
          if tv(cEnd) ~= 'then' then ok = false break end
          local aEnd = exprEnd(S, toks, cEnd + 1)
          parts[#parts + 1] = { j + 1, cEnd, cEnd + 1, aEnd }
          j = aEnd
        end
        if ok and tv(j) == 'else' then
          local eEnd = exprEnd(S, toks, j + 1)
          local function text(a, b)
            local out = {}
            if not S[a] or a >= b then return 'nil' end
            for idx = S[a], S[b - 1] do out[#out + 1] = toks[idx].k == 'ws' and ' ' or toks[idx].v end
            return tconcat(out)
          end
          local nl = {}
          for idx = S[k], S[eEnd - 1] do nl[#nl + 1] = newlinesOf(toks[idx].v) end
          local expr = '{' .. text(j + 1, eEnd) .. '}'
          for i = #parts, 1, -1 do
            local q = parts[i]
            expr = '((' .. text(q[1], q[2]) .. ') and {' .. text(q[3], q[4]) .. '} or ' .. expr .. ')'
          end
          expr = '(' .. expr .. ')[1]'
          for idx = S[k], S[eEnd - 1] do blank(toks[idx]) end
          toks[S[k]].v = expr .. tconcat(nl)
          toks[S[k]].k = 'string'
        end
      end
    end
  end
  S = sig(toks)

  -- compound assignment, continue, generalized for-in
  local stack = {}   -- blocks: {kind = 'loop'|'block'|'repeat', label = n, used = bool}
  local pendingLoop = false
  local labelN = 0
  local k = 1
  while S[k] do
    local t = tk(k)
    local v = t.v
    if t.k == 'op' and COMPOUND[v] then
      -- the target: back over a.b, a[...], f(...).x
      local j = k - 1
      local floor = k - 200
      while S[j] and j > floor do
        local tj = tk(j)
        if tj.v == ']' or tj.v == ')' then
          local depth = 0
          while S[j] and j > floor do
            local x = tv(j)
            if x == ']' or x == ')' then depth = depth + 1 elseif x == '[' or x == '(' then depth = depth - 1 if depth == 0 then break end end
            j = j - 1
          end
          j = j - 1
        elseif tj.k == 'name' and not KEYWORDS[tj.v] then
          if tv(j - 1) == '.' or tv(j - 1) == ':' then j = j - 2 else break end
        else
          j = j + 1
          break
        end
      end
      if j < 1 then j = 1 end
      local target = {}
      for idx = S[j], S[k - 1] do if toks[idx].k ~= 'comment' then target[#target + 1] = toks[idx].k == 'ws' and ' ' or toks[idx].v end end
      local e = exprEnd(S, toks, k + 1)
      t.v = '= ' .. tconcat(target) .. ' ' .. COMPOUND[v] .. ' ('
      local last = toks[S[e - 1]]
      last.v = last.v .. ')'
      k = k + 1
    elseif t.k == 'name' and (v == 'while' or v == 'for') then
      pendingLoop = true
      if v == 'for' then
        -- for k, v in t do  ->  for k, v in __iter(t) do  (a single expression only)
        -- (the loop's names are a few tokens: never scan far, so long sources stay linear)
        local j = k + 1
        while S[j] and j < k + 64 and tv(j) ~= 'in' and tv(j) ~= 'do' and tv(j) ~= '=' do j = j + 1 end
        if tv(j) == 'in' then
          local e = exprEnd(S, toks, j + 1)
          if tv(e) == 'do' then
            toks[S[j + 1]].v = '__iter(' .. toks[S[j + 1]].v
            toks[S[e - 1]].v = toks[S[e - 1]].v .. ')'
          end
        end
      end
      k = k + 1
    elseif t.k == 'name' and v == 'do' then
      stack[#stack + 1] = { kind = pendingLoop and 'loop' or 'block' }
      pendingLoop = false
      k = k + 1
    elseif t.k == 'name' and (v == 'function' or v == 'if') then
      stack[#stack + 1] = { kind = 'block' }
      k = k + 1
    elseif t.k == 'name' and v == 'repeat' then
      stack[#stack + 1] = { kind = 'repeat' }
      k = k + 1
    elseif t.k == 'name' and (v == 'end' or v == 'until') then
      local b = table.remove(stack)
      if b and b.label then t.v = '::__continue' .. b.label .. ':: ' .. v end
      k = k + 1
    elseif t.k == 'name' and v == 'continue' then
      local p, nx = tk(k - 1), tk(k + 1)
      local statement = (not p or not (p.v == '.' or p.v == ':' or p.v == '=' or p.v == ',' or p.v == '(' or isBin(p) or p.v == 'local' or p.v == 'function'))
        and (not nx or not (nx.v == '=' or nx.v == '(' or nx.v == '.' or nx.v == ':' or nx.v == '[' or nx.v == ',' or isBin(nx)))
      if statement then
        -- the innermost loop (a function in between stops the search: continue outside a loop is an error)
        for i = #stack, 1, -1 do
          local b = stack[i]
          if b.kind == 'loop' or b.kind == 'repeat' then
            if not b.label then labelN = labelN + 1 b.label = labelN end
            t.v = 'goto __continue' .. b.label
            break
          end
        end
      end
      k = k + 1
    else
      k = k + 1
    end
  end
end

translate = function(src)
  local toks = tokenize(src)
  rewrite(toks)
  local out = {}
  for i, t in ipairs(toks) do out[i] = t.v end
  return tconcat(out)
end

--- Luau source -> Lua 5.4 source (or the source itself if nothing in it needs changing).
function RT.luau(src)
  if type(src) ~= 'string' or src == '' then return src end
  local ok, res = pcall(translate, src)
  if ok then return res end
  return src
end

--- for k, v in t: tables iterate with next (unless they have __iter / __call), everything else as is.
function RT.iter(t, ...)
  if type(t) == 'table' then
    local mt = getmetatable(t)
    if type(mt) == 'table' then
      local it = rawget(mt, '__iter')
      if it then return it(t) end
      if rawget(mt, '__call') then return t, ... end
    end
    return next, t, nil
  end
  return t, ...
end
