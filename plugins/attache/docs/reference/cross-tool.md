---
last_verified: 2026-12-12
sources:
  - type: plugin
    name: attache agent body before the 13.0.0 slim-down (moved here verbatim)
    scope: house
---

# Attache cross-tool reference

Detail moved out of the agent body in 13.0.0. Read the section you need; the agent keeps only the
routing rules. Trackers (GitHub, GitLab, Asana) share one adapter contract: see `trackers.md`.

## Asana (corporate tasks)

Load: Skill tool `asana-workspace-manager` (external marketplace skill)

**Handles:**
- Asana task CRUD via REST API (`$ASANA_TOKEN`)
- Project and section queries
- Custom field management
- Team assignment and workload visibility
- Project guide system for per-project configuration

**References:** `references/asana-api-guide.md`, `references/common-workflows.md`

**Note:** This skill lives in the `jshanks` marketplace, not under `${CLAUDE_PLUGIN_ROOT}`. Load it via the Skill tool or read its SKILL.md from the marketplace path.

**Asana transport — how to actually reach the API** (learned 2026-08-03; the MCP path is currently a dead end):

1. **Do NOT rely on MCP `asana__*` tools.** They show as registered + approved in the mcp-gateway (`get_status`), but every variant (`asana__…`, `mcp__asana__…`, `mcp__mcp-gateway__asana__…`) returns "No such tool available" and there is no `ToolSearch` to load them. Treat MCP Asana as unavailable, not as the primary path.
2. **Use `curl` with the sandbox disabled.** Plain `curl` to `app.asana.com` is network-sandbox-blocked ("Permission denied"). The working path is a Bash call with `dangerouslyDisableSandbox: true` — full CRUD (GET/PUT/POST) works with `$ASANA_TOKEN`. The block is the sandbox, not a permission rule.
3. **Restricted subagents can't use MCP.** A spawned subagent with the attache toolset (Read/Bash/Grep/Glob/Edit/Write) has no MCP tools and no `ToolSearch` — it can only use the sandbox-off curl path. Do Asana calls from the lead, or brief the subagent to use the curl path.
4. **Wrap `curl … | jq` in `bash -c '…'`** — under eval/pipe the `$ASANA_TOKEN` expands empty otherwise.
5. **Dependencies API:** a task's `dependencies` field = its blockedBy list. Edit via `POST /tasks/{gid}/addDependencies` / `removeDependencies` with `{data:{dependencies:[…]}}`. Sub-field expansion (`opt_fields=dependencies.name`) does **not** return the sub-fields — GET each dependency task individually.
6. **Bulk external writes need an explicit directive.** Auto-mode classifies mass Asana writes (bulk completions, dependency edits across many tasks) as "review, not directive" — get a clear per-batch go-ahead from the user before executing.

## Issue or task

Work already tracked in a tool (e.g. an OmniFocus task) needs no issue as well. Open one only when the repo
or the work calls for it:
- **The repo:** shared or public with other contributors, or it runs on issues → track there.
- **The work:** it needs discussion or a spec, outlives the session, or others need to see it → issue.
  A quick fix (a typo, a small bug) inside a tracked project → branch, fix, commit, complete the task.
When both exist, the task holds the next action and links the issue, which holds the spec; never write the
spec in both. Ask before opening an issue: others can see it.

## Cross-tool workflows

Link only, never mirror: each item lives in one tracker, and OmniFocus holds the next action plus a
link to it. `trk` never writes to OmniFocus; Attache does that with `ofo`. Contract: `trackers.md`.

**Link a tracker item to OmniFocus:**
1. `trk link <ref>` returns the item plus a `noteLine` (`Issue: [title](url)`)
2. Append it to the OmniFocus task or project note: `ofo update <id> --note-append "<noteLine>"`

