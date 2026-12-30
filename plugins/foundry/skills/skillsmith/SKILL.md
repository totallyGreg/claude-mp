---
name: skillsmith
description: Creates, evaluates, validates and improves agent skills (SKILL.md folders). Wraps the host's skill creator when one exists, otherwise scaffolds with a portable script, then always adds evals and a first quality score. This skill should be used when users ask to "create a skill", "init a new skill", "validate a skill for quality", "evaluate my skill", "improve my skill", "measure how well my skill triggers", "write evals for a skill", or "check skill compliance". Do NOT use for plugins, mods, themes, panels, status lines, slash commands or hooks (use plugin-authoring), for agents or agent evaluation (use agentsmith), or for marketplace versioning and plugin scaffolding (use marketplace-manager).
metadata:
  author: J. Greg Williams
  version: "6.17.0"
compatibility: Requires python3 and uv for script execution and validation
license: Complete terms in LICENSE.txt
---

# Skillsmith

Forge effective skills with automated validation, metrics tracking, and improvement workflows.

Skillsmith wraps the host's skill creator; it does not replace it. It owns Steps 5–6 of the skill development loop (Validate and Iterate) and always adds evals after scaffolding. For Steps 1–2 and 4, defer to `plugin-dev:skill-development`.

## Skill Development Routing

| Task | Use |
|------|-----|
| Skill anatomy, writing style, progressive disclosure | `plugin-dev:skill-development` |
| Creating hooks | `plugin-dev:hook-development` |
| Creating agents | `plugin-dev:agent-development` |
| Slash commands | `plugin-dev:command-development` |
| Plugin manifest/structure | `plugin-dev:plugin-structure` |
| **Validating, evaluating, improving skills** | **skillsmith** (this skill) |
| Syncing versions to marketplace | `marketplace-manager` |

## Skill Development Loop

### Step 1: Understand the Skill

See `plugin-dev:skill-development` Step 1 for guidance on identifying usage examples, trigger phrases, and resource types needed.

### Step 2: Plan Reusable Contents

See `plugin-dev:skill-development` Step 2 for content planning, choosing reference files vs. inline content, and progressive disclosure strategy.

### Step 3: Create Structure (wrap the host creator)

Decision: **is a host skill creator in this session's available skills** (Anthropic's `skill-creator`)?

| Answer | Action | Default |
|--------|--------|---------|
| yes | Create the skill with the host creator, then augment: `uv run scripts/init_skill.py --augment <skill-dir>` | |
| no | `uv run scripts/init_skill.py <skill-name> --path <repo-root>` (portable fallback for any agent tool) | yes |

Do not use plugin-authoring to create skills; it builds mods, hooks and slash commands.

Whichever path created the skill, always add:
- `evals/` with starters `evals.json`, `eval_queries.json` (`should_trigger` true/false; aim for ~20) and `accept.txt` (wrapper command names, empty if none). `init_skill.py` creates them; `--augment` adds only these, never overwrites, and reports what it added or skipped.
- Provenance frontmatter (`last_verified`, `sources`) on references derived from external sources (`references/reference_management_guide.md`).
- A first structural score: `uv run scripts/evaluate_skill.py <skill-path>`.

See `references/skill_creation_detailed_guide.md` for the wrap flow in detail.

### Step 4: Edit SKILL.md

See `plugin-dev:skill-development` Step 4 for writing style, frontmatter format, and progressive disclosure. Skillsmith-specific requirements:

- **Frontmatter**: `name`, `description` (max 1024 chars), `metadata.version`, `compatibility`, `license`
- **Python scripts**: PEP 723 inline metadata required for `uv run`. See `references/python_uv_guide.md`
- **Size target**: <300 lines, <2000 tokens (house rule; spec tip is <500 lines, <5,000 tokens); move detailed content to `references/`

### Step 5: Validate

```bash
# Quick validation during development
uv run scripts/evaluate_skill.py <skill-path> --quick

# Full evaluation with metrics
uv run scripts/evaluate_skill.py <skill-path>

# Per-metric coaching with actionable improvements
uv run scripts/evaluate_skill.py <skill-path> --explain
```

**Quality scores** (0–100 each):

| Score | What It Measures | How to Improve |
|-------|-----------------|----------------|
| Conciseness | Lines and tokens vs. targets | Move content to `references/` |
| Complexity | Section count, nesting, code blocks | Merge sections, move examples to references |
| Spec Compliance | Required and recommended frontmatter fields | Add `metadata.version`, `compatibility`, `license` |
| Progressive Disclosure | Use of references alongside SKILL.md | Create `references/` for skills >200 lines |
| Description Quality | Trigger phrase format and specificity | Use action verb phrases ("create X", "fix Y") |
| Reference Currency | % of provenance-tracked references within staleness threshold | Update stale references, add `last_verified` frontmatter |

