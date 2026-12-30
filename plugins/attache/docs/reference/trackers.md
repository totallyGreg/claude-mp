---
last_verified: 2026-12-12
sources:
  - type: plugin
    name: scripts/trk and its tests (tests/test_trk.py)
    scope: house
---

# Tracker adapter contract (`trk`)

Every tracker answers the same verbs through one CLI, `${CLAUDE_PLUGIN_ROOT}/scripts/trk`
(Python 3, stdlib only). The prefix of a ref picks the adapter. Link only, never mirror: an item
lives in one tracker; OmniFocus holds the next action plus a link. `trk` never writes to OmniFocus;
Attache does that with `ofo update --note-append`.

## Refs

- Container: `github:owner/repo`
- Item: `github:owner/repo#123`
- Prefixes: `github`, `gitlab`, `asana`.
- No prefix: `owner/repo#123`, `owner/repo` or `#123` takes its tracker from the repo you are in (below);
  `#123` also takes the container from the `origin` remote.

## Detecting a repo's tracker

`trk detect [dir]` prints `{"success":true,"tracker":...,"container":...,"host":...,"source":"remote|override"}`.

1. Override: `git config attache.tracker github|gitlab` in the repo (for a host the rule gets wrong, such as
   GitHub Enterprise). It wins.
2. Otherwise the host of `git remote get-url origin`: `github.com` is `github`; any other host
   (`gitlab.example.com`, `gitlab.com`, a self-hosted GitLab) is `gitlab`.

`trk` applies the same rule to a ref with no prefix. No `origin` remote: `trk` errors; ask which tracker.

## Repo conventions come first

Before any planning or creation action in a repo (planning issues, ordering work, `capture`, opening an
MR or PR), read how that repo works, once per session per repo:

1. `AGENTS.md` (or `CLAUDE.md`), then `CONTRIBUTING.md`, in the repo root, then `.github/` or `docs/`.
   Local checkout first; with no checkout, read the files through the forge API (read-only).
2. Follow what they point to for planning and releases (a `WORKFLOW.md`, `BACKLOG.md`, `docs/plans/`,
   release or versioning docs). Read those too, not only the entry file.
3. Where a convention disagrees with a default in this file or the agent, the repo wins; say which
   convention you followed. None of these files exist: say so and use the shared contract.

Never plan or create from habit: the repo's own rules (issue shape, labels, milestones, branch and
version rules) decide.

## Verbs

| Verb | Use | Safety |
|---|---|---|
| `trk list <container> [--state open\|closed\|all] [--mine] [--label L] [--milestone M] [--limit N] [--full]` | items (default open, limit 30); `--full` adds the planning fields below | safe |
| `trk status <ref>` | one item; a PR number still returns, with `"type":"pr"` | safe |
| `trk steps [<ref>]` | how to define, prove, check and close a work item in its own store (below); takes `omnifocus:<id>` and `omnifocus:///task/<id>` too | safe |
| `trk change <ref>` | the change that delivers work: a PR (`#N`) or merge request (`!N`) with its `body`, `draft` and `closes`: the issues it will close, each with its `body` | safe |
| `trk link <ref>` | the item plus `markdown` (`[title](url)`) and `noteLine` (`Issue: [title](url)`) | safe |
| `trk capture <container> --title T [--body B] [--label L ...] [--dry-run]` | create an item | visible to others: ask first |
| `trk complete <ref> [--comment C] [--reason completed\|not_planned] [--dry-run]` | close an item | visible to others: ask first |
| `trk set-dates <ref> [--due D] [--start D] [--dry-run]` | pin an item's dates (`YYYY-MM-DD`); GitLab only | visible to others: ask first |

Attache asks the user before running `capture`, `complete` or `set-dates` without `--dry-run`. Show the
`--dry-run` command first.

## Templates: look before creating

`gh` and `glab` apply an issue or MR template only in the web UI or when asked; `--body`, `--body-file`,
`--description` and the API skip it. So before `capture` (or any issue, MR or PR creation):

1. **List the repo's templates**, issue or MR/PR as needed. Local checkout first; else the forge API,
   read-only. Locations and commands: the backend file (`trackers/<tracker>.md` § Where templates live).
2. **Pick the one that fits.** Several fit: ask one closed question with a default. None fits: ask.
3. **Fill every section the template asks for.** A section that does not apply gets "n/a" and a reason, not a
   deletion. Then create with the CLI, passing the filled text as the body.
4. **No template, but the repo's docs define a shape** (for example Outcome / Why / Done when / How /
   Related): use that shape.
5. **Neither:** use the plain title and body, and say there was no template.

Template problems are reported, never fixed silently: see the next section.

## The four steps: define, prove, check, close

