---
name: workflow-discover
description: Scan command history, brew inventory, XDG configs, and git log to discover workflow patterns, tool preferences, and graduation candidates.
---

Run the workflow discovery script and present findings.

1. Load the user's terminal profile (check `$TERMINAL_GURU_PROFILE`, then `${XDG_CONFIG_HOME:-~/.config}/terminal-guru/profile.md`, then `${CLAUDE_PLUGIN_ROOT}/.terminal-guru-profile.local.md`)
2. Run the discovery script: `bash ${CLAUDE_PLUGIN_ROOT}/skills/environment-composition/scripts/workflow-discover.sh`
3. Load `${CLAUDE_PLUGIN_ROOT}/skills/environment-composition/references/composition_philosophy.md` for the Pattern Graduation Pipeline
4. Present findings organized as:
   - **Tool Landscape**: what's installed, configured, and recently added
   - **Top Command Patterns**: repeated sequences with graduation suggestions
   - **Tool Preferences**: frecency data for key tools
   - **Recommendations**: specific graduation actions using the Pipeline
5. Offer to update the profile's `workflow_patterns` and `tool_preferences` sections with the findings (see Writing the profile)
6. If the profile has empty `versions:` fields, run version detection (`mise --version`, `tmux -V`, `sesh --version`, `zsh --version`) and offer to update (same write rule)

## Reading the profile

The profile is YAML front matter over markdown notes. Read fields with yq:

```bash
yq --front-matter=extract '.tool_preferences | keys' profile.md
yq --front-matter=extract '.terminal_stack.terminal' profile.md
```

## Writing the profile

Never write the profile in place. Write the full new version to a temporary file, then run this with `profile` and `tmp` set to the two paths. It replaces the profile only if the front matter parses to a map.

```bash
valid_profile() {
  [ "$(head -n 1 "$1")" = "---" ] || return 1
  if command -v yq >/dev/null 2>&1; then
    [ "$(yq --front-matter=extract 'tag' "$1")" = "!!map" ]
  else
    python3 -c 'import re,sys,yaml
p = re.split(r"(?m)^---[ \t]*$", open(sys.argv[1]).read(), maxsplit=2)
sys.exit(0 if len(p) == 3 and isinstance(yaml.safe_load(p[1]), dict) else 1)' "$1"
  fi
}
if valid_profile "$tmp"; then
  cp "$tmp" "$profile"
else
  echo "Profile not written: front matter in $tmp does not parse" >&2
  false
fi
```

If it refuses, fix the YAML and run it again. It also refuses when neither yq nor Python's yaml module is available; say so to the user instead of writing unchecked.
