#!/usr/bin/env python3
# /// script
# dependencies = [
#   "pytest>=7.0",
# ]
# ///
"""Tests for trigger_eval.py using a fake claude executable (no model calls)."""

import json
import stat
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))

import trigger_eval as te  # noqa: E402

FAKE = '''#!{py}
import json, os, sys, time
query = sys.argv[-1]
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\\n")
def emit(o):
    print(json.dumps(o), flush=True)
emit({{"type": "system", "subtype": "init"}})
if "BADJSON" in query:
    print("not json at all", flush=True); sys.exit(0)
if "HANG" in query:
    time.sleep(30)
if "SCOPED" in query:
    name = "foundry:skillsmith"
elif "WRONG" in query:
    name = "agentsmith"
else:
    name = "skillsmith"
if "TRIGGER" in query or "SCOPED" in query or "WRONG" in query:
    emit({{"type": "assistant", "message": {{"content": [
        {{"type": "tool_use", "name": "Skill", "input": {{"skill": name}}}}]}}}})
elif "OTHER" in query:
    emit({{"type": "assistant", "message": {{"content": [
        {{"type": "tool_use", "name": "Bash", "input": {{"command": "ls"}}}}]}}}})
emit({{"type": "result", "subtype": "success"}})
'''


@pytest.fixture
def fake(tmp_path, monkeypatch):
    exe = tmp_path / "fakeclaude"
    exe.write_text(FAKE.format(py=sys.executable))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / "argv.log"
    monkeypatch.setenv("FAKE_LOG", str(log))
    return exe, log


def make_skill(tmp_path, queries):
    d = tmp_path / "skillsmith"
    (d / "evals").mkdir(parents=True)
    (d / "SKILL.md").write_text("---\nname: skillsmith\ndescription: x\n---\n# S\n")
    (d / "evals" / "eval_queries.json").write_text(json.dumps(queries))
    return d


def qs(n_pos, n_neg, pos="TRIGGER pos", neg="plain neg"):
    return [{"query": f"{pos} {i}", "should_trigger": True} for i in range(n_pos)] + [
        {"query": f"{neg} {i}", "should_trigger": False} for i in range(n_neg)
    ]


def run(skill, exe, *extra):
    return te.main([str(skill), "--launcher", str(exe), "--runs", "2", *extra])


def result_of(skill):
    files = list((skill / "evals" / "results").glob("trigger-*.json"))
    assert len(files) == 1
    return json.loads(files[0].read_text())


# ---- detection


