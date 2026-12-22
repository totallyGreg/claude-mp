---
last_verified: 2026-12-22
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

How the user connects tools: **Apple Shortcuts is the trigger and the connector. One tested engine
(`ofo`) holds the logic. Every vault write goes through `vault-write`.**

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
   never goes stale (`ofo trigger-install`).
6. **Match the note-creating config.** Before automating note creation, read the plug-in that creates the
   notes (Journals) and match it; the template defines what a new note looks like.
7. **Approve before applying.** Bulk or user-facing changes become an approve-to-apply review task
   (`working-rules.md`).
8. **Guard vault writes.** Agent writes go through `vault-write` (drift, lint, zones). Fix a guard at its
   rule; never work around it.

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

## Worked example: end of day and weekly review

Trigger (Siri, the OmniFocus Automation menu, or Claude `/ofo-end-of-day`) → Shortcut with its comment
header → installed launcher stub → `ofo end-of-day --write` or `ofo weekly-review --write` → `vault-write`
(drift, lint, zones) → the daily or week note, which follows the Journals config. Reruns keep human-written text.

## Where this meets Attache

The channel order is link → existing Shortcut → `ofo` → Attache plugin action
(`cross-tool.md` § OmniFocus channels in detail). That order is for choosing a channel for one
request. This note is for building a new connection. Never inline `osascript`/JXA.
