# foundry

Plugin development lifecycle toolkit — evaluate, improve, and publish skills and agents.

Consolidates three tightly coupled tools into a single plugin:
- **skillsmith** — skill quality evaluation and improvement
- **marketplace-manager** — distribution, version-bump enforcement, and marketplace.json registration
- **agentsmith** — agent quality evaluation and improvement

<!-- BEGIN AUTOGEN:overview (managed by skillsmith --update-components; edits overwritten) -->
## What's inside

Plugin development toolkit: evaluate and improve skills (skillsmith) and agents (agentsmith), and publish them to a marketplace with enforced version bumps (marketplace-manager)

**At a glance:** 4 skills · 1 agent · 15 commands · 4 hooks

## Install

```
/plugin marketplace add totallyGreg/claude-mp
/plugin install foundry@totally-tools
```
<!-- END AUTOGEN:overview -->

## Quickstart

```bash
# Improve a skill end-to-end (evaluate → fix → re-eval → README → version check)
/ss-improve plugins/<plugin>/skills/<skill>

# Improve an agent the same way
/as-improve plugins/<plugin>/agents/<agent>

# Refresh this README's What's-inside / Install / Components inventory
uv run plugins/foundry/skills/skillsmith/scripts/evaluate_skill.py <plugin-path> --update-components

# See which changed plugins/skills still need a version bump
/mp-status
```

File friction from anywhere with `/ss-wtf`; the improve loops read it back automatically.

<!-- BEGIN AUTOGEN:components (managed by skillsmith --update-components; edits overwritten) -->
## Components

### Skills (4)

| Skill | Description |
|-------|-------|
| `agentsmith` | Evaluate and improve agent quality with automated scoring across 3 dimensions. |
| `marketplace-manager` | Manages Claude Code plugin marketplace repos. |
| `skillsmith` | Forge effective skills with automated validation, metrics tracking, and improvement workflows. |
| `wtf` | File friction reports so the foundry's improve workflows can fix real pain. |

### Agents (1)

| Agent | Description |
|-------|-------|
| `skill-observer` | Use this agent to analyze a saved Claude Code session transcript and identify where a skill failed to guide Claude effectively. |

### Commands (15)

| Command | Description |
|-------|-------|
| `/as-evaluate` | Full evaluation of an agent with quality metrics |
| `/as-improve` | Guided agent improvement loop — evaluate, explain, fix, re-evaluate, update README, check version bumps |
| `/mp-add` | Scaffold a new plugin or migrate a legacy skill into plugin structure |
| `/mp-list` | List marketplace plugins with version, description, and source read from each plugin.json |
| `/mp-status` | Show which plugins and skills changed since main and still need a version bump |
| `/mp-validate` | Validate the marketplace with claude plugin validate plus version-bump, duplicate-metadata, and unregistered-plugin checks |
| `/ss-evaluate` | Full evaluation of a skill with quality metrics |
| `/ss-improve` | Guided skill improvement loop — evaluate, explain, fix, re-evaluate, update README, check version bumps |
| `/ss-init` | Initialize a new skill from template |
| `/ss-observe` | Analyze a Claude Code session transcript to identify skill gaps |
| `/ss-package` | Package a skill directory into a distributable skill.zip |
| `/ss-refresh` | Detect stale references and guide updates for any skill with provenance-tracked references |
| `/ss-research` | Research a skill to identify improvement opportunities |
| `/ss-validate` | Quick structural validation of a skill with optional strict mode |
| `/ss-wtf` | File a friction report or list accumulated friction |

### Hooks (4)

| Hook | Trigger | Purpose |
|-------|-------|-------|
| `on-skill-edit.sh` | PostToolUse Write\|Edit |  |
| `on-script-edit.sh` | PostToolUse Write\|Edit |  |
| `on-agent-edit.sh` | PostToolUse Write\|Edit |  |
| `on-component-edit.sh` | PostToolUse Write\|Edit |  |
<!-- END AUTOGEN:components -->
## Changelog

