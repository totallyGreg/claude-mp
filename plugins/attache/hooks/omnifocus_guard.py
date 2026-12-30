#!/usr/bin/env python3
# /// script
# requires-python = ">=3.9"
# dependencies = []
# ///
"""
PreToolUse guard for Bash: keeps OmniFocus changes on the `ofo` path, and puts a person in the
loop for the ones that are hard to undo. Prose rules in agents/attache.md ("When ofo can't do it",
Write safety) did not hold on their own; this enforces them. Across a compound command the most
restrictive decision wins (deny > ask).

- Inline OmniFocus automation                        -> deny
    osascript -e …, osascript reading a heredoc or stdin, or a script file outside this plugin,
    when the code names OmniFocus or System Events (UI scripting); python -c / node -e / … the
    same; and OmniFocus's omnijs-run URL, which runs arbitrary Omni Automation.
    Scripts inside this plugin (gtd-queries.js, manage_omnifocus.js bulk-create) stay allowed.
- ofo drop, ofo delete                               -> ask
- ofo complete                                       -> ask, unless a lookup shows one task (not a
    project) that carries the agent tag, neither the review nor the waiting tag, and no open subtasks.
    The ID must be literal, and only one completion per command qualifies. A failed or slow lookup asks. This prevents accidents; it is no hard lock,
    since tags can be changed without a prompt.
- ofo project update … --status dropped|done|completed -> ask
- ofo folder move|rename                             -> ask
- the same verbs after a shell variable in command position ("$OFO" complete, ${X} drop) -> ask:
  the guard can't see what the variable holds, so it treats it as ofo
- trk capture|complete|set-dates without --dry-run    -> ask: other people see the result
Everything else (reads, create, update, tag) defers to the normal permission flow.

Applies to every caller, the main session included: the risk is the same whoever runs it.
Prints a hookSpecificOutput decision, or nothing to defer.

Checked against the hooks docs 2026-12-12 (code.claude.com/docs/en/hooks): hookSpecificOutput +
permissionDecision is current (top-level decision/approve/block is deprecated); matching hooks run in
parallel and deny > defer > ask > allow across them, so a rewriting hook (rtk) can't weaken this one;
silence defers to the normal permission flow; a crash or timeout fails open, so a crash on an
OmniFocus-related command is turned into a deny here; plugin hooks also fire inside subagents; a Bash
matcher also covers Monitor commands (deny applies there; allow does not).
"""

from __future__ import annotations  # hooks.json runs bare python3, which can be macOS's 3.9

import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent
OPERATORS = {";", "&", "&&", "|", "||", "(", ")"}
SHELLS = {"sh", "bash", "zsh"}
WRAPPERS = {"timeout", "env", "nice", "nohup", "command", "exec", "sudo", "xargs", "time"}
INTERPRETERS = re.compile(r"python3?(\.\d+)?|node|ruby|perl|deno|bun")
TARGET = re.compile(r"omnifocus|system events", re.I)
OSA_VALUE_OPTS = {"-l", "-s"}
FINAL_STATUS = {"dropped", "done", "completed"}
TRK_WRITES = {"capture", "complete", "set-dates"}
TRK_WRITE = re.compile(r"\btrk[\"']?\s+(capture|complete|set-dates)\b")
KEYWORDS = {"do", "then", "else", "elif", "if", "while", "until", "!", "{"}  # a command can follow these
OFO = PLUGIN / "skills" / "omnifocus-core" / "scripts" / "ofo"
TASK_ID = re.compile(r"(?:omnifocus:///task/)?([A-Za-z0-9_-]+(?:\.\d+)*)")

GAP = ("Inline OmniFocus automation is blocked by the Attache guard. Use `ofo`; if ofo can't do it, "
       "that is a gap: report what ofo is missing instead of scripting around it (\"When ofo can't do it\" in agents/attache.md).")


QUOTED = re.compile(r"""\\.|'[^']*'|"(?:\\.|[^"\\])*"|\$'((?:\\.|[^'\\])*)'""", re.S)


def plain_quotes(command: str) -> str:
    """$'it\\'s' as an ordinary quoted word: shlex doesn't know that form and would end it at the \\'."""
    def swap(m: re.Match) -> str:
        if m[1] is None:  # any other quoted text: skipped, so a $' inside it is left alone
            return m[0]
        return shlex.quote(re.sub(r"\\(.)", lambda e: {"n": "\n", "t": "\t"}.get(e[1], e[1]), m[1], flags=re.S))
    return QUOTED.sub(swap, command)


