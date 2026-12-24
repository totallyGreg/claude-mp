-- Substitute only inside treesitter captures named @edit. No user config, no LSP.
local USAGE = [[
ts-sub.lua: substitute only inside the syntax nodes a treesitter query captures as @edit.

Usage:
  QUERY='...@edit' FROM=<lua pattern> TO=<replacement> [DRY=1] nvim -l ts-sub.lua FILE...

  QUERY  treesitter query for the file's language; captures named @edit are edited
  FROM   Lua pattern, not a regex: %. is a dot, %f[%w_]name%f[^%w_] is a whole word
  TO     replacement; %1 is the first capture, a literal % is %%
  DRY=1  print the edits, write nothing (do this first)
  HELP=1 or --help  print this text

Exit codes:
  0  edited (or, with DRY=1, would edit)
  1  nothing matched
  2  usage error, or a file failed (no parser, bad query, edit would break the syntax).
     Other files in the same run may have been written: check git diff.

A query that is too narrow looks like success: compare the DRY=1 list with `rg`.
Injected languages (code fences, embedded scripts) are not searched.]]

local function say(s) io.stdout:write(s .. "\n") end
local function usage(code, msg)
  if msg then say(msg .. "\n") end
  say(USAGE)
  os.exit(code)
end

if vim.env.HELP or arg[1] == "--help" or arg[1] == "-h" then usage(0) end
local query, from, to = vim.env.QUERY, vim.env.FROM, vim.env.TO
if not (query and from and to) then usage(2, "set QUERY, FROM and TO") end
if #arg == 0 then usage(2, "no files given") end
if not query:find("@edit") then usage(2, "QUERY has no @edit capture") end
local dry = vim.env.DRY and vim.env.DRY ~= "" and vim.env.DRY ~= "0"

-- shells have no parser of their own
local PARSER = { sh = "bash", zsh = "bash" }

local function language(path, src)
  local ft = vim.filetype.match({ filename = path, contents = vim.split(src, "\n") })
  assert(ft, "unknown filetype")
  return PARSER[ft] or vim.treesitter.language.get_lang(ft) or ft
end

local total, bad = 0, false
for _, path in ipairs(arg) do
  local ok, err = pcall(function()
    local f = assert(io.open(path, "rb"))
    local src = f:read("*a")
    f:close()
    local lang = language(path, src)
    local function parse(text) return vim.treesitter.get_string_parser(text, lang):parse()[1]:root() end
    local root = parse(src)
    local q = vim.treesitter.query.parse(lang, query)
    local found = {}
    for id, node in q:iter_captures(root, src) do
      if q.captures[id] == "edit" then
        local row, _, s, _, _, e = node:range(true)
        found[#found + 1] = { s = s, e = e, row = row }
      end
    end
    -- outer capture first; drop captures nested in (or repeating) one already taken
    table.sort(found, function(a, b) return a.s < b.s or (a.s == b.s and a.e > b.e) end)
    local edits, done, count = {}, 0, 0
    for _, c in ipairs(found) do
      if c.s >= done then
        done = c.e
        local new, n = src:sub(c.s + 1, c.e):gsub(from, to)
        if n > 0 and new ~= src:sub(c.s + 1, c.e) then
          c.new = new
          edits[#edits + 1] = c
          count = count + n
        end
      end
    end
    if #edits == 0 then return end
    local out = src
    for i = #edits, 1, -1 do
      local ed = edits[i]
      out = out:sub(1, ed.s) .. ed.new .. out:sub(ed.e + 1)
    end
    if root:has_error() then
      say(path .. ": already has syntax errors, so the edit is not syntax-checked")
    else
      assert(not parse(out):has_error(), "edit would break the syntax; not written")
    end
    for _, ed in ipairs(edits) do
      say(("%s:%d: %s -> %s"):format(path, ed.row + 1, src:sub(ed.s + 1, ed.e), ed.new))
    end
    if not dry then
      local w = assert(io.open(path, "wb"))
      assert(w:write(out))
      assert(w:close())
    end
    total = total + count
  end)
  if not ok then say(path .. ": " .. tostring(err)); bad = true end
end
say(total .. " substitution(s)" .. (dry and " (dry run)" or ""))
os.exit(bad and 2 or (total > 0 and 0 or 1))
