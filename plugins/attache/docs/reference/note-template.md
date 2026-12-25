# Note template (tasks and projects)

Every OmniFocus note Attache writes follows this one template, like a GitHub issue template, so you and a fresh agent can read it at a glance. `ofo create`, `ofo update --note` and `ofo project create/update --note` render the labels in bold.

## Sections, in order

| Section | Holds | Required |
|---|---|---|
| **Outcome:** | what is true when it's done, in one or two lines | always |
| **Done when:** | checkable criteria; bullets when more than one | always |
| **Not in scope:** | what this deliberately leaves out | when it could be mistaken |
| **State:** | dated facts now, at most about 3 lines of history | always |
| **Next action:** | the one concrete next move | always |
| **Response:** | the answer wanted and how to signal it | `Your Review 👀` tasks |
| **Feedback:** | empty heading for the user's corrections | `Your Review 👀` tasks |
| **Then:** | the step after, and whose move it is | when known |
| **Verify:** | how to check it, by running something | always |
| **Source:** | where it came from, as a link | always |

The order reads from understanding to action. A project note uses the same sections; Next action names the project's next task as a link.

## Writing rules

- Short lines. Bullets for lists. One idea per section.
- Every link is `[Name](url)`, never a bare URL: `omnifocus://`, `obsidian://`, `https://`, and `file:///` named after the file.
- Rewrite a section in place when things change: `ofo update <id> --note-section State --text "…"` (or `ofo project update`). Never append a second State or dated lines at the bottom. History is at most about 3 lines; more goes to a session log.
- With a spec elsewhere (an issue, a design doc), each section is one line and links it.
- Order lives in a sequential container, never in a title.

## Review tasks

- **Next action** links what is to be reviewed: a `file:///` link named after the file, the PR, or the Rex review pane (`review:<file>`). A document reviewable now opens in a review pane first; the task exists only when it can wait.
- **Response** says how to signal: "Complete this task to approve, after writing any corrections under Feedback. Drop it to stop." An approve-to-apply review names the change and the items: "Complete to apply <change> to <N items>. …", and a paired `AI Agent 🤖` apply task follows it (`working-rules.md`).

## Example

```
Outcome: builders edit through the editor-dev recipes when an LSP exists, and use sed only for trivial cases.

Done when:
- the brief template in orchestration.md says so
- the attache agent mentions it
- version bumped

Not in scope: enforcing it with hooks.

State: 2026-12-24: merged as [PR #324](https://github.com/totallyGreg/claude-mp/pull/324) (attache 13.15.0).

Next action: none; complete.

Verify: the next builder brief contains it.

Source: [Coordinate agents over Rex…](omnifocus:///project/lOwn9rE1n_n), Attache session 2026-12-24
```
