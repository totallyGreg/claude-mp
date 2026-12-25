---
last_verified: 2026-12-24
sources:
  - type: web
    url: "https://mise.jdx.dev/tasks/"
    description: "Official mise task documentation"
  - type: github
    repo: "jdx/mise"
    paths: ["docs/tasks/"]
    description: "mise documentation source for tasks"
---

# Mise Task Patterns

## Choosing the Form: inline, mise task, Python, plugin script

Canonical decision table for which form a piece of automation takes. Closed choices; **when unsure, write a mise file task.**

| Situation | Form | Why |
|-----------|------|-----|
| One-off, read-only look (`ls`, `grep`, `git status`) | **inline shell** | Not worth wrapping; normal permissions cover it |
| Repeated, multi-step, or state-changing | **mise file task** (default) | Listed by `mise tasks`; one prefix rule allows a namespace |
| Real logic: parsing, JSON, needs tests | **Python script** (PEP 723 header, `uv run`), invoked *from* a mise task | Testable, typed, portable; the task is the front door, the script is the engine |
| Shipped inside a plugin, must work on any machine | **Python** (stdlib or PEP 723) or **POSIX `sh`**, via `${CLAUDE_PLUGIN_ROOT}` | Other users may lack zsh or mise |
| Glue inside a mise task | **zsh** (arrays, `${(f)...}` splitting, `${0:A:h}`) | The user's shell; arrays avoid word-splitting bugs |

**Boundary:** an interactive or shell-state need (cd, env in the current shell, completion, keybinding) stays a **zsh function**. See the Pattern Graduation Pipeline in `environment-composition/references/composition_philosophy.md`; this table extends that ladder, it does not replace it.

**mise file task shape**: `mise-tasks/<ns>/<name>`, `#!/usr/bin/env zsh`, `#MISE description=`, and typed `#USAGE` flags with `choices` and a `default` wherever the values are a closed set.

**zsh glue gotcha**: flags held in one scalar don't split into words; see the zsh-dev skill's `references/zsh_agent_pitfalls.md`.

**Permission surface**: state-changing work goes through named, listed entry points, so permission rules and hooks stay simple. A trailing `*` in a rule matches reliably (`Bash(mise run skill:*)` allows the whole `skill:` namespace); a mid-pattern `*` matches only one token. Propose allow rules per namespace, e.g. `Bash(mise run skill:*)`, and let the user apply them; do not edit settings.json unasked.

## Defining Tasks

### Inline (in mise.toml)

```toml
[tasks.test]
run = "pytest"

[tasks."test:unit"]
run = "pytest tests/unit"
depends = ["build"]
```

### Included files (task_config.includes)

```toml
# mise.toml
[task_config]
includes = [
  "tasks/scm.toml",
  "tasks/redteam.toml",
  "tasks/model.toml",
]
```

A directory entry loads every `.toml` task file and every executable file task inside it. Entries may be paths, globs, or `git::`, `oci::` and `zip::` sources (remote sources are experimental). Skip paths with `task_config.excludes`; `task_config.cascade = true` passes `[task_config]` down to child config roots.

**Ordering matters: last entry wins.** When more than one `includes` entry defines a task with the same name, the **last** entry in the list wins — uniformly across directory, `.toml`-file, and `git::` remote includes. To let a local task override one pulled from a shared remote, list the local directory *after* the remote entry:

```toml
[task_config]
includes = [
  "git::https://github.com/myorg/shared-tasks.git//tasks?ref=main", # shared tasks…
  ".mise/tasks",                                                    # …overridden here by same-named local tasks
]
```

**Remote git includes** (experimental): `includes` entries can point at a git repo with `git::<ssh|https>://<url>//<path>?ref=<ref>` — `path` can be a directory (loads both file tasks and `.toml` files inside it) or a single `.toml` file. The repo is cloned/cached under `MISE_CACHE_DIR/remote-git-tasks-cache`; disable caching with `MISE_TASK_REMOTE_NO_CACHE=true` or `--no-cache`.

Included files use **simplified schema** — no `[tasks]` prefix:

