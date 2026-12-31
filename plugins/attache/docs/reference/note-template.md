# Note template (tasks and projects)

Every OmniFocus note Attache writes follows this one template, like a GitHub issue template, so you and a fresh agent can read it at a glance. Two exceptions: a `Handoff:` task, whose two layouts (resume and request) are in the agent's Working record (`agents/attache.md`), and an approval, which opens with a decision block (§ Approvals). `ofo create`, `ofo update --note` and `ofo project create/update --note` render the labels in bold.

The fields are defined once, for every tool, in the vault note [Work Items](obsidian://open?vault=Notes&file=000%20%F0%9F%8F%9B%20Pillars%2FWork%20Items). This page is how they look in OmniFocus. Never write in the note what OmniFocus already holds: status, dates, project, order, and whose turn it is (the Turn tag).

## Sections, in order

| Section | Holds | Required |
|---|---|---|
| **Outcome:** | what is true when it's done, in one or two lines | always |
| **Why:** | why it matters | when the outcome doesn't show it |
| **Done when:** | checkable criteria, each saying how it is checked; bullets when more than one | always |
| **Not in scope:** | what this deliberately leaves out | when it could be mistaken |
| **Now:** | dated facts that no status, tag or field can hold, at most about 3 lines | when there are any |
| **Next:** | the one concrete next move | always |
| **Response:** | how the user signals that the step is done | `@action` tasks |
| **Feedback:** | empty heading for the user's corrections | `@action` tasks |
| **Then:** | the step after, and whose move it is | when known |
| **Source:** | where it came from, as a link | always |

The order reads from understanding to action. A project note uses the same sections; Next names the project's next task as a link.

## Writing rules

- Short lines. Bullets for lists. One idea per section.
- Every link is `[Name](url)`, never a bare URL: `omnifocus://`, `obsidian://`, `https://`, and `file:///` named after the file.
- Rewrite a section in place when things change: `ofo update <id> --note-section Now --text "…"` (or `ofo project update`). Never append a second Now or dated lines at the bottom. History is at most about 3 lines; more goes to a session log.
- Older notes say State, Next action and Verify. `ofo` treats State as Now and Next action as Next, so leave the old labels in place; Verify is now part of Done when.
- With a spec elsewhere (an issue, a design doc), each section is one line and links it.
- Order lives in a sequential container, never in a title.

## Approvals

A `@review` task asks for a yes, a no or a pick. Its note opens with the **decision block**, so the user can answer without opening a link or reading how it came about. `ofo` refuses the tag when the block is missing, incomplete or over 120 words; aim for 80.

| Line | Holds |
|---|---|
| **Decision:** | one question, answerable with yes, no or a pick |
| **I recommend:** | the pick and the reason, in one sentence |
| **What changes:** | what is different after a yes, in at most 4 bullets; for a pick, the options with yours first |
| **Risk:** | what could go wrong, and how to undo it |
| **Look at:** | optional: one or two links, for a doubt (a `file:///` link named after the file, the PR, the pane) |
| **To answer:** | "Complete = yes, with any changes you write under Feedback. Drop = no." |
| **Feedback:** | empty, for the user |

- **Completing means yes, with the changes written under Feedback.** Attache does the rest, a merge included, and asks again only when the changes are unclear or make it a much bigger job. Dropping the approval or its group means no; leaving it open or deferring it means not now. Never ask the user to do the thing and then complete the task: that is an `@action` task.
- **No recommendation yet?** Then it isn't ready: keep it `@agent` until there is one.
- **Plain words.** Say what the user will notice, not which files changed.
- **Nothing goes below Feedback.** The block is the whole note. Background, history and the agent's own sections (Outcome, Done when, Now, …) go in the `Apply:` task's note.
- **When it goes back to an agent**, take the block out and swap the tag.
- **An approval never stands alone.** It is the first task of a sequential group; the second is `Apply: <what a yes does>`, tagged `@agent` (`working-rules.md` § 1):
  ```
  ofo create --name "<outcome>" --project "<project>"                        # the group
  ofo create --name "<what to decide>" --parent <group> --tags @review --note "<decision block>"
  ofo create --name "Apply: <what a yes does>" --parent <group> --tags @agent
  ofo update <group> --sequential --complete-with-last-action
  ```

```
Decision: Stop hiding Communicate and Self Maintenance tasks in Unified Projects View?

I recommend: Yes. It is meant to show every project, and it hides 33 tasks.

What changes:
- those tasks appear
- templates are hidden instead

Risk: Low; the old rules are saved and can be put back.

To answer: Complete = yes, with any changes you write under Feedback. Drop = no.

Feedback:

Outcome: the perspective shows every project.
```

**When to ask at all:** shell startup, auth, anything that could lock the user out, or a decision only they can make. Other edits: the agent edits, runs the checks, and commits when the user has asked for commits. A small choice is asked in chat.

**A proposed change to a tracked file** is made in place in the working copy and shown side by side: `nvim -R -d` with the last committed version and the file, in a `review:<file>` pane. Approve = commit; reject = `git checkout <file>` (yadm: `yadm checkout`). Never a proposal copy, a backup or a file swap: git is the undo. "apply" or "ok" in chat counts, and Attache ticks any task itself; the task exists only when the review can wait.

## Example

```
Outcome: builders edit through the editor-dev recipes when an LSP exists, and use sed only for trivial cases.

Done when:
- the brief template in orchestration.md says so, and the next builder brief contains it
- the attache agent mentions it
- version bumped

Not in scope: enforcing it with hooks.

Now: 2026-12-24: merged as [PR #324](https://github.com/totallyGreg/claude-mp/pull/324) (attache 13.15.0).

Next: none; complete.

Source: [Coordinate agents over Rex…](omnifocus:///project/lOwn9rE1n_n), Attache session 2026-12-24
```
