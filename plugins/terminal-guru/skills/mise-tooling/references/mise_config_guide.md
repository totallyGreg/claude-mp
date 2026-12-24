---
last_verified: 2026-12-24
sources:
  - type: web
    url: "https://mise.jdx.dev/configuration.html"
    description: "Official mise configuration documentation (was docs/configuration/, now a single top-level page docs/configuration.md — old URL 404s)"
  - type: github
    repo: "jdx/mise"
    paths: ["docs/configuration.md", "docs/configuration/environments.md"]
    description: "mise documentation source for configuration"
---

# Mise Configuration Guide

## Style & Layout

### Section Order

Top-to-bottom in `mise.toml`, omitting any empty section:

1. `[settings]` — mise behavior, visible immediately
2. `[env]` — environment variables
3. `[tools]` — tool versions
4. `[hooks]` / `[vars]` / `[task_config]` / `[task_templates]` — grouped by purpose, between tools and tasks
5. `[tasks.*]` — last, ordered by lifecycle (see below)

### Task Ordering

Order tasks by application lifecycle, not alphabetically. A reader should scan top-to-bottom and follow how the project is used over time:

1. **Setup / install** — `install`, `setup`, `bootstrap`, `deps`, migrations, code generation
2. **Run / operate** — `start`, `serve`, `dev`, `test`, `build`, the day-to-day loop
3. **Maintenance / occasional** — `backup`, `restore`, `clean`, `release`, `deploy`, one-off admin

Within each group, keep related tasks adjacent (`backup` next to `restore`, `build` next to `release`). When adding a new task to an existing file, slot it into its lifecycle group rather than appending to the end.

### Inline vs Extracted Script

Keep one-liners inline. Once a task has any of:

- Conditionals or loops
- More than roughly five lines of shell
- Multiple jq calls with `\(...)` interpolation (TOML escape collision — see `mise_task_patterns.md`)
- Shared functions that other tasks `source`

…extract it to a standalone script in `scripts/` and invoke from mise:

```toml
[tasks.deploy]
description = "Deploy the app"
run = "scripts/deploy.sh"
```

`scripts/` is the default extraction target — plain shell, easy to shellcheck and test, runs without mise, and any dev recognizes the convention at a glance.

### When to Upgrade to `.mise/tasks/`

Promote from `scripts/` to a file-based task under `.mise/tasks/` (or `mise-tasks/`, `.mise-tasks/`, `mise/tasks/`, `.config/mise/tasks/` — all auto-discovered) only when you want **mise-native features**:

| Feature | `scripts/` | `.mise/tasks/` |
|---|---|---|
| Discovery | Manual — declare `[tasks.X]` with `run = "scripts/X.sh"` | **Auto-discovered** — drop file in, it's a task |
| Namespacing | Whatever you put in `[tasks.X]` | **Auto-prefixed by subdirectory** (`build/docker.sh` → `build:docker`) |
| Metadata | All in `mise.toml` (`description`, `depends`, `env`, `sources`, `outputs`) | `#MISE description=...`, `#MISE depends=[...]`, `#MISE sources=[...]`, `#MISE env={...}` at top of file |
| CLI args | `usage = '''…'''` in `mise.toml` | `#USAGE arg "[lookup]"` directly in the script |
| Portability | Runs without mise; shellchecks as a plain script | mise-coupled — needs mise to discover and run |
| Best for | Shell extracted from a task for readability/reuse | First-class mise tasks that have outgrown inline TOML |