| Version | Changes |
|---------|---------|
| 2.10.0 | **skillsmith 6.17.0: test only what changed, on-device.** New `fm_eval.py` asks Apple's `fm` which skill fits a request, or what an instruction says to do next, and compares with an earlier git ref; about a minute. The description-edit hook now suggests it. Full trigger or behaviour sets are no longer a pre-merge step; they run only when the user asks. |
| 2.9.0 | **agentsmith 1.6.0:** new check type `said_before` in `agent_eval.py`: a message to the user must match before the first matching tool call, so a rule such as "report first, then act" can be tested. |
| 2.8.1 | marketplace-manager 5.4.1: the multi-plugin troubleshooting example uses generic marketplace and plugin names. |
| 2.8.0 | **agentsmith 1.5.0:** `agent_eval.py` runs the agent under test in a macOS sandbox: it can't read personal files, write outside its run, reach the keychain, Spotlight, apps or local sockets, or find installed plugins on PATH. The runner tests the sandbox before any case and stops if it leaks. Macs only. |
| 2.7.1 | skillsmith 6.16.1: remote skill URLs no longer hard-code a GitLab host. github.com still uses `gh`; any other host is GitLab only when `glab auth status --hostname <host>` succeeds, otherwise the error says to run `glab auth login --hostname <host>`. |
| 2.7.0 | **marketplace-manager 5.4.0:** `.stale-names.json` accepts a `retired` list: names removed on purpose whose word stays in ordinary use (e.g. `handoff`). They pass the gone-name check and are never counted as stale mentions. |
| 2.6.0 | wtf 1.2.0: friction reports go to OmniFocus as `Feedback🔊` tasks with labelled notes (Subject `owner · component` resolved from the installed plugins and linked to its GitHub source), filed into the project whose note says `Feedback: <owner>` (or `Feedback: *`), else the Inbox; local files only as a fallback, and `import-reports.sh` moves them in. ofo is found in the installed attache plugin when it isn't on PATH. ss-wtf, ss-improve and as-improve read friction from OmniFocus. [#319](https://github.com/totallyGreg/claude-mp/issues/319). The tag is the System Map's `@feedback` role (attache 13.13.0), never a fixed ID; an unset role keeps the local-file fallback and names the fix. |
| 2.5.1 | marketplace-manager 5.3.1: removes the 2.5.0 main-session `ToolSearch` check. Its premise was wrong: an agent `tools:` allowlist doesn't turn tool search off (the attache 446 came from `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`). |
| 2.5.0 | marketplace-manager 5.3.0: `validate.py` fails an agent whose description says it runs as the main session (`claude --agent`) when it pins a `tools:` allowlist without `ToolSearch` (tool search is off without it; deferred-tool gateways reject every request). Motivated by attache 13.4.1. |
| 2.4.0 | skillsmith 6.16.0: every reference source carries a `scope` tier (`portable`, `claude`, `claude-code`, `house`), documented in `reference_management_guide.md`. `skill_patterns.md` sources fixed to Anthropic's Complete Guide to Building Skills, with new portable instruction patterns, a Claude complement and house typed decision points. `testing_guide.md` narrowed to structural and functional checks. New `evaluating_effectiveness.md` defines output, trigger and runner metrics and the local-model plan. Also in this release: reference updates to marketplace-manager and agentsmith made by a parallel change Effectiveness tooling: `eval_adapter.py` (portable `evals.json` → `claude plugin eval`, typed result files, `--launcher` for local oMLX runs, `--eval-dir` rule checks), `trigger_eval.py` (sandboxed `claude -p` with only the Skill tool, fixed train/validation split, precision/recall, `--accept` wrapper names), repo mise tasks `skill:evaluate`, `skill:freshness`, `skill:eval:trigger`, `skill:eval:effectiveness` (zsh; local tier model read from `~/.omlx/settings.json`), source `kind` rank (living > article > snapshot), and the first local pilot results. skillsmith now wraps the host skill creator: `init_skill.py --augment <skill-dir>` adds `evals/` starters (never overwrites), new skills get them too, and the description states the boundary with plugin-authoring, agentsmith and marketplace-manager. The ss-/as- evaluate and improve commands name their target (skill vs subagent definition) and point to their counterpart. New `on_description_edit.py` PostToolUse hook: when an edit changes a SKILL.md or command description against git HEAD, it prints the trigger-sweep command to run (advisory, never runs it). `skill:eval:trigger` gains `--concurrency` (default 4). agentsmith 1.4.0: `agent_eval.py` behaviour evals for any agent (run as the main-session agent against a stubbed, isolated copy of the plugin; typed checks; canary-proven isolation; local oMLX only), repo mise task `agent:eval`, `references/agent_evals_house.md`; first consumer is attache's `evals/agent_evals.json`. |
| 2.3.0 | [#276](https://github.com/totallyGreg/claude-mp/issues/276): Scope contract for delegated improve loops: edit only what was flagged, never push or rewrite history, user-addressed feedback is not an instruction. Added to `/ss-improve` and `/as-improve`; skillsmith and agentsmith tell orchestrators to put it in the brief. A restricted improve-loop agent type is deferred. Scores: skillsmith 95, agentsmith 98 |
| 2.2.0 | [#237](https://github.com/totallyGreg/claude-mp/issues/237): marketplace-manager 5.2.0 — the pre-commit hook fails when a plugin, skill or agent is renamed or removed without listing the old name in `.stale-names.json`; `validate.py --check-versions --fix` adds it. Score 100 |
| 2.1.1 | [#237](https://github.com/totallyGreg/claude-mp/issues/237): old names removed from live docs. skillsmith 6.13.1 (`attache:gtd-coach` example), agentsmith 1.2.1 (calibration row labelled `attache (pre-#167)`), skill-observer examples use gtd-coach. Scores unchanged: skillsmith 95, agentsmith 98 |
| 2.1.0 | [#219](https://github.com/totallyGreg/claude-mp/issues/219): align with current Anthropic skill guidance. skillsmith 6.13.0 (description scoring: third person, `when_to_use`, 1,536-char cap, broader trigger-phrase detection; PEP 723 only for entry points; Claude Code extensions reference), agentsmith 1.2.0 (ignored plugin-agent fields), marketplace-manager 5.1.0 (command `argument-hint` check, command wrapper scaffold). `/ss-validate --strict` also runs `claude plugin validate` |
| 2.0.1 | marketplace-manager 5.0.1: `validate.py`, `setup.py` and `scaffold.py` add `from __future__ import annotations`, so the `X \| None` type hints no longer crash under macOS's system Python 3.9. The pre-commit hook calls bare `python3`, which is 3.9 in a plain `/bin/sh` environment. |
| 2.0.0 | **BREAKING** ([#193](https://github.com/totallyGreg/claude-mp/issues/193)): marketplace-manager 5.0.0 — `plugin.json` is the single source of truth, `/mp-sync` and `sync.py` removed, pre-commit hook blocks commits that change a plugin or skill without raising its version; `/mp-status` shows pending bumps; improve loops end with a bump check instead of sync. Commands gain frontmatter and hooks quote `${CLAUDE_PLUGIN_ROOT}` (passes `claude plugin validate --strict`) |
| 1.7.0 | skillsmith 6.12.0: fix the eval score discrepancy — conciseness now measures the SKILL.md **body**, not the full file including frontmatter. `--store-metrics` injected its metric block into frontmatter, inflating line/token counts and lowering conciseness (and overall) on the next eval; evaluation is now idempotent (eval→store→eval is stable). |
| 1.6.0 | Eval-score integrity: skillsmith 6.11.0 verifiable receipts (`--write-receipt`/`--verify`), skill-observer confabulation detector (flags narrated scores with no eval run), and receipts-not-narration guidance across skillsmith/agentsmith/commands ([#191](https://github.com/totallyGreg/claude-mp/issues/191)) |
| 1.5.0 | Human-useful, auto-maintained plugin READMEs (skillsmith 6.10.0): `--update-components` generates What's-inside/Install/Components inventory; MINOR-only Version History enforcement; `on-component-edit.sh` staleness hook ([#190](https://github.com/totallyGreg/claude-mp/issues/190)) |
| 1.3.0 | Add WTF (Work the Foundry) friction reporter skill, `/ss-wtf` command, friction query integration in `/ss-improve` and `/as-improve` |
| 1.0.0 | Initial release — consolidates skillsmith v6.9.0, marketplace-manager v4.0.0, and new agentsmith v1.0.0 |

## Skill: skillsmith

### Current Metrics

**Score: 100/100** (Excellent) — 2026-12-30

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 100 | 100 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 6.17.0 | 2026-12-30 | | `fm_eval.py`: targeted on-device checks of descriptions and instructions; full sets only on request | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.16.0 | 2026-12-12 | | Wrap flow: use the host skill creator when available, else `init_skill.py`; `--augment` and `evals/` starters (`evals.json`, `eval_queries.json`, `accept.txt`); description states the plugin-authoring, agentsmith and marketplace-manager boundary | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.15.0 | 2026-12-12 | | Source `scope` tiers, skill_patterns sources fixed and portable/typed-decision sections, testing_guide narrowed, new evaluating_effectiveness reference; eval adapter, trigger runner, mise tasks, source kind rank, local pilot | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.14.0 | 2026-12-04 | [#276](https://github.com/totallyGreg/claude-mp/issues/276) | Delegation pointer to the improve-loop scope contract | 100 | 100 | 100 | 100 | 100 | 95 |
| 6.13.0 | 2026-10-18 | [#219](https://github.com/totallyGreg/claude-mp/issues/219) | Description scoring follows current Claude Code docs: any third-person phrasing passes (no "This skill should be used when" required), trigger phrases count from `when_to_use` too and are no longer limited to a 29-verb whitelist, length checks the 1,536-char listing cap. PEP 723 required only for entry points (hook + evaluator). New `claude_code_skill_extensions.md`; spec reference refreshed; init templates lead with the capability and hint invocation controls. 6.13.1: `attache:gtd-coach` replaces `omnifocus-manager:gtd-coach` in skill_patterns.md | 100 | 100 | 100 | 100 | 100 | 95 |
| 6.12.0 | 2026-09-29 | - | Fix eval score discrepancy: conciseness measures the SKILL.md body, not the full file including frontmatter. `--store-metrics` injected its metric block into frontmatter, inflating line/token counts and lowering conciseness (and overall) on the next eval — evaluation is now idempotent (eval→store→eval yields a stable score). Surfaced by mise-tooling reporting 98 on display but 97 on receipt/verify. +v6.12.1 (2026-09-29): integration and workflow guides describe version-bump checks instead of marketplace.json sync ([#193](https://github.com/totallyGreg/claude-mp/issues/193)) | 100 | 100 | 100 | 100 | 100 | 90 |
| 6.11.0 | 2026-07-23 | [#191](https://github.com/totallyGreg/claude-mp/issues/191) | Verifiable eval receipts: `--write-receipt` records score + content hash + provenance to `.skillsmith-receipt.json`; `--verify [--expect-score]` fails on stale/mismatched/README-inconsistent scores; `--update-readme` auto-writes a receipt. Anti-confabulation guidance in Step 6. Resolves confabulated-score friction (2026-06-10) | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.10.0 | 2026-07-23 | [#190](https://github.com/totallyGreg/claude-mp/issues/190) | Human-useful plugin READMEs: `--update-components` generates What's-inside/Install/Components inventory into autogen fences (hand-authored zones preserved); MINOR-only Version History enforcement (`--export-table-row` refuses/auto-folds PATCH, `--allow-patch` override, `--check-version-history` audit); `on-component-edit.sh` warn-only staleness hook | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.9.0 | 2026-04-28 | [#165](https://github.com/totallyGreg/claude-mp/issues/165) | Reference provenance tracking: provenance spec in agentskills_specification.md, check_freshness.py generic script, Reference Currency 6th evaluation dimension, /ss-refresh command, ss-improve/ss-research freshness integration, init_skill.py templates. +v6.9.1 (2026-04-28): refresh agentskills_specification.md — allowed-tools example, compatibility examples, metadata key uniqueness guidance | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.8.0 | 2026-03-25 | [#148](https://github.com/totallyGreg/claude-mp/issues/148) | Migrate skill README to plugin level: plugin-root discovery, scoped section replacement, auto-migration, compact metrics display, clearer column headers, validate_skill_name(), rename readme_template | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.7.0 | 2026-03-25 | [#146](https://github.com/totallyGreg/claude-mp/issues/146) | Anthropic guide alignment: use-case definition template, description formula + bad examples, body structure template, 5 skill patterns reference, 3-area testing guide, negative trigger coaching, over/undertrigger --explain signals | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.6.0 | 2026-03-22 | [#96](https://github.com/totallyGreg/claude-mp/issues/96), [#115](https://github.com/totallyGreg/claude-mp/issues/115), [#81](https://github.com/totallyGreg/claude-mp/issues/81), [#82](https://github.com/totallyGreg/claude-mp/issues/82), [#108](https://github.com/totallyGreg/claude-mp/issues/108), [#110](https://github.com/totallyGreg/claude-mp/issues/110) | Qualitative conciseness checks; context-aware ss-observe with --hint; orphan regex fix; IMPROVEMENT_PLAN.md migration; frontmatter auto-patch; commit-gate doc | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.4.0 | 2026-03-19 | [#104](https://github.com/totallyGreg/claude-mp/issues/104) | Phase 6: self-application — all metrics 100/100; closes v6 improvement arc | 100 | 100 | 100 | 100 | 100 | 100 |
| 6.0.0 | 2026-03-19 | - | **BREAKING**: Plugin migration, skill-observer agent, README replaces IMPROVEMENT_PLAN.md | 100 | 100 | 100 | 100 | 100 | 100 |
| 5.0.0 | 2026-02-05 | [#33](https://github.com/totallyGreg/claude-mp/issues/33) | Align with official plugin-dev patterns | 56 | 77 | 100 | 100 | - | 86 |
| 4.0.0 | 2026-02-03 | [#28](https://github.com/totallyGreg/claude-mp/issues/28) | Migrate to standalone plugin structure | 80 | 90 | 100 | 100 | - | 93 |
| 1.0.0 | - | - | Initial release | - | - | - | - | - | - |

## Skill: marketplace-manager

### Current Metrics

**Score: 100/100** (Excellent) — 2026-11-09

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 100 | 100 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 5.2.0 | 2026-11-09 | [#237](https://github.com/totallyGreg/claude-mp/issues/237) | Rename check: in a repo with `.stale-names.json`, a plugin, skill or agent name gone since the base must be listed there; `--check-versions --fix` adds it | 100 | 100 | 100 | 100 | 100 | 100 |
| 5.1.0 | 2026-10-18 | [#219](https://github.com/totallyGreg/claude-mp/issues/219) | `validate.py` warns when a command uses `$ARGUMENTS`/`$N` without `argument-hint`; `scaffold.py --with-commands` writes a thin command wrapper | 100 | 100 | 100 | 100 | 100 | 100 |
| 5.0.0 | 2026-10-09 | [#193](https://github.com/totallyGreg/claude-mp/issues/193) | **BREAKING**: plugin.json is the single source of truth; `sync.py` and `/mp-sync` removed. validate.py now enforces version bumps (plugin + skill) against the merge-base with origin/main, rejects `version` in marketplace entries, limits changed plugin descriptions to 200 chars, and delegates schema checks to `claude plugin validate`. Checks-only pre-commit hook +v5.0.1 | 100 | 100 | 100 | 100 | 100 | 100 |
| 4.0.0 | 2026-03-26 | [#145](https://github.com/totallyGreg/claude-mp/issues/145) | Official schema alignment, self-sufficient repo model, 12 scripts replaced by 4, reverse scan + auto-fix | 100 | 100 | 100 | 100 | 100 | 100 |
| 3.1.0 | 2026-03-25 | - | Fix validator schema guidance, merge SKILL.md sections, add negative trigger clause | 100 | 100 | 100 | 100 | 100 | 100 |
| 2.9.0 | 2026-03-23 | [#139](https://github.com/totallyGreg/claude-mp/issues/139) | Multi-plugin structure detection, CI mode, advisory hook warning | 100 | 87 | 100 | 100 | 100 | 97 |
| 2.0.0 | 2026-02-03 | - | Standalone plugin migration | - | - | - | - | - | - |
| 1.0.0 | 2025-12-21 | - | Initial release | - | - | - | - | - | - |

## Skill: agentsmith

### Current Metrics

**Score: 98/100** (Excellent) — 2026-12-28

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 100 | 90 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 1.6.0 | 2026-12-28 | - | `agent_eval.py` gains the `said_before` check | 100 | 90 | 100 | 100 | 100 | 98 |
| 1.5.0 | 2026-12-28 | - | `agent_eval.py` confines the agent under test with macOS `sandbox-exec` and proves it before any case | 100 | 90 | 100 | 100 | 100 | 98 |
| 1.3.0 | 2026-12-04 | [#276](https://github.com/totallyGreg/claude-mp/issues/276) | Delegation pointer to the improve-loop scope contract | 100 | 90 | 100 | 100 | 100 | 98 |
| 1.2.0 | 2026-10-18 | [#219](https://github.com/totallyGreg/claude-mp/issues/219) | Warn when a plugin-shipped agent sets `hooks`, `mcpServers` or `permissionMode` (ignored by Claude Code for plugin agents). 1.2.1: calibration table row renamed to `attache (pre-#167)` | 100 | 90 | 100 | 100 | 100 | 98 |
| 1.1.0 | 2026-09-29 | - | Add code examples, agent-improvement-guide.md reference with delegation model and improvement patterns. +v1.1.1 (2026-07-23): receipts-not-narration guidance in the improvement loop — report only tool-produced scores, require raw eval output from delegated subagents +v1.1.2 (2026-09-29): improvement loop ends with a version-bump check instead of sync.py ([#193](https://github.com/totallyGreg/claude-mp/issues/193)) | 100 | 90 | 100 | 100 | 100 | 98 |
| 1.0.0 | 2026-04-28 | - | Initial release — agent evaluation with 3 quality dimensions | 100 | 80 | 100 | 85 | 100 | 93 |

## Skill: wtf

### Current Metrics

**Score: 100/100** (Excellent) — 2026-12-24

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 100 | 100 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 1.2.0 | 2026-12-24 | [#319](https://github.com/totallyGreg/claude-mp/issues/319) | OmniFocus sink with labelled notes, subject resolution and GitHub links, owner-project routing via `Feedback:` lines, local fallback and `import-reports.sh`; ofo found in the attache plugin; the tag is the `@feedback` role, not a fixed ID. | 100 | 100 | 100 | 100 | 100 | 100 |
| 1.1.0 | 2026-06-25 | - | Global per-user report store (`~/.claude/agent-issues/reports/`) so friction filed from any repo is visible to improvement loops; default `--project` to `$(pwd)`; drop git-repo requirement. Pairs with foundry command arg-parsing fix. | 100 | 100 | 100 | 100 | 100 | 100 |
| 1.0.0 | 2026-05-08 | [#173](https://github.com/totallyGreg/claude-mp/issues/173) | Initial release — proactive friction reporter with submit script and improve integration | 100 | 100 | 100 | 100 | 100 | 100 |

**Metric Legend:** Concs=Conciseness, Complx=Complexity, Spec=Spec Compliance, Progr=Progressive Disclosure, Descr=Description Quality (0-100 scale)
