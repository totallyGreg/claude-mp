-- LSP rename across files from headless nvim. Run `nvim -l nvim-rename.lua --help` for usage.
local USAGE = [[
nvim-rename.lua: rename a code symbol across files with the language server of your nvim config.

Usage (from the repo root):
  OLD=name NEW=name [LINE=n] nvim --headless -i NONE -n --cmd 'let g:autoformat=v:false' FILE -S nvim-rename.lua

  FILE  a file that holds the symbol (its definition is the safest)
  OLD   current name        NEW  new name
  LINE  line in FILE holding the symbol; pass it when the name is common
  Files of the same type that mention OLD are loaded first (needs rg), so the server sees them.
  LSP_TIMEOUT  seconds to wait for a rename-capable server (default 8; 2 if none is enabled)
  HELP=1       print this text

Exit codes:
  0  renamed and written. A rename can still be PARTIAL: read the "still mentions" list.
  1  failed (no server, symbol not found, server error). Run `git diff` before retrying.
  2  usage error, nothing done.

Afterwards: git diff, check the "still mentions" lines, run the tests.]]

local function say(s) io.stdout:write(s .. "\n") end

-- `nvim -l` loads no config, so no language server: usage only
if _G.arg and _G.arg[0] and _G.arg[0]:find("nvim%-rename") then
  say(USAGE)
  os.exit((_G.arg[1] == "--help" or _G.arg[1] == "-h" or vim.env.HELP) and 0 or 2)
end

local function quit(code, msg)
  say(msg)
  vim.cmd(code == 0 and "qa!" or ("cquit " .. code))
end
local function fail(msg) quit(1, "FAIL: " .. msg) end

