#!/usr/bin/env python3
# /// script
# dependencies = [
#   "pytest>=7.0",
# ]
# ///
"""Tests for fm_eval.py using a fake fm executable (no model calls)."""

import json
import stat
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))

import fm_eval  # noqa: E402

# Answers the first option whose meaning appears in the instructions as "DO <label>";
# "FIRST" in the question answers by position; "BREAK" fails.
FAKE = '''#!{py}
import json, re, sys
a = sys.argv[1:]
if a[0] == "license":
    print("{licence}"); sys.exit(0)
q = sys.stdin.read()
labels = json.load(open(a[a.index("--schema") + 1]))["properties"]["choice"]["enum"]
if "BREAK" in q:
    print("Error: guardrails", file=sys.stderr); sys.exit(1)
if "FIRST" in q:
    print(json.dumps({{"choice": labels[0]}})); sys.exit(0)
m = re.search(r"DO (\\w+)", a[a.index("-i") + 1])
print(json.dumps({{"choice": m[1]}}))
'''


def fake_fm(tmp_path, monkeypatch, licence="Agreed to license"):
    d = tmp_path / "bin"
    d.mkdir(exist_ok=True)
    f = d / "fm"
    f.write_text(FAKE.format(py=sys.executable, licence=licence))
    f.chmod(f.stat().st_mode | stat.S_IXUSR)
    monkeypatch.setenv("PATH", f"{d}:/usr/bin:/bin")


@pytest.fixture
def cases(tmp_path, monkeypatch):
    fake_fm(tmp_path, monkeypatch)
    (tmp_path / "agent.md").write_text("# A\n## Work\nDO watch\n### More\nx\n## Other\nDO spawn\n")

    def write(question="what now?", want="watch"):
        p = tmp_path / "cases.json"
        p.write_text(json.dumps([{"id": "one", "source": "agent.md", "section": "## Work",
                                  "question": question, "want": want,
                                  "choices": {"watch": "start it", "spawn": "go"}}]))
        return p
    return write


def test_pass_fail_and_position_guess(cases, capsys):
    assert fm_eval.main(["instructions", str(cases())]) == 0
    assert fm_eval.main(["instructions", str(cases(want="spawn"))]) == 1
    assert fm_eval.main(["instructions", str(cases(question="FIRST"))]) == 1
    assert "watch / spawn" in capsys.readouterr().out


def test_model_error_is_not_a_result(cases, capsys):
    assert fm_eval.main(["instructions", str(cases(question="BREAK"))]) == 2
    assert "error: Error: guardrails" in capsys.readouterr().out


def test_unknown_id_and_missing_licence(cases, tmp_path, monkeypatch, capsys):
    assert fm_eval.main(["instructions", str(cases()), "--id", "nope"]) == 2
    fake_fm(tmp_path, monkeypatch, licence="Legal notice")
    assert fm_eval.main(["instructions", str(cases())]) == 2
    assert "sudo fm license" in capsys.readouterr().err


def test_against_reports_fixed_and_regressed(cases, tmp_path, capsys):
    def git(*a):
        subprocess.run(["git", "-C", str(tmp_path), *a], check=True, capture_output=True)
    p = cases()
    good = (tmp_path / "agent.md").read_text()
    git("init", "-q")
    (tmp_path / "agent.md").write_text(good.replace("DO watch", "DO spawn"))
    git("add", "agent.md")
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
        "commit", "-qm", "old")
    (tmp_path / "agent.md").write_text(good)
    assert fm_eval.main(["instructions", str(p), "--against", "HEAD"]) == 0
    out = capsys.readouterr().out
    assert "(fixed)" in out and "1/1 (at HEAD: 0/1)" in out
    assert fm_eval.main(["instructions", str(cases(want="spawn")), "--against", "HEAD"]) == 1
    assert "(REGRESSED)" in capsys.readouterr().out


def test_section_stops_at_the_next_heading_of_its_level():
    text = "## A\none\n### B\ntwo\n## C\nthree"
    assert fm_eval.section(text, "## A") == "## A\none\n### B\ntwo"


@pytest.mark.parametrize("front", ["description: Do it. Well.", 'description: "Do it. Well."',
                                   "description: >\n  Do it.\n  Well."])
def test_description_forms(front):
    assert fm_eval.description(f"---\nname: x\n{front}\nlicense: MIT\n---\nbody") == "Do it. Well."


def test_negative_query_passes_unless_the_skill_is_picked():
    c = {"want": None, "skill": "mine"}
    assert fm_eval.passed(c, ["other", "none"])
    assert not fm_eval.passed(c, ["other", "mine"])
