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
- Using eval_adapter.py (house)
- Running evals with mise (house)
- Local-model runs (house, verified 2026-12-12)
- Gotchas seen live (house)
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

**Runner (house):** `scripts/trigger_eval.py <skill-dir>` implements this method.

- Input `evals/eval_queries.json`; the 60/40 train/validation split is written once to `evals/trigger_split.json` (seeded, stratified) and only rebuilt with `--resplit`. Results go to `evals/results/trigger-<date>-<model-slug>.json` (`kind: "trigger"`).
- Each run is `claude -p --output-format stream-json --verbose` with `--tools=Skill`, a `--disallowedTools` list of work tools, `--strict-mcp-config`, `--permission-prompts=none`, no bypass flags, a temp cwd, and a kill at the first `tool_use` event. Queries are real-looking requests, so a run only decides whether to call `Skill`; it never does the work.
- A run triggers when a `Skill` tool_use has `input.skill` equal to the skill name or ending in `:<name>` (plugin-scoped). Load an uninstalled skill with `--plugin-dir`.
- Local sweeps: `--launcher "omlx launch claude --model <omlx-model>" --model haiku` (form from local-inference `claude_team.sh`). Timeouts and bad output count as `error`, not `fail`.
- Use `--dry-run` to print the commands and `--max-queries` to cap cost.

## Claude Code runner (claude-code)

Source: code.claude.com, plugin-evals. Claude Code only; not portable.

`claude plugin eval` runs a suite from the plugin's `evals/` directory.

- **Case layout:** one directory per case, with `prompt.md` and `graders/*.md`. `case.yaml` is optional and carries `context.scaffold_script`, `context.history_file`, `context.add_dirs`. `--eval-dir` must be a relative path below the plugin root.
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
2. **One-way adapter (`scripts/eval_adapter.py`):** turn `evals.json` into plugin-eval case directories. Each assertion becomes one grader: `llm` by default, `regex` or `file_exists` when the check is mechanical. Convert `aggregate-result.json` back into skillsmith metrics (see below).
3. **Separate trigger runner (planned):** follows the optimizing-descriptions method above, rather than relying on the plugin-eval `tool_used` indicator.
4. **`/skill-doctor`** usage data (real-session invocation and context cost) is a complementary real-world signal, not a quality score.

Keeping the agentskills files primary means the Claude Code runner is an optional backend. A skill evaluated this way stays usable by other agent tools.

## Using eval_adapter.py (house)

`scripts/eval_adapter.py` is the one-way adapter from the portable `evals/evals.json` to `claude plugin eval`.

```bash
uv run scripts/eval_adapter.py build <skill-dir> [--out DIR]
uv run scripts/eval_adapter.py convert <aggregate-result.json> --skill <skill-dir>
uv run scripts/eval_adapter.py run <skill-dir> --plugin-root <dir> --max-cost-usd <N> [--model M] [--judge-model M] [--runs N] [--threshold X] [--ablation none|with-without] [--allow-tools T...] [--dry-run]
```

- `build` writes one case directory per eval, `eval-<id>/`, under `<skill-dir>/eval-build/plugin-eval/` (gitignored). `prompt.md` body is the prompt. `expected_output` goes into `prompt.md` as `expected_outcome` (the docs say it is for humans only and unused at run time) and also becomes an `llm` grader rubric, `graders/expected-output.md`.
- Each assertion becomes `graders/assertion-<n>.md`. A `tool_used` grader (`tool: Skill`, `input_match` on the skill name, namespaced form accepted) is added as `skill-fired.md`. In a two-arm run it is reported as a fired indicator and excluded from the score, so it is not a trigger metric; use `trigger_eval.py` for that.
- `files` become a generated `scaffold.sh` (content embedded, so it needs no path knowledge) named by `context.scaffold_script` in `case.yaml`; paths stay relative to the skill dir, so prompts can use `evals/files/...`. Chosen over `add_dirs` because `add_dirs` is read-only and the docs do not say where Claude sees it. The cost is that `run` passes `--scaffold`, which runs the generated bash as you; the adapter writes it, but only run it on suites you trust. Granting `Bash`, `Write` or `Edit` is separate: use `--allow-tools`, and a per-eval `allowed_tools` array (extension) to list tools the case wants.
- `claude plugin eval --eval-dir` takes a path below the plugin root, so `--out` must be inside `--plugin-root`.
- `run` requires `--max-cost-usd`. It always passes `--trust-plugin --no-publish`, writes the report to `eval-build/aggregate-result.json`, and converts it even when the exit code is 1 (a case below threshold) or 2 (cost ceiling hit, `partial: true`). `--dry-run` prints the command and runs nothing.

