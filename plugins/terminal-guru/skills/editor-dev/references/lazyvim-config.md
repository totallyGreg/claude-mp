---
last_verified: 2026-12-24
sources:
  - type: local
    description: "The user's ~/.config/nvim, ~/.config/rex/init.lua and terminal-guru profile, read on 2026-12-24"
---

# The user's LazyVim config

A snapshot: read the files before changing them.

## Contents

- Layout
- Changing it the LazyVim way
- yadm
- Language servers and tools
- Pane navigation
- Markdown and notes
- Checking a change

## Layout

```
~/.config/nvim/
  init.lua                 require("config.lazy")
  lazyvim.json             enabled LazyVim extras (31)
  lazy-lock.json           pinned plugin commits
  lua/config/
    lazy.lua               bootstrap; imports lazyvim.plugins, then plugins
    options.lua            vim.g.lazyvim_lua_lsp = "emmylua_ls", prettier needs a config file
    keymaps.lua            personal maps, smart-splits maps
    autocmds.lua           autoread + checktime, loads directory-watcher
    directory-watcher.lua  reloads buffers that agents change
  lua/plugins/*.lua        one spec file per plugin or topic
  lua/util/omlx.lua        picker for local models (claude, pi)
  after/queries/           treesitter query extensions (bash #MISE/#USAGE injections)
  stylua.toml              2 spaces, 120 columns
```

## Changing it the LazyVim way

A spec in `lua/plugins/` is merged with LazyVim's and the extras' specs for the same plugin.

```lua
return {
  -- tables in `opts` are deep-merged
  { "stevearc/conform.nvim", opts = { formatters_by_ft = { sh = { "shfmt" } } } },
  -- a function extends lists or edits what is already there
  { "nvim-treesitter/nvim-treesitter", opts = function(_, opts)
      vim.list_extend(opts.ensure_installed, { "kdl" })
    end },
  -- language servers go in nvim-lspconfig's opts.servers
  { "neovim/nvim-lspconfig", opts = { servers = { bashls = { filetypes = { "sh", "bash", "zsh" } } } } },
  -- turn a default plugin off
  { "nvim-mini/mini.pairs", enabled = false },
}
```

- `opts`, not `config = function() require(x).setup{} end`, which discards the merged options.
- `keys`, `ft`, `event` and `cmd` lazy-load a plugin. Custom specs load at startup otherwise
  (`defaults.lazy = false`).
- Lists in `opts` are replaced by a table, extended by a function.
- Extras: add or remove them with `:LazyExtras` (writes `lazyvim.json`).
- Global options that LazyVim reads go in `lua/config/options.lua` (`vim.g.lazyvim_*`).
- Keymaps in `lua/config/keymaps.lua` load on `VeryLazy` and override LazyVim's.
- `lua/plugins/extend-lsp.lua` also calls `require("lspconfig").bashls.setup` directly. That is the
  older form; put new server settings in `opts.servers`.

Extras include: claudecode, mini-surround, yanky, dap, dial, fzf, harpoon2, inc-rename, navic,
refactoring, snacks_picker, prettier, util.dot, util.project, mini-animate, treesitter-context, and
lang: ansible, docker, git, go, helm, json, markdown, nix, python, rego, terraform, toml,
typescript, yaml.

## yadm

The config is tracked by yadm, not git. Never run `git` in `$HOME`.

```sh
cd ~ && yadm status --short .config/nvim
cd ~ && yadm diff .config/nvim/lua/plugins/markdown.lua
cd ~ && yadm add .config/nvim/lua/plugins/new.lua      # new files need an explicit add
```

yadm paths are relative to the current directory, hence the `cd ~`. Check for uncommitted changes
before editing, so theirs are not mixed into yours. Commit only when asked. `lazy-lock.json` changes
whenever plugins update.

## Language servers and tools

Mason installs them into `~/.local/share/nvim/mason/bin` (pyright, ruff, vtsls, emmylua_ls,
lua-language-server, gopls, bash-language-server, yaml, json, taplo, terraform-ls, marksman,
markdown-oxide and more; also the CLIs stylua, shfmt, prettier, shellcheck). Swift uses `sourcekit`
from Xcode (`mason = false`). Lua is served by **emmylua_ls**; `lua_ls` is installed, not enabled.

Editing tools already mapped: inc-rename `<leader>cr`, grug-far `<leader>sr`, rip-substitute `g/`,
code actions `<leader>ca`, refactoring.nvim.

## Pane navigation

`lua/plugins/smart-splits.lua` and the maps in `keymaps.lua` give Ctrl-h/j/k/l (move) and Alt-h/j/k/l
(resize). At nvim's edge inside Rex (`$REX_BLOCK` set), `at_edge` runs `rex focus <direction>`;
otherwise it wraps. The other half is `~/.config/rex/init.lua`: its `vim_aware` action sends the key
to nvim when `vim`/`nvim` is the pane's foreground process, and moves Rex focus otherwise. Change
both together. Snacks terminal nav keys are disabled so the terminal-mode maps reach Rex.

## Markdown and notes

- `<leader>ms`: preview with `mdd` (brew `mddog`), in a Rex split labelled `review:<file>`, or a
  snacks terminal outside Rex. It renders the file on disk and reloads on save.
- `<leader>mr/me/mc`: render-markdown toggle, expand, contract.
- obsidian.nvim: workspace `notes` at `~/Notes`, loaded only for markdown there; templates in
  `900 📐Templates`; `<leader>o*` maps. Vault content work belongs to the archivist, not here.
- LSPs: markdown-oxide and marksman.

## Checking a change

```sh
nvim --headless -i NONE '+lua require("persistence").stop()' '+qa' 2>&1   # startup errors
nvim --headless -i NONE '+lua require("persistence").stop()' '+Lazy! load conform.nvim' \
  '+lua print(vim.inspect(require("conform").formatters_by_ft))' '+qa' 2>&1
stylua --check ~/.config/nvim/lua
```

Read the output: the exit status is 0 either way. Keymaps and UI need the user (or `:checkhealth`,
`:Lazy`, `:LspInfo` in their session). `:Lazy sync` updates plugins and the lockfile; do not run it
without asking.
