# Rex Composition

Rex is a terminal app with a session server. It covers three layers this skill usually composes separately: the emulator (Ghostty), the multiplexer (tmux) and session orchestration (sesh). Rex may run alongside Ghostty + tmux, so check which stack is live before composing, and leave tmux, sesh and Ghostty config alone unless the user asks to migrate it.

## Source of truth: `rex skill show`

`rex skill show` prints the guide that ships with the installed `rex` (the same text the `rex` skill loads). Updating Rex updates the guide. Load it before writing any `rex` command, and take flags, JSON fields and recipes from it. This file only maps concepts; it doesn't repeat the guide's commands.

```bash
rex skill show                        # full guide
rex skill show | sed -n '/^## Use Rex terminology/,/^## Build commands/p'   # terminology table
rex skill status                      # is the skill and session hook installed for each agent?
```

## Detect the live stack

| Signal | Stack |
|---|---|
| `$REX_BLOCK` set, `TERM_PROGRAM=rex` | Rex. `rex whoami --json` gives session and pane |
| `$TMUX` set | tmux (sesh, tmux-dev apply) |
| neither | bare emulator, such as Ghostty |

## tmux / sesh → Rex

Use this table to port a workflow, then take exact syntax from `rex skill show`.

| tmux / sesh | Rex |
|---|---|
| session; `sesh connect NAME` | session: `rex new NAME`; to show it in the app, use a client action (`rex -C CLIENT do session.select …`) |
| window | window, shown as a tab: `rex window new NAME` |
| pane `%N` | block, addressed by full ID; your own is `$REX_BLOCK` |
| `split-window` | `rex split -b BLOCK --split=right` |
| `new-window 'cmd'` | `rex run -- cmd`, or `rex window new NAME -- cmd` |
| `send-keys` | `rex send`, `rex send-key` |
| `capture-pane -p` | `rex capture -b BLOCK --trim` |
| `resize-pane -Z` | `rex zoom BLOCK --on`, `--off` |
| hooks, `wait-for` | `rex events`, `rex wait` |
| `tmux.conf`, plugins | `~/.config/rex/init.lua` (Lua; defines server actions listed by `rex actions`) |
| ssh, then tmux on the remote | `rex -S HOST COMMAND`, `rex hosts` |
| sesh `startup_command` | the command after `--` in `rex new`, `rex run` or `rex window new` |

Unlike tmux, Rex is both emulator and multiplexer, so the "restart tmux, keep the emulator" test from the agent doesn't apply. terminal-emulation diagnostics (`$TERM`, `tput colors`, `$COLORTERM`) work unchanged inside Rex.

## Graduating a Rex layout

A layout built from several `rex` commands follows the same Pattern Graduation Pipeline as any other composition (`composition_philosophy.md`):

- **zsh function** when it uses the current shell's directory or `$REX_BLOCK` (personal, this machine).
- **mise task** when it's a project's standard workspace (`mise run workspace`), so it lives with the repo.
- **`init.lua` action** when it should be callable from the Rex app itself (command palette, `rex do`). Confirm the action API in `rex skill show` and `rex actions` first.

Each `rex` command returns IDs (`--json`). Save them and position later panes relative to those IDs instead of relying on focus.
