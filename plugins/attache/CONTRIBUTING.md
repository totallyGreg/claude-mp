# Contributing to omnifocus-core

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                  Attache.omnifocusjs                             │
│           (consolidated plugin — installed in OF)                │
│  Core layer: ofoCore (dispatch, normalizeTask, CRUD, stats)     │
│  Analytics: taskMetrics, projectParser, folderParser, etc.      │
│  AI Actions: dailyReview, weeklyReview, analyzeSelected, etc.   │
└──────────┬──────────────────────────────────────────────────────┘
           │ PlugIn.find("com.totallytools.omnifocus.attache").library("ofoCore")
     ┌─────┴─────────────────────┐
     │                           │
┌────▼──────────────────┐  ┌────▼────────────────────────────────┐
│  ofo-stub.js (stable) │  │  Attache Actions (built-in)          │
│  calls dispatch(args) │  │  Load ofoCore via this.plugIn         │
└────┬──────────────────┘  │  Apple Intelligence + OmniFocus UI    │
     │                     └─────────────────────────────────────┘
┌────▼──────────────────┐
│  ofo-cli.ts           │
│  Claude Code skills   │
│  and commands         │
└───────────────────────┘
```

The omnifocus-core plugin uses two execution contexts:

### 1. ofo CLI → TypeScript Plugin Library

All OmniFocus mutations and queries run through the installed Attache plugin.

```
ofo <command> [args]
  ↓
scripts/ofo (bash thin wrapper)
  ↓
node build/ofo-cli.js (TypeScript CLI — arg parsing, URL construction)
  ↓
omnifocus://localhost/omnijs-run?script=<stub>&arg=<json>
  ↓
ofo-stub.js → PlugIn.find("com.totallytools.omnifocus.attache").library("ofoCore").dispatch(args)
  ↓
Library returns result → Stub writes JSON to Pasteboard
  ↓
