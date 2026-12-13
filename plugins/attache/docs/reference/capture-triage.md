---
last_verified: 2026-12-12
sources:
  - type: plugin
    name: scripts/triage-clips and its tests (tests/test_triage_clips.py)
    scope: house
  - type: plugin
    name: local-inference decide.py and references/tiers.md
    scope: house
---

# Clip triage proposer (`triage-clips`)

Proposes a typed decision for each clipping in the vault's `Inbox 📥`. The user confirms one table;
Attache routes afterwards (the workflow is the vault note "Capture Triage"). The script only
proposes: it never writes to the vault and never calls OmniFocus. The vault is read through the
`obsidian` CLI only.

## Command

```
${CLAUDE_PLUGIN_ROOT}/scripts/triage-clips [PATH ...] [--limit N] [--format json|md]
```

With no PATHs it reads the `To Review` view of `Clippings.base`. Progress goes to stderr. JSON is
`{"success": true, "proposals": [...], "errors": [...]}`; a clip that fails lands in `errors` and
the rest continue. `--format md` prints a table (#, clip, verdict, target, change, confidence) with
each summary and its claims below.

## Fields

| Field | Values |
|---|---|
| `verdict` | `incorporate` (changes something the user has), `reference` (keep as knowledge, linked from the target), `remove` (no lasting value) |
| `target_type` | `note`, `skill`, `agent`, `workflow`, `plugin`, `tool`, `none` |
| `target` | an existing name from the candidate list, or `none` |
| `change` | one sentence: what the clip would change in the target; empty for `remove` or no target |
| `confidence` | `High`, `Medium`, `Low` (`Low` when there is no target) |

Candidates: workflow and tool notes from `Workflows.base` and `Tools.base`; skills, agents and
plugins from the highest installed version of each totally-tools plugin. `note` is not enumerated.
Lists over 200 names are cut to the 40 with the most word overlap with the summary.

## Models

| Step | Model | Why |
|---|---|---|
| summary and claims | `fast` tier (the served id ending `:fast`, read from `/v1/models`) | cheap, 12k characters of clip in |
| verdict, target type | local-inference `decide.py --choices` (d3-flash) | the accurate classifier; needs a criterion and at most 20 choices |
| target, change, confidence | `decide.py --schema` (target is an enum of the candidates) | the answer can only name an existing target |

`decide.py` is found through `TRIAGE_DECIDE`, else the highest version under
`~/.claude/plugins/cache/*/local-inference/`. The `remove` verdict skips the last two steps.
`--schema` needs oMLX's grammar support; when it fails, the script asks the fast tier for JSON
instead and replaces any target outside the candidate list with `none`. Local models are wrong
more often: the user confirms every row.

### Known issue: oMLX without xgrammar

When oMLX lacks xgrammar, `decide.py --schema` returns HTTP 400. The script notes this once on
stderr, skips `--schema` for the rest of the run, and takes targets from chat JSON at temperature 0,
validated against the candidate list (an invalid target becomes `none`, confidence Low). Verdict and
target type use `/v1/decisions` and are unaffected.
