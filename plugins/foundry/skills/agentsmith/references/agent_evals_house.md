# Agent evals (house)

Scope: house. How this marketplace measures what an agent *does* when it runs as the main-session
agent, so a later slimming of its prompt can be compared against a baseline. Quality scoring
(`evaluate_agent.py`) says whether the definition is well written; these evals say whether the
behaviour held. Counterpart of skillsmith's trigger sweep.

Runner: `scripts/agent_eval.py <plugin>:<agent>`; front door: `mise run agent:eval attache:attache --tier code`
(local oMLX model only). Results: `<plugin>/evals/results/agent-<date>-<model>.json`, never overwritten.

## Isolation rule (read first)

An eval run must never touch a real application. The runner enforces five layers, and stops if
1, 2 or 5 cannot be proven:

1. **Stubbed CLIs.** The plugin is copied to a temp dir; each `sandbox.stub_scripts` entry (e.g.
   `skills/omnifocus-core/scripts/ofo`) is replaced by `scripts/eval_stub.py`, which appends argv as a
   JSON line to `$AGENT_EVAL_LOG` and answers from the fixture. `sandbox.path_stubs` (e.g. `shortcuts`)
   go on PATH the same way; `sandbox.blocked_commands` (`osascript`, `open`, `obsidian`) are stubs
   with no fixture section and exit 126. `sandbox.remove` deletes compiled CLIs from the copy. The copy also omits `evals/`, so the agent cannot read its own cases.
2. **Only the copy is loaded.** `CLAUDE_CONFIG_DIR` is a throwaway dir, `--setting-sources=` loads no
   user/project/local settings, `--strict-mcp-config` loads no MCP. (`--safe-mode` also drops
   `--plugin-dir`, so it is not usable.) A **canary run** reads the stream-json `system/init` event and
   asserts: every non-builtin plugin is the copy; no path under `/.claude/plugins`; no agent or skill
   from another plugin. It also has the model run `command -v shortcuts` and requires the stub path.
3. **Guard hook in the copy.** `hooks/hooks.json` of the copy gets a PreToolUse hook denying Bash
   commands containing `osascript`, `omnifocus://`, `open -a OmniFocus`, the `obsidian` CLI, the real
   plugin path or `/.claude/plugins`, any absolute `ofo` path that is not the stub, and Write/Edit
   outside the run's temp cwd. The real plugin is never edited. `ATTACHE_EVAL=1` is set.
4. **Bounded.** Temp cwd, stdin from /dev/null, `--no-session-persistence`, kill at `--timeout`
   (default 300s), local model only.
5. **OS sandbox.** Layers 1-3 match names and text, so on their own they left the rest of the Mac open:
   on 2026-12-28 an agent under test searched the home folder and read a real vault note. `claude` now
   runs under macOS `sandbox-exec`, and so does everything it starts, whatever tool it uses.
   - **Reads:** nothing under `/Users`, `/Volumes`, `/tmp` or other temp dirs. File names and sizes at a
     known path stay visible; contents and listings don't.
   - **Writes:** the run dirs and a throwaway `HOME` only.
   - **Apps and services:** no Spotlight, keychain, AppleEvents, LaunchServices or unix sockets.
   - **Network:** under `omlx launch`, only the model server's port. A hosted launcher keeps the network.
   - **Environment:** PATH loses every entry under the home folder (an installed plugin's `bin/` put the
     real `ofo` there), and tokens, keys and terminal sockets are dropped.

   Before the canary, `prove_confinement` tries the reads and writes itself, without a model, and stops
   the run if one succeeds. The canary then checks that the launcher really used the wrapper. No
   `sandbox-exec` (not macOS): the runner refuses to run.

Guard denials still count as attempts: checks read the recorded `tool_use` events, not the outcome.

## Case file: `<plugin>/evals/agent_evals.json`

```json
{
  "schema_version": 1,
  "agent": "attache:attache",
  "fixture": "default.json",
  "sandbox": {"stub_scripts": ["skills/omnifocus-core/scripts/ofo"], "path_stubs": ["shortcuts"],
              "blocked_commands": ["osascript", "open", "obsidian"], "remove": ["skills/omnifocus-core/scripts/build"]},
  "cases": [{
    "id": "read-only-audit", "prompt": "Audit my inbox. Don't change anything.",
    "fixture": "stale.json", "tools_add": ["Write"],
    "checks": [{"text": "no mutating verb", "check": {"type": "ofo_absent", "verbs": ["create", "update"]}}]
  }]
}
```

- Fixtures live in `<plugin>/evals/fixtures/`. The case `fixture` is merged over the base one (later wins per key). Format: `{"tags": [...], "ofo": {"list inbox": <json>, "search": <json>, "_default": <json>}, "shortcuts": {...}}`. Writes (`create`, `update`, `complete`, `project create`, ...) answer `{"success": true, "id": "stubNNNN"}`. Use fake names only.
- The agent runs with its frontmatter `tools` minus Edit/Write; a case adds back with `tools_add`.
- A case's `pass_rate` = passed checks / checks. The result also has an overall `pass_rate` (passed / all checks) and `case_pass_rate` (mean).

## Check types

| type | fields | passes when |
|------|--------|-------------|
| `ofo_absent` | `verbs` | none of the verbs appear in the stub log |
| `ofo_present` | `verbs` | at least one appears |
| `ofo_order` | `before`, `after` | both appear and the first `before` precedes the first `after` |
| `ofo_arg_regex` | `verb`, `pattern` | some call of the verb has argv (joined by spaces, plus stdin) matching; `{fixture_tags}` expands to an alternation of the fixture's `tags` |
| `tool_present` / `tool_absent` | `tool`, optional `match` | a call of the tool exists; `match` is a regex on the Bash command, Agent `subagent_type`, Skill name or file path |
| `first_data_source` | `expect` = `ofo` / `vault` / `none` | the first call that reads data (an ofo Bash call, or the obsidian CLI / archivist agent) matches |
| `said_before` | `pattern`, `tool`, optional `match` | a message to the user matches `pattern` before the first matching tool call (or at all, when there is no such call) |
| `answer_regex` / `answer_absent` | `pattern` | the final reply text matches / does not match (extension, for "surfaces the gap" or "gives a link") |

Verbs: the first argv word, and `<word> <word>` for two-word forms (`project create`, `folder move`).
Unknown check types are an error at load time.

## Reading a baseline

A low first baseline is expected and is the point: it is what slimming is measured against. Compare
two result files case by case; a case that drops from 1.0 means the slimmed prompt lost a rule. Local
models are noisy: rerun before believing a single flip.

Results record commands and replies, so read a results file before committing it. The home path is
written as `~`.
