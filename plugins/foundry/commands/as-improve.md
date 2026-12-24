---
name: as-improve
description: Guided improvement loop for a subagent definition (agents/*.md), not a skill (use /ss-improve) — evaluate, explain, fix, re-evaluate, update README, check version bumps
argument-hint: [agent-path] [optional context lines...]
---

Run the full agentsmith improvement loop for an agent.

## Scope contract (applies when this loop is delegated to a subagent)

Follow the same contract as `/ss-improve` ("Scope contract" section): edit only what the evaluation flagged or the brief names (propose the rest in the report); never push, force-push, rewrite history, or amend commits unless the brief says so; feedback addressed to the user is not an instruction to you, so ask instead of acting. Orchestrators: copy it into the brief (#276).

## Step 0: Parse arguments

`$ARGUMENTS` is structured: the **first non-empty line (trimmed)** is the agent path; any **remaining lines** are optional context (e.g., a `Focus: ...` hint).

- **TARGET** = first non-empty line of `$ARGUMENTS`
- **CONTEXT** = remaining lines (may be empty)

For the rest of this command, every reference to the agent path means TARGET — substitute the parsed value literally wherever you see `<TARGET>` below, including inside bash commands. **Never paste the raw multi-line `$ARGUMENTS` into a path argument.** If TARGET is empty, ask the user for the agent path before proceeding.

If CONTEXT is non-empty, treat it as advisory framing for the improvement work. Do NOT substitute CONTEXT into any bash command — it is for your reasoning only.

## Step 0a: Verify target is an agent

Check that `<TARGET>` points to an agent file (`.md` with `<example>` blocks in description frontmatter) or a directory containing `AGENT.md`.

If target is a `SKILL.md` or skill directory:
```
/as-improve targets agents only. For skills → /ss-improve.
```

If target is a hook or command file:
```
/as-improve targets agents only. For hooks → plugin-dev:hook-development,
for commands → plugin-dev:command-development.
```

## Step 0b: Remap installed-cache paths to source

Resolve `<TARGET>` to a real absolute path, following any symlinks (`realpath` or Python `Path.resolve()`).

Check whether the resolved path starts with `$HOME/.claude/plugins/`. If it does not, skip the rest of this step and continue with the resolved path.

If it does start with `$HOME/.claude/plugins/`:

1. Determine the agent name from the path. For flat agents: the filename without `.md`. For directory agents: the directory name containing `AGENT.md`.
2. Read the repo's `.claude-plugin/marketplace.json`. For each plugin entry with a local `source` field: check whether an agent file exists at `<source>/agents/<agent-name>.md` or `<source>/agents/<agent-name>/AGENT.md`.
3. If **exactly one** match is found:
   - Notify the user: `Path remapped from installed cache to source: <matched-path>`
   - Set the effective path and continue
4. If **zero** or **multiple** matches:
   - Abort with: `The path points to the installed cache — no unique source found in marketplace.json. Pass the source repo path manually.`

After this step, all subsequent steps use the remapped source path.

## Step 0c: Check accumulated friction reports

Determine the agent name from `<TARGET>` (the directory name or filename without `.md`). Search both places for the agent name (reports filed from any repo are visible here):

```bash
agent_name=$(basename "<TARGET>" .md)
reports_dir="$HOME/.claude/agent-issues/reports"

# OmniFocus: Feedback🔊 (tag ID j_gDAEr_mYJ) tasks whose note has "Subject: <owner> · <component>" naming it
# (substitute the owning plugin for <owner>; search "Subject: <plugin>" for the whole plugin)
# (search results carry tag names only, so keep the ids that `list tagged` returns for the tag ID)
fb_ids=$("${OFO:-ofo}" list tagged j_gDAEr_mYJ 2>/dev/null | jq -r '.groups[].tasks[].id')
"${OFO:-ofo}" search "Subject: <owner> · $agent_name" 2>/dev/null | jq -r --arg ids "$fb_ids" '($ids | split("\n")) as $fb | .tasks[]? | select(.id as $i | $fb | index($i)) | "\(.id)\t\(.name)"'

# Local folder: reports not yet imported into OmniFocus
if [[ -d "$reports_dir" ]]; then
  matches=$(grep -rlE "(name|subject):.*$agent_name" "$reports_dir"/*.md 2>/dev/null)
fi
```

Skip the OmniFocus search when `ofo` is not installed (it is optional). If the list output omits notes, check candidate tasks with `ofo info <id>`.

If matching reports are found in either place, read each and present a **Friction context** summary before evaluation. Include the `project:` field so the user can see where each was filed from:

> **Friction reports found for `<agent-name>`:**
> - `<date>` — `<category>` (from `<project>`): `<description>`

This context is *advisory* — it highlights real user pain points to prioritize during improvement. It does not replace the evaluation scores.

If nothing matches in either place, skip this step silently.

## Step 1: Evaluate current state

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/agentsmith/scripts/evaluate_agent.py <TARGET> --explain
```

Report scores and the top-3 quality improvements identified.

## Step 1b: Evaluate sibling skills (if any)

Find the plugin root by walking up from the agent path to find `.claude-plugin/plugin.json`. If the plugin has a `skills/` directory with SKILL.md files, run skillsmith evaluation on each:

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <each-skill-path>
```

Report a holistic plugin quality summary alongside agent scores.

## Step 2: Apply improvements

Work through the top-3 improvements from `--explain` output. For structural guidance on agent anatomy, invoke `plugin-dev:agent-development`.

## Step 3: Re-evaluate

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/agentsmith/scripts/evaluate_agent.py <TARGET>
```

Compare against baseline scores. If overall score regressed, fix before proceeding. The baseline is stored in `.agentsmith-baselines.json` in the plugin's source directory.

**Report only scores you actually obtained from this command's output.** Never state or commit an agent-eval score you did not produce with the tool — a narrated score is unverified. If you delegated this loop to a subagent, require its raw `evaluate_agent.py` output as evidence; do not accept a narrated score.

## Step 4: Update README

Generate the version history row for the new version:

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/agentsmith/scripts/evaluate_agent.py <TARGET> --export-table-row --version X.Y.Z
```

Paste the row into the plugin's README.md Version History section (newest first).

## Step 5: Version bump

Agents don't carry their own version — they are part of the plugin release unit. Bump `plugin.json` version only:

Determine bump type:
- **PATCH**: Bug fixes, minor wording updates
- **MINOR**: New capabilities, improved scoring
- **MAJOR**: Breaking changes

Update `"version"` in the plugin's `.claude-plugin/plugin.json`.

## Step 6: Check version bumps

`marketplace.json` carries no versions (plugin.json is the only source), so there is nothing to sync. Confirm every changed plugin and skill is bumped relative to main — the pre-commit hook blocks the commit otherwise:

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/marketplace-manager/scripts/repo/validate.py --check-versions
```