local function no_server(buf, ft, timeout)
  local configured, attached = {}, {}
  for _, c in ipairs(vim.lsp.get_configs({ enabled = true, filetype = ft })) do
    local cmd = type(c.cmd) == "table" and c.cmd[1] or nil
    local missing = cmd and vim.fn.executable(cmd) == 0
    configured[#configured + 1] = c.name .. (missing and (" (" .. cmd .. " not installed)") or "")
  end
  for _, c in ipairs(vim.lsp.get_clients({ bufnr = buf })) do attached[#attached + 1] = c.name end
  local function list(t) return #t > 0 and table.concat(t, ", ") or "none" end
  return ("no rename-capable language server for filetype '%s' after %ds. Enabled for it: %s. Attached: %s")
    :format(ft, timeout, list(configured), list(attached))
end

-- keep this headless run (every exit path) out of the user's saved sessions
pcall(function() require("persistence").stop() end)

local function main()
  if vim.env.HELP then return quit(0, USAGE) end
  local old, new = vim.env.OLD, vim.env.NEW
  local line_no = tonumber(vim.env.LINE)
  if not old or old == "" or not new or new == "" or old == new or (vim.env.LINE and not line_no) then
    return quit(2, "set OLD and NEW (different, LINE numeric)\n\n" .. USAGE)
  end
  local buf = vim.api.nvim_get_current_buf()
  local path = vim.api.nvim_buf_get_name(buf)
  if path == "" or not vim.uv.fs_stat(path) then
    return quit(2, "FILE does not exist: " .. (path == "" and "(none given)" or path))
  end
  -- track indexing progress from the start
  local busy, last = {}, vim.uv.now()
  vim.api.nvim_create_autocmd("LspProgress", { callback = function(ev)
    local p = ev.data.params
    busy[p.token] = p.value.kind ~= "end" or nil
    last = vim.uv.now()
  end })
  local timeout = tonumber(vim.env.LSP_TIMEOUT) or 8
  -- nothing enabled for this filetype: only a plugin could still attach one, so do not wait long
  if #vim.lsp.get_configs({ enabled = true, filetype = vim.bo[buf].ft }) == 0 then timeout = math.min(timeout, 2) end
  local client
  if not vim.wait(timeout * 1000, function()
    client = vim.lsp.get_clients({ bufnr = buf, method = "textDocument/rename" })[1]
    return client ~= nil
  end, 50) then return fail(no_server(buf, vim.bo[buf].ft, timeout)) end
  -- a server may know only the open files (inferred TS project, scripts without an extension),
  -- so load every file of this filetype that mentions OLD before asking
  if vim.fn.executable("rg") == 1 then
    local ft = vim.bo[buf].ft
    local found = vim.system({ "rg", "-lw", "-F", "--", old, client.root_dir or "." }, { text = true }):wait().stdout
    local loaded = {}
    for _, f in ipairs(vim.split(found, "\n", { trimempty = true })) do
      local head = vim.fn.readfile(f, "", 5)
      if #loaded < 200 and vim.filetype.match({ filename = f, contents = head }) == ft then
        local b = vim.fn.bufadd(vim.fn.fnamemodify(f, ":p"))
        if b ~= buf then
          vim.fn.bufload(b)
          if vim.bo[b].ft ~= ft then vim.bo[b].ft = ft end
          loaded[#loaded + 1] = b
        end
      end
    end
    vim.wait(5000, function()
      return vim.iter(loaded):all(function(b) return client.attached_buffers[b] end)
    end, 50)
    if #loaded > 0 then say(("loaded %d more %s file(s) that mention %s"):format(#loaded, ft, old)) end
  end
  last = vim.uv.now()
  vim.wait(60000, function() return next(busy) == nil and vim.uv.now() - last > 1500 end, 100)

  -- find OLD as a whole identifier that treesitter does not class as comment or string
  local row, col
  local count = vim.api.nvim_buf_line_count(buf)
  if line_no and (line_no < 1 or line_no > count) then return fail("LINE is outside the file") end
  local has_parser, parser = pcall(vim.treesitter.get_parser, buf)
  if has_parser and parser then parser:parse(true) end
  local pat = "%f[%w_]" .. vim.pesc(old) .. "%f[^%w_]"
  for l = line_no or 1, line_no or count do
    local text, init = vim.api.nvim_buf_get_lines(buf, l - 1, l, false)[1], 1
    while true do
      local s = text:find(pat, init)
      if not s then break end
      local ok, node = pcall(vim.treesitter.get_node, { bufnr = buf, pos = { l - 1, s - 1 } })
      local t = ok and node and node:type() or ""
      if not (t:find("comment") or t:find("string")) then row, col = l - 1, s - 1 break end
      init = s + 1
    end
    if row then break end
  end
  if not row then return fail(old .. " not found as code" .. (line_no and (" on line " .. line_no) or "")) end

  local line = vim.api.nvim_buf_get_lines(buf, row, row + 1, false)[1]
  local params = {
    textDocument = { uri = vim.uri_from_bufnr(buf) },
    position = { line = row, character = vim.str_utfindex(line, client.offset_encoding, col) },
    newName = new,
  }
  local res, err = client:request_sync("textDocument/rename", params, 30000, buf)
  if not res then return fail(client.name .. " rename request: " .. tostring(err)) end
  if res.err then return fail(client.name .. ": " .. res.err.message) end
  if not res.result then return fail(client.name .. " returned no edit") end
  vim.lsp.util.apply_workspace_edit(res.result, client.offset_encoding)

  local n = 0
  for _, b in ipairs(vim.api.nvim_list_bufs()) do
    if vim.bo[b].modified and vim.bo[b].buftype == "" then
      vim.api.nvim_buf_call(b, function() vim.cmd("silent noautocmd write") end)
      say("wrote " .. vim.fn.fnamemodify(vim.api.nvim_buf_get_name(b), ":."))
      n = n + 1
    end
  end
  if n == 0 then return fail(client.name .. " returned an empty edit") end
  -- the server only edits what it can resolve: list every other word match so the caller can check it
  if vim.fn.executable("rg") == 1 then
    local left = vim.system({ "rg", "-nw", "-F", "--", old, "." }, { text = true }):wait().stdout
    local lines = vim.split(left, "\n", { trimempty = true })
    if #lines > 0 then
      say(("still mentions %s (%d lines, check each):"):format(old, #lines))
      for i = 1, math.min(#lines, 40) do say(lines[i]) end
      if #lines > 40 then say(("... %d more: rg -nwF -- %s"):format(#lines - 40, old)) end
    end
  end
  quit(0, ("renamed %s -> %s in %d file(s) via %s (root: %s)"):format(
    old, new, n, client.name, client.root_dir or "none, single-file mode: other files were not searched"))
end

local ok, e = pcall(main)
if not ok then fail(tostring(e)) end
