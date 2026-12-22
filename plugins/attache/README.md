# attache

Chief of Staff agent — personal productivity orchestrator that routes to task backends (OmniFocus for personal GTD, Asana for corporate collaboration), coordinates cross-tool workflows, and learns patterns across the full tool stack.

## Components

### Agent: attache
Routes between omnifocus-core (queries/task CRUD), asana-workspace-manager (corporate tasks), omnifocus-generator (OmniFocus plugins), attache-analyst (system learning), gtd-coach (methodology), and sibling agents (archivist, terminal-guru) based on user intent. Invoke via `subagent_type="attache:attache"` — not the Skill tool.

### Skill: omnifocus-generator

### Current Metrics

**Score: 100/100** (Excellent) — 2026-11-08

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 100 | 100 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 1.0.0 | 2026-11-08 | [#239](https://github.com/totallyGreg/claude-mp/issues/239) | 1.0.1: STEP 3 installs `typescript` once and lists `--template`, `--requires` and `--output`; generator rebuilt from source (see plugin 12.2.1). First recorded eval. | 100 | 100 | 100 | 100 | 100 | 100 |

## Skill: omnifocus-core
Stateless data access — task CRUD, queries, perspectives, reporting via ofo CLI.

### Skill: omnifocus-generator
OmniFocus Automation plugin and script generation (.omnifocusjs).

### Skill: attache-analyst
System learning, pattern detection, and AI-enhanced coaching.

### Skill: gtd-coach
Pure GTD methodology coaching without OmniFocus automation.

### Commands (14)
`/ofo-today`, `/ofo-overdue`, `/ofo-inbox`, `/ofo-health`, `/ofo-search`, `/ofo-info`, `/ofo-tagged`, `/ofo-plan`, `/ofo-work`, `/ofo-expound`, `/ofo-analyze-projects`, `/ofo-analyze-habits`, `/ofo-end-of-day`, `/ofo-weekly-review`

### Triggers: Claude, OmniFocus, Siri

End of day and the weekly review run the same `ofo` command whoever starts them, so the note comes out identical.

| From | How | Runs |
|------|-----|------|
| Claude | `/ofo-end-of-day`, `/ofo-weekly-review` (they preview, then write) | `ofo end-of-day` / `ofo weekly-review` |
| OmniFocus | Automation menu > **End of Day** and **Weekly Review: Record the Week** (Customize Toolbar > Automation puts them on the toolbar) | the Shortcut of the same name, which runs `~/.local/bin/attache-trigger` (a stub that runs the newest Attache's launcher) |
| Siri | "Hey Siri, Attache End of Day" or "Attache Weekly Review"; Type to Siri takes the same names | the same Shortcuts |

The OmniFocus and Siri triggers have no Claude to ask, so they write without a preview, which is safe: `--write` changes nothing on a rerun, refuses when the note changed under it, and `--keep-summary` keeps a Summary that is already there. End of day creates a missing daily note from the New Day template; the weekly review does the same for a missing week note (New Week template, dates set from the week, not today). A notification carries the one-line result.

**Once, by you:**
1. `ofo trigger-install` (installs the launcher stub, builds and signs both Shortcuts into `~/Library/Caches/ofo/shortcuts/`, prints two `open` commands).
2. Run each `open` command and click **Add Shortcut** (tick Shortcuts > Settings > Advanced > Allow Running Scripts if it asks).
3. Optional: Customize Toolbar in OmniFocus and drag the two actions on; Accessibility > Siri > Type to Siri for typing.

`~/.local/bin/attache-trigger` is a thin stub that never changes: each run it picks the Attache to use (`ATTACHE_OFO` in the environment, then in `~/.config/attache/trigger.env`, then the newest install in the plugin cache, `sort -rV`, so 13.10.0 beats 13.9.0) and execs that version's `scripts/attache-trigger`, which finds the newest archivist. A plugin update therefore needs nothing, launcher changes included. The stub prints `<Label> failed: …` and exits 0 when it finds no launcher, so the Shortcut still shows a notification. Rerun `ofo trigger-install` only if the stub or the Shortcuts change; `ofo trigger-install --print` reports `launcher.state: stale` when the installed file is not the current stub (an old full copy, for one). Each Shortcut starts with a Comment action that says what it is for, when to use it, what it needs, what it takes and returns, who calls it and which Attache version generated it.

**Testing before release, or on a dev machine running a clone.** A Shortcut cannot pass environment variables, and the plugin cache may hold an older Attache without `end-of-day`. `ofo trigger-install --dev` (run from the clone) writes `~/.config/attache/trigger.env` with `ATTACHE_OFO=<this ofo>`; the launcher reads that file (plain `KEY=value` lines, parsed, never run; only `ATTACHE_OFO`, `VAULT_WRITE` and `ATTACHE_VAULT`, default `Notes`, are read; environment variables win). `ofo trigger-install --no-dev` removes the line. `~/.local/bin/attache-trigger --resolve` prints `stub=… launcher=… (version, source)` (plus `STALE` if the installed stub is out of date), then each value and whether it came from the env, the file or the cache.

## Changelog

| Version | Changes |
|---------|---------|
| 13.6.0 | **Background channel by default, routine-free completion report.** ofo talks to OmniFocus over AppleScript (`evaluate javascript`) by default: no window comes forward and the clipboard is untouched; a failure says why and names `OFO_TRANSPORT=url` as the opt-in fallback (no silent fallback; -1743 gets the Automation permission hint). `test/focus-probe.mjs` measures focus and clipboard per channel. `ofo completed-today --exclude-routine [--exclude-tag NAME]` drops tasks tagged `Maintain🔁` (tag only: repeating clones have their own ids and a repeat rule alone dropped real work); default output unchanged. Focus rule in `channel_selection.md`: OmniFocus comes forward only to show the user a perspective or a task needing their decision. Attache's task template gains `Response:`, required on `Your Review 👀` tasks. **Rich-text notes:** notes in the task template (`Outcome:`, `State:`, `Response:`, …) are written with bold labels, a blank line between fields and URLs as links (`--plain-note` opts out; `ofo info` still returns the plain note); plug-in 2.43.0, OmniFocus 4.8.11+; not yet verified in a live OmniFocus. omnifocus-core 11.6.0 (no eval score measured for this release). |
| 13.5.0 | **Low-ceremony tracking.** One OmniFocus task per thing that merges or ships (multi-step efforts are sequential action groups), notes one line per field when a spec exists elsewhere, only Attache writes to OmniFocus (workers checkpoint by committing early; one resume after an API failure), every user move becomes a `Your Review 👀` task at once, each round starts by reading `Attache: Current` so a stuck order shows. |
| 13.4.2 | **No tool list.** Drops both the 13.4.0 allowlist and the 13.4.1 GitLab deny list: the agent inherits the session's tools, MCP tools stay deferred and are found through ToolSearch only when needed (measured: about 3k tokens of deferred names for ~339 gateway tools), and the plugin carries no environment-specific tool names. GitLab still goes through `glab` by routing. Correction: the HTTP 446 behind 13.4.1 came from `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`, which keeps tool search off; the allowlist never did. Measurement method tracked in #299. |
| 13.4.1 | **MCP tools reachable.** The agent drops its `tools:` allowlist (which hid MCP tools, `SendMessage`, `ListAgents`, `Monitor`) for a `disallowedTools` list naming the MCP gateway GitLab tools: GitLab work goes through `glab`. `mcp__mcp-gateway__gitlab__*` is not honoured on Claude Code 2.1.332, so the tools are listed one by one. New shell rule: read the terminal-guru profile and `mise tasks ls` before shell-heavy work, never restate the profile; "Teach Attache its tools" gets a recurring tool-recommendation round. |
| 13.4.0 | **One perspective, working record, friction rule.** `Attache: Current` is fixed (every remaining `AI Agent 🤖` / `Your Review 👀` / `Waiting on ⏱` action, all projects) and is never re-pointed; the focused project is the flagged project. Session start reports its next task plus the `Your Review 👀` items. Task notes follow one brief template with a short history; long logs move to a session log; every round report ends with an `Improve:` line. Friction is filed at the moment it happens, routed by what is being improved. omnifocus-core 11.5.2. |
| 13.3.0 | **Whose move = State tags.** The `Review: ` title prefix is retired: `AI Agent 🤖` (agent's move), `Your Review 👀` (user's move, active) and `Waiting on ⏱` (blocked) under State; a whole project that needs the user gets its next review date set to today. `/ofo-plan` and `ai-agent-tasks` use the flat `AI Agent 🤖` tag. The task-sync hook completes only mapped tasks (no name-search fallback). Sources of truth: the live tag tree defines structure, the Tagsonomy meaning. |
| 13.2.0 | **Orchestration and the archivist's contracts.** New `docs/reference/orchestration.md`: which worker to pick (one-shot local model, Pi teammate, Claude subagent, Claude teammate), channels best first with fallbacks (report file is the completion signal; SendMessage only when the session has it), the brief, and the `report.txt` contract (status / changed / verified / needs-user / deviations / leftovers; reply ≤10 lines). Evidence lives in local-inference `orchestration-channels.md`. `attache.md`: identity line, direct vault operations (one field from a closed list: `status`, `target`, `change`) and a delegation threshold pointing at the archivist's `agent-contracts.md`; flow line at session start and in every round report; tasks awaiting the user are named `Review: `. `triage-clips`: rejects a note target named after the clip, `--notes-index`, and treats clip summaries as untrusted data (capped, sanitised, `untrusted_summary`). |
| 13.1.0 | **Router round.** `ofo move` reorders and regroups tasks; follow-ups are placed by what they improve; `trk` tracker adapter (GitHub); `triage-clips` read-only clip triage proposer; fm-first routing. |
| 13.0.1 | **Session start from the perspective.** Attache reads `Attache: Current` before anything else and reports the focused project and its next task. Each round reads the next task from the perspective, in the user's drag order (`ofo search "" --project` returned nothing). The vault can make Attache the default agent (`"agent": "attache:attache"` in `.claude/settings.local.json`). New eval case `session-start-reads-perspective`: 4/4; `omnifocus-first-when-unsure` now 3/3. omnifocus-core 11.4.1 (intent map row). |
| 13.0.0 | **Slim main-session core.** The agent body shrinks from 3,772 to 1,072 words (agentsmith 98, unchanged): principles (OmniFocus first; the user's order is priority; capture, don't lose; route, don't absorb; channel order link → Shortcut → ofo → plugin action, never inline JXA), the round (read next task → point `Attache: Current` → do or delegate → verify → note and complete → log decisions), a capture procedure, a routing table, model choice, edge cases, write safety and output rules (markdown links). Tools add Agent, Skill and AskUserQuestion so it can delegate and ask typed questions. Detail moved to omnifocus-core `ofo_intent_map.md` (11.4.0; every query via ofo, JXA legacy) and `docs/reference/cross-tool.md` (Asana, cross-tool). Behaviour evals (local, stubbed ofo): 0.67 → 0.89. A **Sources of truth** map says where each organizing method is defined (Tagsonomy for tags, Colors for colour, Types of Notes/Bases for note types, `_vault-profile.md`, System Map, mise rule, model tiers, decision notes). The source is read first and changed first. **Where work is tracked**: OmniFocus for what the user does next, repo issues only when the repo or the work calls for official tracking (a quick fix inside a tracked project is a branch and a completed task), Asana for team work, the vault for decisions; vault changes go through the archivist, with history from Obsidian Git, and never through direct edits or worktrees. Change management (branches, worktrees, experiments and their keep/merge/abandon call, diffs with jq/yq) is routed to chronicle and listed in the Sources of truth map. **Subagents and teammates**: name each spawn for its role, stop it once its result is in (it can be resumed by name), keep it open only while same-topic work is likely, and list what's still running at the end of each round. Guard hook re-checked against the current hooks docs: the most restrictive segment wins, heredocs no longer pass as plugin scripts, and a guard crash on an OmniFocus-related command fails closed (hooks fail open by default). |
| 12.4.0 | **OmniFocus guard hook** (PreToolUse, Bash, every caller). Denies inline OmniFocus automation (`osascript -e`, heredoc or stdin JXA, scripts outside the plugin that name OmniFocus or System Events, `python -c`/`node -e` wrappers, `omnijs-run` URLs) so changes go through `ofo`; the plugin's own `gtd-queries.js` and `manage_omnifocus.js` stay allowed. Asks before `ofo complete`, `ofo drop`, `ofo project update --status dropped\|done\|completed`, and `ofo folder move\|rename`. Enforces the Gap-Detection and confirm-before-destructive rules in `agents/attache.md`, which a read-only audit broke on 2026-12-12 (inline scripting, an archive attempt, OmniFocus stealing focus). omnifocus-core 11.3.1: verified perspective rule `actionWithinFocus` and Attache's own re-pointable `Attache: Current` perspective, displayed by link. |
| 12.3.0 | **ofo gaps from triage session 1** ([#269](https://github.com/totallyGreg/claude-mp/issues/269) task 0). `ofo update --repeat RRULE` with `--repeat-type` / `--anchor` / `--catch-up` (OmniFocus 4.7+ `RepetitionRule` constructor, probed on 4.10.1; a new repeat anchors to the defer date when there's no due date); task status prints `Dropped` instead of `[object Task.Status: Dropped]`; `ofo stats` reports the installed plug-in version and warns when it is older than the source (the 2.16-vs-CLI gap behind `Unknown action: ofo-tagged`), and any `Unknown action` error carries a rebuild hint; `ofo search --project`; new `ofo similar <name> \| --id <id>` (word-overlap duplicate check); `ofo drop` refuses to end the last action of a project that completes with its last action unless `--force`. `ofo project update --review-every N <unit>` and `--next-review` (task 1: staggered reviews); `project create --review-every` now actually sets the interval (it assigned a plain object, which Omni Automation ignores, inside a silent try/catch); `projects review` includes the interval. **Date fix:** all 11 date inputs read a bare `YYYY-MM-DD` as UTC midnight, i.e. the previous evening in US time zones, so due dates set via ofo fell due ~6 h early; they now mean local midnight. **Dropped folders:** a project inside a dropped folder now counts as dropped everywhere (`stats`, `projects review`, stalled/neglected checks, project filters); it used to count as active, which inflated the 2026-11-17 baseline (85 → 69 active projects). `projects review` no longer stops silently at 100; it returns `total` and `truncated`. **Project names:** `create`/`update --project` accept a project id; a name shared by several open projects is now an error listing their ids (it took the first match, which filed a task into a stale repeat copy of Weekly Review), and `create` with an unknown project errors instead of filing the task in the inbox. `project update --single-actions` / `--not-single-actions` (`containsSingletonActions`). **Review Assist** (task 4, new plug-in action): reviews one project at a time from the review queue or the selection. Facts come from code (stalled, overdue, missing estimates, untouched > 1 year, repeats, likely duplicates); one on-device Foundation Models pass per project adds a summary, a structure check and per-task suggestions. Each task is an editable name field (a suggested rename is pre-filled; clear to undo) with an action menu (Keep, ★ Suggested, Complete, Skip once, Drop, Defer, Flag, Estimate); suggestions are pre-selected and nothing applies until Done. Renames must keep a word of the old name and never touch repeating tasks. Then review interval and outcome (Mark reviewed / On hold / Drop / Complete / Not reviewed yet), and Next project. gtd-coach 1.5.0 records the lessons (project-or-area shapes, renaming rules, review cadence, finishing the weekly review, year-idle tasks). **Weekly Review rebuilt** (task 4): it works through your own weekly-review checklist (this week's copy of the repeating project); OmniFocus holds the progress and Attache keeps no step list. Each run shows group progress, the first unticked item, the insight matched to it (inbox and open-loop triggers, Waiting For summary with "not really waiting" and "chase first" from the on-device model, projects due for review, stalled, past week, three priorities, on hold, coming week) and the rest of its group. Open goes to the matching perspective or the item's group; Mark done ticks it; Skip for now changes nothing. Items are ticked automatically only when the data proves them done. Finishing saves a report (what changed during the review, unticked items, priorities, past and coming week, what got in the way) to the copy's note, the clipboard and a `weeklyReports` log, then completes the copy. Attache plug-in 2.42.0. |
| 12.2.4 | Task-sync hook completes only tasks tagged "AI Agent" on its name-search fallback; `/ofo-tagged` gets `argument-hint`. |
| 12.2.3 | Task-sync hook quotes `${CLAUDE_PLUGIN_ROOT}` (Claude Code 2.1.326 validator). |
| 12.2.2 | **Old names removed** ([#237](https://github.com/totallyGreg/claude-mp/issues/237)): gtd-coach 1.4.1 says "attache agent" instead of `omnifocus-agent`; dropped the unused `omnifocus-agent` entry from `.agentsmith-baselines.json` (baselines are looked up by agent name, and `attache` has its own). gtd-coach 91/100 (unchanged). |
| 12.2.1 | **Plugin generator works again** (#239). `generate_plugin.js` had been built from an old source and was never rebuilt after #167: it searched for an `omnifocus-manager` skill folder and crashed on start, lacked `--requires` (D8.5), and couldn't load `typescript`. Meanwhile the `.ts` had lost bundle-folder generation, which had been added to the `.js` alone in v4.1.0. Bundle generation is ported into the `.ts`, and the build (`package.json`, `tsconfig.json`) moves from `omnifocus-core/scripts` to `omnifocus-generator/scripts`. The type definitions are read from `omnifocus-core/typescript` (generator and `validate-plugin.sh`). Example library paths and two `loadLibrary` comments now use `omnifocus-core`. Verified: all four formats generate (bundles as folders), and the regression suite passes 3/3. |
| 12.2.0 | **ofo CLI consistency fixes, mirrored into the Attache plugin** (#186; friction reports 98939/98959/98992/61912). All land in the shared `ofoCore` library, so the CLI and native plugin actors stay consistent. (1) `ofo perspective` now evaluates the full `archivedFilterRules` tree (tags any/all/none, availability, flagged, dates, project status, focus) with any/all/none aggregation + `--limit`; unsupported rule types are logged, not dropped. (2) `system-map` counts use enum-identity project status (was broken string match → 0 active) and available-only inbox (matches `list`/`health`), with `inInboxTotal` retained. (3) `ofo folder create|rename|move` + `project update --root`/`--create-missing`. (4) first-class `ofo tagged <tag>` (grouped by project); `/ofo-tagged` repointed off the legacy JXA path. Fixed `npm run build:plugin` **and** `npm run deploy` paths (deploy was opening a stale 2.0.0 bundle in the wrong build dir → OmniFocus offered a downgrade); tightened CONTRIBUTING impact-map footprint. omnifocus-core 11.2.0, attache-analyst 1.0.1, bundle 2.19.0. Skills 98/100. **Needs live-OmniFocus verification.** |
| 12.1.3 | **attache routing: Asana transport + batch pre-flight** (friction reports 2026-08-03-173844 items 1–6, 2026-07-15-001336). Added "Asana transport" guidance — MCP `asana__*` is registered but not invocable, use `curl` with `dangerouslyDisableSandbox`, subagent/MCP limits, dependencies API, bulk-write directive rule. Added Execution Rule to pre-flight the `ofo` allowlist once when creating several tasks (avoids per-call permission prompts). Agent score 98/100 (no regression). Remaining ofo CLI gaps tracked in #186. |
| 12.1.1 | **attache routing alignment + Gap-Detection rule**: Updated routing table to point action-group creation at the new `ofo create --parent` / `ofo update --sequential` flags shipped in 12.1.0; legacy `bulk-create` retained as documented JXA escape hatch for whole-project-from-JSON only. Added "Gap-Detection" rule: when reaching for inline `osascript`, file friction via `ss-wtf` first so the gap closes in TypeScript next ss-improve loop. New triggering example covers the rule. Agent score 96/100 (no regression). |
| 12.1.0 | **ofo create --parent + ofo update --sequential\|--parallel**: Build action groups via the CLI (closes friction report 2026-06-24-224859-71447, slots under #141). Replaces the legacy `manage_omnifocus.js bulk-create` workaround for the common case. omnifocus-core 11.1.0. Score 98/100. |
| 12.0.1 | **ofo update --project**: Add --project flag to move tasks between projects (#161 partial). Fix build-attache.sh echo expansion corrupting string literals. Skill score 98/100. |
| 12.0.0 | **Tool-agnostic GTD router**: Asana as peer backend alongside OmniFocus. Cross-tool workflows (task mirroring, pulling, reconciliation, unified daily view). Write safety classification. Output format section. Agent score 97/100 (was 82). |
| 11.0.0 | **Attache rename**: omnifocus-manager → attache. Skill decomposition: omnifocus-core + omnifocus-generator + attache-analyst. Cross-tool delegation (archivist, terminal-guru). Tool stack awareness via Tools.base. Agent score 82/100. |
| 9.0.0 | ofoCore named exports, shared types, ofo dump/stats, open-based deploy |
| 8.4.0 | perspective-list, perspective-rules with ID resolution |
| 8.0.0 | TypeScript plugin library (ofo-core.ts), ofo CLI |
| 7.0.0 | Migrated to plugin structure with agent routing |

## Skill: gtd-coach

### Current Metrics

**Score: 91/100** (Good) — 2026-11-18

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 78 | 80 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 1.5.0 | 2026-11-18 | [#269](https://github.com/totallyGreg/claude-mp/issues/269) | Lessons from the review loop: project-or-area shapes (single-action list, folder, split, someday), renaming keeps the subject and leaves routines alone, review cadence by activity with staggered dates, finish the weekly review by project with skipped items as friction, year-idle tasks | 78 | 80 | 100 | 100 | 100 | 91 |
| 1.4.0 | 2026-03-23 | [#138](https://github.com/totallyGreg/claude-mp/issues/138) | Add Repeating Tasks & Ticklers section: schedule types, Catch Up Automatically, generic tickler patterns, overdue signal interpretation. 1.4.1: "attache agent" replaces the old `omnifocus-agent` name | 78 | 80 | 100 | 100 | 100 | 91 |
| 1.1.1 | 2026-03-19 | — | Re-eval: no changes, score improved with evaluator updates | 93 | 90 | 100 | 100 | 100 | 96 |
| 1.1.0 | 2026-02-28 | #63 | Add Data-Grounded Coaching section with gtd-queries.js command table | 78 | 80 | 80 | 100 | - | 85 |
| 1.0.0 | 2026-02-28 | #63 | Initial release — pure GTD methodology coaching skill | 78 | 80 | 80 | 100 | - | 81 |

**Metric Legend:** Concs=Conciseness, Complx=Complexity, Spec=Spec Compliance, Progr=Progressive Disclosure, Descr=Description Quality (0-100 scale)


## Skill: omnifocus-core

### Current Metrics

**Score: 98/100** (Excellent) — 2026-11-17

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 100 | 90 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 11.3.0 | 2026-11-17 | [#269](https://github.com/totallyGreg/claude-mp/issues/269) | `ofo update --repeat`, `ofo similar`, `search --project`, drop guard, plain status values, plug-in version check | 100 | 90 | 100 | 100 | 100 | 98 |
| 11.2.0 | 2026-11-08 | [#239](https://github.com/totallyGreg/claude-mp/issues/239) | 11.2.1: generator build (`package.json` scripts, `tsconfig.json`) moved out to omnifocus-generator; `loadLibrary` comments name `skills/omnifocus-core/`. Score 98 (no change). | 100 | 90 | 100 | 100 | 100 | 98 |
| 11.1.0 | 2026-06-25 | [#141](https://github.com/totallyGreg/claude-mp/issues/141) | `ofo create --parent <id>` (UUID or `omnifocus://` URL) + `ofo update <id> --sequential\|--parallel`: build action groups via CLI. Closes friction `2026-06-24-224859-71447` — replaces the 5-task-flat + tag + manual-drag + inspector-toggle workaround. `createTask` accepts `parent` (wins over `project`); `updateTask` accepts `sequential` and returns it in response. Verified live: `--parent` placed 3 children, `--sequential` flipped parent to Blocked (sequential parent blocks behind first child). | 100 | 90 | 100 | 100 | 100 | 98 |
| 10.4.1 | 2026-04-09 | - | Doc: add missing --note (replace) to ofo update command table; --note-append already documented | 83 | 90 | 100 | 100 | 100 | 94 |
| 10.4.0 | 2026-04-09 | - | Agent: add inline-script RED FLAG (tool-agnostic wording) to Pillar 4, add structured-project → bulk-create intent row, make agent default entry point in CLAUDE.md |
| 10.3.0 | 2026-04-09 | - | Add RED FLAG gate: inline Omni Automation script → STOP, check ofo CLI or use bulk-create for structured projects; strengthen STEP 1 classify to route structured-project creation explicitly | 83 | 90 | 100 | 100 | 100 | 94 |
| 10.2.0 | 2026-03-23 | [#138](https://github.com/totallyGreg/claude-mp/issues/138) | Add ofo health single-call command (fixes pasteboard collision), document single-action pattern for slash commands | 83 | 90 | 100 | 100 | 100 | 94 |
| 10.1.0 | 2026-03-23 | [#138](https://github.com/totallyGreg/claude-mp/issues/138) | Add ofo drop command, enrich OfoTask with repetitionCatchUp/repetitionScheduleType, Catch Up-aware health diagnostics, api_reference Catch Up docs | 83 | 90 | 100 | 100 | 100 | 94 |
| 10.0.0 | 2026-03-23 | [#136](https://github.com/totallyGreg/claude-mp/issues/136) | Attache Plugin Consolidation: merge ofo-core into Attache (single plugin, one deploy), canonical 16-field normalizeTask with Date objects, all 10 libraries compiled from TypeScript, insightPatterns included, WAITING_PREFIXES unified, delete obsolete files/references | 83 | 90 | 100 | 100 | 100 | 94 |
| 9.4.1 | 2026-03-23 | [#114](https://github.com/totallyGreg/claude-mp/issues/114) | Fix CLI distribution: track build artifacts in git, update build/.gitignore to ship ofo-cli.js/ofo-stub.js/ofo-types.js to marketplace cache | 83 | 90 | 100 | 100 | 100 | 94 |
| 9.4.0 | 2026-03-23 | [#111](https://github.com/totallyGreg/claude-mp/issues/111) | TypeScript shared sync: ofo-contract.d.ts, normalizeTask/computeStats, assessClarity/stalledProjects CLI cmds, Attache @ts-check gate (tsconfig.attache.json + omni-attache-ambient.d.ts, 0 errors), fix 10 orphaned SKILL.md refs, update code_generation_validation.md build pipeline | 83 | 90 | 100 | 100 | 100 | 94 |
| 9.3.1 | 2026-03-22 | - | Version-stamp System Map, post-deploy refresh instructions, Attache v1.3.0, build process cleanup | 83 | 90 | 100 | 100 | 100 | 94 |
| 9.3.0 | 2026-03-22 | [#125](https://github.com/totallyGreg/claude-mp/issues/125) | Expose native OmniFocus fields: plannedDate, repetitionRule, reviewInterval, estimatedMinutes in list views, enriched stats, systemDiscovery tag split, Attache v1.2.0 | 83 | 90 | 100 | 100 | 100 | 94 |
| 9.2.1 | 2026-03-22 | - | Add plugin version bump rule to generation workflow and conventions | 83 | 90 | 100 | 100 | 100 | 94 |
| 9.2.0 | 2026-03-22 | [#123](https://github.com/totallyGreg/claude-mp/issues/123) | omnifocus-agent System Map bootstrap: lazy Attache System Map retrieval, TIME_PATTERNS split (duration vs. scheduling-context), durationModel derivation, fix Execution Rules to ofo-first hierarchy, ofo stats fast health check, gtd-coach System Context section (v1.3.0) | 98 | 90 | 100 | 100 | 100 | 97 |
| 9.1.0 | 2026-03-22 | [#121](https://github.com/totallyGreg/claude-mp/issues/121) | Script consolidation: delete 4 orphan scripts; ofo list due-soon + update --note-append; fix dead refs in ofo-expound/ofo-plan; update agent routing table + jxa_guide + gtd_guide + CONTRIBUTING.md to ofo CLI | 98 | 90 | 100 | 100 | 100 | 97 |
| 9.0.0 | 2026-03-21 | [#119](https://github.com/totallyGreg/claude-mp/issues/119) | ofoCore named exports (14 functions); shared OfoAction types; ofo dump/stats commands; deploy to iCloud+Containers; CONTRIBUTING.md null-guard pattern; library_ecosystem.md; Attache v1.1.0 | 98 | 90 | 100 | 100 | 100 | 97 |
| 8.4.0 | 2026-03-21 | - | Add ofo perspective-list and perspective-rules commands (with folder/tag ID resolution); document Flexible vs Organized structure; add perspective troubleshooting section; fix perspective-config.js runtime warning | 98 | 90 | 100 | 100 | 100 | 97 |
| 8.3.0 | 2026-03-21 | - | ofo perspective-rules: TypeScript ofo-core action resolving actionWithinFocus/actionHasAnyOfTags IDs to named markdown links | 98 | 90 | 100 | 100 | 100 | 97 |
| 8.2.0 | 2026-03-20 | — | Add perspective-configure action, completed-today CLI command (perspectives-over-scripts pattern); fix license frontmatter placement | 98 | 90 | 100 | 100 | 100 | 97 |
| 8.1.0 | 2026-03-19 | [#116](https://github.com/totallyGreg/claude-mp/pull/116) | ofo CLI: tag command with capture shortcuts, tags hierarchy, create-batch; fix flattenedTags global | 100 | 90 | 90 | 100 | 100 | 95 |
| 8.0.0 | 2026-03-19 | [#111](https://github.com/totallyGreg/claude-mp/issues/111) | Migrate ofo CLI to TypeScript plugin library: ofo-core.ts (7 actions), ofo-cli.ts (arg parsing), installed .omnifocusjs bundle, stable stub script, zero auth prompts after checkbox; CONTRIBUTING.md rewrite | 100 | 90 | 90 | 100 | 100 | 95 |
| 7.5.0 | 2026-03-19 | [#98](https://github.com/totallyGreg/claude-mp/issues/98), [#101](https://github.com/totallyGreg/claude-mp/issues/101) | Tag query perf: flattenedTasks→tag.tasks() (563x speedup), whose() crash fix; consolidate 7 action scripts into ofo-dispatcher.js, remove ofo setup; add /ofo-tagged command; CONTRIBUTING.md; inbox filter fix | 100 | 90 | 90 | 100 | 100 | 95 |
| 7.4.3 | 2026-03-15 | — | ofo-work: use `ofo complete` (Omni Automation) not `manage_omnifocus.js complete` (JXA) — fixes -10003 permission error | 83 | 90 | 90 | 100 | - | 91 |
| 7.4.2 | 2026-03-14 | — | jxa_guide.md: Unicode tag matching, add/remove tag API gotchas; antipattern rule for exact tag name match | 83 | 90 | 90 | 100 | - | 91 |
| 7.4.1 | 2026-03-09 | [#99](https://github.com/totallyGreg/claude-mp/issues/99) | Fix tag lookup: Tag has no flattenedTasks; use remainingTasks | 83 | 90 | 90 | 100 | - | 91 |
| 7.4.0 | 2026-03-09 | [#99](https://github.com/totallyGreg/claude-mp/issues/99) | ofo info tag URL support: detect_type_from_url adds tag branch; ofo-info.js adds Tag.byIdentifier() lookup | 83 | 90 | 90 | 100 | - | 91 |
| 7.3.0 | 2026-03-09 | - | Update omnifocus-agent.md: add /ofo:plan, /ofo:work, /ofo:weekly-review routing entries | 83 | 90 | 90 | 100 | - | 91 |
| 7.2.0 | 2026-03-09 | [#98](https://github.com/totallyGreg/claude-mp/issues/98) | Fix 8 remaining weak filters in taskQuery.js: upgrade to triple-check pattern | 83 | 90 | 90 | 100 | - | 91 |
| 7.1.0 | 2026-03-09 | [#97](https://github.com/totallyGreg/claude-mp/issues/97) | Fix query accuracy: inbox filters, overdue excludes repeating instances; new ofo-perspective.js | 83 | 90 | 90 | 100 | - | 91 |
| 7.0.1 | 2026-03-09 | - | Fix ofo-list.js filters; trim SKILL.md (257→209 lines) | 83 | 90 | 90 | 100 | - | 91 |
| 7.0.0 | 2026-03-09 | [#94](https://github.com/totallyGreg/claude-mp/issues/94) | ofo CLI: Omni Automation script URL execution replacing JXA for core CRUD | 83 | 87 | 90 | 100 | - | 91 |
| 6.6.1 | 2026-03-08 | [#93](https://github.com/totallyGreg/claude-mp/issues/93) | Attache v1.0.4: fix plugin loading | - | - | - | - | - | - |
| 6.6.0 | 2026-03-08 | - | Attache v1.0.0: unified OmniFocus AI plugin (9 actions, 9 libraries) | 83 | 88 | 90 | 100 | - | 91 |
| 6.5.0 | 2026-03-08 | [#84](https://github.com/totallyGreg/claude-mp/issues/84) | Add 6 ofo: slash commands; rename to ofo: prefix | 83 | 88 | 90 | 100 | - | 91 |
| 6.4.0 | 2026-03-07 | [#90](https://github.com/totallyGreg/claude-mp/issues/90) | Phase 1 GTD analysis commands: repeating-tasks + analyze-projects | 83 | 88 | 90 | 100 | - | 91 |
| 6.3.0 | 2026-03-07 | - | Rewrite foundation_models_integration.md with accurate API docs | 83 | 88 | 90 | 100 | - | 91 |
| 6.2.0 | 2026-03-04 | [#80](https://github.com/totallyGreg/claude-mp/issues/80) | Pillar 2 — Perspective inventory, configuration, templates, GTD gap analysis | 30 | 55 | 90 | 100 | - | 74 |
| 6.1.0 | 2026-03-03 | [#76](https://github.com/totallyGreg/claude-mp/issues/76) | Channel Selection Layer + JXA anti-pattern checker + security hardening | 30 | 59 | 90 | 100 | - | 74 |
| 6.0.0 | 2026-03-02 | [#73](https://github.com/totallyGreg/claude-mp/issues/73) | /of:plan, /of:work commands + task-sync hook | 55 | 64 | 90 | 100 | - | 80 |

**Metric Legend:** Concs=Conciseness, Complx=Complexity, Spec=Spec Compliance, Progr=Progressive Disclosure, Descr=Description Quality (0-100 scale)

