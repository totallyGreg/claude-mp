# Shared helpers for the skill:* mise tasks. Source this; do not run it.
# Lives outside mise-tasks/ so mise does not list it as a task.

REPO=${${(%):-%x}:A:h:h:h}
SCRIPTS=$REPO/plugins/foundry/skills/skillsmith/scripts
OMLX_SETTINGS=$HOME/.omlx/settings.json

die() { print -u2 -r -- "error: $*"; exit 2 }

# resolve_skill <path> -> sets SKILL_DIR (absolute) and SKILL_NAME; dies without a SKILL.md.
resolve_skill() {
  local arg=$1 base=${MISE_ORIGINAL_CWD:-$PWD}
  [[ -n $arg ]] || die "missing <skill>: a skill directory containing SKILL.md"
  [[ $arg == /* ]] || { [[ -e $base/$arg ]] && arg=$base/$arg || arg=$REPO/$arg }
  [[ -d $arg ]] || die "not a directory: $arg"
  [[ -f $arg/SKILL.md ]] || die "no SKILL.md in $arg (pass the skill directory, e.g. plugins/foundry/skills/skillsmith)"
  SKILL_DIR=${arg:A} SKILL_NAME=${SKILL_DIR:t}
}

# plugin_root <skill-dir> -> nearest ancestor holding .claude-plugin/plugin.json
plugin_root() {
  local d=$1
  while [[ $d != / ]]; do
    [[ -f $d/.claude-plugin/plugin.json ]] && { print -r -- $d; return }
    d=${d:h}
  done
  die "no .claude-plugin/plugin.json above $1"
}

# tier_model <fast|code|deep> -> the model oMLX currently serves for that tier.
# Canonical source: oMLX's own claude_code mapping in ~/.omlx/settings.json
# (haiku=fast, sonnet=code, opus=deep), which local-inference's tiers.md
# says to repoint whenever a tier changes. Read at run time, never cached.
tier_model() {
  local slot=${tier_slot[$1]}
  [[ -r $OMLX_SETTINGS ]] || die "$OMLX_SETTINGS not readable (is oMLX installed?)"
  python3 -c '
import json, sys
m = json.load(open(sys.argv[1])).get("claude_code", {}).get(sys.argv[2] + "_model")
sys.exit(f"claude_code.{sys.argv[2]}_model missing in {sys.argv[1]}") if not m else print(m)
' $OMLX_SETTINGS $slot || exit 2
}
typeset -A tier_slot=(fast haiku code sonnet deep opus)