def segments(command: str) -> list[list[str]]:
    one_line = plain_quotes(command).replace("\\\n", " ").replace("\n", " ; ")  # a trailing backslash continues the command
    lex = shlex.shlex(one_line, posix=True, punctuation_chars=True)
    lex.whitespace_split = True
    out, cur = [], []
    try:
        for tok in lex:
            if tok in OPERATORS or set(tok) <= set(";&|()"):
                out.append(cur)
                cur = []
            else:
                cur.append(tok)
    except ValueError:  # unbalanced quotes
        return [command.split()]
    out.append(cur)
    return [c for c in out if c]


def unwrap(toks: list[str]) -> list[str]:
    while toks:
        if re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", toks[0]):
            toks = toks[1:]
            continue
        if toks[0] in KEYWORDS:
            toks = toks[1:]
            continue
        if os.path.basename(toks[0]) not in WRAPPERS:
            return toks
        prog, toks = os.path.basename(toks[0]), toks[1:]
        while toks and (toks[0].startswith("-") or re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", toks[0])):
            toks = toks[1:]
        if prog == "timeout" and toks:
            toks = toks[1:]
    return toks


def inside_plugin(path: str, cwd: Path) -> bool:
    p = (cwd / os.path.expanduser(path.replace("${CLAUDE_PLUGIN_ROOT}", str(PLUGIN)))).resolve()
    return p == PLUGIN or PLUGIN in p.parents


def mentions_target(path: str, cwd: Path) -> bool:
    try:
        p = (cwd / os.path.expanduser(path)).resolve()
        return bool(TARGET.search(p.read_text(errors="ignore")[:1_000_000]))
    except OSError:
        return True  # can't read it: assume the worst


def check_osascript(args: list[str], command: str, cwd: Path) -> tuple[str, str] | None:
    i = 0
    while i < len(args) and args[i].startswith("-"):
        if args[i] == "-e":
            return ("deny", GAP) if TARGET.search(command) else None
        i += 2 if args[i] in OSA_VALUE_OPTS else 1
    script = args[i] if i < len(args) else None
    if script == "<" and i + 1 < len(args):  # `osascript < file`: the file is the code
        script = args[i + 1]
    elif script is not None and script.startswith("<"):  # heredoc / here-string: code is inline
        script = "-"
    if script is None or script == "-":  # stdin or heredoc: the code is in the command text
        return ("deny", GAP) if TARGET.search(command) else None
    if inside_plugin(script, cwd):
        return None
    return ("deny", GAP) if mentions_target(script, cwd) else None


def ofo_json(*args: str) -> dict:
    out = subprocess.run([str(OFO), *args], capture_output=True, text=True, timeout=8, check=True).stdout
    return json.loads(out)


def without_redirects(args: list[str]) -> list[str]:
    out, skip = [], False
    for i, a in enumerate(args):
        if skip:
            skip = False
        elif a[0:1] in ("<", ">"):
            skip = True
        elif not (a.isdigit() and args[i + 1:i + 2] and args[i + 1][0:1] in ("<", ">")):
            out.append(a)
    return out


def is_agent_task(args: list[str]) -> bool:
    """True only when a lookup proves the one target is an agent task with nothing open under it."""
    args = without_redirects(args)
    match = TASK_ID.fullmatch(args[0]) if len(args) == 1 else None
    if not match:
        return False
    try:
        task = ofo_json("info", match[1])["task"]  # a project answers with "project" instead: KeyError, so ask
        roles = ofo_json("system-map", "--roles")
        agent, review, waiting = roles["agentTag"], roles["reviewTag"], roles["waitingTag"]
        if not (agent and review and waiting):
            return False
        open_steps = [c for c in task["children"] if c["taskStatus"] not in ("Completed", "Dropped")]
        return agent in task["tags"] and not {review, waiting} & set(task["tags"]) and not open_steps
    except Exception:  # noqa: BLE001 — anything unexpected means it isn't proven, so ask
        return False


def check_ofo(args: list[str], may_look_up: bool) -> tuple[str, str] | None:
    verb = args[0] if args else ""
    targets = " ".join(a for a in args[1:] if not a.startswith("-")) or "(no id given)"
    if verb == "complete":
        if may_look_up and is_agent_task(args[1:]):
            return None
        return "ask", f"ofo complete {targets}: completing a project completes every task in it. Confirm."
    if verb == "drop":
        extra = " --all also stops it repeating." if "--all" in args else ""
        return "ask", f"ofo drop {targets}: drops it in OmniFocus.{extra} Confirm."
    if verb == "delete":
        return "ask", f"ofo delete {targets}: deletes it from OmniFocus for good (not a drop; no undo from ofo). Confirm."
    if verb == "project" and args[1:2] == ["update"]:
        status = next((args[k + 1] for k, a in enumerate(args[:-1]) if a == "--status"), None)
        status = status or next((a.split("=", 1)[1] for a in args if a.startswith("--status=")), None)
        if status and status.lower() in FINAL_STATUS:
            return "ask", f"ofo project update … --status {status}: ends the project in OmniFocus. Confirm."
    if verb == "folder" and args[1:2] and args[1] in ("move", "rename"):
        return "ask", f"ofo folder {args[1]} restructures your OmniFocus folders. Confirm."
    return None


def check_trk(args: list[str]) -> tuple[str, str] | None:
    if not args or args[0] not in TRK_WRITES or {"--dry-run", "--help", "-h"} & set(args):
        return None
    return "ask", (f"trk {' '.join(args[:2])}: changes the tracker, where other people can see it. "
                   "Show the --dry-run result first. Confirm.")


RANK = {"ask": 1, "deny": 2}


def check(command: str, cwd: Path, depth: int = 0, may_look_up: bool | None = None) -> tuple[str, str] | None:
    """The most restrictive decision across all segments (deny > ask), or None to defer."""
    worst = None
    if may_look_up is None:  # one lookup per command: several could outlast the hook's timeout, which fails open
        may_look_up = len(re.findall(r"\bcomplete\b", command)) == 1
    if re.search(r"omnifocus:/*[^ ]*omnijs-run", command, re.I):
        return "deny", "OmniFocus omnijs-run URLs run arbitrary Omni Automation. " + GAP
    parts = segments(command)
    # A body with an unbalanced quote (a heredoc, say) can't be split into commands: go by the text.
    write = TRK_WRITE.search(command)
    if write and parts == [command.split()] and not re.search(r"--dry-run|--help", command):
        worst = check_trk([write[1]])
    for raw in parts:
        toks = unwrap(raw)
        if not toks:
            continue
        prog = os.path.basename(toks[0])
        if prog in SHELLS and "-c" in toks[1:-1] and depth < 3:
            decision = check(toks[toks.index("-c") + 1], cwd, depth + 1, may_look_up)
        elif prog == "osascript":
            decision = check_osascript(toks[1:], command, cwd)
        elif INTERPRETERS.fullmatch(prog) and ({"-c", "-e"} & set(toks[1:])):
            drives_of = ("osascript" in command and TARGET.search(command)) or \
                re.search(r"Application\(['\"]OmniFocus", command)
            decision = ("deny", GAP) if drives_of else None
        elif prog == "ofo" or toks[0].startswith("$"):   # "$OFO" complete: can't see the value, assume ofo
            decision = check_ofo(toks[1:], may_look_up)
            if toks[0].startswith("$") and toks[1:2] != ["complete"]:  # it could hold trk as well
                decision = decision or check_trk(toks[1:])
        elif prog == "trk":
            decision = check_trk(toks[1:])
        elif INTERPRETERS.fullmatch(prog) and len(toks) > 1 and os.path.basename(toks[1]) == "trk":
            decision = check_trk(toks[2:])
        elif prog == "node" and len(toks) > 1 and toks[1].endswith("ofo-cli.js"):
            decision = check_ofo(toks[2:], may_look_up)
        else:
            decision = None
        if decision and (worst is None or RANK[decision[0]] > RANK[worst[0]]):
            worst = decision
    return worst


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    command = (payload.get("tool_input") or {}).get("command") or ""
    # The confirm verbs too: an ofo run through a variable from the environment never spells "ofo".
    if not re.search(r"ofo|osascript|omnifocus|system events|\btrk\b|\b(capture|set-dates|complete|drop|delete|folder|project)\b", command, re.I):
        return 0
    cwd = Path(payload["cwd"]).expanduser() if payload.get("cwd") else Path.cwd()
    try:
        decision = check(command, cwd)
    except Exception as exc:  # noqa: BLE001 — a crashed hook fails open; fail closed only here
        decision = ("deny", f"Attache guard error ({type(exc).__name__}) on an OmniFocus-related or tracker "
                    "command; blocked to be safe. Use ofo, or report the guard bug.")
    if decision:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision[0],
            "permissionDecisionReason": decision[1],
        }}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
