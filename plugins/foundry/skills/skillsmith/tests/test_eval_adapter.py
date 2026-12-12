#!/usr/bin/env python3
# /// script
# dependencies = [
#   "pytest>=7.0",
#   "pyyaml>=6.0.1",
# ]
# ///
"""Tests for eval_adapter.py. No model runs; `claude` is never executed."""

import json
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
import eval_adapter as ea  # noqa: E402


def fm(path: Path):
    text = path.read_text()
    _, head, body = text.split("---\n", 2)
    return yaml.safe_load(head), body.strip()


@pytest.fixture
def skill(tmp_path):
    d = tmp_path / "plugin" / "skills" / "demo"
    (d / "evals" / "files").mkdir(parents=True)
    (d / "evals" / "files" / "a.txt").write_text("hello\n")
    evals = {"skill_name": "demo", "evals": [
        {"id": 1, "prompt": "do the thing", "expected_output": "thing done",
         "files": ["evals/files/a.txt"],
         "assertions": ["plain rubric",
                        {"text": "mentions foo", "check": {"type": "regex", "pattern": "foo", "flags": "i"}},
                        {"text": "no file", "check": {"type": "file_exists", "path": "*.md", "exists": False}}]},
        {"id": "b", "prompt": "second"},
    ]}
    (d / "evals" / "evals.json").write_text(json.dumps(evals))
    return d


def write_evals(skill, evals):
    (skill / "evals" / "evals.json").write_text(json.dumps(evals))


def test_build_graders(skill):
    out, names = ea.build(skill)
    assert names == ["eval-1", "eval-b"]
    assert out == (skill.parents[1] / "eval-build" / skill.name / "plugin-eval").resolve()
    case = out / "eval-1"
    meta, body = fm(case / "prompt.md")
    assert body == "do the thing" and meta["name"] == "eval-1"
    assert meta["expected_outcome"] == "thing done"
    assert fm(case / "graders" / "assertion-1.md")[0] == {"type": "llm"}
    assert "plain rubric" in fm(case / "graders" / "assertion-1.md")[1]
    assert fm(case / "graders" / "assertion-2.md")[0] == {"type": "regex", "pattern": "foo", "flags": "i"}
    assert fm(case / "graders" / "assertion-3.md")[0] == {"type": "file_exists", "path": "*.md", "exists": False}
    assert fm(case / "graders" / "expected-output.md")[0] == {"type": "llm"}
    fired = fm(case / "graders" / "skill-fired.md")[0]
    assert fired["type"] == "tool_used" and fired["tool"] == "Skill"
    assert '"skill"' in fired["input_match"] and "demo" in fired["input_match"]


def test_build_scaffold_only_with_files(skill, tmp_path):
    out, _ = ea.build(skill)
    assert (out / "eval-1" / "scaffold.sh").is_file()
    case_yaml = yaml.safe_load((out / "eval-1" / "case.yaml").read_text())
    assert case_yaml["schema_version"] == "1.1"
    assert case_yaml["context"]["scaffold_script"] == "scaffold.sh"
    assert not (out / "eval-b" / "case.yaml").exists()
    ws = tmp_path / "ws"
    ws.mkdir()
    subprocess.run(["bash", str(out / "eval-1" / "scaffold.sh")], cwd=ws, check=True)
    assert (ws / "evals" / "files" / "a.txt").read_text() == "hello\n"


def test_build_replaces_stale_cases(skill):
    out, _ = ea.build(skill)
    write_evals(skill, {"skill_name": "demo", "evals": [{"id": 9, "prompt": "p"}]})
    ea.build(skill)
    assert sorted(p.name for p in out.glob("eval-*")) == ["eval-9"]


@pytest.mark.parametrize("mutate, needle", [
    (lambda e: e["evals"][0].pop("prompt"), "evals[0].prompt"),
    (lambda e: e["evals"][1].update(id=1), "evals[1].id: duplicate"),
    (lambda e: e["evals"][0].update(files=["nope.txt"]), "evals[0].files[0]: file not found"),
    (lambda e: e["evals"][0].update(files=["../x"]), "without '..'"),
    (lambda e: e["evals"][0]["assertions"][1]["check"].update(pattern="("), "check.pattern: invalid regex"),
    (lambda e: e["evals"][0]["assertions"][1]["check"].update(type="llm"), "check.type"),
    (lambda e: e["evals"][0]["assertions"][2]["check"].update(bogus=1), "check.bogus"),
    (lambda e: e["evals"][0]["assertions"][1].pop("text"), "assertions[1].text"),
    (lambda e: e.pop("skill_name"), "skill_name"),
])
def test_schema_errors(skill, mutate, needle):
    data = json.loads((skill / "evals" / "evals.json").read_text())
    mutate(data)
    write_evals(skill, data)
    with pytest.raises(ea.SchemaError) as ei:
        ea.build(skill)
    assert needle in str(ei.value)


def test_missing_evals_json(tmp_path):
    with pytest.raises(ea.SchemaError, match="not found"):
        ea.build(tmp_path)


