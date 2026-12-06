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

The pattern: one capable lead model briefs task-specific workers in their own panes, then checks their results before using them. Rex addresses panes much as tmux does with `%N`, but it has no equivalent of `#{pane_current_command}`. `rex block ls --json` shows a block's ID, label, tab and type, not the program running in it, and an agent pane keeps a generic label such as `shell`. So **label each agent pane when you create it**, and address it by that label or its saved ID.

```sh
# 1. Spawn: label it, start it where it should work, keep focus on the lead
id=$(rex run --label worker-lint -c "$repo" --focus=false --json -- claude | jq -r '.block_ids[0]')

# 2. Brief: text and Enter are separate calls (rex send adds no newline)
rex send -b worker-lint "cd $repo; fix the lint errors; write your report to $repo/.claude/reports/worker-lint.md"
rex send-key -b worker-lint enter

# 3. Wait for the report file, not the screen
until test -s "$repo/.claude/reports/worker-lint.md"; do sleep 10; done   # or a Monitor loop
rex capture -b worker-lint --trim | tail -20    # to watch progress only

# 4. Verify, then 5. close
rex block close "$id"
```

- **Labels are the agent registry.** Name them by role (`worker-lint`, `reviewer`). `-b` also accepts a full ID or an ID suffix, and `-S HOST` reaches a worker on another machine.
- **Completion is a file the worker writes, not text on screen.** A one-shot worker (`pi -p`, `claude -p`) can instead run with `rex run --wait`, which returns its exit status.
- **Verify before acting on it.** Check every edit with `git diff` and the project's checks, spot-check what read-only answers claim, and recompute any numbers. Treat a worker's report as a claim to check.
- **Claude Code's split-pane teammates need tmux or iTerm2.** With `teammateMode: "auto"`, a lead running in Rex (no `$TMUX`) gets in-process `/team-spawn` teammates, not panes. `rex run` workers like the one above don't get `SendMessage`; the brief and the report file are the channel.

The tmux side and the rules each piece came from:

- terminal-guru `/team-spawn` (`commands/team-spawn.md`): spawn hygiene (cwd, mise trust, env), the report file as completion signal, named teammate vs one-shot subagent.
- local-inference plugin, `local-inference/SKILL.md`: which tasks a local model can take, the Pi teammate (`pi_team.sh spawn`, which uses a labelled Rex block when `$REX_BLOCK` is set), and **Verify — always**.
- handoff plugin, `references/tmux-targeting.md`: finding the target pane and the two-call text + Enter delivery.

## Graduating a Rex layout

A layout built from several `rex` commands follows the same Pattern Graduation Pipeline as any other composition (`composition_philosophy.md`):

- **zsh function** when it uses the current shell's directory or `$REX_BLOCK` (personal, this machine).
- **mise task** when it's a project's standard workspace (`mise run workspace`), so it lives with the repo.
- **`init.lua` action** when it should be callable from the Rex app itself (command palette, `rex do`). Confirm the action API in `rex skill show` and `rex actions` first.

Each `rex` command returns IDs (`--json`). Save them and position later panes relative to those IDs instead of relying on focus.
