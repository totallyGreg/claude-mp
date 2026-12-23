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

## Orchestrating agents in Rex panes

One capable lead briefs task-specific workers, each in its own pane, then checks their results before using them. Rex has no equivalent of tmux's `#{pane_current_command}`, so **label each worker pane when you create it** and address it by that label or its saved block ID (`-b` also takes an ID suffix; `-S HOST` reaches another machine).

**The brief is the worker's first prompt, read from a file. Do not type it into the pane**: `rex send` adds no newline, and text followed by Enter raced (the Enter arrived before the TUI took the text). Attache users run the tested form, `plugins/attache/scripts/spawn-worker` (`spawn NAME --cwd DIR --brief FILE`, `close NAME`; contract in attache `docs/reference/orchestration.md`). Without Attache, these are the raw commands it runs:

```sh
# 1. Spawn beside the lead, no focus change; the brief is the first prompt
rex run --split right --focus=false --label NAME --json -b "$REX_BLOCK" -- \
  zsh -lic 'cd DIR && claude --model sonnet "$(cat brief.md)"'      # .block_ids[0] is the worker's block

# 2. Wait for the report file, not the screen (run in the background so the harness wakes the lead)
until test -s report.txt; do sleep 30; done; head -1 report.txt

# 3. Check once that it started
rex capture -b NAME --trim | tail

# 4. Verify the work yourself, then close
rex send -b NAME /exit && rex send-key -b NAME enter
```

- **Add work mid-run** by appending to an `inbox.md` the brief tells the worker to reread before coding and before each commit; typing into the pane (`rex send`, then `rex send-key enter` as a separate call) is the fallback.
- **The brief names the report path and fields**; completion is that file, not text on screen. A one-shot worker (`pi -p`, `claude -p`) can instead use `rex run --wait`, which returns its exit status.
- **Shared worktree:** each party commits only its own paths (`git commit -- <paths>`; `git add <file>` first for a new file, since `--` skips untracked files).
- **Verify before acting on it.** Check edits with `git diff` and the project's checks; a report is a claim.
- **Panes get no `SendMessage`.** Claude Code's split-pane teammates need tmux or iTerm2; a lead in Rex (no `$TMUX`) gets in-process `/team-spawn` teammates. The brief and the report file are the channel.

The tmux side and the rules each piece came from:

- terminal-guru `/team-spawn` (`commands/team-spawn.md`): spawn hygiene (cwd, mise trust, env), the report file as completion signal, named teammate vs one-shot subagent.
- local-inference plugin, `local-inference/SKILL.md`: which tasks a local model can take, the Pi teammate (`pi_team.sh spawn`, which uses a labelled Rex block when `$REX_BLOCK` is set), and **Verify — always**.
- handoff plugin: `--to rex:<block>` or `--to tmux:<target>` to give an already-running Claude a context handoff (pointer, then Enter as a separate call); `references/tmux-targeting.md` for the tmux targeting rules.

## Graduating a Rex layout

A layout built from several `rex` commands follows the same Pattern Graduation Pipeline as any other composition (`composition_philosophy.md`):

- **zsh function** when it uses the current shell's directory or `$REX_BLOCK` (personal, this machine).
- **mise task** when it's a project's standard workspace (`mise run workspace`), so it lives with the repo.
- **`init.lua` action** when it should be callable from the Rex app itself (command palette, `rex do`). Confirm the action API in `rex skill show` and `rex actions` first.

Each `rex` command returns IDs (`--json`). Save them and position later panes relative to those IDs instead of relying on focus.