Every work item, in any store, goes through the same four steps. The vault note
[Work Items](obsidian://open?vault=Notes&file=000%20%F0%9F%8F%9B%20Pillars%2FWork%20Items) § From done when to done
says what they mean. `trk steps <ref>` says where each one lives in that item's store and which command reads or
writes it: `{"store","ref","checkMode","steps":{"define"|"prove"|"check"|"close":{"where","read","write","asks","note"}}}`.
Follow its answer instead of remembering a store's habits.

- `trk` and `plan` in the answer are `${CLAUDE_PLUGIN_ROOT}/scripts/trk` and `scripts/plan`. `<…>` is yours to fill.
- `asks: true`: others can see the write, or it closes something. Show it and ask first.
- A `null` command has a `note` saying what to do instead. `trk` never runs these commands, OmniFocus ones included.
- **`checkMode`** is the repo's choice, `git config attache.check off|warn|block` (default `warn`). `off`: skip the
  check. `warn`: report the findings and let the user decide. `block`: don't merge, or ask for a merge, with findings.
- **Evidence** is a link to the pipeline job that proves the point, or a command and its result.
- **Only part ships:** move the other points to a new item before the merge, so `Closes #N` is true.
- **Only true after release:** that check gets its own item.
- A repo's own written rule wins. Older issues with checkboxes still read; don't rewrite them for this.

The data is `scripts/steps.json`. A test fails when a store lacks a step or names a `trk` or `plan` command that
does not exist.

## Template feedback

While filling a template, watch for two faults:

- **A section that is routinely empty or not applicable** (you wrote "n/a" for it on the last few items
  of that kind, or the repo's closed items leave it blank).
- **A section the repo's own docs require that the template lacks** (for example docs ask for "Done when"
  and the template has none).

Say so in the same reply, in one line each: the template, the section, the evidence. Propose the change
as an issue or MR in that repo, with the exact wording. **Ask first**: others can see it, and a template
shapes everyone's issues. Never edit a template silently, not even in a checkout you own, and never
file the proposal without the user's yes.

## Output

One compact JSON object on stdout.

- `list`: `{"success":true,"items":[...]}`; other verbs: `{"success":true,"item":{...}}`
- `--dry-run`: `{"success":true,"dryRun":true,"command":[...]}`; no write runs (`set-dates` reads the item's id first, so
  the command it shows is exact). `complete` may show two commands (a comment, then the close).
- Errors: `{"success":false,"error":"..."}` with exit code 1

Item:

```json
{"tracker":"github","ref":"github:o/r#123","id":"123","title":"...","state":"open|closed",
 "url":"...","assignees":["login"],"labels":["name"],"updated":"ISO-8601","container":"github:o/r"}
```

Planning fields (`list --full`), added to the item. A tracker leaves out a key it cannot answer; the planner
skips any rule that needs a key the item does not have (`planning.md`):

| Key | Meaning | github | gitlab |
|---|---|---|---|
| `body` | the description (Done-when lives here) | yes | yes |
| `milestone` | milestone title or `null` | yes | yes |
| `due` | the issue's due date (`YYYY-MM-DD` or `null`) | no | yes |
| `workItemDue` | the work item's date widget | no | yes |
| `pinned` | the dates are fixed (`isFixed`), so a milestone cannot change them | no | yes |
| `openBlockers` | refs of blockers still open (a closed blocker no longer blocks) | no | yes |

## The `Tracker:` note line

An OmniFocus project names its tracker with a note line: `Tracker: github:owner/repo`. Attache reads
it to pick the container for `trk list`/`capture`. A task links its item with the `noteLine` from
`trk link`.

## Tracker drift lint

Found 2026-12-17 in AudiobookOCD: the repo's BACKLOG § Now, the OmniFocus order and the progress pane each
named a different next step. The lint catches that.

- **When:** in the round's Read step, for the focused project only, when its note has a `Tracker:` line.
  No `Tracker:` line, no lint.
- **The tracker's next:** the repo's `BACKLOG.md` § Now, first item, when the repo has one (read it in the
  checkout, or through the forge API). Otherwise the forge's next issue as the repo's planning docs define
  it (milestone order, a `next` label). If nothing defines one, there is no tracker's next: skip silently.
- **The match:** the OmniFocus next task links that item (its `Issue:` note line, from `trk link`) or names it.
- **Output:** on a mismatch, one line: `Drift: <project>'s next task is <task>; <tracker> says <item> is next.`
  Then carry on with the round.
- **Never** reorder, edit or complete anything because of it. The user decides which side is right; a
  stuck order is still fixed only under the Read step's existing rule.

## Backend references

Read **only** the file for the repo's tracker (`trk detect`, or the ref's prefix). A session for one
backend never needs the other's file.

| Tracker | Reference | Status |
|---|---|---|
| github | [`trackers/github.md`](trackers/github.md) | working |
| gitlab | [`trackers/gitlab.md`](trackers/gitlab.md) | working (`glab`; #302) |
| asana | none yet; REST calls need the sandbox-off curl path in `cross-tool.md` | stub (`asana adapter not implemented yet`); needs `$ASANA_TOKEN` |

## Planning

`scripts/plan` lints and orders a repo's issues from `trk list --full`, the same on every tracker: see
[`planning.md`](planning.md).

## Adding an adapter

1. In `scripts/trk`, write a class with `list`, `status`, `capture_cmd`/`capture`,
   `complete_cmds`/`complete` and `change`, returning the normalized item (the `*_cmd(s)` methods build the
   command for `--dry-run`).
2. Register it in `ADAPTERS` under its prefix, replacing the `Stub`, and give its four steps real commands in `scripts/steps.json`.
3. Call external tools with `subprocess` and an argument list, never `shell=True`.
4. Add tests to `tests/test_trk.py` (mock `run`; record real output as fixtures first, see `tests/fixtures/gitlab/`), add `trackers/<tracker>.md` and its row in the table above, then bump the plugin version.