```toml
# tasks/redteam.toml
["redteam:targets"]
description = "List red team targets"
run = "curl -sf ..."

["redteam:scans"]
description = "List red team scans"
run = "curl -sf ..."
```

### File-based tasks

Place executable scripts in any of these auto-discovered directories:

- `mise-tasks/`
- `.mise-tasks/`
- `mise/tasks/`
- `.mise/tasks/`
- `.config/mise/tasks/`

Scripts in subdirectories get auto-prefixed: `mise-tasks/build/docker.sh` becomes task `build:docker`. The special filename `_default` strips the suffix.

**Critical: `task_config.includes` replaces these defaults, it doesn't add to them.** Once `includes` is set for a scope, mise searches *only* the listed paths — the five default directories above stop being auto-scanned at that scope. A file-based task already sitting in `mise-tasks/` silently vanishes from `mise tasks ls`: it stays executable, `mise tasks validate` won't flag it, there's no error anywhere. Two ways to keep it working:

```toml
# Option A: list the bare directory name alongside your other includes
[task_config]
includes = ["tasks.toml", "mise-tasks"]

# Option B: re-list all five defaults explicitly, then add yours
[task_config]
includes = [
  "mise-tasks", ".mise-tasks", ".mise/tasks", ".config/mise/tasks", "mise/tasks",
  "mytasks", "tasks.toml",
]
```

**Project scope vs global scope:** the five defaults (and this override behavior) apply to a project's own config root. `~/.config/mise/tasks/` — the *global* user config directory, distinct from a project's own `.config/mise/tasks/` — is always scanned regardless of any project's `task_config.includes`, and its tasks show up in every mise project on the machine (`mise tasks --global` lists global-only tasks; `--local` excludes them). Use the global directory for tooling genuinely reusable across separate repos/projects — a task specific to one project's profiles belongs in that project's own file-task directory even when the project has multiple environments, since profiles within one repo already share it.

Add metadata via `#MISE` comment directives at the top of scripts:

```bash
#!/usr/bin/env bash
#MISE description="Discover Talos endpoints"
#MISE depends=["vm:start"]
#MISE env={CLUSTER="bee3"}
#MISE sources=["src/**"]
nmap -p 50000 10.0.0.0/24
```

Supports any shebang: bash, node, python, deno, powershell.

> **`#MISE`/`#USAGE` are KDL — escapes matter.** Values accept only KDL's built-in
> escapes (`\"`, `\n`, `\t`, `\r`, `\uXXXX`, backslash-backslash); a stray `\$` (or other)
> fails parsing and **silently breaks `mise tasks` + completion**. KDL doesn't interpolate
> — write `$VAR` plain. The error appears only when a task's usage spec is loaded
> (`mise tasks info <name>`, completion, `mise <task> --help`), not a plain `mise tasks`.

## Task Namespacing

Use colon-separated names for logical grouping by service area:

```
redteam:targets    redteam:scans
model:groups       model:rules       model:scan
scm:auth           scm:profiles      scm:profile-cleanup
hol:build          hol:dev           hol:restart
```

Convention: `<service>:<action>` — the service prefix groups related operations.

## Core Task Properties

