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
(`gitlab:group/sub/app`).

## Adapter

| Status | Needs |
|---|---|
| working (built on `glab` in #302) | `glab` installed and authenticated for the host (`glab auth status`) |

Use `glab` for GitLab, not the MCP gateway GitLab tools: the CLI is the one path that works the same
inside `trk`, in a repo checkout and in a worker pane.

- **Host:** `$GITLAB_HOST`, else the host of the current repo's `origin` when that is a GitLab repo, else
  glab's default host. A ref names only the project path.
- **Reads** (`list`, `status`, `link`) are one paged GraphQL query per 100 issues; `--full` adds one batched
  work-item query for the date widget.
- **Writes:** `capture` is `glab issue create`; `complete` is `glab issue note` (when there is a comment) then
  `glab issue close`. GitLab has no close reason, so `--reason not_planned` says "Closed as not planned." in
  the comment. `set-dates` is the pinned GraphQL mutation below, then a read-back: it fails if the item is not
  pinned or its REST and work-item dates differ from what was asked.
- **Not done:** creating `blocked by` links (`glab api projects/:id/issues/:iid/links`, `link_type=is_blocked_by`)
  has no `trk` verb yet; do it by hand when the planner asks for a link.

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

  Run it with `glab api graphql -f query=...`. The work item id is `gid://gitlab/WorkItem/<id>` where
  `<id>` is the issue's REST `id` (not its `iid`): no lookup query is needed.
  Checked read-only against a self-hosted GitLab 17.x: the mutation validates against the
  schema (`WorkItemUpdateInput.startAndDueDateWidget` takes `isFixed`, `dueDate`, `startDate`; an unknown
  key is rejected) and, sent with an id that does not exist, fails only on the id. No write was run.
  Recordings: `tests/fixtures/gitlab/`.
- Writing a due date with the REST issue field alone leaves it unpinned. Treat REST-only dates as lost
  the next time a milestone changes.

## What GitLab 17.x does (observed read-only)

- `Query.workItem(id:)` works but is missing from introspection (`__schema` lists no `workItem`); read dates
  with `workItem(id: "gid://gitlab/WorkItem/<id>") { widgets { ... on WorkItemWidgetStartAndDueDate { startDate dueDate isFixed } } }`.
  Several can be batched as aliases in one query.
- The widget's `isFixed` is `false` for an issue that was never pinned (for example the issues of a
  dated milestone) and `true` once pinned; `rollUp` exists too.
- GraphQL `Issue.blockedByIssues` (and `blockedByCount`) hold **open blockers only**: a closed blocker drops
  out. REST `issues/:iid/links` lists every link with its `link_type` (`blocks`, `is_blocked_by`) and `state`.
- `glab api` exits non-zero on a GraphQL error (message on stderr, JSON on stdout).

## Where templates live

- Issues: `.gitlab/issue_templates/*.md` (`Default.md` is the default). Merge requests:
  `.gitlab/merge_request_templates/*.md` (`Default.md` is the default).
- Local checkout: `ls .gitlab/issue_templates .gitlab/merge_request_templates` (a missing directory means no
  template of that kind).
- No checkout: `glab api "projects/<url-encoded path>/repository/tree?path=.gitlab/issue_templates"`
  lists them; read one with
  `glab api "projects/<url-encoded path>/repository/files/<url-encoded file path>/raw?ref=<default branch>"`.
  Reads only.
- Creating: `glab issue create --template <name>` applies one; with a filled body, pass it as the
  description. Check `glab issue create --help` and `glab mr create --help` for the installed flags.
- A group can also set a template project; if the project has none, ask whether the group does.
