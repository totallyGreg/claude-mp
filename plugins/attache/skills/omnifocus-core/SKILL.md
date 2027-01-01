---
name: omnifocus-core
description: |
  This skill should be used when querying OmniFocus data, managing tasks, running GTD diagnostics, or configuring perspectives. Triggers when user asks "show tasks", "overdue items", "check inbox", "stalled projects", "waiting for list", "someday maybe", "GTD health check", "AI Agent tasks", "publish plan to OmniFocus", "set up perspectives", "perspective inventory", "configure perspective", "quick stats", or "missing perspectives". Also triggers when the user pastes an `omnifocus://` URL — parse the entity type and ID from the URL, then use `/ofo:info` with that URL to look it up directly.

  Do NOT trigger for: "create OmniFocus plugin" (use omnifocus-generator skill), "analyze my system" or "discover my patterns" (use attache-analyst skill), pure GTD methodology questions (use gtd-coach skill).
license: MIT
metadata:
  version: 11.22.0
  author: totally-tools
compatibility:
  platforms: [macos]
  requires:
    - OmniFocus 3 or 4
    - macOS with automation permissions
---

# OmniFocus Core

Stateless data access layer for OmniFocus — task CRUD, queries, perspectives, and reporting.

## Skill Architecture

| Skill | Focus | Handoff |
|-------|-------|---------|
| **omnifocus-core** (this) | Task CRUD, queries, perspectives | — |
| **omnifocus-generator** | OmniFocus plugin/script generation | "Create OmniFocus plugin" → defer |
| **attache-analyst** | System learning, AI coaching, metrics | "Analyze my system" → defer |
| **gtd-coach** | Pure GTD methodology coaching | "What makes a good next action?" → defer |

## ofo CLI (Preferred for All Operations)

The `ofo` CLI executes Omni Automation scripts directly inside OmniFocus via script URLs. **Use ofo for all task CRUD and queries.**

