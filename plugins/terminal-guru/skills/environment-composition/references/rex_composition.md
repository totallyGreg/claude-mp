# Rex Composition

## Words and layout

Use these words with the user and between agents. The app and the CLI name the same things differently.

| Level | App word | CLI word | Holds | Name |
|---|---|---|---|---|
| 1 | session (sidebar entry or tab, per the app's layout setting) | session (`rex session`) | one body of work: a project, or a few related ones | 2-4 lowercase hyphenated words: `editor-dev-tools` |
| 2 | tab | window (`rex window`) | one view: cooperating panes visible together | short noun: `main`, `servers` |
| 3 | pane | block (`rex block`) | one workstream: an agent or a process | `role:topic` |

Roles: `lead:attache` (plans, briefs, verifies), `builder:editor-dev` (does a briefed task), `review:plan.md` (reads or renders a doc), `logs:api` and `server:web` (long-running processes).

### Convention

- **A session is a context, not a repo.** It groups the tabs of one project or a few related ones, and may span several repos. Switching sessions switches the body of work.
- Panes that must be seen together share one tab. Move a tab to another session (`rex window move --to`) when it belongs to other work.
- Name a session for what its tabs have in common, not for the current task. A new tab does not rename it; suggest a new name only when the work itself has widened.
- **Only the lead names the session and tabs. A worker labels only its own pane**, even when Rex's session-start hook asks every agent to name the session: the worker sits in the lead's session.
- Agents never type into the lead's pane; the lead types into a worker's pane only as a fallback to the worker's inbox file.
- Colons work in labels. `-b` takes an exact label, a full ID or an ID suffix, not a partial label (`builder` does not find `builder:editor-dev`). Labels can repeat; Rex then refuses and lists the matches, so keep `role:topic` unique or use the ID.

### Recipes

Commands act on your own session. For a pane in another session pass `-s` as well as `-b`: `-b` alone never leaves your session, and a full block ID is a valid `-s` value (`-s "$B" -b "$B"`).

```sh
# Lead: create a project session (inside an existing one, just rename it and your pane)
S=$(rex new editor-dev-tools --window main --json | jq -r .session_id)
LEAD=$(rex block ls -s "$S" --json | jq -r '.blocks[0].block_id')
rex session rename "$S" editor-dev-tools
rex block rename -s "$S" "$LEAD" lead:attache

# Add panes beside the lead without stealing focus (in your own session: -b "$REX_BLOCK")
rex split -s "$S" -b "$LEAD" --split=right --focus=false --label builder:editor-dev --json
rex run -s "$S" -b "$LEAD" --split=below --ratio 30 --focus=false --label logs:dev --json -- tail -f /dev/null

# Relabel a pane, rename a tab
rex block rename -s "$S" logs:dev server:dev
rex window rename -s "$S" main work

# Find a pane by label; see where you are
rex block ls -s "$S"                       # -A: every session
rex block ls -s "$S" --json | jq -r '.blocks[] | select(.label=="builder:editor-dev") | .block_id'
rex whoami --json | jq '{session_id, window_id, block_id}'

# Read another agent's pane
rex capture -s "$S" -b builder:editor-dev --trim

# Keep cooperating panes visible: move, swap, resize
rex move -s "$S" server:dev below builder:editor-dev --ratio 30
rex swap -s "$S" server:dev builder:editor-dev
# `rex resize` is not implemented; ratio = share of the left (or top) side
BUILDER=$(rex block ls -s "$S" --json | jq -r '.blocks[] | select(.label=="builder:editor-dev") | .block_id')
rex api call -s "$S" session.resize_pane "{\"direction\":\"horizontal\",\"before_block_id\":\"$LEAD\",\"after_block_id\":\"$BUILDER\",\"ratio\":0.6}"

# Zoom one pane, then restore
rex zoom -s "$S" -b builder:editor-dev --on
rex zoom -s "$S" -b builder:editor-dev --off

# Overflow tab, then move it to another session (OTHER = its ID or label)
rex window new -s "$S" servers --focus=false --json
rex window move -s "$S" servers --to "$OTHER"

# Close finished panes and tabs (ends what runs in them)
rex block close -s "$S" server:dev
rex window close -s "$OTHER" servers
```

## Rex as a shared review surface

A pane the user and the agents both look at. Put it beside the agent that edits the file, keep focus where it is, and close it when the review is done.

### Review a document

`mdd` (`brew install mddog`) renders Markdown and reloads on save; `mdd --help` lists no viewing flags, `?` lists keys, `q` quits.

```sh
P=$(rex split -b "$REX_BLOCK" --split=right --focus=false --label review:plan.md -c "$PWD" --json -- mdd plan.md | jq -r '.block_ids[0]')
rex block close "$P"                       # review done (the user's `q` also closes it)
```

mdd draws the page as graphics, so `rex capture` shows at most its status line and key help. An agent reviewing the document reads the file.
mdd is for prose: nested YAML front matter shows empty. For YAML, TOML or front-matter-heavy files open `nvim -R <file>` in the review pane instead (highlighting, folds, reload on change). The user's profile `rex.review_panes` can override both.

### Show an edit as a live diff

This pane redraws when the diff against `HEAD` changes, so the agent only has to save. Untracked files show nothing until `git add -N`. Without `delta`, drop `| delta --paging=never`.

```sh
rex split -b "$REX_BLOCK" --split=right --focus=false --label review:plan.md.diff -c "$PWD" --json -- sh -c '
  old=; while :; do
    new=$(git diff HEAD --color=always -- "$1")
    if [ "$new" != "$old" ]; then clear; printf "%s\n" "$new" | delta --paging=never; old=$new; fi
    sleep 2
  done' sh plan.md
```

The user reads the pane; another agent reads it with `rex capture -b review:plan.md.diff --trim`.

### Read panes, or require a report file

- `rex capture -b <label> --trim` answers "did it start, what is it doing, what did it print". For shell output and logs it can replace a report file.
- Require a report file when the lead has to wait for completion or keep the result: a full-screen TUI (an agent) shows only its current screen, and the pane may close.

### Act on the user's computer, or another Mac

`rex open` uses the computer the user is sitting at, not the one the command runs on. It takes over part of their screen, so use it when they ask or the task needs their browser.

```sh
rex open https://github.com/OWNER/REPO/pull/42
rex open report.pdf                        # a file on this machine, opened over there
```

`-S HOST` runs any command on another machine's Rex server. `$REX_BLOCK` doesn't apply there, so name the session, and `cd` inside the command.

```sh
rex hosts check --json
S=$(rex -S HOST new tests --json | jq -r .session_id)
B=$(rex -S HOST run -s "$S" --label logs:test --keep-open --focus=false --json -- sh -c 'cd -- "$HOME/code/app" && exec make test' | jq -r '.block_ids[0]')
rex -S HOST capture -s "$S" -b "$B" --trim
```

## Rex in the stack

Rex is a terminal app with a session server. It covers three layers this skill usually composes separately: the emulator (Ghostty), the multiplexer (tmux) and session orchestration (sesh). Rex may run alongside Ghostty + tmux, so check which stack is live before composing, and leave tmux, sesh and Ghostty config alone unless the user asks to migrate it.

## Source of truth: `rex skill show`

`rex skill show` prints the guide that ships with the installed `rex` (the same text the `rex` skill loads). Updating Rex updates the guide. Load it before writing any `rex` command, and take flags, JSON fields and recipes from it. This file adds the shared words, the layout convention and the recipes for it; below that it only maps concepts.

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

# 2. Wait for the report file, not the screen (run in the background so the harness wakes the lead).
#    To also hear "blocked" and "idle": signals-monitoring references/agent_signals_guide.md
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
- Attache's `/handoff`: gives an already-running Claude a context handoff.

## Graduating a Rex layout

A layout built from several `rex` commands follows the same Pattern Graduation Pipeline as any other composition (`composition_philosophy.md`):

- **zsh function** when it uses the current shell's directory or `$REX_BLOCK` (personal, this machine).
- **mise task** when it's a project's standard workspace (`mise run workspace`), so it lives with the repo.
- **`init.lua` action** when it should be callable from the Rex app itself (command palette, `rex do`). Confirm the action API in `rex skill show` and `rex actions` first.

Each `rex` command returns IDs (`--json`). Save them and position later panes relative to those IDs instead of relying on focus.
