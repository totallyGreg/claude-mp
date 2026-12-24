---
name: wtf
description: >-
  This skill should be used PROACTIVELY to "create a friction report",
  "check for broken tooling", or "run a friction check" when you hit confusing
  errors, bad docs, missing prereqs, broken tools, misleading skills, flaky tests,
  auth/MCP failures, or any "this should've been easier" moment. Also trigger when
  the user says "file an issue", "report this friction", "log this feedback", "wtf",
  or "this should be easier".
  Do NOT use for fixing the friction itself (use skillsmith or agentsmith instead).
metadata:
  author: J. Greg Williams
  version: "1.2.0"
compatibility: claude-code
license: MIT
---

# WTF — Work the Foundry

File friction reports so the foundry's improve workflows can fix real pain.

## When to File

- You hit unexpected friction during a task (confusing errors, missing docs, broken tools)
- A skill file is incomplete, wrong, or misleading
- A workflow required unnecessary trial-and-error to figure out
- You have a concrete suggestion for improving DX

## How to File

Identify the friction source from your current context, then run:

```bash
bash ${CLAUDE_PLUGIN_ROOT}/skills/wtf/scripts/submit-issue.sh \
  --type <type> \
  --name "<plugin:name>" \
  --category <category> \
  --description "<one-line summary of the friction>" \
  --project "<working directory>" \
  --session "<session id>"
```

### Arguments

| Arg | Values | Required |
|-----|--------|----------|
| `--type` | `skill`, `agent`, `tool`, `workflow` | No (defaults to `unknown`) |
| `--name` | `plugin:component` when known, e.g. `attache:ofo`, `foundry:skillsmith`; a bare name is looked up in the installed plugins | No |
| `--category` | `bad-docs`, `broken-tool`, `misleading-skill`, `missing-prereq`, `auth-failure`, `flaky`, `other` | No (defaults to `other`) |
| `--description` | One-line friction summary | **Yes** |
| `--what-happened`, `--expected`, `--impact`, `--fix-ideas` | Optional detail, one section each (What happened defaults to `--description`) | No |
| `--project` | Current working directory path | No (defaults to `$(pwd)`) |
| `--session` | Current session ID | No |

The OmniFocus note is labelled text led by `Subject: <owner> · <component>` (resolved from `--name`; `external · <name>` for tools outside any plugin, `unresolved · <name>` otherwise), so `ofo search "Subject: attache"` finds everything about one owner. When the owner is an installed plugin from a GitHub marketplace, the line ends ` — <github tree url>` to the component (or the plugin folder).

### Identifying the Source

You always know what you're doing. Use your current context:
- If a skill is loaded, use its `plugin:skill` name
- If an agent was spawned, use its `plugin:subagent_type`
- If a raw tool failed, use `tool` type with the tool name
- If a workflow broke, use `workflow` type with a descriptive name

## After Filing

**Continue your current task immediately.** Friction reporting is a side-effect — never interrupt the user's work to report friction. File the report and move on.

### Example

```bash
bash ${CLAUDE_PLUGIN_ROOT}/skills/wtf/scripts/submit-issue.sh \
  --type skill --name "archivist:archivist" --category misleading-skill \
  --description "Health check reported 0 orphans but vault has 12 unlinked notes"
```

## Where Reports Go

1. **OmniFocus first.** If `ofo` is available (`$OFO`, else on PATH, else the installed attache plugin's `bin/ofo`; foundry does not require attache), the script creates one task tagged with the Feedback tag (role `@feedback`: the System Map's `feedbackTag`, the ID of your own tag; set it once with `ofo system-map --set feedbackTag=<tag id, link or name>`; unset, the report goes to the local file and the message names that command): name = your one-line description, note = the labelled sections (Subject, Type, What happened, Expected, Impact, Fix ideas, Source). OmniFocus syncs, so every Mac sees it. The task lands in the OmniFocus project whose note has a `Feedback: <owner>` line (comma list allowed; the owner is the part of the Subject before ` · `), else the project marked `Feedback: *`, else the Inbox; a failed or slow project lookup means the Inbox, never a local file. No local file is written; the output gives the task id and an `omnifocus:///task/<id>` link.
2. **Local fallback.** With no `ofo`, or if the create fails or exceeds 30 s (`WTF_OFO_TIMEOUT` overrides), the report is written to `~/.claude/agent-issues/reports/` with a `fallback: <reason>` frontmatter field and a `subject:` field; the body uses the same labels. The `project:` field records where the friction was hit.
3. **Import.** `bash ${CLAUDE_PLUGIN_ROOT}/skills/wtf/scripts/import-reports.sh [--dry-run]` moves local files into OmniFocus, deleting each only after its task exists; failures stay. It prints `moved N, kept M`.

Subagents and builders that must not call `ofo` should put friction in their own report instead of filing it.

`/ss-wtf list`, `/ss-improve` (Step 0e) and `/as-improve` (Step 0c) read both places. They treat reports as advisory context and never replace evaluation scores.
