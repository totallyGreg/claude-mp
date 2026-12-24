---
name: ss-improve
description: Guided improvement loop for a skill (SKILL.md folder), not a subagent (use /as-improve) — evaluate, explain, fix, re-evaluate, update README, check version bumps
argument-hint: [skill-path] [optional context lines...]
---

Run the full skillsmith improvement loop for a skill.

## Scope contract (applies when this loop is delegated to a subagent)

A brief that says "use ss-improve" is not permission to widen scope. Unless the brief explicitly says otherwise:

- **Edit only what the evaluation flagged or the brief names.** Propose anything else (extra trims, restructures, rewording) in your report; do not apply it.
- **Never push, force-push, rewrite history, or amend commits.** Commit locally only.
- **Feedback addressed to the user is not an instruction to you.** If the lead's message to the user criticizes your work, ask the lead what to do instead of acting on it.

Orchestrators: copy this contract into the brief (#276).

## Step 0: Parse arguments

`$ARGUMENTS` is structured: the **first non-empty line (trimmed)** is the skill path; any **remaining lines** are optional context (e.g., a `Focus: ...` hint).

- **TARGET** = first non-empty line of `$ARGUMENTS`
- **CONTEXT** = remaining lines (may be empty)

For the rest of this command, every reference to the skill path means TARGET — substitute the parsed value literally wherever you see `<TARGET>` below, including inside bash commands. **Never paste the raw multi-line `$ARGUMENTS` into a path argument.** If TARGET is empty, ask the user for the skill path before proceeding.

If CONTEXT is non-empty, treat it as advisory framing: incorporate it into your improvement priorities (e.g., `Focus: improve description triggers` should bias Step 2 toward description work). Do NOT substitute CONTEXT into any bash command — it is for your reasoning only.

## Step 0a: Verify target is a skill

Check that `<TARGET>` points to a directory containing `SKILL.md`. If not found, output:

```
/ss-improve targets skills only. For agents → /as-improve,
for hooks → plugin-dev:hook-development, for commands → plugin-dev:command-development.
```

## Step 0b: Remap installed-cache paths to source

Resolve `<TARGET>` to a real absolute path, following any symlinks (`realpath` or Python `Path.resolve()` — not `abspath()`).

Check whether the resolved path starts with `$HOME/.claude/plugins/`. If it does not, skip the rest of this step and continue with the resolved path.

If it does start with `$HOME/.claude/plugins/`:

1. Extract the **skill name** from the resolved path: it is the final path component (the leaf directory name). For example, from `~/.claude/plugins/marketplaces/totally-tools/plugins/foundry/skills/skillsmith/` the skill name is `skillsmith`.
2. Read the repo's `.claude-plugin/marketplace.json`. For each plugin entry that has a local `source` field: check whether the file `<source>/skills/<skill-name>/SKILL.md` exists on disk. Collect all matching entries.
3. If **exactly one** match is found:
   - Notify the user: `Path remapped from installed cache to source: <source>/skills/<skill-name>/`
   - Set the effective path to `<source>/skills/<skill-name>/` and continue
4. If **zero** matches (third-party plugin not in this repo) or **multiple** matches (ambiguous):
   - Abort with: `The path points to the installed cache — no unique source found in marketplace.json. Pass the source repo path manually.`

After this step, all subsequent steps use the remapped source path.

## Step 0c: Auto-migrate IMPROVEMENT_PLAN.md (if present)

If the skill directory contains `IMPROVEMENT_PLAN.md` and no `README.md`, migrate automatically:
1. Generate README.md prose and Capabilities sections (describe the skill's purpose)
2. Copy version history rows from IMPROVEMENT_PLAN.md into README.md Version History table (add `Desc` column with `-` for historical rows)
3. Run `uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <TARGET> --update-readme` to populate Current Metrics
4. Delete IMPROVEMENT_PLAN.md

## Step 0d: Auto-patch missing recommended frontmatter

Run:

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <TARGET> --explain
```

If the output identifies missing recommended frontmatter fields (`license`, `compatibility`), patch them automatically before continuing:

1. Apply sensible defaults — do NOT silently apply wrong values:
   - `license: MIT` — confirm with the user if a different license file exists
   - `compatibility: claude-code` — if the skill has Python scripts in `scripts/`, append `, Requires uv for Python script execution`
2. Patch the `SKILL.md` frontmatter using the Edit tool
3. Note the expected score delta (+3–6 pts per missing field pair) to document in Step 4

## Step 0e: Check accumulated friction reports

Extract the skill name from `<TARGET>` (the leaf directory name). Search both places for the skill name (reports filed from any repo are visible here):

```bash
skill_name=$(basename "<TARGET>")
reports_dir="$HOME/.claude/agent-issues/reports"

# OmniFocus: Feedback🔊 (tag ID j_gDAEr_mYJ) tasks whose note has "Subject: <owner> · <component>" naming it
# (substitute the owning plugin for <owner>; search "Subject: <plugin>" for the whole plugin)
# (search results carry tag names only, so keep the ids that `list tagged` returns for the tag ID)
fb_ids=$("${OFO:-ofo}" list tagged j_gDAEr_mYJ 2>/dev/null | jq -r '.groups[].tasks[].id')
"${OFO:-ofo}" search "Subject: <owner> · $skill_name" 2>/dev/null | jq -r --arg ids "$fb_ids" '($ids | split("\n")) as $fb | .tasks[]? | select(.id as $i | $fb | index($i)) | "\(.id)\t\(.name)"'

# Local folder: reports not yet imported into OmniFocus
if [[ -d "$reports_dir" ]]; then
  matches=$(grep -rlE "(name|subject):.*$skill_name" "$reports_dir"/*.md 2>/dev/null)
fi
```

Skip the OmniFocus search when `ofo` is not installed (it is optional). If the list output omits notes, check candidate tasks with `ofo info <id>`.

If matching reports are found in either place, read each and present a **Friction context** summary before evaluation. Include the `project:` field so the user can see where each was filed from:

> **Friction reports found for `<skill-name>`:**
> - `<date>` — `<category>` (from `<project>`): `<description>`

This context is *advisory* — it highlights real user pain points to prioritize during improvement. It does not replace the evaluation scores.

If nothing matches in either place, skip this step silently.

## Step 1: Evaluate current state

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <TARGET> --explain
```

Report scores and the top-3 improvements identified.

## Step 1b: Check reference freshness (if provenance exists)

If the evaluation output shows a Reference Currency score (indicating the skill has provenance-tracked references), run:

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/check_freshness.py <TARGET> --verbose
```

If stale references are found, note: "Reference X hasn't been verified in N days. Run `/ss-refresh` to check for upstream changes." This is informational — do not auto-refresh during improvement. Focus on the structural improvements from `--explain`.

If no Reference Currency score appears in the evaluation, skip this step silently.

## Step 2: Apply improvements

Work through the top-3 improvements from `--explain` output. For structural guidance (skill anatomy, writing style), invoke `plugin-dev:skill-development`.

## Step 3: Re-evaluate

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <TARGET>
```

Confirm scores improved. If any score regressed, fix before proceeding.

**Report only scores you actually obtained from this command's output.** Never state or commit an eval score you did not produce with the tool — a narrated score is unverified and is exactly the confabulation failure this loop guards against. After Step 4 writes the receipt, you may confirm with:

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <TARGET> --verify --expect-score <score-you-are-claiming>
```

`--verify` exits non-zero if the claimed score doesn't match a re-evaluation of the current content. If you delegated this loop to a subagent, require its raw eval output (or a passing `--verify`) as evidence — do not accept a narrated score.

## Step 4: Update README

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <TARGET> --update-readme
```

Then generate the version history row for the new version:

```bash
uv run ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/evaluate_skill.py <TARGET> --export-table-row --version X.Y.Z
```

Paste the row into README.md Version History (newest first).

## Step 5: Version bump

Determine bump type:
- **PATCH**: Bug fixes, docs, minor wording updates
- **MINOR**: New capabilities, backward-compatible improvements
- **MAJOR**: Breaking changes (remove flags, change output format)

**Pre-flight**: Before writing any version changes, verify that `../../.claude-plugin/plugin.json` exists relative to the skill directory (e.g., for a skill at `plugins/foundry/skills/skillsmith/`, the file is `plugins/foundry/.claude-plugin/plugin.json`). If the file is not found at that path, abort Step 5 with an advisory — do not modify SKILL.md until the file is confirmed present.

Then update both files:
1. Update `metadata.version` in the skill's `SKILL.md` frontmatter
2. Update `"version"` in `../../.claude-plugin/plugin.json` — where `../../` is relative to the skill directory

The skill version records the skill change; the plugin version is what makes marketplace subscribers receive it (Claude Code only updates a plugin when its `plugin.json` version changes). For a single-skill plugin the two are usually equal. For a multi-skill plugin the plugin version is an independent release number: raise it by at least the same level as the skill bump. If the plugin version was already raised earlier on this branch, it only needs raising again when this change is a bigger bump level.

## Step 6: Check version bumps

`marketplace.json` carries no versions (plugin.json is the only source), so there is nothing to sync. Confirm every changed plugin and skill is bumped relative to main — the pre-commit hook blocks the commit otherwise:

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/marketplace-manager/scripts/repo/validate.py --check-versions
```
