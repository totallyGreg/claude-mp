"""Tests for hooks/scripts/on_description_edit.py (the trigger-sweep prompt)."""
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import pytest

HOOK = Path(__file__).resolve().parents[3] / "hooks" / "scripts" / "on_description_edit.py"
spec = importlib.util.spec_from_file_location("on_description_edit", HOOK)
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)

SKILL = "---\nname: demo\ndescription: Does demo things. Use when asked to demo.\n---\n# Demo\n"


@pytest.mark.parametrize("text,expected", [
    (SKILL, "Does demo things. Use when asked to demo."),
    ("---\nname: x\ndescription: >\n  Folded line one\n  line two\nother: 1\n---\n", "Folded line one line two"),
    ("---\ndescription: \"Quoted\"\n---\n", "Quoted"),
    ("no frontmatter", None),
    ("---\nname: x\n---\n", None),
])
def test_description_parsing(text, expected):
    assert hook.description(text) == expected


@pytest.fixture
def repo(tmp_path):
    def git(*a):
        subprocess.run(["git", "-C", str(tmp_path), *a], check=True, capture_output=True)
    git("init", "-q")
    git("config", "user.email", "t@example.invalid")
    git("config", "user.name", "t")
    git("config", "commit.gpgsign", "false")
    skill = tmp_path / "plugins/p/skills/demo"
    (skill / "evals").mkdir(parents=True)
    (skill / "SKILL.md").write_text(SKILL)
    (skill / "evals/accept.txt").write_text("demo-run\n")
    cmd = tmp_path / "plugins/p/commands/demo-run.md"
    cmd.parent.mkdir(parents=True)
    cmd.write_text("---\ndescription: Run demo\n---\nbody\n")
    (tmp_path / "mise-tasks/skill/eval").mkdir(parents=True)
    (tmp_path / "mise-tasks/skill/eval/trigger").write_text("#!/usr/bin/env zsh\n")
    git("add", "-A")
    git("commit", "-qm", "init")
    return tmp_path


def event(path, tool="Edit", old="description: a", new="description: b"):
    return {"tool_name": tool, "tool_input": {"file_path": str(path), "old_string": old, "new_string": new}}


def test_changed_skill_description_prompts_sweep(repo):
    p = repo / "plugins/p/skills/demo/SKILL.md"
    p.write_text(SKILL.replace("Does demo things.", "Does other things."))
    msg = hook.message(event(p))
    assert msg and "mise run skill:eval:trigger plugins/p/skills/demo --runs 1" in msg


def test_unchanged_description_is_silent(repo):
    p = repo / "plugins/p/skills/demo/SKILL.md"
    p.write_text(SKILL + "more body\n")
    assert hook.message(event(p, old="# Demo", new="# Demo\nmore body")) is None
    assert hook.message(event(p, tool="Write")) is None


def test_reverted_description_is_silent(repo):
    p = repo / "plugins/p/skills/demo/SKILL.md"
    assert hook.message(event(p)) is None


def test_command_maps_to_skill_via_accept(repo):
    p = repo / "plugins/p/commands/demo-run.md"
    p.write_text("---\ndescription: Run the demo skill now\n---\nbody\n")
    msg = hook.message(event(p))
    assert msg and "plugins/p/skills/demo" in msg


def test_competing_command_sweeps_neighbours(repo):
    (repo / "plugins/p/skills/demo/evals/eval_queries.json").write_text("[]")
    p = repo / "plugins/p/commands/other.md"
    p.write_text("---\ndescription: Something\n---\n")
    msg = hook.message(event(p))
    assert msg and "plugins/p/skills/demo" in msg


def test_unmapped_command_says_so(repo):
    p = repo / "plugins/p/commands/other.md"
    p.write_text("---\ndescription: Something\n---\n")
    msg = hook.message(event(p))
    assert msg and "no trigger sweep is mapped" in msg


def test_other_files_ignored(repo):
    p = repo / "plugins/p/skills/demo/notes.md"
    p.write_text("x")
    assert hook.message(event(p)) is None


def test_main_exit_codes(repo):
    p = repo / "plugins/p/skills/demo/SKILL.md"
    p.write_text(SKILL.replace("demo things", "new things"))
    run = lambda e: subprocess.run([sys.executable, str(HOOK)], input=json.dumps(e), capture_output=True, text=True)
    r = run(event(p))
    assert r.returncode == 2 and "trigger sweep" in r.stderr
    assert run({"tool_name": "Edit", "tool_input": {}}).returncode == 0
