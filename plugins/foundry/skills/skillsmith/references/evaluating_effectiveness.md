---
last_verified: 2026-12-12
sources:
  - type: web
    url: "https://agentskills.io/skill-creation/evaluating-skills"
    scope: portable
    description: "Output-quality evals: evals.json, with/without-skill runs, grading.json, benchmark.json, iteration rules"
  - type: web
    url: "https://agentskills.io/skill-creation/optimizing-descriptions"
    scope: portable
    description: "Trigger accuracy: eval_queries.json, trigger rate, train/validation split"
  - type: web
    url: "https://code.claude.com/docs/en/plugin-evals"
    scope: claude-code
    description: "claude plugin eval runner: case layout, graders, with/without-plugin arms, JSON report, CI flags"
  - type: web
    url: "https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices"
    scope: claude
    description: "Evaluation and iteration: test with every model you plan to use"
---

# Evaluating Skill Effectiveness

Defines the effectiveness metrics skillsmith will compute. Today's six quality scores are all structural: they read files and never run the skill. This reference adds the metrics that need model runs.

## Contents

- Metric families
- Output effectiveness (portable)
- Trigger accuracy (portable)
- Claude Code runner (claude-code)
- Decision: how skillsmith combines them (house)
- Local-model runs (house, planned)
- Unverified items

## Metric families

| Family | Question | Cost | When it runs |
|--------|----------|------|--------------|
| Structure | Is the skill well formed? The existing six scores | none | every edit |
| Output effectiveness | Does the skill beat no skill? `pass_rate` with and without, delta, time and token cost | model calls | on request or before a release |
| Trigger accuracy | Does the description fire on the right prompts? Validation pass rate | model calls | on request or before a release |
| Usage | Is the skill invoked in real sessions, and what does it cost in context? | none (reads session data) | on request |

Effectiveness and trigger runs always carry a cost cap. They never run on every edit.

## Output effectiveness (portable)

Source: agentskills.io, evaluating-skills.

### Test cases

Cases live in `evals/evals.json` inside the skill:

```json
{
  "skill_name": "csv-analyzer",
  "evals": [
    {
      "id": 1,
      "prompt": "I have a CSV of monthly sales data in data/sales_2025.csv. Can you find the top 3 months by revenue and make a bar chart?",
      "expected_output": "A bar chart image showing the top 3 months by revenue, with labeled axes and values.",
      "files": ["evals/files/sales_2025.csv"],
      "assertions": ["The output includes a bar chart image file", "Both axes are labeled"]
    }
  ]
}
```

- Top level: `skill_name`, then `evals[]`.
- Per case: `id`, `prompt`, `expected_output`, optional `files`, and `assertions`.
- Add `assertions` after the first run, once you know what good output looks like.
- Start with 2-3 cases. Vary phrasing and detail, and include at least one edge case. Use realistic prompts (file paths, personal context).

### Runs and workspace

Run each case twice, in clean context: with the skill, and without it (or against an `old_skill` snapshot taken before editing). Layout:

```
<skill>-workspace/
└── iteration-N/
    ├── eval-<name>/
    │   ├── with_skill/    {outputs/, timing.json, grading.json}
    │   └── without_skill/ {outputs/, timing.json, grading.json}
    ├── benchmark.json
    └── feedback.json
```

`timing.json` records `total_tokens` and `duration_ms`.

### Grading and aggregation

`grading.json`:

```json
{
  "assertion_results": [{"text": "...", "passed": true, "evidence": "..."}],
  "summary": {"passed": 3, "failed": 1, "total": 4, "pass_rate": 0.75}
}
```

Each PASS needs concrete evidence quoted from the output. Use scripts for mechanical checks (valid JSON, file exists); use an LLM grader for the rest.

`benchmark.json`:

```json
{
  "run_summary": {
    "with_skill":    {"pass_rate": {"mean": 0.83, "stddev": 0.06}, "time_seconds": {"mean": 45.0, "stddev": 12.0}, "tokens": {"mean": 3800, "stddev": 400}},
    "without_skill": {"pass_rate": {"mean": 0.33, "stddev": 0.10}, "time_seconds": {"mean": 32.0, "stddev": 8.0},  "tokens": {"mean": 2100, "stddev": 300}},
    "delta": {"pass_rate": 0.50, "time_seconds": 13.0, "tokens": 1700}
  }
}
```

`stddev` is meaningful only with several runs per case.

Optional: blind comparison, where an LLM judge scores two outputs on holistic quality without knowing which version produced which. Human review goes in `feedback.json` (map of case name to specific complaint; empty string means the output was fine).

### Iteration rules

- Drop or replace assertions that pass in both arms: they measure the model, not the skill.
- Investigate assertions that fail in both arms: the assertion, the case, or the task is broken.
- High `stddev` means a flaky case or ambiguous instructions; add examples or tighten wording.
- Check time and token outliers by reading the transcript.
- Stop when feedback stays empty, or progress between iterations plateaus.

## Trigger accuracy (portable)

Source: agentskills.io, optimizing-descriptions.