These six scores are structural. Effectiveness metrics (output pass rate vs. no skill, trigger accuracy) need model runs and are defined in `references/evaluating_effectiveness.md`; run them on request, with a cost cap, not on every edit. After changing a description or an instruction, run `scripts/fm_eval.py` on the cases that cover it: on-device, about a minute.

See `references/validation_tools_guide.md` for the complete flag reference.

### Step 6: Iterate (Skillsmith's Core Loop)

```
Evaluate → Explain → Fix → Re-evaluate → Update README → Sync
```

```bash
# Identify top-3 improvements with estimated score impact
uv run scripts/evaluate_skill.py <skill-path> --explain

# After fixes: re-evaluate and refresh README.md metrics
uv run scripts/evaluate_skill.py <skill-path> --update-readme

# Refresh the plugin README's What's-inside / Install / Components inventory
uv run scripts/evaluate_skill.py <skill-path> --update-components

# Export a MINOR version history row (paste into README.md Version History)
uv run scripts/evaluate_skill.py <skill-path> --export-table-row --version X.Y.0
```

**Plugin README (human-facing):** the plugin README opens with what-it-does, an
auto-generated **What's inside** + **Install** block, and an auto-generated
**Components** inventory (skills/agents/commands/hooks with brief descriptions).
Regenerate these with `--update-components`; hand-authored Quickstart/Examples
outside the autogen fences are preserved. The `on-component-edit.sh` hook warns
(never writes) when a component changes so the inventory can be refreshed. See
`references/plugin_readme_template.md`.

**Version History is MINOR-only (`x.Y.0`).** `--export-table-row` refuses a PATCH
version by default and auto-folds it into the parent MINOR row when one exists;
pass `--allow-patch` to force a standalone row. Audit with `--check-version-history`.

> **Before committing any skill improvement**, run the full evaluation (no flags) and confirm
> no score regressed. `--quick` is for fast iteration only — it does not produce the metrics
> captured in README.md Version History. This is the project-level gate documented in `CLAUDE.md`.

> **Delegating `/ss-improve` to a subagent?** Include the "Scope contract" from `commands/ss-improve.md` in the brief (edit only what was flagged, never push or rewrite history, user-addressed feedback is not an instruction) (#276).

**Improvement routing:**
- **Quick updates** (<50 lines, single file): Fix directly, PATCH bump — folds into the parent MINOR history row
- **Complex improvements** (multi-file, structural): GitHub Issue + new MINOR history row

**Version bumping:**
- PATCH: Bug fixes, docs, minor updates (folded into parent MINOR row in Version History)
- MINOR: New features, backward-compatible (new Version History row)
- MAJOR: Breaking changes

After improvements, invoke **marketplace-manager** to sync `marketplace.json`.

## Reference Documentation

| Reference | Content |
|-----------|---------|
| `references/agentskills_specification.md` | Complete AgentSkills spec, validation checklist |
| `references/claude_code_skill_extensions.md` | Claude Code-only fields (`when_to_use`, invocation controls), listing cap, plugin-agent limits, audit tools |
| `references/skill_creation_detailed_guide.md` | Detailed editing, writing style, progressive disclosure |
| `references/validation_tools_guide.md` | Full evaluate_skill.py flag reference |
| `references/python_uv_guide.md` | PEP 723 inline metadata for uv scripts |
| `references/improvement_workflow_guide.md` | Improvement routing and workflows |
| `references/progressive_disclosure_discipline.md` | Avoiding documentation bloat |
| `references/reference_management_guide.md` | Managing reference files |
| `references/improvement_plan_best_practices.md` | README.md format, version history documentation |
| `references/plugin_readme_template.md` | Plugin README.md template with skill metrics sections |
| `references/integration_guide.md` | Integration patterns with marketplace-manager |
| `references/form_templates.md` | Form templates for structured data collection |
| `references/skill_patterns.md` | Five behavioral patterns, portable instruction patterns, typed decision points |
| `references/testing_guide.md` | Structural and functional checks, pre-release order |
| `references/evaluating_effectiveness.md` | Effectiveness metrics: output pass rate vs. no skill, trigger accuracy, Claude Code eval runner, local-model tiering |
