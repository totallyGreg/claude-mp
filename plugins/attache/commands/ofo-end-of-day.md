---
description: Write the day's OmniFocus history and a short summary into the daily note
argument-hint: [YYYY-MM-DD]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo:*), Bash(date:*), Bash(mktemp:*), Write, AskUserQuestion
---

<!--
/attache:ofo-end-of-day - Record the day in its daily note.
ofo reads OmniFocus and runs the "End of Day" QuickAdd macro in Obsidian (docs/reference/integration-patterns.md).
This command never edits vault files itself.
-->

Date: use `$ARGUMENTS` if given, else today (`date +%F`). Call it `<d>`.

## Step 1: Preview

```bash
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo end-of-day --date <d> --summarize --print
```

Show the user: the properties, the closed list and the Summary callout. The note's layout comes from the vault's
Closed Today template, and routine work is left out.

## Step 2: Your analysis

Read the record: `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo end-of-day --date <d> --json`.
If useful, also `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo perspective show "Attache: Current"`.

Write 2-4 short lines: what moved, what is stuck, one suggestion for tomorrow. Use only what the record or the perspective shows.
Save them to a temp file (`mktemp`, then Write) and keep the path as `<file>`.

## Step 3: Write

Ask the user once (AskUserQuestion): write this to the daily note for `<d>`? Show the three analysis lines in the question.

On yes:

```bash
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo end-of-day --date <d> --vault Notes --summarize --agent-summary <file> --agent-name Claude --write
```

A missing note is made from the Journals config. The summary replaces only the Summary callout.
If ofo says the macro is missing or out of date, point the user to integration-patterns.md § End of Day; don't write the note another way.

## Step 4: Report

Say what ofo reported (`completed_count`, and `verified: false` if it could not read the note back) and the date.

Never edit vault files directly. Never use osascript.
