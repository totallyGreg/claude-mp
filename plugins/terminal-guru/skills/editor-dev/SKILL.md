---
name: editor-dev
description: >-
  Load BEFORE renaming a code symbol (function, method, variable) across files, or before replacing text only inside string literals or comments: sed gets both wrong. This skill should be used when the user asks to "rename a function across the repo", "use the language server to rename this symbol", "replace only inside strings, not docstrings", "do a treesitter edit", "script neovim headless", "use vim for this edit", "add a LazyVim plugin", "change a keymap in nvim", or "set up a Mason language server". Covers neovim as a scripted editor for agents (LSP rename, treesitter substitution, headless flags, verification) and the user's LazyVim config. Do NOT use for shell functions or completions (use zsh-dev), TUI app theming such as lazygit or fzf (use tui-experience), tmux (use tmux-dev), terminal colors (use terminal-emulation), or Obsidian notes (use archivist).
metadata:
  version: "1.1.0"
compatibility: Requires Neovim 0.11+ (tested on 0.13.0) and rg; LSP rename needs a language server enabled in the user's nvim config
license: MIT
---

# Editor Dev

Edit code with the right tool, using neovim where it beats a text substitution, and change the
user's neovim config the way their distribution expects.

## Choose by what the name is

| What has to change | Use | Why |
|---|---|---|
| Literal text with no look-alikes | `rg` to find, `sed`/`perl` to change | Fastest; nvim adds nothing |
| Text only in strings, comments or one node kind | treesitter: `scripts/ts-sub.lua` | A regex cannot tell a docstring from code |
| A code symbol (function, variable, method) | LSP rename: `scripts/nvim-rename.lua` | Leaves same-named keys, attributes and strings alone |
| Formatting, import order | the formatter's CLI (`ruff`, `stylua`, `prettier`) | Same output as the LSP route, simpler |
| A change already reviewed as a diff | `git apply` (yadm: `yadm apply`) after `--check` | Lands exactly the reviewed lines; refuses if the file drifted |

Before a text substitution, run `rg -w NAME` and read the hits. If NAME also appears as an
attribute, key, message or comment, it has look-alikes: use one of the two helpers. A tested
example: `sed` renaming a Python function also rewrote an argparse attribute of the same name, and
10 of 15 tests failed.

Do not use `cdo`/`argdo` for batch substitution: same diff as `perl`, more ways to fail quietly.

## Never trust exit 0 from `nvim --headless`

`nvim --headless ... -c ... -c 'qa!'` exits 0 when the Lua raised an error, when a substitution
matched nothing, and when an asynchronous LSP edit never arrived. Verify every edit, whatever tool
made it:

1. `git diff --stat`, then read the diff. No diff means nothing happened.
2. Leftover search: `rg -nw OLD`. Each remaining hit is either intended or a miss.
3. Run the tests (or the type checker). Then rebuild any generated output.

Flags for every scripted run:

| Flag | Purpose |
|---|---|
| `--headless` | no UI |
| `-i NONE` | keep the run out of the user's shada history |
| `-n` | no swap file |
| `-l script.lua` | run Lua with **no user config**; errors exit 1. Right for treesitter-only work |

`-c`, `+cmd` and `-S` run in command-line order, after the file is loaded. A script run with `-S`
must end in `qa!` or `cquit N`, or nvim hangs and errors exit 0.

An unsaved buffer in the user's running nvim is invisible to a headless run, and their next save
can overwrite the edit. If they have the file open with changes, say so before editing.

## LSP rename

```sh
S=${CLAUDE_PLUGIN_ROOT}/skills/editor-dev/scripts
OLD=agents_dir NEW=resolve_agents_dir nvim --headless -i NONE -n --cmd 'let g:autoformat=v:false' \
  py/scripts/spawn_worker.py -S $S/nvim-rename.lua
```