| Property | Type | Purpose |
|----------|------|---------|
| `run` | string / array | Command(s). Array entries run in order; `{ task = "x" }`, `{ tasks = [...] }` and `{ parallel = ["cmd", "cmd"] }` are entries too. |
| `run_windows` | string | Windows-specific override. |
| `description` | string | Shown in `mise tasks` and completions. Lead with a ≤72-char summary that stands alone; push detail to `#USAGE help=`. |
| `alias` | string / array | Alternative invocation names. |
| `tags` | string / array | Select with `mise run --tag`, `mise tasks ls --tag`, or `depends = [{ tag = "lint" }]`. |
| `depends` | string / array | Prerequisites that must succeed first. Table entries take `args`, `env`, `optional = true`, `tag`. |
| `depends_post` | string / array | Runs after this task, pass or fail, if it started. Skipped when a `depends` failed. |
| `wait_for` | string / array | Ordering only: wait for those tasks if they are in the run. |
| `dir` | string | Working directory. `{{cwd}}` for the caller's. |
| `shell` | string | Interpreter for `run`, e.g. `"bash -c"`. |
| `tools` / `enable_tools` | object / array | Extra tools for this task / limit the task to these configured tools. |
| `env` / `vars` | object | Task-level values. `env` is not propagated to dependencies. |
| `usage` | string | Argument and flag spec (below). |
| `raw_args` | bool | Pass every argument, `--help` included, to the command. |
| `confirm` | string / table | Prompt before the command: `{ message, yes, no, default = "no" }`. Fails with no terminal unless `--yes`. |
| `skip_if` | string | Shell command; exit 0 skips the task and counts it as success. |
| `sources` / `outputs` | array | Freshness check. `!` excludes; `!@gitignore` drops git-ignored files; `{{usage.*}}` allowed. |
| `timeout` | string | e.g. `"10m"`. |
| `retry` | int | Rerun on failure and report flaky passes (experimental: needs `experimental = true`). |
| `lock` | bool / string / array | Serialise across runs: `true` = this task across all worktrees; a name = every task on the machine using it. |
| `output` / `quiet` / `silent` | | Output style and noise. |
| `raw` / `interactive` | bool | Give the task the terminal; `interactive` also blocks other tasks while it runs. |
| `hide` | bool | Hide from listings. |

Experimental and not covered here: `matrix`, `cache`, `shard`, `secrets`, `daemons`, and the sandbox `deny_*`/`allow_*` keys. See https://mise.jdx.dev/tasks/task-configuration.html.

```toml
[tasks.test]
run = "pytest"
tags = "ci"
lock = "test-db"                 # agents in other worktrees wait their turn
skip_if = "test -f .skip-tests"

[tasks.ci]
depends = [{ tag = "ci" }]
run = [{ parallel = ["echo lint", "echo types"] }, "echo done"]
```

## vars (Task-Scoped Variables)

Shared between tasks via templates but NOT exported as environment variables:

```toml
[vars]
default_group = "03140d51-de69-43a4-8aba-dc447b3cebf9"

[tasks.scan]
run = "model-security scan --security-group-uuid {{vars.default_group}}"
```

**Limitation:** `[vars]` cannot be top-level in included task files. Define `[vars]` in the root `mise.toml` — they are accessible in all included tasks via `{{vars.x}}`.

## depends (Task Dependencies)

```toml
[tasks."hol:up"]
depends = ["hol:build"]
run = "mise run hol:run"
```

**Limitation:** `depends` tasks run in separate processes. Environment variables and shell `export` statements do NOT leak between them. Each task's `env` is scoped to that task only.

## DAG Execution Model

mise builds a **Directed Acyclic Graph** from all task dependencies and runs independent tasks in parallel, up to the `jobs` setting (default 8).

Key behaviors:
- **Shared dependencies run once**: if `test:unit` and `test:integration` both depend on `build`, it runs once
- **`depends`**: must **succeed** before the dependent runs
- **`depends_post`**: cleanup after the task, pass or fail, provided it started
- **`wait_for`**: ordering only; it does not add the target to the run

```bash
mise run build ::: test ::: lint   # parallel execution
mise run --jobs 8 build test lint  # parallel with job limit
mise tasks deps <task>             # dependency tree (--dot for DOT)
mise run --dry-run <task>          # order of execution, nothing runs
```

## Task Templates & Inheritance

Reusable task definitions via `[task_templates.*]` and the `extends` property:

```toml
[task_templates.python:test]
run = "pytest"
tools = { python = "3.12" }

[tasks.api-test]
extends = "python:test"
env = { API_URL = "http://localhost:8080" }
```

File tasks extend a template too: `#MISE extends="python:test"`.

**Merge rules for `extends`:**

| Property | Strategy |
|----------|----------|
| `run` / `run_windows`, `file` | Task replaces template |
| `depends` / `depends_post` / `wait_for` | Task **replaces** (not accumulated) |
| `alias`, `sources`, `outputs` | Task replaces |
| `env`, `tools`, `vars` | Merged by key; task wins |
| `usage` | **Both** specs, template's first: declare each flag once |
| `tags` | Template's plus task's |
| `description`, `shell`, `dir`, `timeout`, `confirm`, `lock`, `skip_if` | Task's if set, else template's |
| `quiet`, `hide`, `raw`, `interactive`, `raw_args` | Not accepted in templates |