Heuristic: if the script would be useful when invoked directly (`./scripts/deploy.sh` from CI, a teammate's terminal, a Makefile), keep it in `scripts/`. If it's only meaningful as a mise task and benefits from mise's directives, put it in `.mise/tasks/`.

**Caveat — Tera stops at the file boundary.** Tera only renders inline TOML `run` strings; a file-based task script is executed directly with zero templating. Any script that relied on `{{config_root}}`, `{{env.X}}`, `{{vars.x}}`, or `exec()` to build a path needs that replaced before conversion, or the line silently resolves to a literal, nonexistent path:

```bash
#!/usr/bin/env bash
# was: source "{{config_root}}/scripts/lib.sh"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../scripts/lib.sh"
```

This is the most common silent break when promoting an inline task that sources a shared lib — the task still runs (no error), but the `source` target doesn't exist so functions it defines are simply missing.

**Caveat — `task_config.includes` disables the "auto-discovered" row above.** If the project already sets `[task_config] includes = [...]` to pull in TOML task files, mise stops auto-scanning `mise-tasks/` (and siblings) at that scope — a file-based task dropped in afterward won't appear in `mise tasks ls`, with no error. Add the bare directory name to the same `includes` list to get it back. See `mise_task_patterns.md`'s "Included files" section for the exact fix and the project-scope-vs-global-scope distinction (`~/.config/mise/tasks/` is unaffected by any project's `includes`).

See `mise_task_patterns.md` for the `#MISE` / `#USAGE` directive reference and the auto-discovered task directory list.

### Editing Discipline

- If a task could fit in more than one lifecycle group, ask the user where it belongs rather than guessing.
- Do not reorder unrelated existing tasks unless cleanup was explicitly requested.
- Preserve existing comments and grouping conventions in the file.

## Configuration Hierarchy

mise walks **up** the directory tree (child finds parent). Files are loaded with this precedence (top overrides bottom):

| File | Purpose |
|------|---------|
| `~/.config/mise/config.override.toml` | Global values that beat every project file |
| `mise.local.toml` | Git-ignored personal overrides |
| `mise.toml` / `.mise.toml` | Primary project config |
| `.config/mise/conf.d/*.toml` | Fragments loaded alphabetically |
| Parent directory configs | Inherited (walk up tree) |
| `~/.config/mise/config.toml` | Global user config |
| `/etc/mise/config.toml` | System-wide |

Run `mise cfg` to see which files are loaded, `mise status` for a summary of config, tools, tasks and env names (no secret values), and `mise config explain` to describe each key in a file.

### Includes

```toml
include = ["./config/tools.toml", "git::https://github.com/myorg/platform.git//mise.toml?ref=v1"]
```

`include` merges other config files (local `.toml`, `git::`, `oci::`, `zip::`). An included file may hold `min_version`, `tools`, `env`, `vars`, `hooks`, aliases, `plugins`, `wrappers` and `bootstrap`, **not tasks** (share those with `task_config.includes`). The including file's own entries win, a later entry beats an earlier one, and `{{config_root}}` in an included file resolves against that file.

A folder inside a `conf.d` directory also loads as one fragment. Rename dotted fragment names (`node.tools.toml`) to hyphens before 2027.8.10, when the suffix after the dot starts selecting an environment.

## Profiles and Environments

Profiles load additional config files without modifying the base config.

**Activation methods:**
- Environment variable: `MISE_ENV=development`
- CLI flag: `--env development`
- Config file: `.miserc.toml` (gitignored, contains `env = ["name"]`)
- Multiple envs: `MISE_ENV=ci,test` (last takes precedence)

**Named sets and machine defaults:** `[env_sets]` in a `miserc.toml` names a group (`work = ["workstation", "ssh"]`) usable in `env`, `MISE_ENV` or `-E`. `~/.config/mise/miserc.local.toml` holds machine-local choices. A project `.miserc.toml` adds to the global environments and cannot remove them.

**Platform environments (`auto_env` setting):** with `auto_env` enabled, mise automatically activates `{os_family}` (`unix`, not on Windows), `{os}` (`linux`/`macos`/`windows`), a Linux distro family (`debian`, `fedora`, `arch`, `alpine`, `suse`), `wsl`, and `{os}-{arch}` (e.g. `macos-arm64`, using mise's remapped arch names `x64`/`arm64`) as config environments based on the running platform — so `mise.macos-arm64.toml` or `mise.unix.toml` load automatically, no explicit `MISE_ENV` needed. Precedence (later overrides earlier): `unix` < `{os}` < `{os}-{arch}` < explicit `MISE_ENV` entries. Platform environments only affect config file/lockfile discovery — they do **not** populate `MISE_ENV` itself or the `{{ mise_env }}` template var passed to tasks. `auto_env` is **disabled by default** (opt in with `auto_env = true` in `.miserc.toml` or `MISE_AUTO_ENV=true`); it defaults to enabled from mise `2027.6.0` (mise warns meanwhile when a platform file would start loading). Like `MISE_ENV`, this is early-init — setting it in `mise.toml` has no effect, it must be in `.miserc.toml` or the environment.

**File loading order with env set:**
1. `mise.<env>.local.toml`
2. `mise.local.toml`
3. `mise.<env>.toml`
4. `mise.toml`

Environment-specific configs override base config values.

## Environment Variables

```toml
[env]
# Static value
DATABASE_URL = "postgres://localhost/mydb"

# Tera template
PROJECT_NAME = "{{config_root | basename}}"

# Dynamic via command execution
SECRET = "{{exec(command='vault read -field=value secret/myapp')}}"

# exec() with caching (avoids re-running on every shell prompt)
TOKEN = """{{exec(
  command='curl -sf ... | jq -r .access_token',
  cache_key='my_token',
  cache_duration='50m'
)}}"""

# Required: something else must set it (a string is shown as help)
DB_PASSWORD = { required = "Set in mise.local.toml or export" }

# Redact from output (mise env, mise set)
API_KEY = { value = "secret123", redact = true }

# Clear a variable
UNWANTED = false

# Load from dotenv file
_.file = ".env"

# Source a shell script (supports export KEY=value)
_.source = "{{config_root}}/.secrets"

# Add to PATH (ahead of tools; position = "append" goes behind them)
_.path = ["./bin", { path = "~/bin", position = "append" }]
```

### exec() details

- Runs at template rendering time (before task scripts execute)
- `cache_key` + `cache_duration` prevent re-execution on every prompt
- Shell environment variables from `[env]` are available inside `exec()` commands — entries are processed top-to-bottom
- `{{config_root}}` resolves to the directory containing the config file

### _.source vs _.file

- `_.file` loads a dotenv-format file (`KEY=value`, no `export` prefix needed)
- `_.source` sources a shell script (`export KEY=value`, supports command substitution)
- Both are processed at the position they appear in `[env]` — later entries override earlier ones
- `_.file` also reads `.json`, `.yaml` and `.toml`; `*` in a path stays in one directory, `**` descends
- `tools = true` on an entry resolves it after tools load, e.g. `{ value = "{{ tools.node.version }}", tools = true }`
- `[[env]]` (instead of `[env]`) splits env into ordered groups, so one key or directive can repeat
- Deprecated: top-level `env_file`/`dotenv`/`env_path` (removed 2027.4.0). Removed in 2026.12.0: `env.mise.*` and `value =` inside `_.file`/`_.path`/`_.source` tables (use `path`)

## Tool Version Management

```toml
[tools]
python = "3.12"
node = "lts"
uv = "latest"

# Multiple versions
python = ["3.11", "3.12"]

# With postinstall
node = { version = "22", postinstall = "corepack enable" }
```

## Lifecycle Hooks

Hooks trigger at workspace lifecycle events:

```toml
[hooks]
enter = "echo 'Welcome to the project'"
leave = { run = "echo 'Goodbye'", shell = "bash -c" }
cd = { task = "check-tools" }
postinstall = ["npm install", { task = "codegen" }]
```

Current-shell form (needs activation), used instead of `enter = ...` above:

```toml
[hooks.enter]
shell = "zsh"
script = 'source "$MISE_PROJECT_ROOT/completions.zsh"'
```

Available hook points:
- **`enter`** — triggered when entering the workspace directory
- **`leave`** — triggered when leaving the workspace
- **`cd`** — triggered on every directory change within the workspace
- **`preinstall` / `postinstall` / `preuninstall` / `postuninstall`** — around tool installs
- **`[[watch_files]]`** — run when matching files change

`run` hooks are spawned processes started in the project root with the project env; only the `script` + `shell` form touches your shell. `script` without `shell` is deprecated (removed 2027.3.0). The `{{cwd}}` template resolves to the current working directory at hook execution time.

## Monorepo Support

mise supports multi-directory projects with special path syntax:

```toml
# Reference tasks from monorepo root
[tasks.build-all]
depends = ["//frontend:build", "//backend:build"]
run = "echo 'All packages built'"

# Declare sub-project config locations
[monorepo]
config_roots = ["packages/*", "apps/*"]
```

- **`//` prefix** — resolves from monorepo root, not current directory
- **`:` separator** — `//projects/frontend:build` targets a specific sub-project task
- **`*` wildcards** — match task names; `...` (ellipsis, not `*`) matches any directory depth, e.g. `//...:test` runs `test` in every project, `//projects/...:build` matches any depth under `projects/`
- **`config_roots`** — declares where mise should discover sub-project configs
- **Subdirectory scripts** — auto-prefix with directory path (e.g., `web:test`)
- **`monorepo_root = true`** (root `mise.toml` top-level key) — enables full monorepo mode: auto-discovers subdirectory configs and namespaces their tasks, layers `[tools]`/`[env]` from parent configs down into subprojects, auto-propagates trust from the root
- **Tool installs + lockfiles (new, mise ≥ 2026.7.0):** `mise install --monorepo` / `mise ls --monorepo` aggregate tool versions across all monorepo config roots. `[monorepo] lockfile = true` keeps one set of lockfiles at the root, `false` keeps them beside each project. Unset currently warns and becomes root lockfiles in `2027.6.0`. Mixed-mise-version teams should pin `lockfile = false` until everyone's upgraded.

## Secret Handling

```toml
[settings]
# Mask sensitive variable names in logs (supports globs)
redactions = ["*_SECRET", "*_KEY", "*_TOKEN", "CREDENTIALS_*"]
```

Individual env vars can also be redacted:

```toml
[env]
API_KEY = { value = "secret123", redact = true }
```

The `redactions` setting works with patterns — any env var matching the glob is masked in `mise env` output and logs.

## Task-Related Settings

| Setting | Default | Purpose |
|---------|---------|---------|
| `jobs` | 8 | Max tasks and installs in parallel |
| `task.output` | `prefix` | `prefix`, `interleave`, `keep-order`, `replacing`, `timed`, `summary`, `silent` |
| `task.timeout` | — | Default timeout for all tasks |
| `task.run_auto_install` | true | Install missing tools before running tasks |
| `task.logs` | false | Keep each task's last output for `mise tasks log` |
| `task.history` | true | Record runs for `mise tasks history` |
| `task.ls_global` | true | List global tasks alongside project tasks |
| `task.source_freshness_hash_contents` | false | Compare source contents, not timestamps |

Configure globally in `~/.config/mise/config.toml` or per-project in `mise.toml`:

```toml
[settings]
jobs = 4
color = true
color_theme = "default"  # default/charm (dark), base16 (light), catppuccin, dracula
```

## Watch Mode

**Prefer a runtime-native watcher when the runtime has one** — it adds zero extra processes and zero memory versus spawning `mise watch`/`watchexec`:

| Runtime | Command | Note |
|---|---|---|
| Bun | `bun --watch run src/main.ts` | Use `--watch`, not `--hot` (stale state) |
| Node | `node --watch src/main.js` | — |
| Python | `uvicorn app:main --reload` | — |

Reach for `mise watch` when the runtime has no built-in watcher (Go, Rust, shell) or you need to re-run a multi-step task DAG on change:

```bash
mise watch build -w src -w Cargo.toml    # rebuild when files change
mise watch build --restart               # restart long-running process on change
mise watch test -w "src/**/*.py"         # glob pattern for watched paths
```

`mise watch test --once` waits for one change, runs, and exits with the task's status, which suits scripts and agents.

Requires the `watchexec` utility. For simpler file watching needs (single command, no task DAG), consider `entr` or `fswatch` via the signals-monitoring skill.

## Diagnostics

```bash
mise cfg        # show loaded config files and precedence
mise env        # show resolved environment variables
mise doctor     # comprehensive health check
mise trust      # trust a config file
mise trust --worktrees   # every worktree of this repository
```

**Trust:** `mise run`, `install`, `exec` and `watch` trust the active config, as does a command typed at a terminal; other loads prompt or fail. Edits to a trusted file stay trusted unless `paranoid = ["config"]`. Releases after 2026.12.16 tighten trust for scripts, so run `mise trust` explicitly in automation.
