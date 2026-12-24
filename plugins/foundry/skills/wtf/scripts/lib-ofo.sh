#!/bin/bash
# lib-ofo.sh — shared by submit-issue.sh and import-reports.sh (source it).
# Creates one OmniFocus task per friction report through the optional ofo CLI, in the project whose note
# has a `Feedback: <owner>` (or `Feedback: *`) line, else the Inbox.
#
# Env: OFO (path to ofo, else `command -v ofo`, else the installed attache plugin's bin/ofo), WTF_OFO_TIMEOUT (seconds, default 30)

# The tag is a role: ofo swaps @feedback for the tag ID in the user's System Map (conventions.feedbackTag).
# Tag IDs belong to one OmniFocus database, so none is written here. WTF_TAG_LABEL is for human-facing messages only.
WTF_TAG="${WTF_TAG:-@feedback}"
WTF_TAG_LABEL="Feedback🔊"

# Prints the ofo path, or nothing when ofo is unavailable.
wtf_find_ofo() {
  if [[ -n "${OFO:-}" ]]; then
    [[ -x "$OFO" ]] && echo "$OFO"
    return 0
  fi
  local found
  found=$(command -v ofo 2>/dev/null)
  [[ -z "$found" ]] && found=$(wtf_note_py find-ofo 2>/dev/null)
  [[ -n "$found" ]] && echo "$found"
  return 0
}

# Read a JSON path from stdin ("success" or "task.id"); empty on any problem.
_wtf_json() {
  local path="$1"
  if command -v jq >/dev/null 2>&1; then
    jq -r ".$path // empty" 2>/dev/null
  else
    python3 -I -c '
import json, sys
try:
    v = json.load(sys.stdin)
    for k in sys.argv[1].split("."):
        v = v[k]
    print(str(v).lower() if isinstance(v, bool) else v)
except Exception:
    pass' "$path" 2>/dev/null
  fi
}

# _wtf_run <outfile> <cmd…>: run cmd with stdout to outfile, killed after WTF_OFO_TIMEOUT seconds.
# Returns 0 on exit 0; else 1 and sets WTF_REASON.
_wtf_run() {
  local out="$1" pid ticks i rc
  shift
  "$@" >"$out" 2>"$out.err" </dev/null &
  pid=$!
  ticks=$(awk -v t="${WTF_OFO_TIMEOUT:-30}" 'BEGIN{print int(t*10)}')
  for ((i = 0; i < ticks; i++)); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  if kill -0 "$pid" 2>/dev/null; then
    pkill -P "$pid" 2>/dev/null
    kill "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
    WTF_REASON="ofo timed out after ${WTF_OFO_TIMEOUT:-30}s"
    rm -f "$out.err"
    return 1
  fi
  wait "$pid"; rc=$?
  if (( rc != 0 )); then
    WTF_REASON="ofo exited $rc"
    # An unset tag role: name the fix, the report still lands in the local file.
    if grep -q 'System Map has no feedbackTag' "$out.err" 2>/dev/null; then
      WTF_REASON="$WTF_REASON: the System Map has no Feedback tag; run: ofo system-map --set feedbackTag=<tag id, link or name>"
    fi
    rm -f "$out.err"
    return 1
  fi
  rm -f "$out.err"
  return 0
}

# wtf_ofo_dump <ofo>: run `ofo dump --notes` once and keep the JSON in WTF_DUMP (empty when it fails or times out).
wtf_ofo_dump() {
  local out
  WTF_DUMP=""
  out=$(mktemp "${TMPDIR:-/tmp}/wtf-ofo.XXXXXX") || return 1
  if _wtf_run "$out" "$1" dump --notes; then
    WTF_DUMP=$(<"$out")
  fi
  rm -f "$out"
  [[ -n "$WTF_DUMP" ]]
}

# wtf_owner <note>: the owner in the note's "Subject: <owner> · <component>" line (a link suffix is harmless).
wtf_owner() {
  local first="${1%%$'\n'*}"
  first="${first#Subject: }"
  echo "${first%% · *}"
}

# wtf_project_for <owner>: from WTF_DUMP, sets WTF_PROJECT_ID and WTF_PROJECT_NAME (both empty when none).
wtf_project_for() {
  WTF_PROJECT_ID=""; WTF_PROJECT_NAME=""
  [[ -n "${WTF_DUMP:-}" ]] || return 0
  WTF_PROJECT_ID=$(printf '%s' "$WTF_DUMP" | wtf_note_py feedback-project "$1" 2>/dev/null)
  [[ -n "$WTF_PROJECT_ID" ]] && WTF_PROJECT_NAME=$(printf '%s' "$WTF_DUMP" | wtf_note_py feedback-project "$1" --name 2>/dev/null)
  return 0
}

# wtf_ofo_create <ofo> <name> <note> [project-id]
# Success: returns 0 and sets WTF_TASK_ID. Failure: returns 1 and sets WTF_REASON.
wtf_ofo_create() {
  local ofo="$1" name="$2" note="$3" proj="${4:-}"
  local out
  WTF_TASK_ID=""; WTF_REASON=""
  out=$(mktemp "${TMPDIR:-/tmp}/wtf-ofo.XXXXXX") || { WTF_REASON="mktemp failed"; return 1; }

  local args=(create --name "$name" --tags "$WTF_TAG" --note "$note")
  [[ -n "$proj" ]] && args+=(--project "$proj")
  if ! _wtf_run "$out" "$ofo" "${args[@]}"; then
    rm -f "$out"; return 1
  fi
  if [[ "$(_wtf_json success <"$out")" != "true" ]]; then
    rm -f "$out"; WTF_REASON="ofo reported failure or invalid JSON"; return 1
  fi
  WTF_TASK_ID=$(_wtf_json task.id <"$out")
  rm -f "$out"
  if [[ -z "$WTF_TASK_ID" ]]; then
    WTF_REASON="ofo returned no task id"; return 1
  fi
  return 0
}

# wtf_note_py <args…>: run wtf_note.py (subject resolution, note building, report import).
wtf_note_py() {
  python3 -I "$(dirname "${BASH_SOURCE[0]}")/wtf_note.py" "$@"
}
