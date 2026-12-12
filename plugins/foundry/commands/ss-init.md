---
name: ss-init
description: Initialize a new skill from template
argument-hint: <skill-name> --path <directory>
---

Initialize a new skill from template.

**Before running this command**, complete the Use-Case Definition Form in `references/form_templates.md`. Defining 2-3 concrete use cases first produces a sharper description and avoids rebuilding the skill from scratch after evaluation.

Skillsmith wraps the host's skill creator; it does not replace it.

Decision: is a host skill creator (Anthropic's `skill-creator`) in this session's available skills?

- **yes**: create the skill with it, then add the evals starters:
  ```bash
  python3 ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/init_skill.py --augment <skill-dir>
  ```
- **no** (default): use the portable fallback, which scaffolds the skill and the evals starters:
  ```bash
  python3 ${CLAUDE_PLUGIN_ROOT}/skills/skillsmith/scripts/init_skill.py $ARGUMENTS
  ```

Do not use plugin-authoring to create skills; it builds mods, hooks and slash commands.

Arguments for the fallback:
- `<skill-name>` - Name for the new skill (lowercase, hyphens only)
- `--path <directory>` - Repository root; the script appends `/skills`

Examples:
```
/ss-init my-new-skill --path ./
/ss-init --augment ./skills/pdf-editor
```

Either path leaves you with:
- A skill directory with SKILL.md (fallback: TODO placeholders plus example scripts/, references/, examples/)
- `evals/` starters: `evals.json`, `eval_queries.json` (aim for ~20 queries) and `accept.txt` (wrapper command names, empty if none). `--augment` never overwrites existing files and reports what it added or skipped.

After initialization:
1. Fill in the `[TODO]` placeholders in SKILL.md and `evals/`.
2. Add provenance frontmatter (`last_verified`, `sources`) to references derived from external sources.
3. Get the first structural score: `/ss-validate`, or `evaluate_skill.py <skill-dir>`.