CLI polls pasteboard, outputs JSON to stdout
```

**Source files** (TypeScript, in `scripts/src/`):
- `ofo-core.ts` — 17 named action handlers exposed as library functions plus thin `dispatch()` router
- `ofo-types.ts` — Shared `OfoAction` union + `OfoArgs`/`OfoResult` interfaces (CLI only)
- `ofo-cli.ts` — Argument parsing, URL construction, pasteboard polling
- `ofo-stub.js` — Stable script sent via URL (approved once, never changes)
- `ofo-contract.d.ts` — Shared ambient type contract (OfoTask, OfoArgs, OfoResult)
- `ofo-core-ambient.d.ts` — Ambient type declarations for the plugin build
- `attache/*.ts` — 10 Attache library source files (compiled to IIFE JS)

**Build outputs** (in `scripts/build/`):
- `Attache.omnifocusjs/` — Consolidated plugin bundle installed in OmniFocus (in `../../attache-analyst/scripts/build/`; **committed**, see "Shipping the plug-in")
- `ofo-cli.js` — Compiled CLI
- `ofo-stub.js` — Copied from src

### 2. JXA Library (read-only diagnostics)

`scripts/gtd-queries.js` + `scripts/libraries/jxa/` — JavaScript for Automation via `osascript`. Used for read-only diagnostic queries (system-health, stalled-projects, repeating-tasks).

## Naming ofo commands

Decided 2026-12-23 ([#300](https://github.com/totallyGreg/claude-mp/issues/300)). Every new verb follows this; `src/verbs.ts` holds the mapping and `src/verbs.test.mjs` pins it.

1. **Bare verbs act on tasks**, the default noun: `info`, `create`, `update`, `complete`, `drop`, `move`, `search`, `similar`, `clarity`.
2. **Every other noun is `ofo <noun> <verb>`**: `project next|create|update|mark-reviewed`, `folder create|rename|move`, `perspective show|rules|set`, `bundle install <name>` (an `.omnifocusjs` is a macOS bundle; `Attache` today), `trigger install`, `ai check`. No hyphenated verbs (`perspective-rules`) and no top-level verbs about another noun (`stalled`).
3. **A plural noun lists**, with a filter word: `projects flagged|neglected|review|stalled`, `perspectives`, `folders`, `tags`. Task lists are `list <filter>` (`list inbox|flagged|today|overdue|due-soon|waiting-for|someday-maybe|tagged <tag>`); history is `completed` and `dropped`.
4. **One word, one meaning.** A word that lists (`projects review`: the review queue) is not reused for a change (`project mark-reviewed`, not `project review`).
5. **Read filters never reuse a write flag.** `--flagged` and `--status` set values, so the output filters are `--only-flagged`, `--only-tag`, `--only-status`; `--brief` and `--fields` work on every read verb (`src/shape.ts`).
6. **Computed facts are fields, not verbs**: `info` returns `doneWhen` (`--fields id,name,doneWhen`) rather than a `done-when` verb.
7. **Renames keep the old name as a hidden alias**: `canonical()` maps the public name to the internal command, so the old name still dispatches; `ofo help`, the intent map, the agent and the skills show only the new name. Removing an alias is a breaking change (major version).
8. **Say which plugin.** Two things are called Attache: the Claude Code plugin `attache` (agent, skills, ofo; updated with `claude plugin update`) and the Attache OmniFocus bundle, `Attache.omnifocusjs` (runs inside OmniFocus; installed with `ofo bundle install Attache`). In docs that cover both, "plugin" alone means the Claude Code plugin; the other is "the Attache bundle" or "the Attache OmniFocus plug-in". ofo itself knows only OmniFocus and its bundle, never the Claude plugin or the agent that calls it, so inside ofo "plugin" (`pluginVersion`, `pluginWarning`) means the bundle.
9. **Unchanged on purpose**: `end-of-day` and `weekly-review` (the slash commands and the trigger launcher call them), `stats`, `health`, `dump`, `api`, `system-map`.

When you add a verb: pick its noun first, check `ofo help` for a word that already means something, add the help line in `helpText()` (verb help is found by its first words), a row in `references/ofo_intent_map.md`, and a `verbs.test.mjs` case if it renames anything.

## The End of Day record and macro

Design and install: `docs/reference/integration-patterns.md` § End of Day.

- **Record:** `omnifocus-core/scripts/src/eod.ts`, compiled twice: into the CLI, and into `ofoCore` (build-attache.sh wraps it in its own scope) for the `ofo-day-record` action. Keep it import-free apart from `completed-filter.ts`.
- **Macro:** sources in `omnifocus-core/assets/quickadd/` (`endOfDay.js`, `Closed Today.md`). `build-quickadd.mjs` (part of `npm run build:cli`) adds the markdown escaping (`md-literal.ts`), the macro version and the default journal, and writes the committed package.
- **Version:** raise `MACRO_VERSION` in `eod.ts` with any change to the script or to what the triggers send it, so an old install is refused. The package file name carries it. The default template is only used when a vault has none.
- **Tests:** `test/quickadd-macro.test.mjs` runs the packaged script against a stand-in Obsidian; `test/day-record.test.mjs` shows both triggers send the same record.

## Adding a New ofo Action

> **Impact map / mirroring.** `ofo-core.ts` compiles into one `ofoCore` `PlugIn.Library`
> that **both** actors load — the ofo CLI (via `ofo-stub.js` → `ofoCore.dispatch`) and the
> native Attache plugin actions (via `this.plugIn.library("ofoCore")`). So a handler added
> here is available to both after a rebuild; you only add a native GUI action if you also
> want an OmniFocus menu item. The steps below **all** change together — miss one and either
> the build guard aborts or the action fails at runtime as "Unknown action".

1. Add the action string to the `OfoAction` union in **both** `scripts/src/ofo-types.ts` and
   `scripts/src/ofo-contract.d.ts`. (`scripts/src/ofo-core-ambient.d.ts` is **auto-regenerated**
   from `ofo-types.ts` on every build — do not hand-edit its generated section.)
2. Add the handler function to `scripts/src/ofo-core.ts` (a named `function`, not inside dispatch).
3. Register it in `../../attache-analyst/scripts/build-attache.sh` in **two** places:
   the IIFE footer (`lib.<name> = <functionName>;`) **and** the `EXPECTED_FNS` array — the build's
   verification step aborts if a footer-exported function is missing from either.
4. Add a `case` to `dispatch()` in `ofo-core.ts` calling the named function (the `never`
   exhaustiveness check fails to compile if the union has an unhandled action).
5. Add a `cmd<Name>` + top-level `switch` case (and help text) in `scripts/src/ofo-cli.ts`.
6. Run `npm run build && npm run deploy` — recompiles the plugin bundle **and** the CLI, then
   reimports into OmniFocus. This is the "downstream objects recompiled when source changes" step.
7. Test: `./ofo <new-action> <args>`.

## Adding a New Attache Library

1. Create `scripts/src/attache/<name>.ts` — IIFE with `PlugIn.Library`, type annotations
2. Add `{"identifier": "<name>"}` to `assets/Attache.omnifocusjs/manifest.json`
3. Add `<name>` to `ATTACHE_LIBS` array in `build-attache.sh`
4. Run `npm run build` to compile and verify

## Adding a New Attache Action

1. Create `assets/Attache.omnifocusjs/Resources/<name>.js` — action script
2. Add action declaration to `assets/Attache.omnifocusjs/manifest.json`
3. Add `<name>` to `ATTACHE_ACTIONS` array in `build-attache.sh`
4. Add localization string to `en.lproj/manifest.strings`
5. Run `npm run build && npm run deploy`

## Build Commands

```bash
cd plugins/attache/skills/omnifocus-core/scripts/

npm run build          # Build plugin + CLI
npm run build:plugin   # Build plugin bundle only
npm run build:cli      # Build CLI only
npm run deploy         # Open plugin in OmniFocus

bash ../../attache-analyst/scripts/check-bundle.sh   # fails if the committed bundle is stale
```

**Types.** Both plug-in tsconfigs compile against `references/installed/omnifocus.d.ts`, the app's own declarations (`mise run attache:of-reference`, OmniFocus running). `typescript/omnifocus-extensions.d.ts` holds only what the app lacks, each entry commented; delete an entry once the app declares it. Do not edit the installed file.

The plugin generator builds on its own: `generate_plugin.js` is compiled from `generate_plugin.ts` and committed, so rebuild after every `.ts` change. Edit the `.ts`, never the `.js`: the two drifted for months when bundle support was added to the `.js` alone.

```bash
cd plugins/attache/skills/omnifocus-generator/scripts/
npm install            # once: typescript (the generator imports it to validate code)
npm run build          # tsc → generate_plugin.js
```

## First-Run Setup

1. `npm run build` — Compiles TypeScript
2. `npm run deploy` — Opens the plugin bundle; OmniFocus prompts for install location
3. Run any `ofo` command — OmniFocus shows an approval dialog
4. Check **"Automatically run this script when sent by this or any other unknown application"**
5. All subsequent commands run with zero prompts

## Plugin Reload

After rebuilding, run `ofo bundle install Attache` (or `npm run deploy`): it opens the bundle and OmniFocus offers Replace. To iterate without clicking each build, `ofo bundle install Attache --dev-swap` quits OmniFocus, swaps the bundle and reopens it (development only; see below). OmniFocus reloads a plug-in only when `manifest.json`'s `version` changes, so bump it with any code change (`assets/Attache.omnifocusjs/manifest.json`), rebuild, then install.

## Shipping the plug-in

The built `Attache.omnifocusjs` is committed (like the CLI build in `omnifocus-core/scripts/build/`), so a marketplace update delivers the plug-in that matches the CLI. A stale bundle must not ship: `attache-analyst/scripts/check-bundle.sh` rebuilds into a temp dir and diffs it with the committed bundle. It runs in `.githooks/pre-commit` when staged files touch the sources, and as `scripts/test/bundle-fresh.test.mjs`. Release routine: change source → bump the manifest version → `npm run build` → commit sources and bundle together.

## Installing the plug-in

Personal Macs that share OmniFocus's iCloud folder get a plug-in install on one Mac on the others. Any other Mac (e.g. the work Mac) installs it itself after each Claude plugin update. It needs no repo clone, node or tsc:

```bash
ofo bundle install Attache --print   # the bundle it would open; changes nothing
ofo bundle install Attache           # opens the bundle: click Install (first time) or Replace (newer version) in OmniFocus
ofo stats                    # pluginVersion must equal pluginSourceVersion; no pluginWarning
ofo ai check --schemas       # last step, after every install: every AI schema must compile inside OmniFocus (all ok)
```

`ofo stats` also prints that command in `pluginWarning` when the installed plug-in is older than the plugin's source. In a dev checkout without the shipped bundle, `bundle install Attache` builds it first (needs node and tsc). OmniFocus offers Replace only when the manifest version is newer; `check-bundle.sh` fails a commit whose bundle code changed without a version bump.

**What `ofo bundle install Attache` does.** It opens the shipped build (`attache-analyst/scripts/build/Attache.omnifocusjs`), never `assets/`: `assets/Attache.omnifocusjs` is the build *input* (manifest, action scripts, strings); the compiled libraries exist only in `build/`, so OmniFocus silently dropped a plug-in copied from `assets/`. OmniFocus's dialog does the install or replace; ofo reads no Plug-Ins folder and never quits OmniFocus.

**`--dev-swap` (development only).** For iterating on Mach5 without clicking each build. Not an install route: agents and other Macs never use it. It refuses a bundle whose `Resources/` lacks a file the manifest names, finds the installed copy by its manifest identifier (any file name) in the iCloud and container Plug-Ins folders (`--target <folder>` names another), downloads an iCloud placeholder first, stops when two copies are installed, copies the old bundle to `~/Library/Caches/ofo/plugin-backups/`, quits OmniFocus (SIGTERM, then waits until it is gone plus 3 s: reopening sooner gave LaunchServices error -600), swaps the bundle in through a `.tmp` copy, runs `open -g -a OmniFocus`, and polls until `ofo stats` shows the bundle's version. Omni's docs list moving the bundle into the Plug-Ins folder as a supported install route.

## Key Patterns

### Library Cross-Reference (Parameter Passing)

Libraries cannot load other libraries — only action scripts can call `this.plugIn.library()`. Actions wire dependencies via parameters:

```javascript
const action = new PlugIn.Action(async function(selection, sender) {
    const core = this.plugIn.library("ofoCore");
    const metrics = this.plugIn.library("taskMetrics");
    const all = metrics.collectAllMetrics(core);  // metrics uses core.normalizeTask()
});
```

### JXA Safety: `whose()` guard
Always check `.length > 0` before indexing `whose()` results — they throw on empty, not return undefined:
```javascript
var tags = doc.flattenedTags.whose({ name: tagName });
if (tags.length === 0) return { error: 'Tag not found' };
var tag = tags[0];
```

### Omni Automation vs JXA
These are different APIs — don't mix syntax:
- **Omni Automation** (in `ofo-core.ts`): `task.name` (property), `Task.byIdentifier(id)`
- **JXA** (in `taskQuery.js`, `gtd-queries.js`): `task.name()` (method call), `doc.flattenedTasks()`

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| Auth prompt on every command | "Automatically run" checkbox not checked | Re-run, check the box |
| `Attache plugin not installed` | Plugin not deployed | `ofo bundle install Attache` (or `npm run deploy` in a checkout) |
| Timeout (10s) | OmniFocus not running or scripts disabled | Check OmniFocus is running; enable Automation > Plug-Ins > Security > external scripts |
| `tsc` errors | Missing type definitions | Check ambient `.d.ts` files cover new APIs |

## Testing

1. **Plugin validator**: `bash scripts/validate-plugin.sh build/Attache.omnifocusjs/`
2. **JXA validator**: `node scripts/validate-jxa-patterns.js scripts/libraries/jxa/taskQuery.js`
3. **Skillsmith eval**: `uv run plugins/foundry/skills/skillsmith/scripts/evaluate_skill.py plugins/omnifocus-core/skills/omnifocus-core`
4. **Manual E2E**: Run `ofo info <id>`, `ofo list inbox`, `ofo search test`
