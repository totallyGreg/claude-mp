#!/usr/bin/env python3
# /// script
# dependencies = [
#   "pytest>=7.0",
# ]
# ///
"""Tests for init_skill.py: new-skill evals starters and --augment mode."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import init_skill as isk  # noqa: E402

EVAL_FILES = {"evals/evals.json", "evals/eval_queries.json", "evals/accept.txt"}


def snapshot(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*") if p.is_file()}


@pytest.mark.parametrize("template", ["minimal", "standard", "complete"])
def test_new_skill_gets_valid_eval_starters(tmp_path, template):
    skill = isk.init_skill("demo-skill", tmp_path, template)
    assert skill is not None
    for rel in EVAL_FILES:
        assert (skill / rel).is_file()
    evals = json.loads((skill / "evals/evals.json").read_text())
    queries = json.loads((skill / "evals/eval_queries.json").read_text())
    assert evals["skill_name"] == "demo-skill"
    assert isk.validate_evals_json(evals) == []
    assert isk.validate_eval_queries(queries) == []
    assert {q["should_trigger"] for q in queries} == {True, False}
    assert (skill / "evals/accept.txt").read_text() == ""


def test_augment_adds_only_evals(tmp_path):
    skill = tmp_path / "host-made"
    skill.mkdir()
    (skill / "SKILL.md").write_text("---\nname: host-made\ndescription: x\n---\n")
    before = set(snapshot(skill))
    assert isk.augment_skill(skill) == skill.resolve()
    after = set(snapshot(skill))
    assert after - before == EVAL_FILES
    assert before <= after
    assert json.loads((skill / "evals/evals.json").read_text())["skill_name"] == "host-made"


def test_augment_is_idempotent_and_never_overwrites(tmp_path, capsys):
    skill = tmp_path / "s"
    (skill / "evals").mkdir(parents=True)
    (skill / "SKILL.md").write_text("---\nname: s\n---\n")
    (skill / "evals/evals.json").write_text('{"mine": true}')
    isk.augment_skill(skill)
    out = capsys.readouterr().out
    assert "Skipped evals/evals.json" in out
    assert "Added   evals/eval_queries.json" in out
    assert (skill / "evals/evals.json").read_text() == '{"mine": true}'
    snap = snapshot(skill)
    isk.augment_skill(skill)
    out = capsys.readouterr().out
    assert "Added" not in out
    assert out.count("Skipped") == 3
    assert snapshot(skill) == snap


def test_augment_rejects_non_skill_dir(tmp_path):
    assert isk.augment_skill(tmp_path) is None
    assert not (tmp_path / "evals").exists()


def test_validators_reject_bad_content():
    assert isk.validate_evals_json({"skill_name": "x", "evals": []})
    assert isk.validate_evals_json({"skill_name": "x", "evals": [{"id": "1"}]})
    assert isk.validate_eval_queries([{"query": "q", "should_trigger": "yes"}])
    assert isk.validate_eval_queries([])


def run_cli(*args):
    return subprocess.run([sys.executable, str(SCRIPTS / "init_skill.py"), *args],
                          capture_output=True, text=True)


def test_cli_augment_and_arg_errors(tmp_path):
    (tmp_path / "SKILL.md").write_text("---\nname: t\n---\n")
    r = run_cli("--augment", str(tmp_path))
    assert r.returncode == 0 and "Added   evals/evals.json" in r.stdout
    assert run_cli().returncode == 2
    assert run_cli("name", "--augment", str(tmp_path)).returncode == 2
    assert run_cli("--augment", str(tmp_path / "nope")).returncode == 1
