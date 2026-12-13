#!/usr/bin/env python3
"""Recording CLI stub for agent_eval.py. Never talks to a real application.

Invoked by a wrapper as: eval_stub.py <tool> [argv...]
  * appends one JSON line {"tool", "argv", "stdin"} to $AGENT_EVAL_LOG (alias $ATTACHE_EVAL_LOG)
  * answers from the fixtures named in $AGENT_EVAL_FIXTURES (os.pathsep-separated; later wins):
      {"<tool>": {"<verb> <sub>" | "<verb>": <json>, "_writes": [verbs], "_write_response": {...}, "_default": {...}}}
  * a tool with no fixture section is refused (exit 126): osascript, open, obsidian, ...
"""

import json
import os
import select
import sys

DEFAULT_WRITES = {
    "create", "update", "complete", "drop", "delete", "move", "tag",
    "project create", "project update", "folder create", "folder move", "folder rename",
    "perspective-configure",
}


def load_fixture(paths: str) -> dict:
    merged: dict = {}
    for p in filter(None, paths.split(os.pathsep)):
        with open(p) as f:
            data = json.load(f)
        for tool, section in data.items():
            if isinstance(section, dict):
                merged.setdefault(tool, {}).update(section)
            else:
                merged[tool] = section
    return merged


def read_stdin() -> str:
    try:
        if sys.stdin.isatty() or not select.select([sys.stdin], [], [], 0.2)[0]:
            return ""
        return sys.stdin.read()
    except (OSError, ValueError):
        return ""


def main() -> int:
    tool, argv = sys.argv[1], sys.argv[2:]
    log = os.environ.get("AGENT_EVAL_LOG") or os.environ.get("ATTACHE_EVAL_LOG")
    if log:
        with open(log, "a") as f:
            f.write(json.dumps({"tool": tool, "argv": argv, "stdin": read_stdin()}) + "\n")
    if "--help" in argv or "-h" in argv:
        print(f"usage: {tool} <verb> [options]  (eval stub: no real help)")
        return 0
    section = load_fixture(os.environ.get("AGENT_EVAL_FIXTURES", "")).get(tool)
    if not isinstance(section, dict):
        print(f"{tool}: blocked by the eval harness (stub)", file=sys.stderr)
        return 126
    key2 = " ".join(argv[:2])
    verb = argv[0] if argv else ""
    writes = set(section.get("_writes", DEFAULT_WRITES))
    if key2 in writes or verb in writes:
        n = 1
        if log and os.path.exists(log):
            n = sum(1 for _ in open(log))
        resp = section.get("_write_response") or {"success": True, "id": f"stub{n:04d}"}
        print(json.dumps(resp))
        return 0
    for key in (key2, verb, "_default"):
        if key in section:
            print(json.dumps(section[key]))
            return 0
    print(json.dumps({"success": True, "stub": True, "note": f"no fixture for {tool} {key2}"}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