REPORT = {
    "schemaVersion": 1, "claudeVersion": "2.1.300", "costUsd": 1.25, "durationSeconds": 90,
    "aggregates": {"overallScore": 0.6, "casesPassed": 1, "casesTotal": 3, "meanDelta": 0.4},
    "cases": [
        {"name": "eval-1", "aggregates": {"score": 1.0, "delta": 0.5}, "arms": {"with": [{"error": None}]}},
        {"name": "eval-b", "aggregates": {"score": 0.5}, "arms": {"with": [{"error": None}]}},
        {"name": "eval-3", "aggregates": {"score": 0.0, "delta": -0.1},
         "arms": {"with": [{"error": "timed out after 300s"}]}},
    ],
}


def test_convert(skill, tmp_path):
    rpt = tmp_path / "aggregate-result.json"
    rpt.write_text(json.dumps(REPORT))
    dest = ea.convert(rpt, skill, model="Claude Sonnet 4.5", judge_model="haiku", day="2026-12-12")
    assert dest.name == "effectiveness-2026-12-12-claude-sonnet-4-5.json"
    r = json.loads(dest.read_text())
    assert (r["schema_version"], r["kind"], r["runner"]) == (1, "effectiveness", "claude-plugin-eval")
    assert r["skill"] == "demo" and r["claude_version"] == "2.1.300"
    assert (r["cases_total"], r["cases_passed"], r["overall_score"], r["mean_delta"]) == (3, 1, 0.6, 0.4)
    assert (r["cost_usd"], r["duration_seconds"], r["judge_model"]) == (1.25, 90, "haiku")
    pc = {c["id"]: c for c in r["per_case"]}
    assert pc[1] == {"id": 1, "score": 1.0, "delta": 0.5, "result": "pass"}
    assert pc["b"]["result"] == "fail" and pc["b"]["delta"] is None
    assert pc[3]["result"] == "error"
    assert all(c["result"] in ea.RESULT_ENUM for c in r["per_case"])


def test_convert_nulls(skill, tmp_path):
    rpt = tmp_path / "r.json"
    rpt.write_text(json.dumps({"cases": []}))
    r = json.loads(ea.convert(rpt, skill, day="2026-12-12").read_text())
    assert r["model"] is None and r["cost_usd"] is None and r["mean_delta"] is None
    assert r["cases_total"] == 0 and r["per_case"] == []
    assert "tokens" not in json.dumps(r)


def test_run_dry_run(skill, capsys):
    root = skill.parent.parent
    rc = ea.main(["run", str(skill), "--plugin-root", str(root), "--max-cost-usd", "5",
                  "--model", "sonnet", "--judge-model", "haiku", "--runs", "2",
                  "--threshold", "0.8", "--dry-run"])
    assert rc == 0
    cmd = capsys.readouterr().out.split()
    assert cmd[:4] == ["claude", "plugin", "eval", str(root.resolve())]
    assert cmd[cmd.index("--eval-dir") + 1] == f"eval-build/{skill.name}/plugin-eval"
    for flag in ("--trust-plugin", "--no-publish", "--scaffold"):
        assert flag in cmd
    assert cmd[cmd.index("--max-cost-usd") + 1] == "5.0"
    assert cmd[cmd.index("--model") + 1] == "sonnet"
    assert cmd[cmd.index("--judge-model") + 1] == "haiku"
    assert cmd[cmd.index("--runs") + 1] == "2"
    assert cmd[cmd.index("--threshold") + 1] == "0.8"
    assert not (root / "eval-build").exists()  # dry run builds nothing


def test_run_requires_cost_cap(skill, capsys):
    with pytest.raises(SystemExit) as ei:
        ea.main(["run", str(skill), "--plugin-root", str(skill.parent.parent), "--dry-run"])
    assert ei.value.code == 2
    assert "--max-cost-usd" in capsys.readouterr().err


def test_run_out_must_be_inside_plugin(skill, tmp_path, capsys):
    rc = ea.main(["run", str(skill), "--plugin-root", str(skill.parent.parent),
                  "--max-cost-usd", "1", "--out", str(tmp_path / "elsewhere"), "--dry-run"])
    assert rc == 2 and "inside --plugin-root" in capsys.readouterr().err


@pytest.mark.parametrize("rel,msg", [
    ("skills/demo/eval-build/plugin-eval", "skills/"),   # inside a loaded component dir
    (".eval-build/plugin-eval", "plain"),                # leading-dot component
])
def test_eval_dir_rules(skill, rel, msg):
    """claude plugin eval rejected both of these live; the adapter must refuse before running."""
    root = skill.parent.parent
    with pytest.raises(ea.SchemaError, match=msg):
        ea.eval_dir_arg(root / rel, root)


def test_run_dry_run_local_launcher(skill, capsys):
    root = skill.parent.parent
    rc = ea.main(["run", str(skill), "--plugin-root", str(root), "--max-cost-usd", "1",
                  "--launcher", "omlx launch claude --model local:code", "--dry-run"])
    assert rc == 0
    cmd = capsys.readouterr().out.split()
    assert cmd[:7] == ["omlx", "launch", "claude", "--model", "local:code", "--", "plugin"]
