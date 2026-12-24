---
last_verified: 2026-12-24
sources:
  - type: web
    url: "https://mise.jdx.dev/bootstrap.html"
    description: "Official mise bootstrap documentation"
  - type: github
    repo: "jdx/mise"
    paths: ["docs/bootstrap/"]
    description: "mise documentation source for declarative machine bootstrap"
---

# Mise Bootstrap (Declarative Machine Setup)

`mise bootstrap` is separate from `[tools]`/tasks/env: it declaratively provisions a **machine or workstation** (system packages, files, services, git repos, dotfiles, shell activation, macOS settings and LaunchAgents, login shell) before a project is opened. It no longer carries the experimental label, except `[bootstrap.settings]` plugins. Nothing runs on its own, only through `mise bootstrap` or a part's `apply` subcommand.

**When to reach for it vs `[tools]`:** `[tools]` is per-project, version-pinned, gets shims. `[bootstrap.packages]` is machine-global, not version-pinned, no shims: native libraries, build deps, GUI apps.

```bash
mise bootstrap --dry-run                    # what each part would change
mise bootstrap status                       # current state
mise bootstrap --only dotfiles,tools
mise bootstrap --from https://github.com/you/workstation.git
```

## Run order

1. `accounts`, `plugins`
2. `files` (pre-packages), `packages`
3. remaining `files`, `ssh`, `services`, `firewall`, `compose`
4. `repos`, `dotfiles`
5. `mise-shell-activate`, `macos-defaults`, `macos-launchd-agents`, `macos-launchd-daemons`
6. `linux-systemd-units`, `user`
7. `tools`, then plugin packages and `services` with `requires_tools = true`
8. `task` (a task named `bootstrap`), `final-hook`

`--skip` and `--only` take these part names (mutually exclusive; older names `shell`, `defaults`, `launchd`, `systemd` are deprecated). Hooks `[bootstrap.hooks]` run around packages, repos, dotfiles, defaults, user and tools, plus `final`. Declarative parts change only what differs; hooks and the `bootstrap` task run every time. It is a sequence, not a transaction.

## `[bootstrap.packages]` — cross-distro package managers

```toml
[bootstrap.packages]
"apk:build-base" = "latest"        # Alpine
"apt:libssl-dev" = "latest"        # Debian/Ubuntu
"dnf:gcc" = "latest"               # Fedora/RHEL/CentOS/Rocky/Alma
"pacman:base-devel" = "latest"     # Arch/Manjaro
"brew:postgresql@17" = "latest"    # macOS + Linux, no Homebrew required
"brew-cask:firefox" = "latest"     # macOS, no Homebrew required
"mas:497799835" = "latest"         # macOS App Store, requires `mas` CLI on PATH
```

Key format is `"manager:package"` — the manager prefix is required. `brew`/`brew-cask` use mise's own built-in Homebrew installer (you don't need Homebrew itself present).

## `[bootstrap.repos]` — declarative git clones

```toml
[bootstrap.repos]
"~/src/dotfiles" = { url = "git@github.com:jdx/dotfiles.git", ref = "main" }
"~/src/mise"     = { url = "https://github.com/jdx/mise.git" }
```

Runs after packages, before dotfiles — so a bootstrap config can install `git`, clone dotfiles, then apply them. Safe-updates-only: clones missing repos or empty targets, updates existing repos only when the worktree is clean and `origin` matches. Dirty repos or mismatched origins fail loudly rather than overwriting local work — no forced resets.

## `[bootstrap.user]` — login shell

```toml
[bootstrap.user]
login_shell = "/bin/zsh"
```

If the shell isn't in `/etc/shells`, mise appends it first, then runs `chsh -s /bin/zsh` if it differs from the account's current shell. "Most local wins" (unlike package/repo lists which merge, this is a single desired value overridden by the most specific config).

## macOS-specific: settings + LaunchAgents

```toml
[bootstrap.settings.macos.dock]
autohide = true
tilesize = 48

[bootstrap.settings.macos.finder]
show_all_files = true

[bootstrap.settings.macos.defaults]
"com.apple.finder" = { AppleShowAllFiles = true }   # raw domain/key escape hatch
```

The old `[bootstrap.macos.dock|finder|keyboard|trackpad|defaults|login_items]` spelling is deprecated (warns from 2027.5.0, ignored from 2028.5.0). LaunchAgents stay under `[bootstrap.macos.launchd.agents]`.

## Linux-specific: systemd user units

`[bootstrap.linux.systemd.units]`, applied by `mise bootstrap linux systemd-units apply` — converges by writing unit files and enabling/disabling + starting/stopping them per config, mirroring the macOS LaunchAgents model for the Linux side.

## Relationship to `[dotfiles]` and `[tools]`

- `[dotfiles]` (`mise dotfiles` / `mise dot`) applies after `repos`, so it can point at a repo cloned there. The user's existing dotfile manager (e.g. yadm) keeps ownership of its files; don't declare them twice.
- `[tools]` installs run after the machine-level parts.

## Gotcha

The config shape moves quickly (keys renamed in late 2026). Set `min_version` in a shared bootstrap config and preview with `--dry-run`.
