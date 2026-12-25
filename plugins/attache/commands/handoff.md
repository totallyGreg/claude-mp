---
description: Hand off the current work to another agent (subagent, teammate, Rex pane), the clipboard or a file
argument-hint: "[recipient | clipboard | file <path>] [goal]"
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/spawn-worker send:*), Bash(rex block ls:*), Bash(rex capture:*), Read, Write, AskUserQuestion, SendMessage
---

<!--
/handoff - Give a running agent (or the user, to paste) the context to continue this work.
  /handoff <teammate or subagent>     SendMessage
  /handoff <worker name | pane label> pointer typed into its Rex pane
  /handoff clipboard                  copy, to paste anywhere
  /handoff file <path>                write it (mode 600)
Text after the recipient is the goal. A new worker is not a handoff: use `spawn-worker spawn`.
-->

Arguments: $ARGUMENTS

## 1. Recipient

Take it from the first argument. With none, ask which running agent gets it (AskUserQuestion), offering the
clipboard; with no running agent, use the clipboard and say so.

## 2. Payload

Write it from this conversation: `## Goal`, `## Current state`, `## Decisions made`, `## Next steps`, and
`## Additional context` only if it has content. Guidance: `${CLAUDE_PLUGIN_ROOT}/docs/reference/handoff-payload.md`.
Text after the recipient is the Goal. No secrets. Show it to the user first when the work is non-trivial.

## 3. Deliver (the first that applies)

1. **Subagent or teammate:** `SendMessage({to: "<name>", summary: "Handoff: <goal>", message: <payload>})`.
2. **Agent in a Rex pane:** find it (`rex block ls`) and check it runs Claude, not a shell
   (`rex capture -b <label> --trim`). Then, with the payload on stdin:

   ```bash
   ${CLAUDE_PLUGIN_ROOT}/scripts/spawn-worker send <worker-or-label> --from <your-label> <<'PAYLOAD'
   <payload>
   PAYLOAD
   ```

   For a spawned worker add `--agents-dir <scratchpad>/agents`, so the payload goes to its `inbox.md`.
   A pane in another session needs its full block id (`rex capture -s <id> -b <id>` to check it). The script confirms the pointer on screen and
   resends once; if it still fails, report that and the payload path it prints. Don't type more yourself.
3. **Otherwise:** the same command with `--clipboard` or `--file <path>` in place of the target.

## 4. Stop

Say where it went (and the file path). The recipient now owns the work: don't continue it here.
