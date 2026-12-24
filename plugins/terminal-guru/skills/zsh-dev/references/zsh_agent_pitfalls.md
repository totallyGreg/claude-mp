# zsh pitfalls for agents

Claude Code's Bash tool runs zsh on macOS. Each entry: the form that fails, what you see, the fix.

## 1. A command or flags in one scalar

- **Fails:** `W="bash /path/x.sh"; $W` → `no such file or directory: bash /path/x.sh` (`command not found: bash x.sh` without a slash). With `c="block ls"`, `rex $c --help` silently prints root help.
- **Why:** zsh does not split an unquoted scalar into words.
- **Fix:** an array, `W=(bash /path/x.sh); $W`; flags the same way, `args=(--accept x); args+=(--accept y); cmd $args`. Or a function, `w() { bash /path/x.sh "$@"; }`.

## 2. A glob that matches nothing

- **Fails:** `print -r -- *.bak; echo next` → `no matches found: *.bak`, and `echo next` never runs.
- **Fix:** quote it if the program should see the pattern (`rg -g '*.py'`); add `(N)` to expand to nothing (`for f in *.bak(N)`); or `setopt nullglob` inside the same command. With `(N)`, a bare `ls *.bak(N)` lists the current directory.

## 3. The working directory resets between calls

- **Fails:** `cd` outside the session's working directories in one call, run a relative path in the next → the tool prints `Shell cwd was reset to <dir>` and the path misses.
- **Fix:** absolute paths, or `cd` in the same call as the command that needs it.

## 4. The rtk hook rewrites some commands

- **Fails:** `yadm status` → `fatal: not a git repository (or any of the parent directories): .git` (the PreToolUse hook rewrote it).
- **Fix:** `rtk proxy <cmd>` runs it unfiltered: `rtk proxy yadm status --short`.

## 5. `ls-files` prints paths relative to the current directory

- **Fails:** `yadm ls-files` or `git ls-files` from a subdirectory lists only that subtree, as `bat/config` rather than `.config/bat/config`; a match against full paths finds nothing.
- **Fix:** run it from the top (`cd $HOME && yadm ls-files`; `git -C <root> ls-files`), or ask about one path with `yadm status <path>`.

## 6. `python3` is a mise shim with no version set

- **Fails:** `mise ERROR No version is set for shim: python3`.
- **Fix:** `uv run python script.py`, or `uv run --with <pkg> python ...` when it needs a package. Don't set a global version to get one script through.
