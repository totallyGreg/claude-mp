#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""PostToolUse hook (Write|Edit): prompt a trigger sweep when a description changes.

A skill's or slash command's frontmatter `description` decides when the model
picks it, so changing one can shift routing for that skill and its neighbours.
When an edit touches the description and the result differs from the committed
version (git HEAD), print the sweep command to run. Advisory only: exit 2 puts
the message in Claude's context; it never runs the sweep (minutes of model time).

Fires for repo-source SKILL.md and commands/*.md, not installed plugin copies.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

FRONTMATTER = re.compile(r"\A---\s*\n(.*?)\n---\s*(\n|\Z)", re.S)


def description(text: str) -> str | None:
    """The frontmatter description, whitespace-normalised; None if absent."""
    m = FRONTMATTER.match(text or "")
    if not m:
        return None
    lines = m.group(1).split("\n")
    for i, line in enumerate(lines):
        if not line.startswith("description:"):
            continue
        parts = [line[len("description:"):].strip()]
        for cont in lines[i + 1:]:
            if cont[:1] in (" ", "\t") or not cont.strip():
                parts.append(cont.strip())
            else:
                break
        value = " ".join(p for p in parts if p not in (">", "|", ">-", "|-"))
        return " ".join(value.split()).strip("'\"") or None
    return None


def committed(path: Path) -> str | None:
    """File content at git HEAD, or None if untracked / not in a repo."""
    try:
        root = subprocess.run(["git", "-C", str(path.parent), "rev-parse", "--show-toplevel"],
                              capture_output=True, text=True, timeout=5).stdout.strip()
        if not root:
            return None
        rel = path.resolve().relative_to(Path(root).resolve())
        out = subprocess.run(["git", "-C", root, "show", f"HEAD:{rel.as_posix()}"],
                             capture_output=True, text=True, timeout=5)
        return out.stdout if out.returncode == 0 else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def touches_description(tool: str, tool_input: dict) -> bool:
    if tool == "Write":
        return True
    blob = f"{tool_input.get('old_string', '')}\n{tool_input.get('new_string', '')}"
    return "description" in blob


def targets(path: Path) -> list[Path]:
    """Skill dirs whose trigger accuracy the edit can move."""
    if path.name == "SKILL.md":
        return [path.parent]
    if path.parent.name == "commands":
        name = path.stem
        skills = path.parent.parent / "skills"
        wrapped = sorted(s.parent.parent for s in skills.glob("*/evals/accept.txt")
                         if name in s.read_text().split())
        # Not a wrapper: it can still compete with its neighbours for the same prompts.
        return wrapped or sorted(q.parent.parent for q in skills.glob("*/evals/eval_queries.json"))
    return []


def sweep_command(skill_dir: Path) -> str:
    """The mise task where the repo has it, else the script itself."""
    for parent in skill_dir.resolve().parents:
        if (parent / "mise-tasks/skill/eval/trigger").exists():
            rel = os.path.relpath(skill_dir.resolve(), parent)
            return f"mise run skill:eval:trigger {rel} --runs 1"
    script = Path(os.environ.get("CLAUDE_PLUGIN_ROOT", "")) / "skills/skillsmith/scripts/trigger_eval.py"
    return f"uv run {script} {skill_dir} --runs 1 --concurrency 4"


def message(event: dict) -> str | None:
    tool = event.get("tool_name", "")
    tool_input = event.get("tool_input") or {}
    raw = tool_input.get("file_path", "")
    if not raw:
        return None
    path = Path(raw)
    if not (path.name == "SKILL.md" or (path.parent.name == "commands" and path.suffix == ".md")):
        return None
    if str(path).startswith(str(Path.home() / ".claude" / "plugins")):
        return None
    if not touches_description(tool, tool_input):
        return None
    try:
        now = description(path.read_text())
    except OSError:
        return None
    if now == description(committed(path) or ""):
        return None
    dirs = targets(path)
    if not dirs:
        return (f"[skillsmith] Description changed in {path.name}; no skill in this plugin "
                "has trigger evals, so no trigger sweep is mapped.")
    cmds = "; ".join(sweep_command(d) for d in dirs)
    return ("[skillsmith] Description changed vs HEAD, so routing may shift. Before committing, "
            f"run a quick trigger sweep (~3-5 min, local): {cmds}. Use --runs 3 before merge.")


def main() -> int:
    try:
        event = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0
    msg = message(event)
    if not msg:
        return 0
    print(msg, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
