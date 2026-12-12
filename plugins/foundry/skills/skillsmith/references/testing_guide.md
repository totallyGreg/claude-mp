---
last_verified: 2026-12-12
sources:
  - type: web
    url: "https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices"
    scope: claude
    description: "Skill authoring best practices, Evaluation and iteration: build evaluations first, at least three, test with Haiku, Sonnet and Opus, iterate with Claude A/B, observe how Claude navigates the skill"
---

# Skill Testing: Structural and Functional Checks

This guide covers the checks that run without model calls (structure and tooling) plus a manual functional checklist. Whether a skill triggers on the right prompts, and whether it produces better output than no skill, are effectiveness questions. They are defined in `references/evaluating_effectiveness.md`.

## Contents

- Effectiveness: where it moved
- Functional checks (automated subset, manual testing)
- Evaluation practice from Anthropic's best practices
- Pre-release order

---

## Effectiveness: where it moved

Trigger accuracy, output quality against a no-skill baseline, and token or time cost are measured by the methods in `references/evaluating_effectiveness.md`. Do not use the older "10 should-trigger plus 5 should-not-trigger, 90% target" procedure: it was attributed to a source that does not state it.

---

## Functional checks

**Goal:** Confirm the skill produces valid outputs and makes zero failed tool calls on representative inputs.

**Target:** Valid output on all representative inputs; 0 failed API or tool calls.

### Automated subset

`--validate-functionality` covers the automated portion:

```bash
uv run scripts/evaluate_skill.py <skill-path> --validate-functionality
```

This verifies:
- SKILL.md parses and loads (required frontmatter present)
- Scripts exist, have shebangs, and are executable
- Reference files are readable
- No reference files exceed the large-file warning threshold without grep patterns

### Manual testing

The automated checks confirm structure only. For behavioral correctness, test these manually:

1. **Happy path:** Run the skill's primary use case end-to-end on a real input. Confirm the output matches the success criteria from your Use-Case Definition Form.

2. **Edge cases:** Test at least two edge cases — unusual inputs, missing data, or borderline triggers.

3. **Tool call errors:** Observe whether any tool calls fail during execution. Zero failed calls is the target.

4. **Reference loading:** Confirm Claude loads the right references when needed and does not load unnecessary ones.

**Post-validation checklist:**
- [ ] Happy path produces correct output
- [ ] Edge cases handled gracefully (not silently ignored)
- [ ] Zero failed tool calls in execution log
- [ ] References load on-demand, not all at startup

---

## Evaluation practice from Anthropic's best practices

Source: platform.claude.com best practices, "Evaluation and iteration" (scope `claude`).

- Build evaluations first, before writing extensive documentation, so the skill solves observed gaps.
- Create at least three evaluations.
- Test with every model you plan to use: Haiku (enough guidance?), Sonnet (clear and efficient?), Opus (avoids over-explaining?).
- Iterate with two instances: Claude A helps refine the skill, Claude B uses it on real tasks.
- Observe how Claude navigates the skill: unexpected read order, missed links, a file read repeatedly (move it into SKILL.md), a file never read (cut it or signal it better).

---

## Pre-release order

1. **Functional (automated)**: `--validate-functionality` takes seconds.
2. **Functional (manual)**: required before the first release.
3. **Effectiveness**: on request or before a release, per `references/evaluating_effectiveness.md`.

```bash
# Automated quality + structure gate
uv run scripts/evaluate_skill.py <skill-path> --quick --strict

# Automated functionality gate
uv run scripts/evaluate_skill.py <skill-path> --validate-functionality
```
