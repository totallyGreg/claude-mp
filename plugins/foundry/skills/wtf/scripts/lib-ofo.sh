#!/bin/bash
# lib-ofo.sh — shared by submit-issue.sh and import-reports.sh (source it).
# Creates one OmniFocus task per friction report through the optional ofo CLI.
#
# Env: OFO (path to ofo, else `command -v ofo`, else the installed attache plugin's bin/ofo), WTF_OFO_TIMEOUT (seconds, default 30)

WTF_TAG="Feedback🔊"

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

# wtf_ofo_create <ofo> <name> <note>
# Success: returns 0 and sets WTF_TASK_ID. Failure: returns 1 and sets WTF_REASON.
wtf_ofo_create() {
  local ofo="$1" name="$2" note="$3"
  local out rc pid ticks i
  WTF_TASK_ID=""; WTF_REASON=""
  out=$(mktemp "${TMPDIR:-/tmp}/wtf-ofo.XXXXXX") || { WTF_REASON="mktemp failed"; return 1; }

  "$ofo" create --name "$name" --tags "$WTF_TAG" --note "$note" >"$out" 2>/dev/null </dev/null &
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
    rm -f "$out"
    WTF_REASON="ofo timed out after ${WTF_OFO_TIMEOUT:-30}s"
    return 1
  fi
  wait "$pid"; rc=$?

  if (( rc != 0 )); then
    rm -f "$out"; WTF_REASON="ofo exited $rc"; return 1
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