Run from the repo root, on the file that defines the symbol. Pass `LINE=n` when the name is common,
otherwise the first non-comment, non-string occurrence wins. `nvim -l $S/nvim-rename.lua --help`
prints usage. About 2 s per rename.

Exit 0 renamed, 1 failed (check `git diff`), 2 usage. **Exit 0 can still be partial**; read the
"still mentions" list. Known causes:

| Miss | What to do |
|---|---|
| Python import via `sys.path` changes | add `pyrightconfig.json` with `extraPaths`, rerun |
| Python scripts without a `.py` extension (pyright never edits them) | edit the listed lines by hand |
| Dynamic access (`module.name` after `importlib`, string lookups) | edit by hand, run tests |
| Build output (`dist/`, `build/`) | rebuild, do not edit |
| No project file the server recognises | check the reported `root:`; add the server's project config |

The script loads every same-type file that mentions OLD before asking, because a server may know
only the open files (a non-default `tsconfig.*.json` gives a one-file rename otherwise).

Tested with pyright, vtsls and emmylua_ls (the user's Lua server). Other servers: same protocol,
verify more carefully.

## Treesitter-scoped substitution

```sh
S=${CLAUDE_PLUGIN_ROOT}/skills/editor-dev/scripts
QUERY='(argument_list (string (string_content) @edit))' FROM='report%.txt' TO='result.txt' DRY=1 \
  nvim -l $S/ts-sub.lua src/*.py
```

Run `DRY=1` first, compare the list with `rg`, then run without it. `FROM` is a Lua pattern
(`%.` for a dot, `%f[%w_]name%f[^%w_]` for a whole word). Exit 0 edited, 1 no match, 2 error.
An edit that would add a syntax error is not written. No config or LSP, about 20 ms for a few
files and 0.2 s for 100.

| Goal | QUERY (node names differ per language) |
|---|---|
| Comments only | `(comment) @edit` |
| String contents (Python) | `(string (string_content) @edit)` (includes docstrings) |
| Strings passed to calls (Python) | `(argument_list (string (string_content) @edit))` |
| Strings (JS/TS) | `(string_fragment) @edit` |

- **A query that is too narrow looks like success.** `argument_list` alone misses `d / "file.txt"`.
- **Syntax is not meaning.** Renaming a function by query missed it in a dispatch dict
  (`{"spawn": cmd_spawn}`) and broke 12 of 15 tests. Use LSP rename for symbols.

## Claude Code's `LSP` tool

It **cannot rename**: no rename or apply-edit operation. It reads: `findReferences`,
`goToDefinition`, `hover`, `documentSymbol`, `workspaceSymbol`, call hierarchy.

- Use `findReferences` before a rename to know the expected sites, and after it on the new name.
  It is semantic where `rg -w` is textual.
- It works only for languages with an LSP plugin enabled in Claude Code, and refuses files in
  Claude's own folders (scratchpad).
- It reads the same way a server does, so it can miss what a rename misses. Keep the `rg` check.

## Running the user's config

LSP work needs the user's config, so format-on-save, swap, shada and session plugins come into
play. Read `references/headless-editing.md` before writing a new headless recipe.

## Changing the nvim config

The user runs LazyVim, and the config is tracked by yadm, not git. Read
`references/lazyvim-config.md` before editing anything under `~/.config/nvim`.

- Add or override a plugin with a spec in `lua/plugins/*.lua`, changing `opts`. Do not call
  `require("x").setup()` yourself: it replaces what LazyVim and the extras already merged.
- Check `lazyvim.json` extras first; the feature may already be there.
- Change the config only when the user asks for it.

The profile (`~/.config/terminal-guru/profile.md`, `yq --front-matter=extract '.editor'`) records
the distro, extras, language servers and markdown tooling.

## References

| File | Read it for |
|---|---|
| `references/headless-editing.md` | recipes, failure modes, timings, config side effects |
| `references/lazyvim-config.md` | layout, the LazyVim way, yadm, Rex navigation, markdown tools |
