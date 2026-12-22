---
description: Brief on the week, then walk the Weekly Review checklist from OmniFocus, doing the manual parts
argument-hint: [YYYY-Www]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo:*), Bash(date:*), AskUserQuestion
---

<!--
/attache:ofo-weekly-review - The checklist lives in OmniFocus (the "Weekly Review" project). Changing the routine means editing
the project, never this file. This command briefs, then walks the remaining steps: it does what read-only ofo can do for each
step, shows the result, and leaves the rest to the user, who marks it done. The only vault write is the closing `weekly-review --write`.
-->

Week: if `$ARGUMENTS` is a `YYYY-Www`, pass it as `--week`; otherwise the current week (no flag).
`ofo` below is `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo`.

## Step 1: Briefing (context only; tick nothing)

Read, then show a short briefing:

- **This week closed:** `ofo weekly-review [--week W] --json`: tasks completed and dropped, projects completed and dropped.
- **On hold:** `ofo folders --with-projects`: count the projects whose status is OnHold and name them (by folder). Counts only compare with last week if a number is on record (the weekly note or an earlier briefing); otherwise just give the count.
- **Rainy day / someday:** the same output shows a someday-style folder (e.g. a "Rainy Day" or "Someday" folder). If there is one, `ofo list someday-maybe --folder "<that folder>"` and give the count and a few names.
- **Next week:** `ofo list due-soon 7` (due), `ofo list flagged`, `ofo list overdue`. There is no ofo verb for "deferred until this week" yet: say so rather than guess.

End with 2-3 **things to think about**, from this data only (for example: many projects on hold or ideas piling up, a crowded due list, flagged items with no date). Name what you saw; do not invent.

## Step 2: Walk the checklist

```bash
ofo search "" --project "Weekly Review"
```

The first row is the project itself; the rest are the remaining steps, in order. Each has a name and a note: the note is the description. If none remain, say the review is done and go to Step 3.

For each step, in order:
1. Read its name and note. Say what it asks in a line.
2. Decide from the note which parts read-only `ofo` can do (list, count, review, find). Do those and show the result. Leave everything else to the user. Do not change anything in OmniFocus on the user's behalf.
3. Ask (AskUserQuestion): done, skip, or stop here.
   - done: `ofo complete <step id>` (the user confirms it).
   - skip: change nothing.
   - stop: go to Step 3.

No step names are assumed. If a step's note does not say what to look at, show the step and let the user do it.

## Step 3: Weekly note

After the last step, or when the user stops:

```bash
ofo weekly-review [--week W] --print
```

Show what it would leave in the weekly note. With the user's OK:

```bash
ofo weekly-review [--week W] --write
```

If the weekly note does not exist, ofo says so; run it again with `--write --create` to make it the way the Obsidian Journals plugin would (its folder, name and template come from the plugin's config; `--journal NAME` or `OFO_JOURNAL_WEEKLY` picks another journal; dates come from the week, not today). This is the only vault write.

## Rules

- Read-only `ofo` calls, `ofo complete` on a step the user marked done, and the one `--write`.
- Never append to any task note; the Weekly Review task note only describes the procedure.
- Never use osascript. Never edit vault files directly.
