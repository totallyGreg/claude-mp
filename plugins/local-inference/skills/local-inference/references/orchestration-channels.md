---
last_verified: 2026-12-13
status: draft
---

# Orchestration channels: what delivers, measured

Evidence for the channel order in Attache's `docs/reference/orchestration.md`. Attache owns the rules;
this file owns the proof. Add a dated row whenever a channel is tried, and re-test a row before relying
on it after a Claude Code, Pi or oMLX update. Teammate delivery on oMLX is measured in detail in
[pi-vs-claude.md](pi-vs-claude.md) (Evidence table, "Result delivered"); it is summarised, not copied, here.

## Results so far

| Date | Worker | Channel | Delivered | Notes |
|---|---|---|---|---|
| 2026-09-30/10-01 | Pi teammate (`pi_team.sh`) | Pi session transcript via `pi_team.sh ask` | yes, every run | "replies that can't be lost" (pi-vs-claude.md) |
| 2026-09-30 | Claude teammate on oMLX, default | SendMessage | no (3 setups) | answered in its own pane; auto mode blocked SendMessage; session exited (pi-vs-claude.md) |
| 2026-09-30/10-01 | Claude teammate on oMLX, slim + reply guard | SendMessage | yes, 7/7 long run | needs `claude_team.sh` slim flags and the reply guard (pi-vs-claude.md) |
| undated | Claude teammate (tmux split pane) | SendMessage hand-back | dropped silently | terminal-guru `team-spawn`: report file is the completion signal |
| 2026-12-12/13 | Claude subagent (Agent tool), main session = Attache | SendMessage to resume or correct | unavailable | "No such tool available"; no TaskStop either |
| 2026-12-12/13 | Claude subagent | returned reply (idle notification) | truncated at least 4 times | cut mid-report; the rest unrecoverable without SendMessage |
| 2026-12-13 | Claude subagent (general-purpose, Sonnet) | `report.md` / `report.txt` in the session scratchpad | yes, 4/4 | authoritative copy survived truncation |
| 2026-12-13 | archivist subagent | `report.md` in the scratchpad | refused | its instructions forbid report-style .md files; `report.txt` worked |
| 2026-12-13 | Claude subagent | `inbox.md` correction, read between jobs | yes, 1/1 | builder stopped after its current job as asked |
| 2026-12-12/13 | one-shot local model (`fm -g --schema`, `decide --choices`) | constrained output | yes | reproducible with `-g`; verify before use (derivations 15, 21) |

## Open questions to test

- Does SendMessage exist when Attache runs as the main agent with teams enabled, and does it deliver?
- Reply length at which idle notifications truncate.
- `rex send` + report file for a Claude worker in a Rex pane: delivery rate over 10 runs.