## Freshness and Incremental Runs

A task with `sources` is skipped while nothing changed since its last successful run.

```toml
[tasks.build]
sources = ["src/**/*.rs", "Cargo.toml"]
outputs = ["target/release/myapp"]
run = "cargo build --release"
```

- `sources`: input globs. The task's own definition file always counts.
- `outputs`: files produced. Omitted means `{ auto = true }` (mise tracks the run itself).
- A dependency that ran makes its dependents run too.
- `task.source_freshness_hash_contents = true` compares contents instead of timestamps.
- `mise run --force` ignores freshness. `--no-cache` only affects remote task files.

## DRY Pattern: Shared Shell Functions

For logic shared across tasks (e.g., OAuth token fetch), define helper functions in a script and source them per-task:

```bash
# scripts/sase-token.sh
sase_token() {
  local response
  response=$(curl -sf -X POST "$SASE_AUTH_ENDPOINT" \
    -H "Content-Type: application/x-www-form-urlencoded" \
    -u "$CLIENT_ID:$CLIENT_SECRET" \
    -d "grant_type=client_credentials&scope=tsg_id:$TSG_ID") || {
    echo "FAILED: Could not obtain access token" >&2
    return 1
  }
  echo "$response" | jq -r '.access_token'
}
```

Then in each task:

```toml
["redteam:targets"]
run = '''
source "{{config_root}}/scripts/sase-token.sh"
ACCESS_TOKEN=$(sase_token) || exit 1
curl -sf "$API_BASE/targets" -H "Authorization: Bearer $ACCESS_TOKEN" | jq '.'
'''
```

`{{config_root}}` resolves to the directory of the `mise.toml` that defined the task — critical for tasks inherited by child projects. This only works inside inline TOML `run` blocks; file-based task scripts aren't Tera-rendered at all (see `mise_config_guide.md`'s file-based task caveat).

## usage Field (CLI Arg Parsing)

Turns tasks into full CLIs with argument parsing and shell autocomplete. Variables are exposed as `$usage_<name>` environment variables (dashes become underscores).

### Argument types

```toml
[tasks.profile]
usage = '''
arg "[lookup]" help="Name or UUID (omit to list all)"
flag "-r --revisions" help="Show all revisions"
flag "-d --delete <ids>" help="Delete specific IDs"
flag "--delete-all" help="Delete all (with confirmation)"
'''
```

| Syntax | Type | Variable | Example |
|--------|------|----------|---------|
| `arg "<name>"` | Required positional | `$usage_name` | `mise run task myarg` |
| `arg "[name]"` | Optional positional | `${usage_name:-}` | `mise run task` or `mise run task myarg` |
| `flag "-v --verbose"` | Boolean flag | `$usage_verbose` (true/false) | `mise run task -v` |
| `flag "--port <port>"` | Value flag | `$usage_port` | `mise run task --port 8080` |
| `flag "-f --format <fmt>" default="text"` | Value flag with default | `$usage_format` | `mise run task -f json` |

**No `--` separator needed** when using `usage` — positional args work directly: `mise run task myarg` not `mise run task -- myarg`.

### Multi-mode task pattern

Use an optional positional arg + boolean/value flags to build a single task that handles list, show, and action modes:

```bash
LOOKUP="${usage_lookup:-}"

if [ "${usage_delete_all:-false}" = "true" ]; then
  # action mode: requires lookup
  : "${LOOKUP:?'profile name required with --delete-all'}"
  # ... delete logic
elif [ -z "$LOOKUP" ]; then
  # list mode: no args
  # ... list all
elif [ "${usage_revisions:-false}" = "true" ]; then
  # detail mode: lookup + flag
  # ... show revisions
else
  # show mode: lookup only
  # ... show single item
fi
```

### File-based task arguments

For file-based tasks in `.mise/tasks/`, use `#USAGE` comment directives instead of the `usage` TOML field:

```bash
#!/usr/bin/env bash
#MISE description="Manage security profiles"
#USAGE arg "[lookup]" help="Profile name or UUID"
#USAGE flag "-r --revisions" help="Show all revisions"
#USAGE flag "--delete-all" help="Delete all revisions"
```

### Deprecated

Template functions (`{{arg(name='x')}}`, `{{option(name='x')}}`, `{{flag(name='x')}}`) still run on 2026.12.16 but warn, and are removed in 2027.5.0. Declare a `usage` spec and read `$usage_<name>` or `{{usage.<name>}}`.

Forward an argument to a dependency with `depends = [{ task = "build", args = ["{{ usage.app }}"] }]`.

## Running Tasks

```bash
mise run build              # also: mise r build, or just: mise build
mise run test -- --verbose  # pass extra args after --
mise run build ::: test     # parallel execution
mise run --jobs 8 build     # parallel with job limit
mise run --skip-deps deploy # skip dependency tasks
mise run --timeout 10m test # stop the whole run after this long
mise run --tag ci           # every task with the tag
mise run --multi            # pick several tasks from a checklist
mise run --affected         # only tasks touched by git changes
mise run --force build      # ignore freshness and skip_if
mise run --yes deploy       # auto-confirm prompts
mise tasks                  # list all available tasks
mise tasks info <task>      # show task metadata
mise tasks history          # recent runs: time, duration, result
```

Put mise flags **before** the task name; everything after it goes to the task (`mise run --force build`, not `mise run build --force`).

`mise run --report-file run.json <task>` writes a JSON result for every task in the run. `mise tasks log <task>` replays the last output once the `task.logs` setting is on.

## TOML String Gotcha

Always use TOML literal multiline strings (`'''`) for `run` blocks. Basic multiline strings (`"""`) process backslash escapes, breaking jq (`\(.field)`), heredocs, and other shell constructs:

```toml
# WRONG — breaks jq
run = """
  jq -r '"result: \(.id)"'
"""

# CORRECT — content reaches bash verbatim
run = '''
  jq -r '"result: \(.id)"'
'''
```

**When `'''` isn't enough:** Even literal strings can't help when the task grows complex enough that jq string interpolation, heredocs, and nested quoting collide. Signs you should move to a file-based task in `.mise/tasks/`:

- Multiple jq calls with `\(...)` interpolation
- TOML parse errors on backslash characters
- Script exceeds ~30 lines inline
- Need to share functions with other tasks via `source`

### Comment-Opener Collision (`${#arr[@]}`)

Tera's comment syntax is `{# ... #}`. Bash's array-length expansion `${#arr[@]}` contains that exact `{#` sequence — Tera reads it as an unterminated comment opener and swallows everything after it, usually surfacing as a misleading EOF-style parse error nowhere near the real cause. `bash -n` on the extracted script won't catch this: the file never reaches bash, Tera breaks it first while templating `mise.toml`. Fixes:

- Move the task to a file-based script — files aren't Tera-processed at all
- Or avoid the syntax: `wc -w <<< "${arr[*]}"` instead of `${#arr[@]}`

### Unquoted Heredocs for Shell-Side Interpolation

A heredoc with an unquoted delimiter (`<<PYEOF`) lets bash interpolate `$var` into the embedded script *before* the child interpreter (Python, etc.) ever sees it — this is often intentional, not an oversight. Quoting the delimiter (`<<'PYEOF'`) to dodge a Tera conflict silently kills that interpolation instead of fixing anything; it is not a one-line fix.

**Correct fix:** `export` the values first, read them inside the heredoc via the target language's own env mechanism, then quote the delimiter:

```bash
export CLUSTER_NAME NODES_FILE
python3 <<'PYEOF'
import os
cluster = os.environ["CLUSTER_NAME"]
nodes_file = os.environ["NODES_FILE"]
PYEOF
```

This preserves the substitution, is immune to the Tera comment-opener collision above (quoted heredocs are inert to Tera the same way `'''` strings are), and reads cleaner than escaped `${...}` scattered through the embedded script.
