---
last_verified: 2026-12-28
sources:
  - type: issue
    name: totallyGreg/claude-mp#297 (GitLab 17.5 milestone-date rule)
    scope: house
---

# GitLab backend (`gitlab:group/subgroup/project`)

Read this only when the repo's tracker is `gitlab` (`trk detect`). The shared contract is in
[`../trackers.md`](../trackers.md). GitLab containers are full project paths and can nest
(`gitlab:airs/tme/labs/teacher`).

## Adapter

| Status | Needs |
|---|---|
| stub (`gitlab adapter not implemented yet`); built in #302 | `glab` installed and authenticated for the host (`glab auth status`) |

Use `glab` for GitLab, not the MCP gateway GitLab tools: the CLI is the one path that works the same
inside `trk`, in a repo checkout and in a worker pane.

## Milestone dates clear issue dates (GitLab 17.5)

On GitLab 17.5, changing a milestone's start or due date **silently clears the due date of every issue in
that milestone that is not pinned**. Planning on a dated milestone therefore loses dates without an error.

- **Keep milestones undated.** A milestone groups issues; it never carries the schedule.
- **Pin each issue's dates** through the GraphQL work-item API, with `isFixed: true` so a milestone cannot
  override them:

  ```graphql
  mutation {
    workItemUpdate(input: {
      id: "gid://gitlab/WorkItem/<work item id>"
      startAndDueDateWidget: { isFixed: true, dueDate: "YYYY-MM-DD" }
    }) { errors workItem { id } }
  }
  ```

  Run it with `glab api graphql -f query=...`. The work item id is not the issue `iid`; read it first.
  Check the mutation shape against the instance's GraphQL schema before the first write; this file is
  from the issue text, not a live run.
- Writing a due date with the REST issue field alone leaves it unpinned. Treat REST-only dates as lost
  the next time a milestone changes.

## Where templates live

Added with the template step.