- `eval_queries.json` is an array of `{"query": "...", "should_trigger": true|false}`.
- About 20 queries: 8-10 should-trigger, 8-10 should-not-trigger. The negatives should be near-misses that share keywords with the skill, not obviously unrelated prompts.
- Run each query 3 times. Trigger rate = triggers / runs. A should-trigger query passes when its rate is above the threshold (0.5); a should-not-trigger query passes when it is below.
- Split about 60/40 into train and validation sets, with a proportional mix of positives and negatives. Fix the split across iterations.
- Revise the description from train failures only. Pick the iteration with the best validation pass rate, which may not be the last. About 5 iterations is usually enough.
- Finish with 5-10 fresh queries that were never part of optimization.
- Description limit: 1,024 characters.
- Detection example for Claude Code: `claude -p "<query>" --output-format json`, then look for a `tool_use` content block with `name == "Skill"` and `input.skill == "<skill-name>"`. Other agent tools need their own detection (their logs or tool-call history).
- Agents often skip skills for simple one-step tasks they can do alone, so should-trigger queries should need knowledge the agent lacks.

## Claude Code runner (claude-code)

Source: code.claude.com, plugin-evals. Claude Code only; not portable.

`claude plugin eval` runs a suite from the plugin's `evals/` directory.

- **Case layout:** one directory per case, with `prompt.md` and `graders/*.md`.
- **`prompt.md` frontmatter:** `name`, `tags`, `runs` (default 3), `max_turns` (default 10), `timeout_seconds` (default 300), `allowed_tools`, `model`, and others. The body is the prompt.
- **Grader files:** frontmatter `type` is one of `regex`, `tool_used`, `tool_order`, `file_exists`, `llm`, `baseline`. Optional `weight` and `arm`. The first four cost nothing; `llm` and `baseline` call a judge model.
- **Isolation:** each run is a sandboxed `claude -p` child with a temporary HOME, working directory and configuration, and only the plugin under test loaded.
- **Arms:** a case runs with and without the plugin; the score difference is the delta. `--ablation none` runs one arm.
- **Scoring:** a run's score is the weighted fraction of graders passed; a case's score is the mean over runs; a case passes at `--threshold` (default 1.0).
- **JSON report** (`aggregate-result.json` or `--json`): `aggregates.overallScore`, `aggregates.casesPassed`, `aggregates.casesTotal`, `aggregates.meanDelta`, per-case `aggregates.score` and `delta`, plus `costUsd` and `durationSeconds`. No token counts are documented.
- **Trigger limits:** a `tool_used` grader with `tool: Skill` indicates whether the skill fired, but in a two-arm run it is reported as an indicator and excluded from the score. There is no negative-trigger metric; a "must not fire" check needs `arm: both` with `min: 0` and `max: 0`.
- **CI example:**

  ```bash
  claude plugin eval . --trust-plugin --json results.json --threshold 0.8 --no-publish --max-cost-usd 20
  ```

- **Not interchangeable:** the docs state this format is not the skill-creator/agentskills `evals.json` format, and neither tool reads the other's.
- **Cost:** every run and every judge grader is a real model call. Pin `--model` in CI so a model rollout is not mistaken for a plugin regression.

## Decision: how skillsmith combines them (house)

This is the repo's design decision, not a statement from the sources.

1. **agentskills files are the source of truth** (`evals/evals.json`, `eval_queries.json`), for portability across agent tools.
2. **One-way adapter (planned):** turn `evals.json` into plugin-eval case directories. Each assertion becomes one grader: `llm` by default, `regex` or `file_exists` when the check is mechanical. Convert `aggregate-result.json` back into skillsmith metrics.
3. **Separate trigger runner (planned):** follows the optimizing-descriptions method above, rather than relying on the plugin-eval `tool_used` indicator.
4. **`/skill-doctor`** usage data (real-session invocation and context cost) is a complementary real-world signal, not a quality score.

Keeping the agentskills files primary means the Claude Code runner is an optional backend. A skill evaluated this way stays usable by other agent tools.

## Local-model runs (house, planned)

The owner wants extensive eval runs on free local inference models. The repo's `plugins/local-inference` plugin (skill `local-inference`) serves models through an oMLX server on 127.0.0.1:8000 and documents `omlx launch claude`, which starts Claude Code against the local server (see `scripts/claude_team.sh` and `references/pi-vs-claude.md` there). Its tier names are `omlx/fast`, `omlx/code`, `omlx/deep`; for Claude Code the haiku, sonnet and opus slots map to those tiers.

**Tiering (house):**
- Local models for breadth: many runs, regression detection, trigger sweeps.
- The production model for release gates.
- Trigger behavior is model-dependent, so compare local results against the reference model's results instead of treating them as equal. The Claude best practices page advises testing on every model you plan to use.

**Constraints noted in the local-inference skill:** local models are wrong more often than hosted ones and their output must be verified; auto mode's classifier is unreachable through oMLX, so tools must be allowlisted explicitly.

## Unverified items

- Whether `claude plugin eval --model` can target a local server. The docs say runs inherit "the variables that select and authenticate your model provider" and "most `ANTHROPIC_*`" variables from the shell, which suggests `omlx launch claude` or `ANTHROPIC_BASE_URL` could work, but no source states it. Test with a one-case suite before depending on it.
- Whether a local server returns the `Skill` tool call shape that the trigger detection expects.
- Judge-model choice when the agent under test is local: the default judge is a Claude background-task model, which costs hosted tokens. `--judge-model` may or may not accept a local model.
- Token counts: plugin-eval reports cost and duration but not tokens, so token cost must come from the agentskills `timing.json` path.
- The `claude plugin eval` page notes early access; flags may change.
