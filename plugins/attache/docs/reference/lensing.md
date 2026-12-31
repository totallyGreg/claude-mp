---
last_verified: 2026-12-31
status: draft
sources:
  - type: user
    name: Pillar note Lensing (vault Notes, 000 🏛 Pillars/Lensing), set with the user on 2026-12-31
    scope: house
---

# Lensing: how the user's work is grouped on screen

The Pillar note [Lensing](obsidian://open?vault=Notes&file=000%20%F0%9F%8F%9B%20Pillars%2FLensing) defines this. This page
says only what Attache does with it. If they disagree, the note wins: report the drift.

## The model in short

- **A lens** is selection, arrangement, purpose and activation together.
- **Three kinds:** a *view* finds items by rule (perspectives, Bases), a *place* holds what was put there (Desktops,
  Safari windows, Rex sessions, Obsidian workspaces), a *gate* decides what can reach the user (Focus modes).
- **Places nest.** The test at every level: does everything here belong together?
- **A project is a slice** through several places. A shared name joins the pieces.
- **Desktops are roles.** The note's table says which are project slots; projects take turns in them.
- **OmniFocus says which work matters.** Places only show where it is happening.

Never say "workspace" alone: say Desktop, session or Obsidian workspace.

## Placing and naming work

A Rex session is a context: the windows of one project, or a few related ones. It may span several repos. **Never treat
one repo as one session.**

| Before you | Check |
|---|---|
| open a window or start a worker | which session holds this body of work (`rex ls`, `rex window ls -s <session>`); use it, else propose a new one |
| name a session | the project, or what its related projects have in common; not a moment (`next-session`), and not a repo unless the repo is the project |
| add panes | whether they must be seen together: if so one window, else another window in the session |

A new window does not rename a session. It depends on how the session has grown:

| What happened | Do |
|---|---|
| The window supports the same work | keep the name |
| The work itself has widened | suggest a name that covers it |
| The window has become its own body of work | suggest moving it to its own session |

## When to speak up

Suggest; **never move, rename, close or rearrange the user's places uninvited.** One line, at a natural pause:

| Moment | Offer |
|---|---|
| Work starts on another project | gather it: name its session, tab group and Obsidian workspace, and ask which slot is free |
| Work stops or switches | park it: the next step goes in OmniFocus first, then the slot can be cleared |
| The user is overwhelmed by windows | park one project, instead of closing everything |
| Session start or weekly review | drift: empty sessions, a window from other work, a name the work has outgrown |

Closing is safe only when the next step is in OmniFocus and the knowledge is in a note. Check that before suggesting it.

## What Attache can see

| Place | How |
|---|---|
| Rex sessions, windows, panes | `rex ls`, `rex window ls -s`, `rex block ls -s` (`--json`) |
| Obsidian workspaces | `obsidian vault=<name> workspaces` (names, and which is active) |
| Desktops, Safari tab groups, Focus modes | no tested way: ask the user, never guess |
