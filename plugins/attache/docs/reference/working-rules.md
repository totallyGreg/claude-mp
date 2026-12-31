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
Feedback tag: @feedback (the System Map's feedbackTag)
Stale after: 14 days
Triage past: 15 open tasks, or more than 5 ungrouped tasks gained
Memory index budget: 100 lines
```

Tags are named by role in `ofo` commands (`@feedback`, `@agent`, `@review`, `@action`, `@waiting`): the System Map
maps each role to the tag's ID, so renaming a tag changes nothing. The live tag tree (`ofo tags`) and the
Tagsonomy define the tags. If a role is unset, `ofo` says so: set it with
`ofo system-map --set feedbackTag=<tag>` after the user confirms which tag.

## The human comes first

OmniFocus is the user's tool for getting a handle on everything they are aware of and need to manage. Watching and steering agents
is something we add to it, with `ofo`; it must never make OmniFocus harder for the person (the user, 2026-12-31). Test each design with:

1. **Does the user only do what they would do anyway?** Complete, drop, drag, flag, write a note, on any device. No step after
   completing: a completed task has left their view.
2. **Is what an agent owes them an open task they can see?** Never a tag, marker or note on a finished task, or a list kept elsewhere.
3. **Does OmniFocus already do it?** A perspective for a list, a sequential group for "then", a review date for "look at this again".
4. **Does it still work when the shortcut isn't used?** A button or a Shortcut may save a click; nothing may depend on it.

## 1. Approve-to-apply

A `@review` task that proposes a change Attache can make reads as **approve-to-apply**. The user
should never do work Attache can do.

- **A small choice or one-step chore is asked in chat**, not filed. A task is for a bulk change, a lasting
  decision, or anything that must outlive the session.
- **One known problem over many items** becomes one review task, not one task per item.
- **Complete it** = approved: Attache applies the change, in bulk, and says what changed.
- **Complete it with text under `Feedback:`** = yes, with those changes: Attache applies it their way. It asks again, with a
  revised approval, only when the changes are unclear, are a question, or make the job much bigger.
- **Text under Feedback on an approval still open** = not answered yet. Session start quotes it and asks whether they are finished.
- **Drop it** = wrong direction. Attache stops, applies nothing and keeps the reason (the user may write
  it in the note) in the Improve line.
- The task records the conversation (what was proposed, what was asked, what was applied), so the user or
  another agent can pick it up later.
- **The approval and its `Apply: …` task (`@agent`) are one sequential group** that completes with its last action. Completing
  the approval unblocks the apply task, so the yes becomes a visible open task until the work is done; then the group closes
  itself. To say no, drop the group. Dropping only the approval **also unblocks the apply task** (tested in OmniFocus 2026-12-31),
  so an agent always reads how the approval ended before it applies anything.

The note opens with the decision block (`note-template.md` § Approvals). Completing means yes, and
Attache does the rest, a merge included. `ofo` refuses `@review` without the block.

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
- **Repeated misses move up:** fixes rank, strongest first: 1 tool default (the right way is one call), 2 check that
  warns or blocks, 3 test, 4 routine script or mise task, 5 rule in the agent prompt (judgment only), 6 memory (facts
  about the user only). A miss held only at 5 or 6 that happens again gets a stronger fix by default. The Improve line
  names the level used (approved by the user, 2026-12-31).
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
