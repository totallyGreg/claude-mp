---
last_verified: 2026-12-24
sources:
  - type: local
    description: "Tested on Neovim 0.13.0 with a LazyVim config: a small fixture repo and a 423-file copy of a real plugin (Python, TypeScript, JavaScript, Lua)"
---

# Headless neovim editing

## Contents

- Exit codes
- LSP in a headless session
- Recipes
- Running the user's config
- Timings

## Exit codes

| Invocation | On a Lua error |
|---|---|
| `nvim --headless -c 'lua error()' -c 'qa!'` | 0 |
| `nvim --headless -S script.lua -c 'qa!'` | 0 |
| `nvim -l script.lua` | 1 |

A `:s` with no match also exits 0. Only `cquit N` or `os.exit(N)` sets a status. Wrap a script's
body in `pcall` and `cquit 1` on failure.

## LSP in a headless session

What goes wrong with the obvious approach:

1. `-c 'lua vim.lsp.buf.rename("x")' -c wa -c qa!` straight after opening: no client yet. Exit 0, no change.
2. `sleep 3` first: the rename is asynchronous, `wa` runs before the edit arrives. Exit 0, no change.
3. A second `sleep`: some files are edited, others not. Exit 0.

The shape that works (see `scripts/nvim-rename.lua`):

```lua
local client
assert(vim.wait(8000, function()
  client = vim.lsp.get_clients({ bufnr = 0, method = "textDocument/rename" })[1]
  return client ~= nil
end, 50), "no client")
-- wait for LspProgress to go quiet, then:
local res = client:request_sync("textDocument/rename", params, 30000, 0)
vim.lsp.util.apply_workspace_edit(res.result, client.offset_encoding)
-- write every modified buffer with `noautocmd write`, then qa!
```

- Ask for the client by **method**, not the first client: a linter server attaches without rename.
- Use `request_sync`, never `vim.lsp.buf.*`, which returns before the work is done.
- `position.character` is in the client's offset encoding (`vim.str_utfindex`).
- A server's view is limited to its project root and, for some, to open files. Configure import
  roots first (`pyrightconfig.json` `extraPaths`, `tsconfig.json` `include`), and load the files
  that mention the name.
- A project with `tsconfig.cli.json` and no `tsconfig.json` is an inferred project to vtsls.

The same pattern serves other LSP actions. For code actions, request `textDocument/codeAction`,
resolve actions without an `edit` (`codeAction/resolve`), then apply. For organize imports and
format, the CLI (`ruff check --select I --fix && ruff format`) gave identical output in 0.02 s
against 0.16 s, so use the CLI.

## Recipes

### Batch substitution and formatting

```sh
rg -l0w name src | xargs -0 perl -pi -e 's/\bname\b/new_name/g'
```

`nvim -c "cexpr system('rg --vimgrep ...')" -c 'silent cdo s///ge | update'` produces the same diff
more slowly. `cdo` runs once per matching line (keep the `e` flag), and `update` adds a final
newline to a file that had none. `perl` and macOS `sed` do not.

### Treesitter without a UI

```lua
local root = vim.treesitter.get_string_parser(src, "python"):parse()[1]:root()
local q = vim.treesitter.query.parse("python", "(comment) @edit")
for _, node in q:iter_captures(root, src) do
  local _, _, start_byte, _, _, end_byte = node:range(true)
end
```

Under `nvim -l` the installed parsers are available and no config loads. `sh` and `zsh` files need
the `bash` parser. Apply edits from the end of the file backwards. Explore node names with
`:InspectTree` in an interactive nvim.

## Running the user's config

| Behaviour | Effect | What to do |
|---|---|---|
| shada | headless edits enter the user's history and jumplist | `-i NONE` |
| swap file held by another nvim | `W325: Ignoring swapfile`, not blocking | `-n`; unsaved buffers there are still unseen |
| persistence.nvim | saves a session for the run's directory on exit | `pcall(function() require("persistence").stop() end)` before any exit |
| format on save | no format autocmd was registered without a UI | keep `--cmd 'let g:autoformat=v:false'` and write with `noautocmd` |
| treesitter query errors (`Impossible pattern`) on some Lua files | a long trace in the output, edits still work | read past it; a user query file or parser mismatch |
| directory-watcher, claudecode | load, do nothing useful headless | ignore |

`--clean` avoids all of this but loads no language server configuration.

A running interactive nvim picks up files an agent writes: the user's
`lua/config/directory-watcher.lua` runs `checktime` on file system events.

## Timings

| Operation | Small fixture | 423-file repo |
|---|---|---|
| LSP rename (most of it waiting for 1.5 s of silence) | 2.0-2.3 s | 2.1-2.4 s |
| ts-sub | 0.02 s | 0.18 s (114 JS files) |
| No rename server for the filetype | 2 s, exit 1 | |

Larger monorepos index for longer; the script waits up to 60 s for LSP progress to end.
