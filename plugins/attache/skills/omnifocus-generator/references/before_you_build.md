# Before You Build

Run these three checks, in order, before choosing a format or generating anything. Each is an example source: check its date, because older material may use API that has since changed.

## 1. Shared classes and the installed API

- Omni's shared classes (`Alert`, `Form`, `Pasteboard`, `Credentials`, `Color`, `Calendar`, `Formatter`, `FileWrapper`, ...): https://omni-automation.com/shared/index.html. Fetch with `web_fetch_protocol.md`.
- The installed app's own API: `../../omnifocus-core/references/installed/api.md` (class and member names with descriptions; no signatures; signatures are in the next line). Also `change-logs.md` there for what changed per version. If the header's OmniFocus version is older than the installed app, rerun `mise run attache:of-reference` (see `inventory_refresh_workflow.md`).
- For argument and return types: `../../omnifocus-core/references/installed/omnifocus.d.ts` (full TypeScript declarations from the installed app, e.g. `LanguageModel.Tool` and its constructor). Search it with `rg`. For a fresher or narrower answer run `ofo api [filter]` (OmniFocus running, Attache plug-in 2.44.0+). `mise run attache:of-reference` regenerates the file.
- Use the shared class instead of inventing a helper. If a member is not in `installed/api.md`, treat it as unavailable.

## 2. Existing plug-ins

Search for one that already does the job:

1. https://omni-automation.com/omnifocus/actions.html (example actions, with code).
2. The plug-in collection linked from https://omni-automation.com/omnifocus/index.html (sidebar "Plug-In Collection"). Other known collections: search GitHub for `.omnifocusjs`.
3. The user's installed plug-ins: list identifiers with `PlugIn.all` (see "Finding Installed Plugins" in `omni_automation_guide.md`), or look in `~/Library/Containers/com.omnigroup.OmniFocus4/Data/Library/Application Support/Plug-Ins/`. `capability_inventory.md` maps what the web examples cover locally.

Date check: note each candidate's last-updated date or the OmniFocus version it targets. Anything older than the installed major version may call removed or renamed API; compare its calls with `installed/api.md` before reusing.

When one fits:
- Close fit, source available: adapt it (keep attribution and the license), then continue with STEP 2.
- Already installed and does exactly the job: tell the user which plug-in and action to run, and stop.
- Partial fit: say what is missing, and ask whether to adapt or build new.

## 3. ofoCore exports

Before writing new OmniFocus logic, check what `ofoCore` already exports: `library_consumer_pattern.md` (inventory and consumer skeleton) and `tasks_projects_tags.md` (CRUD). Call the export; do not reimplement it.

## Report

State the result of each check, even when empty: shared class found (name) or "none found"; existing plug-in found (name, date, verdict) or "none found"; ofoCore export found (name) or "none found".
