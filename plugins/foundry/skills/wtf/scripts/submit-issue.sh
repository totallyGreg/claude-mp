#!/bin/bash
# submit-issue.sh — File a friction report.
#
# Primary: one OmniFocus task (tag Feedback🔊, ID j_gDAEr_mYJ; in the project whose note has a
# `Feedback: <owner>` or `Feedback: *` line, else the Inbox) via the optional ofo CLI,
# so every Mac sees it. Fallback (no ofo, or the create fails/times out): a file
# in ~/.claude/agent-issues/reports/ with a `fallback: <reason>` frontmatter
# field; import-reports.sh moves those into OmniFocus later. The `project:`
# frontmatter records where the friction was hit.
#
# Env: OFO (path to ofo), WTF_OFO_TIMEOUT (seconds, default 30)
#
# Usage:
#   submit-issue.sh --type <type> --name <plugin:component> --category <category> \
#     --description <desc> [--what-happened <t>] [--expected <t>] [--impact <t>] \
#     [--fix-ideas <t>] [--project <path>] [--session <id>]
#
# The note is labelled text led by "Subject: <owner> · <component>" (see wtf_note.py).
#
# Exit codes:
#   0 — Report filed successfully
#   1 — Error (missing required args)

set -uo pipefail

type=""
name=""
category=""
description=""
project=""
session=""
what=""
expected=""
impact=""
fix=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --type)      type="$2"; shift 2 ;;
    --name)      name="$2"; shift 2 ;;
    --category)  category="$2"; shift 2 ;;
    --description) description="$2"; shift 2 ;;
    --project)   project="$2"; shift 2 ;;
    --session)   session="$2"; shift 2 ;;
    --what-happened) what="$2"; shift 2 ;;
    --expected)  expected="$2"; shift 2 ;;
    --impact)    impact="$2"; shift 2 ;;
    --fix-ideas) fix="$2"; shift 2 ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "$description" ]]; then
  echo "Error: --description is required" >&2
  exit 1
fi

if [[ -z "$type" ]]; then
  type="unknown"
fi

if [[ -z "$category" ]]; then
  category="other"
fi

if [[ -z "$project" ]]; then
  project="$(pwd)"
fi

timestamp=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

# shellcheck source=lib-ofo.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib-ofo.sh"

subject="$(wtf_note_py resolve "$name" "$type")"
machine="$(hostname -s 2>/dev/null)"

# OmniFocus note: labelled sections, "What happened" defaults to the description.
build_note() {
  local src="${machine:+$machine, }${project}${session:+, session $session}, ${timestamp}"
  wtf_note_py note --subject "$subject" --type "$type" --category "$category" \
    --what "${what:-$description}" --expected "$expected" --impact "$impact" \
    --fix "$fix" --source "$src"
}

# Fallback file: frontmatter import-reports.sh parses, then the description and labelled sections.
build_report() {
  cat <<REPORT
---
type: ${type}
name: "${name}"
subject: "${subject}"
category: ${category}
machine: "${machine}"
project: "${project}"
session: "${session}"
date: ${timestamp}
${1:+$1
}---

${description}
${what:+
What happened: ${what}
}${expected:+
Expected: ${expected}
}${impact:+
Impact: ${impact}
}${fix:+
Fix ideas: ${fix}
}
REPORT
}

reason="ofo not found"
ofo="$(wtf_find_ofo)"
if [[ -n "$ofo" ]]; then
  note="$(build_note)"
  # Lookup failure or timeout means the Inbox, never a local file.
  wtf_ofo_dump "$ofo" && wtf_project_for "$(wtf_owner "$note")"
  if wtf_ofo_create "$ofo" "$description" "$note" "${WTF_PROJECT_ID:-}"; then
    where="${WTF_PROJECT_NAME:+ in project ${WTF_PROJECT_NAME}}"
    echo "Friction report filed in OmniFocus${where}: omnifocus:///task/${WTF_TASK_ID} (task ${WTF_TASK_ID}, tag ${WTF_TAG_LABEL})"
    exit 0
  fi
  reason="$WTF_REASON"
fi

reports_dir="$HOME/.claude/agent-issues/reports"
mkdir -p "$reports_dir"
filename="$(date -u +"%Y-%m-%d-%H%M%S")-$$.md"
build_report "fallback: \"${reason}\"" > "$reports_dir/$filename"
echo "Friction report filed locally (OmniFocus unavailable: ${reason}): ~/.claude/agent-issues/reports/$filename"
echo "Run import-reports.sh to move it into OmniFocus later."
