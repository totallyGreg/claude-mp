---
description: Write the day's OmniFocus history and a short summary into the daily note
argument-hint: [YYYY-MM-DD]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo:*), Bash(date:*), Bash(mktemp:*), Write, AskUserQuestion
---

<!--
/attache:ofo-end-of-day - Close the day into the daily note.
ofo reads OmniFocus and writes through the archivist's vault-write. This command never edits vault files itself.
-->

Date: use `$ARGUMENTS` if given, else today (`date +%F`). Call it `<d>`.

## Step 1: Preview

```bash
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo end-of-day --date <d> --vault Notes --summarize --print
```

Show the user: the frontmatter keys, Closed today, the Summary callout, and any `LINT ERRORS` block (say so if there is one).
If it says the daily note does not exist, tell the user and stop at Step 3 to ask about `--create`.

## Step 2: Your analysis

Read the record: `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo end-of-day --date <d> --vault Notes --json`.
If useful, also `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo perspective show "Attache: Current"`.

Write 2-4 short lines: what moved, what is stuck, one suggestion for tomorrow. Use only what the record or the perspective shows.
Save them to a temp file (`mktemp`, then Write) and keep the path as `<file>`.

## Step 3: Write

Ask the user once (AskUserQuestion): write this to the daily note for `<d>`? Show the three analysis lines in the question.

On yes:

```bash
${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo end-of-day --date <d> --vault Notes --summarize --agent-summary <file> --agent-name Claude --write
```

If the note is missing, say so and ask before adding `--create` (it makes the note the way the Obsidian Journals plugin would, from that journal's template; `--journal NAME` or `OFO_JOURNAL_DAILY` picks another journal).

## Step 4: Report

Say what ofo reported it wrote (keys changed, section merged, or "nothing: already up to date") and the note's name.

Never edit vault files directly. Never use osascript.
