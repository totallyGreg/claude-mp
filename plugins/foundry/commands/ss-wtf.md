---
name: ss-wtf
description: File a friction report or list accumulated friction
argument-hint: list | show | <description-or-summary-line>
---

File a friction report about dev-experience pain, or review accumulated reports.

## Step 0: Parse arguments

`$ARGUMENTS` may be:

- The literal token **`list`** or **`show`** as the first non-empty word → dispatch to **Listing Reports** below.
- Anything else → treat **the entire `$ARGUMENTS`** (multi-line OK) as the friction **description** and dispatch to **Filing a Report** below. The first line should ideally be a one-line summary; any additional lines are appended to the description body.
- **Empty** → prompt the user interactively (see below).

**MODE** = `list` if the first non-empty word (case-insensitive) is `list` or `show`; otherwise `file`. Never split fields out of structured YAML-ish input — pass the whole blob to `--description`. (If you have structured fields to set, call `submit-issue.sh` directly with explicit flags.)

## Filing a Report

If MODE is `file`:

1. **Gather context** from the current conversation (you decide these, do not parse them out of `$ARGUMENTS`):
   - **Type**: `skill`, `agent`, `tool`, or `workflow` — infer from what was active when friction occurred
   - **Name**: `plugin:component` when known (e.g., `attache:ofo`, `foundry:skillsmith`); it becomes the report's `Subject: <owner> · <component>`
   - **Sections** (optional): `--what-happened`, `--expected`, `--impact`, `--fix-ideas`
   - **Category**: one of `bad-docs`, `broken-tool`, `misleading-skill`, `missing-prereq`, `auth-failure`, `flaky`, `other`
   - **Project**: current working directory (defaults to `$(pwd)` if omitted)
   - **Session**: current session ID (if available)

2. **File the report**:

```bash
bash ${CLAUDE_PLUGIN_ROOT}/skills/wtf/scripts/submit-issue.sh \
  --type <type> \
  --name "<name>" \
  --category <category> \
  --description "$ARGUMENTS" \
  [--what-happened "<text>" --expected "<text>" --impact "<text>" --fix-ideas "<text>"] \
  --project "$(pwd)" \
  --session "<session-id>"
```

3. **Confirm** where it went (OmniFocus task link, or the local file path with its fallback reason) and continue.

If `$ARGUMENTS` is empty, ask the user:
- What went wrong?
- Which skill/agent/tool was involved?

Then file the report with the gathered details.

## Listing Reports

If MODE is `list`, show both places:

1. **OmniFocus** (when `ofo` is available: `$OFO` or `command -v ofo`):

```bash
"${OFO:-ofo}" list tagged "Feedback🔊" 2>/dev/null | jq -r '.groups[].tasks[] | "\(.id)\t\(.name)"'
```

2. **Local folder**, anything not yet imported:

```bash
reports_dir="$HOME/.claude/agent-issues/reports"
ls "$reports_dir"/*.md 2>/dev/null
```

Parse each local file's YAML frontmatter (date, type, name, subject, category, project) and its description body.

Present one markdown table; OmniFocus tasks first, then local files labelled **not yet in OmniFocus; run `import-reports.sh`** (`${CLAUDE_PLUGIN_ROOT}/skills/wtf/scripts/import-reports.sh`):

| Date | Type | Name | Category | Project | Description | Where |
|------|------|------|----------|---------|-------------|-------|

OmniFocus task notes hold the same frontmatter, so read type, name, category and project from the note. If `ofo` is unavailable, list only the local folder. Both stores are per-user, so this shows friction filed from any repo.

If neither has reports, say "No friction reports found. Use `/ss-wtf <description>` to file one."
