---
last_verified: 2027-01-01
status: draft
sources:
  - type: vault
    name: "[Creating automations](obsidian://open?vault=Notes&file=700%20Notes%2FWorkflows%2FCreating%20automations) (source of truth; status Scoping 🔭, pending the user's approval)"
    scope: house
---

# Integration patterns: creating automations

A summary of the vault workflow note [Creating automations](obsidian://open?vault=Notes&file=700%20Notes%2FWorkflows%2FCreating%20automations).
The note is the source; when it changes, change this first. This file is a separate reference rather
than a section of `cross-tool.md` because that file is about trackers and OmniFocus channels, and this
is a method that applies to any tool connection.

How the user connects tools: **one tested engine holds the logic, and each trigger is thin. Apple Shortcuts
is the trigger and connector when the work runs outside both apps (the weekly review); agent vault writes go
through `vault-write`. End of Day is the exception: it runs inside OmniFocus and Obsidian (below).**

## When to automate

- The same action repeats and has clear inputs and outputs.
- It must run from more than one place (Siri, a menu, Claude) and behave the same in each.
- It touches the vault or OmniFocus in a way someone else (or Claude) will rely on.

One-off action: a plain command is enough. Don't build an automation.

## Steps

1. **Spike first.** Read the app's own Shortcuts actions (its App Intents metadata) and docs. Decide with
   facts.
2. **Engine in one place.** Logic that must behave the same for Claude and for a button lives in `ofo`.
   The Shortcut is a thin trigger that calls it.
3. **Check the boundaries** (below) before drawing the flow.
4. **Comment header.** A Shortcut starts with a Comment action; a perspective starts with a lens comment.
5. **Install the glue as a stub.** The installed launcher only hands over to the newest engine, so it
   never goes stale (`ofo trigger install`).
6. **Match the note-creating config.** Before automating note creation, read the plug-in that creates the
   notes (Journals) and match it; the template defines what a new note looks like.
7. **Approve before applying.** Bulk or user-facing changes become an approve-to-apply review task
   (`working-rules.md`).
8. **Guard vault writes.** Agent writes go through `vault-write` (drift, lint, zones). Fix a guard at its
   rule; never work around it. A write that runs inside Obsidian carries its own protection and says so.
9. **Don't give a shell the vault.** A script that reads a vault in iCloud Drive makes macOS ask for bash to
   have all of iCloud Drive. Pass data into the app instead (a link, or the app's own command line).

Comment header, Shortcut: `Purpose / Use when / Needs / Input / Output / Used by / Source`.
Perspective: `Purpose / Use when / Shows / Hides / Arranged by / Used by`.

## When NOT to use a Shortcut

These come from the spike (2026-12-22). Reach for `ofo` or a script instead when:

- **The action must read or write data in OmniFocus.** The OmniFocus plug-in action takes no input and
  returns no output. Only the "Omni Automation Script" action passes data, by calling a plug-in library.
- **The action creates or edits vault notes.** Actions for Obsidian uses the core Daily/Periodic Notes
  plug-in, not Journals, and has no drift or lint checks: `vault-write` guards can't be reproduced in a
  Shortcut. It also needs Obsidian running and gives up after 20 seconds.
- **The logic must match what Claude does.** Two copies drift. Keep one engine (`ofo`) and let the
  Shortcut call it.
- **It has to run on iPhone or iPad.** Run Shell Script is Mac-only: `ofo`, Node and `fm` don't run
  there. That is a smaller design, not the same Shortcut.
- **It is one-off.** A plain command.

A Shortcut is right for the trigger (Siri, the OmniFocus menu) and for steps the app does natively, such
as Use Model for a structured summary without code. On the Mac path `fm` stays inside `ofo` so Claude
and the button give the same output.

## End of Day

No shell script, no Shortcut, and nothing outside Obsidian reads or writes the vault.

1. **Gather.** `ofoCore.dayRecord` (from `eod.ts`) reads one day from OmniFocus: what the Completed Today
   perspective shows for that date, **without routine work** (`Routine🔁` on the task or its project), plus the
   dropped counts and completed projects. Both triggers call it, so they record the same thing.
2. **Compose.** The vault's Templater template `900 📐Templates/910 File Templates/918 Snippet Templates/Closed Today.md`
   turns the record into text. Edit it for layout. Keep `### Closed today` as its first line and make no
   level 1-3 headings or `---` lines.
3. **Write.** The QuickAdd macro **End of Day** makes the daily note if it is missing (folder, name, template and
   fields from the Journals config), then replaces the properties `wins`, `completed_count`,
   `projects_completed`, `dropped_count`, `projects_dropped_count` and the `### Closed today` part. All else is yours.
   Write your own notes above `### Closed today` or under another heading: what sits under it is replaced.
4. **Enrich**, only when asked: `--summarize` (Apple's on-device model) or `--agent-summary` replaces the Summary
   callout. Without one, or when the model fails, the callout you have stays.

| From | How |
|------|-----|
| OmniFocus | Automation menu > **End of Day**: pick the day. The plug-in opens an `obsidian://quickadd` link to the **Notes** vault. |
| Claude or a terminal | `ofo end-of-day [--date YYYY-MM-DD] --write` (`--vault NAME`), which runs the same macro with `quickadd:run` and reads the note back. |

### What protects the note

This write **does not go through `vault-write`**: no lint, no zone check, no drift hash, no ledger entry. Instead the
macro changes only the parts named above, edits the note through Obsidian's own atomic `process`, refuses a record
that is not plain facts (a newline or a bad id, a summary with code in it), escapes every task and project name, and
reads the note back. Any app or web page can open an `obsidian://` link, which is why the macro checks what it is
sent. Obsidian's File Recovery keeps snapshots if a note has to be restored.

### Install or update

The package is `skills/omnifocus-core/assets/quickadd/attache-end-of-day-v<N>.quickadd.json` in the plugin. It
needs QuickAdd and Templater enabled, and the Journals plugin. `<vault>` is `Notes`:

```bash
P="<plugin>/skills/omnifocus-core/assets/quickadd/attache-end-of-day-v1.quickadd.json"
obsidian vault="<vault>" create path="attache-end-of-day-v1.quickadd.json" content="$(cat "$P")"   # Obsidian adds .md
obsidian vault="<vault>" quickadd:package-preview path="attache-end-of-day-v1.quickadd.json.md"   # what it will change
obsidian vault="<vault>" quickadd:package-import path="attache-end-of-day-v1.quickadd.json.md" acknowledge=true
```

It installs one script, `900 📐Templates/Scripts/endOfDay.js`, and the choice. The layout template is not in the
package, so an update never overwrites your edits; the macro creates it when it is missing. Delete the
`.quickadd.json.md` file afterwards. **Out of date:** when ofo or the plug-in needs a newer macro, the run stops with
"this macro is version X and the sender needs version Y" and writes nothing.

**The New Day template** must take its dates from the note's title, or a note made for another day links to today:
give every `tp.date.now(…)` in it the reference `tp.file.title, "YYYY-MM-DD"` (Month, Quarter, Year and the
Yesterday/Tomorrow line), for example `<% tp.date.now("YYYY-MM-DD", -1, tp.file.title, "YYYY-MM-DD") %>`.

## Worked example: weekly review

Trigger (Siri, the OmniFocus Automation menu, or Claude `/ofo-weekly-review`) → Shortcut with its comment
header → installed launcher stub → `ofo weekly-review --write` → `vault-write` (drift, lint, zones) → the week
note, which follows the Journals config. Reruns keep human-written text.

## Where this meets Attache

The channel order is link → existing Shortcut → `ofo` → Attache plugin action
(`cross-tool.md` § OmniFocus channels in detail). That order is for choosing a channel for one
request. This note is for building a new connection. Never inline `osascript`/JXA.