### Typed assertions (house extension)

An assertion is a plain string (`llm` grader) or an object with a mechanical check:

```json
{"text": "Mentions the description", "check": {"type": "regex", "pattern": "description", "flags": "i"}}
{"text": "No file was created", "check": {"type": "file_exists", "path": "**/*", "exists": false}}
```

`check` keys are passed through to the grader: `regex` takes `pattern` (required), `flags`, `match`, `target`; `file_exists` takes `path` (required), `exists`. This is not part of the agentskills format; other tools will see an object where they expect a string. Prefer it whenever a check is mechanical: it costs no judge call, is stable across runs, and suits local models, which are weak judges.

### Result file schema

`convert` writes `<skill-dir>/evals/results/effectiveness-<YYYY-MM-DD>-<model-slug>.json`:

```json
{
  "schema_version": 1, "kind": "effectiveness", "runner": "claude-plugin-eval",
  "skill": "skillsmith", "model": null, "judge_model": null, "claude_version": "2.1.300",
  "date": "2026-12-12", "partial": false,
  "cases_total": 3, "cases_passed": 2, "overall_score": 0.83, "mean_delta": 0.4,
  "cost_usd": 1.25, "duration_seconds": 90,
  "per_case": [{"id": 1, "score": 1.0, "delta": 0.5, "result": "pass"}]
}
```

- `per_case[].result` is the enum `pass` | `fail` | `error`: `error` when every with-arm run errored or aborted, or the score is missing; otherwise `pass` when `score >= --threshold` (default 1.0), else `fail`.
- Any value the report lacks is `null` (`delta` when a case ran one arm, `model` and `judge_model` when the report does not name them and `--model`/`--judge-model` were not given). No token counts: the report has none.
- `partial` is an addition: true when the run stopped early. Exclude partial files from trends.

## Running evals with mise (house)

From the repo root, `mise tasks` lists four `skill:` tasks (files in `mise-tasks/skill/`). `--target` defaults to `local`; the oMLX model for `--tier fast|code|deep` (default `code`) is read at run time from `~/.omlx/settings.json` (`claude_code` haiku/sonnet/opus = fast/code/deep), never hardcoded. Add `--dry-run` to preview without calling a model.

| Task | Wraps | Example |
|------|-------|---------|
| `skill:evaluate` | `evaluate_skill.py` | `mise run skill:evaluate plugins/foundry/skills/skillsmith -- --explain` |
| `skill:freshness` | `check_freshness.py --probe --verbose` | `mise run skill:freshness plugins/foundry/skills/skillsmith --full-audit` |
| `skill:eval:trigger` | `trigger_eval.py` | `mise run skill:eval:trigger plugins/foundry/skills/skillsmith --target local --tier code --max-queries 2 --dry-run` |
| `skill:eval:effectiveness` | `eval_adapter.py run` | `mise run skill:eval:effectiveness plugins/foundry/skills/skillsmith --max-cost-usd 1 --dry-run` |

**What to run, and when (house).** Test what the change touches, on the cheapest model that can answer. A full set is never a merge gate: one can take an hour.

| When | Run |
|---|---|
| A skill or command description changed | `fm_eval.py trigger <skill-dir> --against origin/main` (on-device; about a minute for 28 queries, twice that with `--against`) |
| An agent or skill instruction changed what to do | add or update a case that covers it, then `fm_eval.py instructions <cases.json> --id <case> --against origin/main` |
| `fm` fails a case and the text looks right, or the change depends on real tool calls | that one case on a local model: `agent_eval.py --case <id>`, or `trigger_eval.py --runs 1 --max-queries N` |
| Full `trigger_eval.py` or `agent_eval.py` set, or any hosted run | only when the user asks |

`fm_eval.py` shows whether the text is clear to a small model that picks from a list. It does not show that Claude loads the skill or calls the tool, so report it as that. Case format: the script's docstring; example `plugins/attache/evals/instruction_cases.json`. Every choice list needs exactly one answer the instructions support.

