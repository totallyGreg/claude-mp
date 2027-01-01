---
last_verified: 2026-12-12
sources:
  - type: plugin
    name: attache (ofo help, omnifocus-core 11.3.1)
    scope: house
---

# ofo intent map

What to run for a request, once Attache has routed it to OmniFocus. Every row is an `ofo` verb or an
`/ofo-*` command; JXA scripts are not a route (see "Legacy JXA" at the end). Run `ofo help` for flags.
`ofo` is on the Bash tool's PATH while Attache is enabled (`bin/ofo`); call it by name.
Naming: bare verbs act on tasks (`info`, `create`, `update`, …); other nouns are `ofo <noun> <verb>` (`project next`, `perspective show`, `bundle install Attache`); a plural noun lists (`projects stalled`, `perspectives`). Old names (`tag`, `tagged`, `stalled`, `plugin-install`, …) still work but aren't documented.
Keep output small: add `--brief` (id, name, status, project, flagged) or `--fields a,b,c` to any read verb, and filter with `--only-flagged`, `--only-tag NAME`, `--only-status next,available` instead of piping through jq. Heavy reads wait 60 s; `--timeout S` overrides.
`OFO="${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/ofo"`

## Queries (safe, no confirmation)

| Request | Run |
|---|---|
| Argument and return types of an Omni Automation class (`LanguageModel.Tool`, ...) | `rg` in `references/installed/omnifocus.d.ts`; live and filtered: `ofo api [filter]` (raw TypeScript text, OmniFocus 4.9+) |
| Install or update the Attache OmniFocus bundle (after a Claude plugin update, `ofo stats` shows `pluginWarning`, new Mac, work Mac) | `ofo bundle install Attache` (ships prebuilt: never `npm run build` outside a checkout). It opens the bundle; the user clicks Install, or Replace when the version is newer (an `@action` task). It reads no Plug-Ins folder and never quits OmniFocus. Then `ofo stats` and `ofo ai check --schemas` to confirm. If `ofo stats` shows `pluginCopiesWarning` (two Attache copies) or `staleOfoCore`, the user removes the extras in OmniFocus (Automation > Configure) |
| Check that an Attache AI action's model calls work, without clicking through its form (read-only, background) | `ofo ai check analyzeHierarchy --folder <name\|id> [--depth folders\|folders-projects\|complete]` prints per batch: level, prompt chars, error text or an answer summary; `verdict` and `frontmost` say whether it passed and whether the front app stayed put (`unchanged: null` = not measured). `ofo ai check --schemas` compiles every action's response schema inside OmniFocus with no model call: run it after each plug-in install; `probes` shows which number/boolean schema types this OmniFocus accepts. Other actions: `weeklyReview`, `dailyReview`, `monthlyReview` (first Area in the System Map), `horizonsReview`, `processInbox` (first inbox item), `discoverSystem`, `reviewAssist --project <id>`, `analyzeSelected [--project <id>]` (first open task, else the first inbox task); each reports `answer.keys/chars`, and an empty or key-less answer fails the batch |
| Send changes to other machines now, "sync OmniFocus" | `ofo sync`, once after a set of changes; it waits and reports a failed sync |
| Snapshot, "how's my system" | `ofo stats`, then `ofo health` or `/ofo-health` for detail |
| Today / flagged / overdue / due soon | `ofo list today\|flagged\|overdue\|due-soon [N]` or `/ofo-today`, `/ofo-overdue` (`flagged` and `inbox` list every remaining task, Blocked ones too; `--only-status next,available` narrows) |
| What becomes available soon (deferred) | `ofo list deferred-soon [N]` (default 7 days, soonest first) |
| Projects on hold | `ofo projects on-hold` (id, name, folder) |
| Inbox | `ofo list inbox` or `/ofo-inbox` |
| Waiting for / someday-maybe | `ofo list waiting-for`, `ofo list someday-maybe` |
| Stalled / neglected / due for review | `ofo projects stalled [--days N]`, `ofo projects neglected`, `ofo projects review` |
| Flagged projects | `ofo projects flagged` (active only; id, name, folder, dueDate, taskCount) |
| Prepare a project for its review (interval, days since the last review, next step or none, groups, tasks untouched for a year, audit findings) | `ofo project digest <id\|name> [--prs]`: one read instead of `info` + `project tasks` + `project audit`. Age is data for the reviewer, not a finding. Then `ofo project mark-reviewed <id>` and, when the interval no longer fits, `ofo project update <id> --review-every N <unit> --next-review YYYY-MM-DD` |
| How many reviews fall in each coming week (is the load keepable?) | `ofo projects review --load [--weeks N]`: `weeks:[{week,n}]`, `overdue`, `steadyPerWeek`, `noInterval`; repeats each project at its interval. To see who is due: `ofo projects review [--before ISO]` |
| Which projects newly came due at session start | `scripts/handoffs` (`reviewDue:{n, newly:[{id,name,days}], older}`: due in the last 7 days named, the rest counted) |
| A project's tasks | `ofo project tasks <id\|name>` (remaining tasks in order, with dates; add `--brief`) |
| A project's next task | `ofo project next <id\|name>`: the first Next/Available task in order, compact, with its `doneWhen` lines |
| What in a project no longer matches reality (round close) | `ofo project audit <id\|name>`: finished groups still open, a stale Now, waits on closed tasks, doubled sections, whose-move tags, duplicates, each with a fix when one is safe; `--prs` adds merged pull requests; `notChecked` lists what was skipped. Changes nothing |
| A task's done criteria | `ofo info <id> --fields id,name,doneWhen` (`doneWhen`: the note's `Done when:` lines) |
| Everything active in one snapshot (with notes, capped) | `ofo dump [--notes] [--limit N]` (no cap by default; a cut list says `truncated: true` and `totalTasks`) |
| A task's children and its action group | `ofo info <id> --fields id,name,children,parent` (children: id, name, taskStatus; parent null outside an action group) |
| A project's fields (status, folder, sequential, completeWithLastAction) | `ofo info <project id>` (also `statusCounts`, tasks by status, and `droppedTasks`: id, name) |
| Completed recently | `ofo completed [--since <date|today>] [--until <date|today>] [--by-tag] [--projects]`, `ofo end-of-day --markdown` for the daily note; add `--exclude-routine [--exclude-tag NAME]...` to drop tasks and projects tagged `Routine🔁` (recurring checklists; tag only, a repeat rule alone does not count; `Maintain♾️` upkeep work stays; `--exclude-tag` is repeatable and overrides; a missing tag warns `routine tag Routine🔁 not found; nothing excluded`) |
| Dropped in a window | `ofo dropped [--since <date>] [--until <date>] [--exclude-routine]`: tasks and projects with their own `dropDate` in the window (tasks dropped only via their project or folder are not listed) |
| The day's history for the daily note ("end of day", completed tasks and projects as structured data) | `ofo end-of-day [--date YYYY-MM-DD] [--json\|--markdown\|--print] [--vault NAME]` reads: `--json` is the record (`wins`, `completed_count`, `projects_completed`, `dropped_count`, `projects_dropped_count`, `closed`), `--print` shows what `--write` would leave in the note. `--write [--create]` writes through the archivist's `vault-write` (keys replaced in place, `## 🌒 Evening Wind Down` merged, reruns change nothing, a human Summary / Ran overnight / Needs you tomorrow / Usage is kept unless `--summarize` or `--agent-summary` replaces the Summary callout; `--create` makes a missing note from the 🌄 New Day template). Routine = tasks or projects tagged `Routine🔁`, and tasks inside such a project or a copy of one (tag only; `Maintain♾️` and repeating items count as real work; `--exclude-tag NAME` repeatable): left out everywhere; if the tag does not exist yet, nothing is excluded and a warning line says so. `--summarize` puts a headline and up to three highlights from Apple's on-device model (`/usr/bin/fm`, prompted from the record only) in the `> [!ai]- Summary · by: Apple Foundation Models` callout; if fm fails it says `AI unavailable: <error>` and the write still lands. `--agent-summary FILE [--agent-name NAME]` appends the caller's own markdown (the calling agent's analysis) inside that callout under `> **NAME:**` (default `agent`). With either flag the callout is replaced as a whole (fm output varies, so a rerun may rewrite it); without them it is kept untouched and a rerun stays "nothing: already up to date". Print first, then write; always name the vault |
| The week's numbers for the weekly note ("weekly review", the backstop for days without a daily note) | `ofo weekly-review [--week YYYY-Www \| --date YYYY-MM-DD] [--json\|--print] [--write [--create]] [--vault NAME]` reads: `--json` is the record (`completed_count`, `dropped_count`, `projects_dropped_count`, `projects_completed`), `--print` shows the four keys as `--write` would leave them. `--write` writes through `vault-write`, replaces exactly those four frontmatter keys in place, touches no body text, and a rerun changes nothing. The week note (`500 ♽ Cycles/530 🗓 Weeks/YYYY-Www.md`) is made from the `🗓 New Week` template only with `--write --create` (Month/Quarter/Year and `journal-date`/`journal-start-date` from the Monday, `journal-end-date` the Sunday, not from today); without `--create` a missing note is an error. Range = the note's `journal-start-date`..`journal-end-date` inclusive (ISO Monday..Sunday when missing, said on stderr). Same routine rule as `end-of-day` (`Routine🔁` on tasks and projects; `--exclude-tag NAME` repeatable; warning line when the tag is missing). A completed project counts as a project, not also a task; `dropped_count` is tasks whose own drop date is in the week. Print first, then write; always name the vault |
| Attache's current focus and next task (session start, each round) | `ofo perspective show "Attache: Current"`: fixed across all projects, items in the user's order, each with a `project` field. The focused project is the first flagged project in the perspective's order: `ofo projects flagged`, then the first item whose `project` is one of them (several may be flagged; perspective order breaks the tie). Its tasks are the items in that project. None in the perspective: say so and ask |
| Search, or "is this already captured?" | `ofo search "<terms>" [--project NAME]`, `ofo similar "<name>"` |
| Tasks with a tag | `ofo list tagged "<tag>"` or `/ofo-tagged`. Every tag argument (`--tags`, `--add-tag`, `list tagged`, `--tag`) takes a tag ID, an `omnifocus:///tag/` link or a name; prefer the ID because names change; an unknown tag is an error, never skipped |
| Task or project details, pasted `omnifocus://` link | `ofo info <id\|url>` or `/ofo-info` |
| Folder structure | `ofo folders --with-projects` |
| Unclear task names (low clarity) | `ofo clarity`, then `/ofo-expound` |
| Habits / project sweep | `/ofo-analyze-habits`, `/ofo-analyze-projects` |
| A custom perspective's contents | `ofo perspective show "<name>" [--id ID]` |
| End of day (preview, summary, write to the daily note) | `/ofo-end-of-day [YYYY-MM-DD]` |
| Weekly review (walks the Weekly Review checklist; ticks only what you confirm) | `/ofo-weekly-review [YYYY-Www]` |
| End of day or the weekly numbers without Claude (OmniFocus Automation menu / toolbar, Siri "Attache End of Day", Type to Siri) | One-time setup `ofo trigger install`, then `attache-trigger end-of-day` / `attache-trigger weekly-review` (the launcher those triggers run; same `ofo ... --write` as the slash commands plus `--create`, `--keep-summary` so a rerun changes nothing) |

## Writes (classify with Write Safety first)

| Request | Run |
|---|---|
| Capture a task | search first, then `ofo create --name … --project … --tags … --note …` (see the capture procedure in the agent) |
| A repeating task | `ofo create --name … --repeat RRULE [--repeat-type T] [--anchor A]` (one call) |
| Several tasks at once | one `ofo create` with a JSON array on stdin |
| Children under a task, sequential group | `ofo create --parent <id>` (×N), then `ofo update <id> --sequential` |
| Capture a task in a given spot | `ofo create --name … --project … --top` (or `--bottom`, `--before <id>`, `--after <id>`; default last); the reply's `order` is the resulting sibling order |
| Reorder tasks in a project | `ofo move <id> --before\|--after <id>` or `--top\|--bottom` |
| Group tasks under an action group | `ofo create --name <group> --project …`, then `ofo move <ids> --parent <groupId>`, then `ofo update <groupId> --sequential\|--parallel` |
| Project | `ofo project create --name … --folder …\|--root --sequential\|--parallel --review-every N <unit>` |
| Start a project from a template | `ofo project create --template <id\|name> --fill "NAME=value" …` (`--folder` or `--root` overrides the template's `$FOLDER=`; one of them is needed when it has none); an error lists the names it still needs, `unfilled` lists names left in tasks |
| A group that closes itself when its last child is done | `ofo update <groupId> --complete-with-last-action` (`--no-complete-with-last-action` undoes; a task with no children is an error) |
| Change a project (status, folder, type, review, append to its note, complete with last action) | `ofo project update <id> …` (`--note-append TEXT`, `--complete-with-last-action` / `--no-complete-with-last-action`), `ofo project mark-reviewed <id>` |
| Edit a task, append to its note, tags | `ofo update <id> --note-append …`, `ofo update <id> --add-tag/--remove-tag`, `--flagged`/`--unflag` |
| Rewrite one section of a note (Now, Next) | `ofo update <id> --note-section Now --text "…" [--create]`, same on `ofo project update <id>`; only that section changes, links and bold elsewhere stay |
| Change a note `ofo` refuses (item selected in OmniFocus, or an open approval) | wait, or ask the user; `--force` only when they asked for that edit |
| Publish a plan as a project | `/ofo-plan [file]` |
| Work through an AI Agent project | `/ofo-work [project]` |
| Change Attache's focus | Don't re-point the perspective: it is fixed. Flag the new project and unflag the old: `ofo project update <id> --flagged` / `--unflag` (confirm with the user) |
| Complete / drop (guard asks, except completing an `@agent` task with no open subtasks) | `ofo complete <id>`, `ofo drop <id>` |
| Done, now waiting for an answer (guard asks) | `ofo complete <id> --await ["NAME"]`: adds the follow-up first, tagged `@waiting` (`--tag` overrides) and linked back, then completes |
| Delete one task for good (guard asks; prefer drop) | `ofo delete <id> [--force]`: tasks only, never projects, folders or tags |

## Gaps (file friction, don't script around them)

- `ofo info <project>` returns null folder/type/status.

## System Map (lazy context)

The Attache plugin keeps a map of the user's tags and folders in a task note. Read it only for coaching,
health or capture work that needs the user's real tag names: `ofo search "Attache System Map"`, then
`ofo info <id>` and parse `.note` as JSON. Use `tags.categories.{contexts,people,status,duration,schedulingContext,energy}`
and `structure.topLevelFolders`. Derive the duration model from `tasks.dataQuality.percentWithDuration`
(>50% native estimates, <20% with duration tags = tags, else mixed). If it is missing or unparseable,
say so and suggest "Attache: System Setup" in OmniFocus; `ofo system-map` inspects or refreshes it.

Tag roles: published code names a role, the System Map holds the user's tag ID. Roles: `@feedback`, `@agent`,
`@review`, `@action`, `@waiting` (map keys `feedbackTag`, `agentTag`, `reviewTag`, `actionTag`, `waitingTag`). Any tag argument takes
`@<role>` (`ofo list tagged @feedback`, `ofo create --tags @agent`). An unset role is an error that names the fix:
`ofo system-map --set feedbackTag=<tag id, link or name>` (resolves to the tag's ID; `--refresh` keeps it).
`ofo system-map --show` lists the roles with their IDs and current tag names.
`@review` is an approval: `ofo` refuses it unless the note opens with the decision block (`docs/reference/note-template.md` § Approvals).
A renamed tag: `ofo tags --check-links <file|folder>` lists markdown links whose text no longer matches the tag's live name.

## Legacy JXA

`gtd-queries.js` and `manage_omnifocus.js` predate ofo; every query they offered now has an ofo verb above.
`manage_omnifocus.js bulk-create --json-file` remains the documented escape hatch for a whole project
with nested action groups in one round trip. Anything else that seems to need JXA is an ofo gap.
