#!/bin/bash
# import-reports.sh — Move local friction reports into OmniFocus.
#
# Each file in ~/.claude/agent-issues/reports/ becomes one OmniFocus task
# (name = the report's one-line description, tag Feedback🔊, note = the whole
# file). A file is deleted only after its task was created; a failed create
# keeps the file and the run continues.
#
# Usage: import-reports.sh [--dry-run]
# Env:   OFO (path to ofo), WTF_OFO_TIMEOUT (seconds, default 30)
# Prints one line: "moved N, kept M" (dry run: "would move N, keep M").

set -uo pipefail

dry=0
case "${1:-}" in
  "") ;;
  --dry-run) dry=1 ;;
  *) echo "Usage: import-reports.sh [--dry-run]" >&2; exit 1 ;;
esac

source "$(dirname "${BASH_SOURCE[0]}")/lib-ofo.sh"

reports_dir="$HOME/.claude/agent-issues/reports"
shopt -s nullglob
files=("$reports_dir"/*.md)

moved=0; kept=0
ofo="$(wtf_find_ofo)"

# Title = first non-empty line after the closing frontmatter fence.
title_of() {
  awk 'f==2 && NF {print; exit} /^---[[:space:]]*$/ && f<2 {f++}' "$1"
}

for f in ${files[@]+"${files[@]}"}; do
  title="$(title_of "$f")"
  if [[ -z "$ofo" ]]; then
    echo "keep: $(basename "$f") (ofo not found)" >&2
    kept=$((kept + 1)); continue
  fi
  if [[ -z "$title" ]]; then
    echo "keep: $(basename "$f") (no description)" >&2
    kept=$((kept + 1)); continue
  fi
  if (( dry )); then
    echo "would move: $(basename "$f") -> \"$title\""
    moved=$((moved + 1)); continue
  fi
  if wtf_ofo_create "$ofo" "$title" "$(cat "$f")"; then
    rm -f "$f"
    moved=$((moved + 1))
  else
    echo "keep: $(basename "$f") ($WTF_REASON)" >&2
    kept=$((kept + 1))
  fi
done

if (( dry )); then
  echo "would move $moved, keep $kept"
else
  echo "moved $moved, kept $kept"
fi