The foundry `on_description_edit.py` PostToolUse hook prints the trigger command when an edit changes a SKILL.md or commands/*.md description against git HEAD. It prompts; it never runs the check.

`--concurrency` (default 4; oMLX allows 8 concurrent requests) runs queries in parallel. `--concurrency 1` is serial. Measured 2026-12-12 (skillsmith, 20 queries × 3 runs, Qwen4 `:code`): serial 22:33, concurrency 4 10:42 (2.1× faster). Recall differed (0.73 vs 0.63) with no errors; one run each can't separate sampling noise from load effects, so compare runs only at the same concurrency. Each run writes its own result file (`-2`, `-3`, … suffixes), and the file records `concurrency`.

The trigger task passes the plugin's slash commands that wrap the skill as `--accept` names (commands whose body mentions `skills/<skill>/`); an `evals/accept.txt` (one name per line) overrides that.

## Local-model runs (house, verified 2026-12-12)

The owner wants extensive eval runs on free local inference models. The repo's `plugins/local-inference` plugin (skill `local-inference`) serves models through an oMLX server on 127.0.0.1:8000 and documents `omlx launch claude`, which starts Claude Code against the local server (see `scripts/claude_team.sh` and `references/pi-vs-claude.md` there). Its tier names are `omlx/fast`, `omlx/code`, `omlx/deep`; for Claude Code the haiku, sonnet and opus slots map to those tiers.

**Tiering (house):**
- Local models for breadth: many runs, regression detection, trigger sweeps.
- The production model for release gates.
- Trigger behavior is model-dependent, so compare local results against the reference model's results instead of treating them as equal. The Claude best practices page advises testing on every model you plan to use.

**Constraints noted in the local-inference skill:** local models are wrong more often than hosted ones and their output must be verified; auto mode's classifier is unreachable through oMLX, so tools must be allowlisted explicitly.

## Gotchas seen live (house)

From the first local pilot (2026-12-12, oMLX Qwen4 `:code`; results in `skills/skillsmith/evals/results/`):

- **Local works end to end.** `omlx launch claude --model <tier model> -- plugin eval …` routes the run arms *and* the judge to oMLX (`[claude-code:unrecognized_model]` notices confirm it). Local judging gave sensible PASS/FAIL evidence. The `skill:eval:*` mise tasks build the launcher from `~/.omlx/settings.json`.
- **Trigger detection shape confirmed:** stream-json `assistant` event → `message.content[]` → `{"type":"tool_use","name":"Skill","input":{"skill":"foundry:ss-evaluate", …}}`.
- **Models route to wrapper commands.** The model picked `foundry:ss-evaluate`, a slash command wrapping skillsmith, not `foundry:skillsmith`. List the wrappers in `evals/accept.txt` (`--accept`). Don't derive them by grepping commands: agentsmith's `as-improve` also mentions `skills/skillsmith/` and was wrongly accepted.
- **`--eval-dir` rules:** a plain relative path below the plugin root, with no component starting with `.`, and not inside `skills/` (or any other loaded component dir). The adapter checks both and builds in `<plugin-root>/eval-build/<skill>/`.
- **Cost is synthetic on local models.** plugin eval prices local tokens at Claude rates (the first run "spent" $1.51 and hit a $1 cap; the full pilot reported $13.71 for $0 real). Locally the cap only guards against runaway runs (task default 50); hosted runs keep a mandatory real cap.
- **Local models need room.** The 10-turn default ran out. Set per-eval `max_turns` / `timeout_seconds` (house extension). The full pilot took 48 minutes for 3 cases × 3 runs × 2 arms.
- **Tools are not granted by `allowed_tools` alone.** Every run reported no Edit/Write/Bash. Write and shell tools must be granted with `--allow-tools`. A skill whose value is its scripts (skillsmith) needs Bash in its cases, or it can't do better than the baseline.
- **Pilot design lesson:** all three cases scored Δ 0 and `skill-fired` never passed. Cases 1 and 3 pass in both arms, so they measure nothing (agentskills iteration rule: drop or harden them). Write cases that only the skill's own tools or knowledge can satisfy.

## Unverified items

- Report field names for the model and judge model: the real report (schemaVersion 1) has no model fields (`schemaVersion`, `claudeVersion`, `startedAt`, `durationSeconds`, `costUsd`, `partial`, `partialReason`, `suite`, `cases`, `aggregates`), so `convert` takes them from the CLI arguments.
- Whether `--scaffold` scripts see the same relative workspace paths the prompt uses. Case 1's runs did find the fixture files, which suggests they do.
- Token counts: plugin eval reports cost and duration but not tokens, so token cost must come from the agentskills `timing.json` path.
- The `claude plugin eval` page notes early access; flags may change.
