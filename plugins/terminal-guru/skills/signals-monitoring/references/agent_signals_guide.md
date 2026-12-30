# Agent and Program Signals Guide

How a program or agent in a terminal says "blocked", "done" or "failed", how another process hears it as an
event, and what to use when a tool is missing. Tested 2026-12-30 with Rex 1.0.1 (API revision 31),
Claude Code in Rex panes, and macOS 27.2.

Sources: [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status.md),
[Rex events](https://www.superlogical.com/rex/docs/reference/events.md),
[Lua events](https://www.superlogical.com/rex/docs/automate/lua-events.md). Check the installed version with
`rex block types --json | jq '.creators[] | select(.name=="com.superlogical.terminal").api.events | keys'`.

## Pick a channel, and its fallback

Take the first row whose tool exists. Every fallback here was run unless it says otherwise.

| Need | Best | If that is missing | Always works |
|---|---|---|---|
| Know a pane's program is blocked, idle, done or failed | Rex: `rex events -s "$REX_BLOCK" --json` | tmux: Claude's `Notification` hook writing a file; `#{pane_dead_status}` for exits (tmux-dev) | the program appends a line to a file |
| Say so from a script | OSC 7501 to the terminal (Rex) | append a JSON line to a file | exit code, plus a report file |
| Hear that a file changed | `fswatch FILE` | launchd `WatchPaths` (not tested here) | `stat` once a second: cheap for a few files |
| Wake one waiting process, no payload | `notifyutil -1 NAME` / `notifyutil -p NAME` | `kill -USR1 PID` with a `trap` | a file it polls |
| Tell the user | Rex: OSC 777 | `terminal-notifier`, if it exits 0 | `osascript` |
| Keep a log | a `.jsonl` file you own | `logger`, read with `/usr/bin/log` | - |
| Know a job ended | `rex wait BLOCK`, `rex run --wait` | `wait PID`; background task of the harness | `until test -s report; do sleep 5; done` |

Detect: `[ -n "$REX_BLOCK" ] && [ -z "$TMUX" ] && command -v rex`, `[ -n "$TMUX" ]`, `command -v fswatch terminal-notifier`.
tmux inside a Rex pane counts as tmux: it inherits `REX_BLOCK` but swallows the escape sequences, with no
error. Rex on another machine than the program (ssh without `rex -S`) counts as missing.

**When a fallback hears less, say so.** With files only, a program stuck at a prompt looks exactly like one
that is working. A watcher should report which sources it has, and when one dies.

## What Claude Code already tells Rex

Claude Code in a Rex pane reports its own state with OSC 7501. No hook is needed:

| Moment | `program_status_changed` record |
|---|---|
| "Trust this folder?" at start | `blocked`, kind `permission`, msg `trust this folder` |
| Permission prompt | `blocked`, kind `permission`, msg `approve Bash: <command>` |
| AskUserQuestion | `blocked`, kind `question`, msg `answer: <question> (<options>)` |
| Turn running | `working`, msg = what it is doing |
| Turn ended | `done`; `idle` when at rest |
| Background task | a child record with its own `id` |

`rex block call -b BLOCK program_status` gives the current records. Use it once when a watcher starts: the
event stream only carries changes.

## Send a signal: OSC 7501

`ESC ] 7501 ; key=value:key=value ESC \`. States: `idle working done blocked error clear`. Kinds, with
`blocked` only: `permission question auth`.

```sh
signal() {  # signal STATE MESSAGE
  printf '\033]7501;state=%s:id=myjob:msg=%s\033\\' "$1" "$(printf %s "$2" | base64 | tr -d '\n')"
}
signal working "Syncing"; rsync -a a/ b/ && signal done "Synced" || signal error "rsync failed"
```

A wrong report is dropped with no error. The traps:

- Pairs are joined by `:`, not `;`. `msg` and `title` are base64, with no newline or control character inside.
- Each report replaces its whole record. Repeat every key you want to keep.
- Use an `id` when another program (Claude) owns the pane: without one you overwrite its record.
- `working` and `blocked` vanish at the next shell prompt or exit; `done` and `error` stay.

**From inside an agent's shell tool** there is no controlling terminal: `/dev/tty` fails, and stdout goes to
the agent. Write to the terminal of the nearest ancestor that has one:

```sh
p=$$; while t=$(ps -o tty= -p "$p" | tr -d ' '); [ "$t" = "??" ]; do p=$(ps -o ppid= -p "$p" | tr -d ' '); done
signal blocked "gate red: lint" > "/dev/$t"
```

## Hear signals: `rex events`

One JSON object per line. Terminal events are wrapped twice:

```sh
rex events -s "$REX_BLOCK" --json | jq --unbuffered -c '
  .payload.event | select(.type == "block_event") | .payload
  | select(.name == "program_status_changed" and (.payload.record.state | IN("blocked", "error")))
  | {block_id, state: .payload.record.state, msg: .payload.record.msg}'
```

Also useful: `child_exited` (`exit_code`), `desktop_notification` (`title`, `body`), `bell`,
`program_status_removed` (`reason`), and the session event `block_closed`.

- Without `-s` there are no terminal events at all, only sessions opening and closing.
- Your own pane is in the stream too. Filter by `block_id`.
- A working Claude sends many status events. Filter before a model reads any of it, and wait a few seconds
  before acting on `blocked` or `idle`: many clear by themselves.
- Rex 1.0.1 sends only `block_id` in `block_closed`, so keep your own block-to-name map.
- The stream ends if the reader falls 8 MiB behind or the server restarts. Reconnect, then take a new
  `program_status` snapshot.

`rex do script.lua` with `rex.on("terminal.program_status_changed", …)` is the in-Rex form (docs, not tested
here). `rex.on` in `init.lua` never fires.

**Many workers, few tokens:** run one filtered watcher for all of them and wake the agent once per event it
must act on, never by polling or capturing panes. In Claude Code, run it under Monitor. Attache ships one:
`plugins/attache/scripts/agent-watch` (events, files, CI, OmniFocus; contract in attache
`docs/reference/orchestration.md` § Hearing from workers).

## Notify the user

```sh
printf '\033]777;notify;%s;%s\a' "Title" "Body"      # Rex; from an agent's shell, redirect as above
printf '\033]9;%s\a' "Body"                          # Rex; no title
```

Rex sends its own notification when a program is `blocked`, so don't send a second one. Without Rex use
`terminal-notifier … || osascript …` (`notifications_guide.md`): installed is not enough, since
`terminal-notifier` exits 3 when macOS doesn't allow its notifications.

## Without Rex: Claude's Notification hook

Start the worker with `claude --settings hook.json`. The hook gets JSON on stdin with `session_id`, `cwd`,
`message` and `notification_type`. Permission prompts and AskUserQuestion both arrive as `permission_prompt`,
"Claude needs your permission", so read the pane for what it asks:

```json
{"hooks": {"Notification": [{"hooks": [{"type": "command",
  "command": "jq -c '{kind: .notification_type, detail: .message}' >> /path/to/worker/signals.jsonl"}]}]}}
```

Then watch that file. This works in any terminal.

## Native macOS signals

**Darwin notifications** wake a process by name, across terminals and apps. No payload, and none is kept for a
process that wasn't waiting:

```sh
notifyutil -1 com.example.build.done && echo "build finished"   # waits for one
notifyutil -p com.example.build.done                            # sends it
```

**The unified log** carries a payload and keeps history, but anyone with admin rights can read it, so no secrets:

```sh
logger -p user.notice "myjob: gate red: lint"                   # put the marker in the message, not in -t
/usr/bin/log stream --style compact --predicate 'process == "logger" AND eventMessage BEGINSWITH "myjob:"'
/usr/bin/log show --last 1h --style compact --predicate 'process == "logger" AND eventMessage BEGINSWITH "myjob:"'
```

Entries sent with `-p user.info` or `user.debug` show only with `--info` or `--debug`; `user.notice` and up
always do. `log stream` takes a few seconds to start. For Unix signals (`kill`, `trap`), see `signals_guide.md`.
