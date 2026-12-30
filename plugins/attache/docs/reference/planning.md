---
last_verified: 2026-12-28
sources:
  - type: plugin
    name: scripts/plan and its tests (tests/test_plan.py); scripts/trk (reads state)
    scope: house
  - type: practice
    name: a project's own issue planner (lint and next rules), generalized
    scope: house
---

# Planning a tracker's issues (`plan`)

`${CLAUDE_PLUGIN_ROOT}/scripts/plan` (Python 3, stdlib only) checks and orders a repo's issues. It reads
state only through `trk list --full` ([`trackers.md`](trackers.md)), so the rules are the same on every
tracker. It never writes: a finding is for Attache to show the user, who decides.

```
plan lint|next [<container>...] [--config FILE] [--milestone M] [--status-prefix P] [--area-prefix P]
               [--critical-label L] [--person-check REGEX] [--manual-phrase TEXT]
plan merge <ref>
```

Output is one JSON object. `lint`: `{"success":true,"clean":bool,"findings":[{"rule","ref","message"}]}`.
`next`: `{"success":true,"groups":{"doing":[row],"ready":[row],"blocked":[row]},"next":row|null}` with
`row = {ref,title,due,overdue,assignees,doneWhen:{ticked,total}|null,openBlockers}` (`ticked` is 0 for plain bullets).

Without `--milestone` it plans every open issue of the containers. Several containers can be named: a
milestone can span projects, and the rules that look across issues (`prose-dependency`, `due-before-blocker`)
only see the containers given. Read the repo's own planning conventions first (`trackers.md`, "Repo
conventions come first"); where they disagree with a rule here, the repo wins, and Attache says which it
followed.

## A project's own patterns (`--config`)

Nothing project-specific is built in. A project that wants its label scheme, critical path or person-check
convention checked keeps a TOML file in its own repo and passes `--config <file>`. Every key is optional;
a flag overrides the same key in the file; with no file and no flag those rules are off.

```toml
# plan.toml, placeholder names: use your project's
containers = ["gitlab:group/sub/app"]   # used when no container is given on the command line
milestone = "Milestone One"             # used when --milestone is not given

[labels]
status_prefix = "status::"    # enables no-status-label, blocked-not-labelled, blocked-without-blocker; `next` doing group
area_prefix = "area::"        # enables no-area-label, many-area-labels
critical = "critical-path"    # `next` picks a ready issue with this label first

[person_check]                # a Done-when item that only a person can prove; off unless `pattern` is set
pattern = "^person check"     # regex (case-insensitive) matched at the start of an unticked Done-when item
manual_phrase = "no tool can prove it"   # a person check must cite an issue (its automation) or say this
```

Python 3.11 or later (`tomllib`). Attache never writes this file; the project owns it.

## Rules

A rule needs certain keys on the item. **An item without the key is skipped, not flagged**: GitHub items carry
no dates or blockers, so the date and blocker rules stay silent there. The label-scheme and person-check rules
are off until the project's patterns are given (config file or flags). Rules apply to **open** issues only.

| Rule id | Flags | Needs |
|---|---|---|
| `no-due-date` | no due date | `due` |
| `overdue` | due date before today | `due` |
| `no-assignee` | no assignee | (always) |
| `no-done-when` | no `## Done when` section, or no list in it (plain bullets; the older checkboxes still count) | `body` |
| `no-status-label` | no label starting with the status prefix | `status_prefix` |
| `no-area-label` | no label starting with the area prefix | `area_prefix` |
| `many-area-labels` | more than one area label | `area_prefix` |
| `blocked-not-labelled` | has open blockers but is not labelled `<status prefix>blocked` | `openBlockers`, `status_prefix` |
| `blocked-without-blocker` | labelled `<status prefix>blocked` with no open blocker | `openBlockers`, `status_prefix` |
| `due-before-blocker` | due date earlier than an open blocker's | `due`, `openBlockers` |
| `prose-dependency` | a Done-when line (not ticked) cites another open issue of the set (`#N`, `repo#N`, `group/repo#N`) with no blocked-by link to it | `body`, `openBlockers` |
| `unautomated-person-check` | an unticked person check cites no issue and does not say the manual phrase | `body`, `person_check` |
| `date-not-pinned` | has a date that is not pinned, so a milestone date change can clear it (GitLab 17.5) | `pinned` |
| `date-mismatch` | the issue's due date differs from its work-item date | `due`, `workItemDue` |

`prose-dependency` skips an issue that already blocks the citing one (a downstream mention). When a person-check
pattern is configured it also skips a person-check line (its automation issue is no blocker) and an issue whose
own person check names the citing issue. `date-not-pinned` ignores an issue with no date at all (`no-due-date`
covers that).

`next`: open issues sorted by due date (undated last), then the critical label first, then ref. An issue with
an open blocker is **blocked**; else one labelled `<status prefix>doing` or `<status prefix>review` is **doing**;
else **ready**. `next` is the first ready issue carrying the critical label, else the first ready issue.

## Checking a merge (`plan merge <ref>`)

Compares a PR or merge request with the issues it will close, by the rule in [`trackers.md`](trackers.md)
§ The four steps. Same output as `lint`; exits 1 when there are findings, so it can gate a merge.

| Rule id | Flags |
|---|---|
| `merge-unticked` | an unticked checkbox in its body |
| `merge-missing-point` | a Done-when point of a closed issue that none of its checkboxes contains (compared without case, Markdown marks or line breaks: keep the issue's words and add the evidence after them) |
| `merge-closes-nothing` | it closes no issue; expected only when there is none |
| `no-done-when` | an issue it closes has no Done-when list |

It checks that a box is ticked, not that the evidence is true: read that yourself. The closing issues are the
forge's own list, so a change that targets a branch other than the default one shows none.

## Not covered (stays with the project)

A project's own planner can keep checks that read data outside the tracker verbs or encode its workflow. These
are not in `plan`:

| Check | Why it is left out |
|---|---|
| an in-progress issue has no open merge request, or its review merge request is a draft | needs every open merge request; `trk change` reads one |
| a merged merge request claims an issue that is still open | needs merge requests and issue notes |
| a Done-when item cites a name the repo no longer defines | needs the repo's files |
| one release merge request per repo, its template, branch protection | a repo's own release workflow |
| a Gantt chart; applying a seed of dates, links and labels | not asked for; the date write is `trk set-dates` |
