# Note template (tasks and projects)

Every OmniFocus note Attache writes follows this one template, like a GitHub issue template, so you and a fresh agent can read it at a glance. The one exception is a `Handoff:` task, whose two layouts (resume and request) are in the agent's Working record (`agents/attache.md`). `ofo create`, `ofo update --note` and `ofo project create/update --note` render the labels in bold.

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
| **Response:** | the answer wanted and how to signal it | `Your Review 👀` tasks |
| **Feedback:** | empty heading for the user's corrections | `Your Review 👀` tasks |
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

## Review tasks

- **Review only when the change warrants it:** shell startup, auth, anything that could lock you out, or a decision only you can make. Other edits: the agent edits, runs the checks, and commits when you've asked for commits.
- **A proposed change to a tracked file** is made in place in the working copy and shown side by side: `nvim -R -d` with the last committed version and the file, in a `review:<file>` pane. Approve = commit; reject = `git checkout <file>` (yadm: `yadm checkout`). Never a proposal copy, a backup or a file swap: git is the undo.
- **Approving a pane review:** "apply" or "ok" in chat counts; Attache then ticks the task itself. An OmniFocus review task is for reviews that can wait.
- **Next** links what is to be reviewed: a `file:///` link named after the file, the PR, or the Rex review pane (`review:<file>`). A document reviewable now opens in a review pane first; the task exists only when it can wait.
- **Response** says how to signal: "Complete this task to approve, after writing any corrections under Feedback. Drop it to stop." An approve-to-apply review names the change and the items: "Complete to apply <change> to <N items>. …", and a paired `AI Agent 🤖` apply task follows it (`working-rules.md`).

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