```bash
scripts/ofo info <id-or-omnifocus-url>       # Task/project details (a project: statusCounts, droppedTasks)
scripts/ofo complete <id-or-omnifocus-url>   # Mark task complete
scripts/ofo complete <id> --await ["NAME"]     # Complete it and leave a linked follow-up tagged @waiting in the same project
scripts/ofo drop <id-or-omnifocus-url>       # Drop single occurrence (recurrence continues)
scripts/ofo drop <id-or-omnifocus-url> --all # Drop all occurrences (stops repeating)
# drop refuses to end the last action of a project that completes with its last action; --force overrides
scripts/ofo health                           # System health: inbox, overdue, flagged (single call)
scripts/ofo create --name "Task" --project "Work" --due 2026-12-31
scripts/ofo create --name "Subtask" --parent <id|url>  # Nest under existing task (action-group child)
scripts/ofo create --name "First" --project "Work" --top  # Place it: --top, --bottom (default), --before <id>, --after <id>; returns order
scripts/ofo update <id> --name "New name" --flagged
scripts/ofo update <id> --sequential                 # Make children run sequentially (action group)
scripts/ofo update <id> --complete-with-last-action  # Group closes with its last child (--no-… undoes); needs children
scripts/ofo update <id> --parallel                   # Make children run in parallel
scripts/ofo update <id> --note "text"                # Replace task note entirely
scripts/ofo update <id> --note-append "text"         # Append text to existing note
                                             # Notes in the task template (Outcome:, Now:, …) are written as rich text:
                                             # bold labels, a blank line between fields, URLs as links (needs plug-in 2.43.0+,
                                             # OmniFocus 4.8.11+). --plain-note opts out (create, update, project update).
scripts/ofo update <id> --project "Project Name"     # Move task to a project
scripts/ofo update <id> --project inbox              # Move task back to inbox
scripts/ofo update <id> --repeat FREQ=DAILY          # Set/change repeat (keeps type, anchor, catch-up); "clear" removes it
scripts/ofo update <id> --repeat-type FromCompletion --anchor DeferDate  # Regularly|FromCompletion|None; DeferDate|DueDate|PlannedDate
scripts/ofo search "meeting"                 # Search active tasks by name/note
scripts/ofo search "review" --project "Misc Financial"  # ...within one project
scripts/ofo project audit <id|name> [--prs]   # What no longer matches reality (finished groups, stale Now, waits on closed tasks, tags, duplicates); changes nothing
scripts/ofo project digest <id|name> [--prs]  # A project review in one read: interval, days since review, next step, groups, untouched tasks, audit findings
scripts/ofo projects review --load [--weeks N]  # Reviews per coming week at the current intervals (overdue, steadyPerWeek)
scripts/ofo similar "monthly review"          # Active tasks with similar names (duplicate check); --id <id>, --min 0.5
scripts/ofo project update <id> --review-every 2 weeks --next-review 2026-11-24  # Review interval; stagger next review dates
scripts/ofo project update <id> --single-actions        # Make a single-action list (--not-single-actions undoes)
# Date flags take YYYY-MM-DD as local midnight (or a full ISO timestamp)
scripts/ofo list inbox                       # List inbox tasks
scripts/ofo list today                       # Flagged + due today + planned today
scripts/ofo list overdue                     # Past due date
scripts/ofo list flagged                     # Flagged remaining tasks, Blocked included (no project roots)
scripts/ofo list due-soon [N]               # Tasks due within N days (default 7)
scripts/ofo update <id> --add-tag "Tag" --remove-tag "Other"  # Granular tag manipulation (tag args: ID, omnifocus:///tag/ link or name; prefer the ID)
scripts/ofo update <id> --capture question      # Capture pipeline shortcut
scripts/ofo tags                             # Full tag hierarchy as JSON
scripts/ofo tags --check-links <file|folder> # Tag links in markdown whose text no longer matches the live name (reads only)
scripts/ofo perspective-list                 # All perspective names
scripts/ofo perspective rules                # All custom perspectives with resolved filter rules
scripts/ofo perspective rules "Name"         # Single perspective filter rules (IDs → named links)
scripts/ofo perspective set --name "View" --rules '[...]'  # Set perspective filter rules
scripts/ofo completed --since today [--by-tag]   # Today's completions (JSON)
scripts/ofo end-of-day --markdown              # The day's history formatted for the daily note
scripts/ofo completed --since today --exclude-routine [--exclude-tag NAME]  # Drop tasks carrying the routine tag (default Routine🔁; --exclude-tag repeatable)
scripts/ofo completed --since <date> [--until <date>] [--projects] [--exclude-routine]  # Tasks (and projects) completed in a window
scripts/ofo dropped [--since <date>] [--until <date>]  # Tasks and projects dropped in a window (own dropDate only)
scripts/ofo end-of-day [--date YYYY-MM-DD] [--json|--markdown|--print] [--write [--create]] [--vault NAME] [--summarize [--keep-summary]] [--agent-summary FILE [--agent-name NAME]]  # The day's history for the daily note (write goes through vault-write); --summarize / --agent-summary fill the Summary callout
scripts/ofo weekly-review [--week YYYY-Www | --date YYYY-MM-DD] [--json|--print] [--write [--create]] [--vault NAME]  # The week's numbers into the weekly note's frontmatter (write goes through vault-write; --create makes a missing note from the New Week template)
scripts/ofo trigger install [--print] [--open] [--dev|--no-dev]  # Outside-Claude triggers: copies scripts/attache-trigger to ~/.local/bin, builds and signs the Shortcuts "Attache End of Day" / "Attache Weekly Review" into ~/Library/Caches/ofo/shortcuts/, prints the `open` commands (one click each); --dev points the launcher at this ofo through ~/.config/attache/trigger.env (test before release), --no-dev undoes it; the OmniFocus Automation menu and Siri then run the same ofo command as Claude
scripts/ofo dump                             # Snapshot JSON: all active tasks (--limit N, --notes), projects, perspectives
scripts/ofo stats                            # Counts: inbox/flagged/overdue/projects/tasks/reviewOverdue/plannedToday/withEstimate;
                                             # pluginWarning when the installed Attache plug-in is older than the source
```

**Prerequisites:** OmniFocus running + external scripts enabled. First command triggers a one-time approval dialog.

## JXA Diagnostics (Advanced Queries)

**GTD diagnostics** via `scripts/gtd-queries.js` — for queries not yet covered by ofo:
```bash
osascript -l JavaScript scripts/gtd-queries.js --action system-health
osascript -l JavaScript scripts/gtd-queries.js --action stalled-projects
osascript -l JavaScript scripts/gtd-queries.js --action waiting-for
osascript -l JavaScript scripts/gtd-queries.js --action someday-maybe
osascript -l JavaScript scripts/gtd-queries.js --action recently-completed --days 7
osascript -l JavaScript scripts/gtd-queries.js --action neglected-projects --threshold 30
osascript -l JavaScript scripts/gtd-queries.js --action ai-agent-tasks
osascript -l JavaScript scripts/gtd-queries.js --action repeating-tasks --days 90
osascript -l JavaScript scripts/gtd-queries.js --action analyze-projects --threshold 30
osascript -l JavaScript scripts/gtd-queries.js --action folder-structure
```

