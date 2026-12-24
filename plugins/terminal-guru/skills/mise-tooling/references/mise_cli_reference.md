---
last_verified: 2026-12-24
sources:
  - type: web
    url: "https://mise.jdx.dev/cli/"
    description: "Official mise CLI documentation"
  - type: github
    repo: "jdx/mise"
    paths: ["docs/cli/", "docs/bootstrap.md"]
    description: "mise documentation source for CLI commands"
---

# Mise CLI Reference

## Task Management

| Command | Alias | Description |
|---------|-------|-------------|
| `mise run <TASK> [ARGS...]` | `mise r <TASK>` / `mise <TASK>` | Run a task with optional args |
| `mise tasks ls` | `mise tasks` / `mise task list` | List all discovered tasks |
| `mise tasks info <TASK>` | `mise tasks <TASK>` | Show task metadata (`--json` for machine output) |
| `mise tasks edit <TASK>` | — | Open task source file in `$EDITOR` |
| `mise tasks add <TASK> -- <CMD>` | — | Write a task (`--file` for a script; `--description`, `--depends`, `--usage`) |
| `mise tasks set <TASK> --description ...` | — | Change fields of a TOML task, keeping the rest of the file |
| `mise tasks rm <TASK>` | `remove` | Delete a task (`--yes` to skip the prompt) |
| `mise tasks history` / `log <TASK>` | — | Recent runs / last output (needs `task.logs`) |
| `mise tasks plan <TASK> [ARGS]` | — | Every call a run would make (experimental) |
| `mise tasks deps <TASK>` | — | Dependency tree (`--dot` for DOT) |
| `mise tasks validate` | — | Validate task definitions against schema |

## Run Flags

| Flag | Short | Description |
|------|-------|-------------|
| `--jobs` | `-j` | Max concurrent tasks (default: `jobs` setting, 8) |
| `--continue-on-error` | `-c` | Continue dependents even if a dep fails |
| `--dry-run` | `-n` | Print the run order without running |
| `--force` | `-f` | Run even if up to date; skips `skip_if` |
| `--fresh-env` | — | Bypass cached env state |
| `--no-cache` | — | Don't use the cache for remote task files |
| `--skip-deps` | — | Don't run dependency tasks |
| `--skip-tools` | — | Don't auto-install tools before running |
| `--timeout` | — | Stop the whole run after this long |
| `--lock-timeout` | — | Give up waiting for a task `lock` |
| `--no-timings` | — | Hide per-task elapsed time |
| `--output` | `-o` | `prefix`, `interleave`, `keep-order`, `summary`, ... |
| `--tag` | — | Only tasks with this tag |
| `--multi` | — | Checklist task picker |
| `--affected` | — | Only tasks touched by git changes (`--affected-explain`) |
| `--at <REV>` | — | Run tasks at another revision in a temporary worktree |
| `--report-file` | — | JSON report of every task in the run |
| `--tool` | `-t` | Extra tool for this run, e.g. `-t node@24` |
| `--yes` | `-y` | Auto-confirm interactive prompts |

## Task Listing Flags

| Flag | Description |
|------|-------------|
| `--all`, `-a` | Tasks from every project in the monorepo |
| `--global` / `--no-global` | Only global tasks / leave them out (`--local` is deprecated) |
| `--tag`, `--name-only`, `--sort` | Filter and format |
| `--hidden` | Include normally hidden tasks |
| `--json` | JSON output |
| `--extended` | Extra columns (aliases, source file) |

## Parallel Execution

```bash
mise run build ::: test ::: lint    # run 3 tasks in parallel
mise run --jobs 8 build test lint   # parallel with job limit
mise run -o summary build test      # one line per passing task
```

## Environment & Configuration

| Command | Description |
|---------|-------------|
| `mise env` | Show resolved environment variables |
| `mise cfg` | Show loaded config files and precedence |
| `mise status` | Summary of config, tools, tasks, env names; no secret values |
| `mise config explain [KEY]` | Describe the keys a config file sets |
| `mise env --paths` | PATH entries mise manages |
| `mise vars` | List or set config vars |
| `mise -E <ENV> <cmd>` | Load `mise.<ENV>.toml` for one command |
| `mise set KEY=value` | Set an environment variable |
| `mise trust [FILE]` | Trust a config file for execution |
| `mise doctor` | Comprehensive health check |

## Tool Management

| Command | Description |
|---------|-------------|
| `mise install` | Install all configured tools |
| `mise install <TOOL>@<VERSION>` | Install a specific tool version |
| `mise install --monorepo` | Aggregate + install tool versions across all monorepo config roots (new, mise ≥ 2026.7.0) |
| `mise ls` | List installed tools |
| `mise ls --monorepo` | List tools across all monorepo config roots (new) |
| `mise use <TOOL>@<VERSION>` | Pin a tool version in config |
| `mise outdated` | Check for outdated tools |
| `mise upgrade -g` / `mise outdated -g` | Global tools only; `-b` bumps past the pinned range (`-l` is deprecated) |
| `mise audit` | Check tool versions for known vulnerabilities |
| `mise sbom` | CycloneDX bill of materials for the project's tools |
| `mise lock` | Write lockfile versions, checksums and URLs |
| `mise outdated --inactive` | Include tools not currently active in the check |
| `mise upgrade --inactive` | Upgrade tools not currently active |
| `mise prune` | Remove unused tool versions |

## Agent and Editor Integration

`mise mcp` serves tools, tasks and env to MCP clients; `mise skills` manages agent skills (`mise.toml` `[skills]`, experimental); `mise lsp` is a language server for config files.

## Bootstrap

`mise bootstrap` declaratively provisions a machine — system packages, git repos, dotfiles, shell activation, macOS defaults/LaunchAgents, Linux systemd units, login shell — before installing project `[tools]`. See `mise_bootstrap_system.md` for the full `[bootstrap.*]` config shape, the run order, and `--skip`/`--only` part names.

## Watch Mode

```bash
mise watch <TASK> -w <PATH>         # watch paths and re-run on change
mise watch <TASK> --restart         # restart long-running processes
mise watch build -w src -w Cargo.toml
mise watch test --once              # one change, one run, exit with its status
```

Requires `watchexec` utility.
