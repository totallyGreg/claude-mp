#!/bin/bash
# import-reports.sh — Move local friction reports into OmniFocus.
#
# Each file in ~/.claude/agent-issues/reports/ becomes one OmniFocus task
# (name = the report's one-line description, tag Feedback🔊 (role @feedback), in the project whose note has a `Feedback: <owner>` or `Feedback: *` line, else the Inbox, note = labelled
# sections built by wtf_note.py: Subject, Type, What happened, …, Source).
# A file is deleted only after its task was created; a failed create keeps the file and the run continues.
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
# One lookup per run; a failed lookup means the Inbox for every file.
(( dry )) || [[ -z "$ofo" ]] || [[ -z "${files[*]:-}" ]] || wtf_ofo_dump "$ofo"

for f in ${files[@]+"${files[@]}"}; do
  built="$(wtf_note_py import "$f")"
  title="${built%%$'\n'*}"
  note="${built#*$'\n'}"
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
  wtf_project_for "$(wtf_owner "$note")"
  if wtf_ofo_create "$ofo" "$title" "$note" "${WTF_PROJECT_ID:-}"; then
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
