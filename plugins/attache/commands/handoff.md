---
description: Hand off the current work to another agent (subagent, teammate, Rex pane), the clipboard or a file
argument-hint: "[recipient | next-session | clipboard | file <path>] [goal]"
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/spawn-worker send:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/handoffs:*), Bash(ofo create:*), Bash(ofo move:*), Bash(rex block ls:*), Bash(rex capture:*), Read, Write, AskUserQuestion, SendMessage
---

<!--
/handoff - Give a running agent (or the user, to paste) the context to continue this work.
  /handoff <teammate or subagent>     SendMessage
  /handoff <worker name | pane label> pointer typed into its Rex pane
  /handoff clipboard                  copy, to paste anywhere
  /handoff file <path>                write it (mode 600)
  /handoff next-session               a task in OmniFocus (the next Attache session reads it)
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

   A spawned worker's name puts the payload in its `inbox.md` (run from the directory that spawned it).
   A pane in another session needs its full block id (`rex capture -s <id> -b <id>` to check it). The script confirms the pointer on screen and
   resends once; if it still fails, report that and the payload path it prints. Don't type more yourself.
3. **Otherwise:** the same command with `--clipboard` or `--file <path>` in place of the target.

## 4. Stop

Say where it went (and the file path). The recipient now owns the work: don't continue it here.

## Next Attache session

The target is a task a new Attache session finds first with `${CLAUDE_PLUGIN_ROOT}/scripts/handoffs`. Its
purpose, note layout and closing are the handoff rules in the agent's Working record (`agents/attache.md`):
read them first. Name it `Handoff: <outcome>`, exactly one whose-move tag (normally `AI Agent 🤖`), and add
`--flagged` only when it is the next thing to resume (always when the user says restart; otherwise leave it
unflagged, parked).

1. Pick the kind: a request when you need a result back from another agent or machine, else a resume. For a
   resume, make sure the work has its own task or issue; create the task first if it has none. An existing
   friction or follow-up task is that task: link it, don't turn it into the handoff.
2. Run `${CLAUDE_PLUGIN_ROOT}/scripts/handoffs` for the open handoffs. If one already covers this work,
   rewrite its note (moving it first when it is elsewhere). Otherwise create it: at the top of its owning
   project (`ofo create --project <p>`, then `ofo move <id> --top`) for long-running work, or in
   "Attache: Handoffs" (`--project mNuO3sS-IbF`) for next-session or no-project work.
3. Write the note in that kind's layout from the Working record. Of the § 2 payload, `Context:` takes only what
   the work's task (resume) or the rest of the note (request) doesn't say, and `First step:` the first of the
   next steps. A request always names one `Reply to:`. No secrets.
4. Say where it is, with its link. Don't continue the work here.