**Action groups via ofo:** build N children with `ofo create --parent <id>` (UUID or `omnifocus://` URL), then `ofo update <id> --sequential` to flip the parent. Replaces the legacy `manage_omnifocus.js bulk-create` workflow for the common case.

**Legacy:** `scripts/manage_omnifocus.js` retained only for whole-project-with-nested-groups creation from a single JSON file. All other commands covered by ofo CLI.

## Perspectives

**Principle: Perspectives over scripts.** Prefer codifying perspectives as the query engine over creating new plugin actions.

```bash
scripts/ofo perspective-list                        # List all perspective names
scripts/ofo perspective show "Completed Today"           # Query perspective contents
scripts/ofo perspective rules                       # All custom perspectives + archivedFilterRules
scripts/ofo perspective rules "Dashboard"           # Single perspective rules
scripts/ofo perspective set --name "View" --rules '[...]'  # Write filter rules
```

**Perspective structure:** Set via OmniFocus UI (Perspectives → Edit → Structure).
- **Flexible** — flat list; best for "what's next" scanning across projects
- **Organized** — grouped + sorted; best for categorical review

Perspectives must be created manually in OmniFocus Pro — the API has no constructor.

See `references/perspective_templates.md` for 8 canonical GTD perspective JSON configs.
See `references/perspective_creation.md` for the guided configuration workflow.

## Script Conventions

- **Prefer ofo CLI** for task CRUD: `scripts/ofo <command>`
- **Single-action pattern**: One call = one pasteboard round-trip = reliable results
- **Commands use `${CLAUDE_PLUGIN_ROOT}`**: `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/`
- **Smoke test before version bump**: `bash scripts/test-queries.sh`
- **Editing ofo behavior**: `ofo-core.ts` is the one shared `ofoCore` library used by BOTH the CLI and the native Attache plugin actions. After changing it, run `npm run build && npm run deploy` to recompile both downstream artifacts. See `../../CONTRIBUTING.md` → "Adding a New ofo Action" for the full registration footprint (types union, dispatch, `build-attache.sh` footer + `EXPECTED_FNS`, CLI).

## Execution Hierarchy

1. **ofo CLI** (preferred): `scripts/ofo <command>`
2. **gtd-queries.js** (JXA diagnostics only): `osascript -l JavaScript scripts/gtd-queries.js --action <action>`
3. **manage_omnifocus.js** (legacy — bulk-create only): `osascript -l JavaScript scripts/manage_omnifocus.js bulk-create --json-file <path>`

## Reference Documentation

- **Installed-app export (source of truth for the API):** `references/installed/` (`api.md`, `change-logs.md`, `help-chapters.md`, `shortcuts-actions.md`, and `omnifocus.d.ts` with full argument and return types), generated from the OmniFocus app bundle and, for `omnifocus.d.ts`, from `ofo api` in the running app. Each file's header names the OmniFocus version and build. If the installed app is newer than that header (`defaults read <app>/Contents/Info CFBundleShortVersionString`), run `mise run attache:of-reference` first; it prints what changed. The web pages below come second, and the hand-made references after them.
- **[Official OmniFocus API](https://omni-automation.com/omnifocus/OF-API.html)** - Canonical API reference
- `references/ofo_intent_map.md` - Which `ofo` verb or `/ofo-*` command answers a request
- `references/api_reference.md` - Local quick lookup tables
- `references/jxa_guide.md` - Command-line automation
- `references/gtd_guide.md` - GTD-to-OmniFocus mapping
- `references/perspective_creation.md` - Guided configuration (v4.2+)
- `references/perspective_templates.md` - 8 canonical GTD perspective JSON configs
- `references/omnifocus_url_scheme.md` - Quick capture and linking
- `references/omnifocus_api.md` - Full API specification
- `references/omni_automation_api_mapping.md` - JXA vs script URL API differences
- `references/database_schema.md`, `references/workflows.md`
- `references/troubleshooting.md` - Permission issues, common errors, debugging