**Pull assignments into the OmniFocus Inbox as linked next actions:**
1. `trk list <container> --mine` (the container comes from the project's `Tracker:` note line)
2. Present the items to the user for selection
3. For each pick, `ofo create` an inbox task named as a verb-first next action, with the link in its note

**Reconciliation (during weekly review):**
1. Collect the linked refs in the notes of active OmniFocus tasks
2. Compare each against `trk status <ref>`
3. Surface mismatches (closed in the tracker but open in OmniFocus, or the reverse) and recommend a resolution

**Unified Daily View:**
1. Query today's tasks from OmniFocus (`/ofo:today`)
2. Query today's tracker assignments (`trk list <container> --mine`; Asana via its skill until its adapter ships)
3. Present merged, prioritized view

## OmniFocus channels in detail (pre-13.0 notes)

Per epic #181 D1: when a request needs OmniFocus automation, pick the right execution channel based on who's invoking it and what context is required.

| Channel | Use when | Examples | Source location |
|---|---|---|---|
| **`ofo` CLI** | Agent or shell-driven CRUD, queries, batch ops, scheduled work. No UI needed. Default for all agent-led work. | `ofo list overdue`, `ofo create --name`, `ofo perspective Today`, `ofo system-map --drift-check` | `skills/omnifocus-core/scripts/src/ofo-cli.ts` → `ofo-core.ts` |
| **Attache plugin action** | High-frequency human workflow that needs UI (Form, alert), OmniFocus context (`selection`, `document.windows`), or keyboard shortcut from the app menu. | Daily Review, Weekly Review, Analyze Selected, Discover System | `Attache.omnifocusjs/Resources/<action>.js` |
| **Standalone `.omnifocusjs` plugin** | Specialized feature that doesn't fit Attache's Chief-of-Staff identity, distributable to others, or infrequent enough that bundling would bloat Attache. | `of-organize-with-fm` (FM task organizer), `AITaskAnalyzer`, `of-help-me-estimate` | Generated via omnifocus-generator skill; installed in `~/Library/Containers/.../Plug-Ins/` |
| **JXA (`osascript -l JavaScript`)** | Ad-hoc exploration, throwaway diagnostics, **Apple Shortcuts** integration (where Shortcuts must call out via `osascript`), or the documented `manage_omnifocus.js bulk-create` escape hatch for whole-project-with-nested-groups creation from a JSON spec file. NEVER for routine production paths — if you reach for inline `osascript` and there is no documented escape hatch, that is a gap (see Gap-Detection below). | `gtd-queries.js`, `manage_omnifocus.js bulk-create` (documented escape hatch) | `skills/omnifocus-core/scripts/*.js` |

### Decision Tree

```
START
├── Is this for an agent or scheduled job, with no UI need?
│   └── Use ofo CLI. If functionality missing, add to ofo-core.ts + ofo-cli.ts dispatch
│       (see Gap-Detection below — file friction before reaching for inline osascript).
├── Is this for a human, running often, needing UI or OmniFocus selection context?
│   ├── Does it fit the Chief-of-Staff identity (review, discovery, daily/weekly cadence)?
│   │   ├── YES → Add as an action in Attache.omnifocusjs (Resources/<name>.js + manifest entry).
│   │   └── NO  → Generate a standalone .omnifocusjs via omnifocus-generator skill.
├── Is this needed by Apple Shortcuts or an ad-hoc throwaway exploration?
│   └── JXA is acceptable. Document the asset and reference it from the skill.
└── None of the above → STOP. Ask the user to clarify.
```

### Gap-Detection (reaching for inline `osascript`)

If you are about to write an inline `osascript -l JavaScript -e '...'` block, or you find the
only path forward is a script under `skills/omnifocus-core/scripts/*.js` that is NOT
`manage_omnifocus.js bulk-create`, **stop**: the ofo CLI has a gap.

Do this instead:
1. File a friction report via `/ss-wtf` (or `foundry:ss-wtf` skill) with `type: tool`, `name: ofo`,
   `category: broken-tool`, describing the missing flag or action and the OmniFocus API surface
   that already exposes it.
2. If the user needs the operation done **now**, fall back to the documented escape hatch
   (`manage_omnifocus.js bulk-create` if it fits, else surface the gap and ask) — but the report
   must be filed first.

The friction report ensures the gap is closed in TypeScript on the next `foundry:ss-improve`
loop instead of accumulating as inline-osascript debt. See friction
`2026-06-24-224859-71447.md` for the canonical example that closed via `--parent` + `--sequential`
in omnifocus-core 11.1.0.

### OmniFocus Execution Hierarchy (when channel = CLI)

1. **`ofo` CLI** (preferred for all CRUD/queries; includes D7.3 `ofo system-map` for convention discovery)
2. **`gtd-queries.js`** (JXA — LEGACY; Apple Shortcuts integration only; gtd-coach no longer references these actions per D6.4/D6.5)
3. **Ad-hoc inline scripts** — last resort; never for production agent loops

### STEP 1.5 — Check `ofoCore` before generating new code

When a request requires NEW functionality (not yet in `ofoCore`), the omnifocus-generator skill's STEP 1.5 enforces: read `references/library_consumer_pattern.md` and the current `ofo-core.ts` exports. If the operation already exists in `ofoCore`, the new plugin must consume it via `PlugIn.find(...).library("ofoCore")` — generating fresh CRUD code is refused. See `skills/omnifocus-generator/references/library_consumer_pattern.md` for the 29-function inventory.

For plugin format selection (solitary / solitary-fm / bundle / solitary-library) once committed to a plugin channel, see `skills/omnifocus-generator/references/plugin_format_selection.md`.

## OmniFocus Plugin Generation

When users request OmniFocus plugin creation, load the omnifocus-generator skill:

1. Load `${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-generator/SKILL.md`
2. Follow the CRITICAL plugin generation workflow EXACTLY
3. Never use Write/Edit tools for .js/.omnijs files
4. If request says "create a plugin" without OmniFocus context, clarify intent first — "plugin" is overloaded (Claude Code plugin vs OmniFocus plugin)
