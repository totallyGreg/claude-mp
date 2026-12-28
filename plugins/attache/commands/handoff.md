---
description: Hand off the current work to another agent (subagent, teammate, Rex pane), the clipboard or a file
argument-hint: "[recipient | next-session | clipboard | file <path>] [goal]"
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/spawn-worker send:*), Bash(ofo search:*), Bash(ofo create:*), Bash(ofo move:*), Bash(ofo project tasks:*), Bash(rex block ls:*), Bash(rex capture:*), Read, Write, AskUserQuestion, SendMessage
---

<!--
/handoff - Give a running agent (or the user, to paste) the context to continue this work.
  /handoff <teammate or subagent>     SendMessage
  /handoff <worker name | pane label> pointer typed into its Rex pane
  /handoff clipboard                  copy, to paste anywhere
  /handoff file <path>                write it (mode 600)
  /handoff next-session               a task in OmniFocus "Attache: Handoffs" (the next Attache session reads it)
Text after the recipient is the goal. A new worker is not a handoff: use `spawn-worker spawn`.
-->

Arguments: $ARGUMENTS

## 1. Recipient

Take it from the first argument. With none, ask which running agent gets it (AskUserQuestion), offering the
clipboard; with no running agent, use the clipboard and say so.

With `next-session` (or when the recipient is the next Attache session), skip to
§ Next Attache session; the steps in between are for live recipients.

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

## Next Attache session

The target is a task in the OmniFocus project "Attache: Handoffs" (id mNuO3sS-IbF), which a new Attache
session reads first. Follow the agent's Working record (`agents/attache.md`): name `Handoff: <outcome>`,
`--flagged` only when it is the next thing to resume (always when the user says restart; otherwise leave it unflagged, parked), exactly one whose-move tag (normally `AI Agent 🤖`), `--project mNuO3sS-IbF`.

1. `ofo search "Handoff"` first. If a friction or follow-up task already covers this work, move it
   (`ofo move <id> --project mNuO3sS-IbF`) and rewrite its note; never create a duplicate.
2. The note opens with `Agent:` (who picks it up), `Directory:` (working directory plus branch or
   worktree), `Machine:` (only when it matters) and `Source:` (this session or a link). Then the brief
   template (`docs/reference/note-template.md`): Outcome, Done when, State, Next action (first step linked),
   Then, Verify. The § 2 payload sections feed State, Next action and Then. No secrets.
3. Say where it is, with its link. Don't continue the work here.
