---
description: Walk the Weekly Review checklist in OmniFocus, step by step, with the data each step needs
argument-hint: [YYYY-Www]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo:*), Bash(date:*), AskUserQuestion
---

<!--
/attache:ofo-weekly-review - Walk the user's own Weekly Review checklist.
The steps stay the user's: this command presents them, supplies read-only data, and ticks a step only when the user says it is done.
The only write is the Reflect step's `ofo weekly-review --write` into the weekly note. Nothing is appended to any task note.
-->

Week: use `$ARGUMENTS` (a `YYYY-Www`) as `--week` if given; otherwise the current week (no flag).

## Step 1: Read the checklist

```bash
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo search "" --project "Weekly Review"
```

This returns the active project's remaining steps in project order (the first row, the project itself, is not a step).
The groups are the steps named **Get Clear**, **Get Current** and **Get Creative**; the steps after each belong to it.
Show the user the remaining steps by group. If none remain, say the checklist is done and stop.

## Step 2: Walk the steps, in order

For each remaining step, present it, give it the data below, and let the user act.
Do not do the step for them. Ask (AskUserQuestion) per step: done, skip, or stop here.
Tick a step only when the user says it is done: `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo complete <step id>` (it asks the user to confirm).
Skip changes nothing.

Data by step. Match on the step's name; a step with no row here gets no data, just its name and note.

| Step | Read-only data |
|---|---|
| Get Clear: Brain Dump, Drafts, Reminders, Clean up inboxes | `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo list inbox` (count and the first few items) |
| Get Current: Review open Issues | none; say the step is the user's |
| Get Current: Review ⏱ Waiting on… list | `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo list waiting-for --tag "Waiting on ⏱"` (oldest first, flag items older than 30 days) |
| Get Current: Review Projects - Stalled | `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo stalled` |
| Get Current: Clear Review Perspective | `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo projects review` (projects whose review is due) |
| Get Current: overdue | `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo list overdue` (offer when a Get Current step mentions it) |
| Get Current: Prioritize the Active Projects | `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo perspective "Attache: Current"` |
| Get Creative: Review ☔️ Rainy Day Dream Away | `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo list someday-maybe` |
| Reflect on the Past Week | Step 3 |

## Step 3: Reflect on the Past Week

When the user reaches this step:

```bash
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo weekly-review [--week <YYYY-Www>] --json
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo weekly-review [--week <YYYY-Www>] --print
```

Show what the week closed (completed, dropped, projects completed) and what `--print` would leave in the weekly note.
Ask the user once. On yes:

```bash
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo weekly-review [--week <YYYY-Www>] --write
```

The weekly note must already exist; if ofo says it does not, tell the user to create it and stop. This is the only write to the weekly note.
Then ask whether to tick the step.

## Rules

- Read-only `ofo` calls, plus `ofo complete` on a step the user confirmed done, plus the one `--write` above.
- Never append to any task note. The Weekly Review task note only documents the procedure.
- Never use osascript.