def test_classify_event_detection():
    skill_use = lambda s: {"type": "assistant", "message": {"content": [
        {"type": "tool_use", "name": "Skill", "input": {"skill": s}}]}}
    names = {"skillsmith"}
    assert te.classify_event(skill_use("skillsmith"), names) == ("trigger", "skillsmith")
    assert te.classify_event(skill_use("foundry:skillsmith"), names) == ("trigger", "foundry:skillsmith")
    assert te.classify_event(skill_use("agentsmith"), names) == ("other_tool", "agentsmith")
    assert te.classify_event(skill_use("notskillsmith"), names) == ("other_tool", "notskillsmith")
    assert te.classify_event({"type": "result"}, names) == ("done", None)
    assert te.classify_event({"type": "system"}, names) is None
    bash = {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Bash", "input": {}}]}}
    assert te.classify_event(bash, names) == ("other_tool", "Bash")


def test_accepted_alias_counts_as_trigger():
    """A slash command that wraps the skill (seen live: foundry:ss-evaluate) counts when accepted."""
    skill_use = lambda s: {"type": "assistant", "message": {"content": [
        {"type": "tool_use", "name": "Skill", "input": {"skill": s}}]}}
    assert te.classify_event(skill_use("foundry:ss-evaluate"), {"skillsmith"})[0] == "other_tool"
    assert te.classify_event(skill_use("foundry:ss-evaluate"), {"skillsmith", "ss-evaluate"})[0] == "trigger"


def test_run_end_to_end_detection(tmp_path, fake):
    exe, _ = fake
    queries = [
        {"query": "TRIGGER a", "should_trigger": True},
        {"query": "SCOPED b", "should_trigger": True},
        {"query": "WRONG c", "should_trigger": False},
        {"query": "OTHER d", "should_trigger": False},
        {"query": "nothing e", "should_trigger": False},
    ]
    skill = make_skill(tmp_path, queries)
    assert run(skill, exe) == 0
    rows = {r["query"][:3]: r for r in result_of(skill)["queries"]}
    assert rows["TRI"]["rate"] == 1.0 and rows["SCO"]["rate"] == 1.0
    assert rows["WRO"]["triggers"] == 0 and rows["OTH"]["triggers"] == 0
    assert all(r["result"] == "pass" for r in rows.values())


# ---- split


def test_split_deterministic_and_proportional():
    queries = qs(10, 10)
    a, b = te.make_split(queries, 42), te.make_split(queries, 42)
    assert a == b
    pos = {q["query"] for q in queries if q["should_trigger"]}
    assert len(set(a["train"]) & pos) == 6 and len(set(a["validation"]) & pos) == 4
    assert len(a["train"]) == 12 and len(a["validation"]) == 8
    assert not set(a["train"]) & set(a["validation"])
    assert te.make_split(queries, 7) != a


def test_split_not_overwritten_without_resplit(tmp_path, fake):
    exe, _ = fake
    skill = make_skill(tmp_path, qs(5, 5))
    run(skill, exe, "--dry-run")
    path = skill / "evals" / "trigger_split.json"
    original = path.read_text()
    run(skill, exe, "--dry-run", "--seed", "99")
    assert path.read_text() == original
    run(skill, exe, "--dry-run", "--seed", "99", "--resplit")
    assert path.read_text() != original


def test_stale_split_is_an_error(tmp_path, fake, capsys):
    exe, _ = fake
    skill = make_skill(tmp_path, qs(3, 3))
    run(skill, exe, "--dry-run")
    (skill / "evals" / "eval_queries.json").write_text(json.dumps(qs(4, 3)))
    assert run(skill, exe, "--dry-run") == 2
    assert "--resplit" in capsys.readouterr().err


# ---- validation


def test_validation_names_bad_item(tmp_path, capsys):
    skill = make_skill(tmp_path, [{"query": "ok", "should_trigger": True},
                                  {"query": "bad", "should_trigger": "yes"}])
    assert te.main([str(skill), "--dry-run"]) == 2
    err = capsys.readouterr().err
    assert "[1]" in err and "bad" in err and "should_trigger" in err


# ---- metrics


def test_metrics_math(tmp_path, fake):
    exe, _ = fake
    # 3 positives all trigger (TP=6); 1 negative triggers via WRONG? no: use TRIGGER in neg
    queries = qs(3, 0) + [
        {"query": "TRIGGER falsepos", "should_trigger": False},
        {"query": "nothing n1", "should_trigger": False},
        {"query": "nothing n2", "should_trigger": False},
        {"query": "OTHER missed", "should_trigger": True},
    ]
    skill = make_skill(tmp_path, queries)
    assert run(skill, exe) == 0
    r = result_of(skill)
    # runs=2: TP=6, FN=2, FP=2, TN=4
    assert r["precision"] == 0.75
    assert r["recall"] == 0.75
    assert r["false_positive_rate"] == round(2 / 6, 4)
    assert r["train"]["total"] + r["validation"]["total"] == 7
    fp = next(q for q in r["queries"] if q["query"] == "TRIGGER falsepos")
    assert fp["result"] == "fail"
    assert r["schema_version"] == 1 and r["kind"] == "trigger" and r["skill"] == "skillsmith"
    assert {q["split"] for q in r["queries"]} <= {"train", "validation"}


def test_threshold_is_strict():
    q = {"query": "q", "should_trigger": True, "split": "train"}
    runs = [{"triggered": True}, {"triggered": False}]
    assert te.summarize_query(q, runs, 0.5)["result"] == "fail"
    q["should_trigger"] = False
    assert te.summarize_query(q, runs, 0.5)["result"] == "fail"
    assert te.summarize_query(q, [{"triggered": False}] * 2, 0.5)["result"] == "pass"


# ---- errors


def test_errors_counted_separately(tmp_path, fake, capsys):
    exe, _ = fake
    queries = qs(2, 2) + [{"query": "BADJSON x", "should_trigger": True},
                          {"query": "HANG y", "should_trigger": False}]
    skill = make_skill(tmp_path, queries)
    code = run(skill, exe, "--timeout", "1")
    assert code == 1
    r = result_of(skill)
    errs = [q for q in r["queries"] if q["result"] == "error"]
    assert {q["query"] for q in errs} == {"BADJSON x", "HANG y"}
    assert "timeout" in next(q for q in errs if q["query"] == "HANG y")["errors"][0]
    assert r["train"]["total"] + r["validation"]["total"] == 4  # errors excluded
    assert r["precision"] == 1.0  # errors do not distort metrics
    assert "ERROR" in capsys.readouterr().err


def test_missing_launcher_is_error_not_crash(tmp_path):
    skill = make_skill(tmp_path, qs(2, 2))
    te.main([str(skill), "--launcher", "/nonexistent/claude", "--runs", "1"])
    assert all(q["result"] == "error" for q in result_of(skill)["queries"])


# ---- dry-run / flags


def test_dry_run_prints_and_runs_nothing(tmp_path, fake, capsys):
    exe, log = fake
    skill = make_skill(tmp_path, qs(3, 3))
    assert run(skill, exe, "--dry-run", "--max-queries", "2") == 0
    out = capsys.readouterr().out.strip().splitlines()
    assert len(out) == 2 and "--tools=Skill" in out[0]
    assert not log.exists()
    assert not (skill / "evals" / "results").exists()


def test_max_queries_limits_sweep(tmp_path, fake):
    exe, log = fake
    skill = make_skill(tmp_path, qs(3, 3))
    run(skill, exe, "--max-queries", "2")
    assert len(log.read_text().splitlines()) == 4  # 2 queries x 2 runs


def test_safety_flags_in_command():
    cmd = te.build_command("do the thing", "claude", "haiku", ["/p"])
    assert "--tools=Skill" in cmd
    disallowed = next(c for c in cmd if c.startswith("--disallowedTools="))
    for tool in ("Bash", "Edit", "Write", "WebFetch", "Agent"):
        assert tool in disallowed.split("=", 1)[1].split(",")
    assert "--strict-mcp-config" in cmd and "--permission-prompts=none" in cmd
    assert "--no-session-persistence" in cmd
    assert not any("dangerously" in c or "bypass" in c.lower() for c in cmd)
    assert "--max-turns" not in cmd
    assert cmd[-2:] == ["--", "do the thing"]
    assert ["--plugin-dir", "/p"] == cmd[cmd.index("--plugin-dir"):cmd.index("--plugin-dir") + 2]
    assert ["--model", "haiku"] == cmd[cmd.index("--model"):cmd.index("--model") + 2]


def test_omlx_launcher_form_and_model_label(tmp_path):
    cmd = te.build_command("q", "omlx launch claude --model Qwen:fast", "haiku", [])
    assert cmd[:6] == ["omlx", "launch", "claude", "--model", "Qwen:fast", "--"]
    assert te.model_label("omlx launch claude --model Qwen:fast", "haiku") == "Qwen:fast-haiku"
    assert te.slugify("Qwen:fast-haiku") == "qwen-fast-haiku"
    assert te.model_label("claude", None) == "default"


def test_runs_execute_in_temp_cwd_with_safety_flags(tmp_path, fake):
    exe, log = fake
    skill = make_skill(tmp_path, qs(1, 1))
    run(skill, exe, "--model", "haiku", "--plugin-dir", "/x")
    argv = json.loads(log.read_text().splitlines()[0])
    assert "--tools=Skill" in argv and "--no-session-persistence" in argv
    assert "--plugin-dir" in argv and "haiku" in argv
    r = result_of(skill)
    assert r["launcher"] == str(exe) and r["runs_per_query"] == 2


def test_next_free_never_overwrites(tmp_path):
    p = tmp_path / "trigger-x.json"
    assert te.next_free(p) == p
    p.write_text("{}")
    assert te.next_free(p).name == "trigger-x-2.json"
    (tmp_path / "trigger-x-2.json").write_text("{}")
    assert te.next_free(p).name == "trigger-x-3.json"
