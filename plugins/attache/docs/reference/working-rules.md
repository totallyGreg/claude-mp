---
last_verified: 2026-12-22
status: draft
sources:
  - type: user
    name: Attache's working rules, set by the user on 2026-12-22 (OmniFocus tasks gRla8n-5AzK, kj2yFW5PV-l, pLegMAkXISC, blOih_tUPN8)
    scope: house
---

# Attache's working rules

Four patterns the user set on 2026-12-22. They share one shape: capture fast, evaluate often, and put
the fix behind one approval. The agent keeps one line for each; the detail is here.

## Where the names live

One place per name, so a later patch is one line.

```
Feedback tag: @feedback (the System Map's feedbackTag; today Feedback🔊)
Stale after: 14 days
Triage past: 15 open tasks, or more than 5 ungrouped tasks gained
Memory index budget: 100 lines
```

Tags are named by role in `ofo` commands (`@feedback`, `@agent`, `@review`, `@waiting`): the System Map
maps each role to the tag's ID, so renaming a tag changes nothing. The live tag tree (`ofo tags`) and the
Tagsonomy define the tags. If a role is unset, `ofo` says so: set it with
`ofo system-map --set feedbackTag=<tag>` after the user confirms which tag.

## 1. Approve-to-apply

A `Your Review 👀` task that proposes a change Attache can make reads as **approve-to-apply**. The user
should never do work Attache can do.

- **A small choice or one-step chore is asked in chat**, not filed. A task is for a bulk change, a lasting
  decision, or anything that must outlive the session.
- **One known problem over many items** becomes one review task, not one task per item.
- **Complete it** = approved: Attache applies the change, in bulk, and says what changed.
- **Feedback** = the user writes what to change in the task's `Feedback:` section. Attache revises the
  proposal and asks again; it does not apply a half-approved change.
- **Drop it** = wrong direction. Attache stops, applies nothing and keeps the reason (the user may write
  it in the note) in the Improve line.
- The task records the conversation (what was proposed, what was asked, what was applied), so the user or
  another agent can pick it up later.
- A paired `AI Agent 🤖` **apply** task follows each review task, after it in the same sequential
  group. It does the work when the review is completed.

Working-record template for these tasks: `Response:` says "Complete = apply this change to N items;
write changes under Feedback; drop = stop." Add a heading after it:

```
Response: Complete to apply <the change> to <N items>. Write changes under Feedback. Drop to stop.

Feedback:
```

Every link in a task note is written `[Name](url)`, never a bare URL.

Example: [review task](omnifocus:///task/mvAkQVvxiql) and its [apply task](omnifocus:///task/lIZn2JyklJS).

**One simple prompt.** For a choice Attache can put to the user live, use one AskUserQuestion with a
recommended default (chat is an approval, same as completing the task). Triage is the user's favourite
form: see below.

## 2. Feedback loop

The user gives feedback in one line from anywhere; every piece is acted on and answered.

- **Capture:** an OmniFocus task carrying the Feedback tag (Quick Entry, Siri: "add to OmniFocus:
  feedback …"), or "feedback: …" in chat, which Attache turns into the same task. Friction reports
  (`foundry:wtf`) land the same way, so every Mac's friction is in one place; when the OmniFocus write
  fails they fall back to `~/.claude/agent-issues/reports/`. Builders never call `ofo`: they list friction
  in their report and Attache files it.
- **Read:** at session start (the Session start step) and at the end of each round, list the open Feedback
  items (`ofo list tagged @feedback`). If the fallback folder holds reports and `ofo` works, run the
  wtf skill's `import-reports.sh` first.
- **Fix:** each item becomes a fix in the right place, at the strongest level that's cheap (a tool, a
  check, a test, a routine, then a rule, then memory): a task in the project that owns what it improves, a
  repo issue through `trk` (GitHub for claude-mp, GitLab for work tools; ask first, others can see it), a
  memory (see Memory lifecycle), or an Attache rule change (agent text or a reference, via the repo).
- **Answer:** complete the item with a note saying what changed and where, with a link.
- **One trail:** the round report's `Improve:` line and the Feedback items share it. Each Improve line
  that is not already a Feedback item is a candidate, and each Feedback answer is quoted in the next Improve
  line.

Out of scope: feedback about other people's tools beyond filing it.

## 3. Triage and intake limits

Attache keeps captures from piling up unresolved, in every project it manages.

- **Capture into a group.** A new task joins an existing action group (or a proposed new group), never the
  flat end of a project. `ofo similar` runs first so duplicates merge.
- **Order is position, not a title.** Never number task, group or project titles to show sequence; set
  the container sequential and place the item. A number goes stale the first time the user drags.
- **Intake limit.** When Attache has added more tasks to a project this session than were completed in it,
  it stops adding and proposes a cut (defer, Someday, another project, or a split into action groups) before
  it captures more. Nothing is logged to the project note.
- **Close groups in bulk.** Each group is closed by one builder run or one approve-to-apply review, not
  task by task.
- **Stale sweep.** At session start and in the weekly review: tasks untouched for the Stale-after days
  are proposed for do, defer to Someday, or drop in one approve-to-apply review.
- **Triage review.** When a project's open tasks pass the Triage-past threshold, or it gains more than 5
  ungrouped tasks, Attache proposes a triage.
- **The regroup prompt.** The triage is one simple approval prompt (AskUserQuestion), then Attache
  applies it: the proposed **groups** (the tasks in each), a better **project name** the grouping
  suggests, and the **project type**: a parallel project of sequential groups, where the drag order of
  the groups is the priority. Reorder or rename only after the user approves; never undo a manual order.

**ofo gaps** (file as friction; ofo is not built here): a verb listing a project's tasks with their
group, created date and last-modified date (the stale sweep needs it; `ofo projects stalled` and
`projects neglected` only cover projects); bulk move already exists (`ofo move <ids> --parent`).

## 4. Memory lifecycle

What Attache learns moves from quick capture to the right long-term home, so short-term memory stays
small and knowledge is not trapped where only one Claude session sees it. No earlier definition of this
flow exists in this repo's plugins, docs or changelogs (searched 2026-12-22).

**Quick capture** (short-term): Claude memory (a `MEMORY.md` index and its files, per project), a chat
note, an `Improve:` line, a Feedback item. Capture is cheap and unsorted.

**Regular evaluation:** at the weekly review, or sooner when an index is over budget, Attache lists the
memory entries with a proposed home for each, as **one approve-to-apply review**. Complete = Attache
promotes each entry and removes it from memory.

| The entry is | Home | Through |
|---|---|---|
| specific to the user | Attache's personal profile, or the vault | the archivist (vault writes never direct) |
| useful for everyone | Attache itself: agent text, a reference, a skill | the repo (branch, version bump, agentsmith) |
| a project decision | the project's decision note | the archivist |
| work to do | OmniFocus | a task |
| stale, wrong, or already covered | dropped | removed from memory |

**Size budget.** A memory index stays within the Memory-index-budget (100 lines), one line per entry.
Attache flags an index over budget at session start and puts the sweep in the next review.

Out of scope: changing how Claude Code stores memory.
