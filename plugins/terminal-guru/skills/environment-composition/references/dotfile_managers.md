# Dotfile Managers (yadm)

Detect the dotfile manager **before editing anything under `$HOME`** (`~/.config`, `~/.zshrc`, `~/.tmux.conf`). Files it tracks must be committed through it, not `git`: there is usually no `.git` in `$HOME`, so `git status` there is misleading or errors.

## Detect

```bash
command -v yadm                      # installed?
test -d ~/.local/share/yadm/repo.git && echo "yadm repo present"
yadm ls-files | head                 # tracked files (run from $HOME)
yadm ls-files --error-unmatch <file> # exit 0 = this file is tracked
yadm status --short                  # pending changes
```

If yadm is present and the target file is tracked (or sits in a tracked directory such as `~/.config/tmux/`), treat the whole edit session as tracked work.

## Commit flow

```bash
yadm add <file> [<file>...]          # name files explicitly; never `yadm add -u` or `yadm add .`
yadm diff --cached                   # review (scan for secrets)
yadm commit -m "<message>"
```

- Use `yadm`, NOT `git`, in `$HOME`. Reason: the yadm repo lives in `~/.local/share/yadm/repo.git` with `$HOME` as its worktree.
- Pushing still needs user approval (`yadm push`).
- yadm alternates (`file##os.Darwin`) and encrypted files are edited at their real path; check `yadm list` before assuming a file is a plain copy.
- Other managers (chezmoi, stow, a bare repo): detect with `command -v chezmoi`, `chezmoi managed`, or symlinks into a dotfiles repo (`ls -l <file>`); edit the source the manager owns and commit there.

## When to apply

Run detection in triage whenever the fix touches `$HOME`. Tell the user up front that the files are tracked and will be committed with yadm, rather than discovering it at commit time.
