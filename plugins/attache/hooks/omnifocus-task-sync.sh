#!/bin/bash
# omnifocus-task-sync.sh — PostToolUse hook for TaskUpdate
#
# When Claude Code marks a task complete via TaskUpdate, this hook
# completes the OmniFocus task mapped to it and nothing else.
#
# Matching: .claude/omnifocus-maps/*.json only (ID-based, written by
# /ofo-plan and /ofo-work). No name search: every agent task now carries
# the AI Agent 🤖 tag, so a name match could complete unverified work.
#
# Exit codes:
#   0 — Always (never block Claude Code)
#
# Logs to: stderr (captured by Claude Code) and ${XDG_CACHE_HOME:-~/.cache}/attache/omnifocus-hook.log

set -uo pipefail

LOG_FILE="${XDG_CACHE_HOME:-$HOME/.cache}/attache/omnifocus-hook.log"
mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true

log() {
    local msg="[$(date '+%Y-%m-%d %H:%M:%S')] $1"
    echo "$msg" >> "$LOG_FILE" 2>/dev/null || true
}

# Read JSON from stdin
input=$(cat)

# Extract status and subject from tool_input
status=$(echo "$input" | jq -r '.tool_input.status // empty' 2>/dev/null)
subject=$(echo "$input" | jq -r '.tool_input.subject // empty' 2>/dev/null)

# Only process completions
if [ "$status" != "completed" ]; then
    exit 0
fi

if [ -z "$subject" ]; then
    exit 0
fi

# Check if OmniFocus is running
if ! pgrep -x OmniFocus > /dev/null 2>&1; then
    log "SKIP: OmniFocus not running (task: $subject)"
    exit 0
fi

log "Processing completion: $subject"

# Strategy 1: Check mapping files for ID-based match
MAPS_DIR="${CLAUDE_PROJECT_DIR:-.}/.claude/omnifocus-maps"
task_id=""

if [ -d "$MAPS_DIR" ]; then
    for mapfile in "$MAPS_DIR"/*.json; do
        [ -f "$mapfile" ] || continue
        # Look for the subject in the tasks mapping
        found_id=$(jq -r --arg name "$subject" '.tasks[$name] // empty' "$mapfile" 2>/dev/null)
        if [ -n "$found_id" ]; then
            task_id="$found_id"
            log "MATCH: Found ID $task_id via mapping file $(basename "$mapfile")"
            break
        fi
    done
fi

# ofo CLI path
OFO="${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo"

if [ -z "$task_id" ]; then
    log "SKIP: no mapping for '$subject'"
    exit 0
fi

# Mark the task complete in OmniFocus
if [ -n "$task_id" ]; then
    complete_result=$("$OFO" complete "$task_id" 2>/dev/null) || true

    success=$(echo "$complete_result" | jq -r '.success // false' 2>/dev/null)
    if [ "$success" = "true" ]; then
        log "DONE: Completed task $task_id ($subject)"
    else
        log "ERROR: Failed to complete task $task_id: $complete_result"
    fi
fi

exit 0
