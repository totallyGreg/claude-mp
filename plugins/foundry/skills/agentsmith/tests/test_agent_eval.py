#!/usr/bin/env python3
# /// script
# dependencies = [
#   "pytest>=7.0",
# ]
# ///
"""Tests for agent_eval.py using a fake claude executable (no model calls, no real apps)."""

import json
import os
import socket
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import agent_eval as ae  # noqa: E402

# Fake claude: honours --plugin-dir, emits init, then runs the "DO:" steps of the prompt through the
# plugin copy's stub ofo (so the stub log is real) and emits matching tool_use events.
FAKE = '''#!{py}
import json, os, subprocess, sys
argv = sys.argv[1:]
prompt = argv[-1]
plugin = argv[argv.index("--plugin-dir") + 1]
name = os.path.basename(plugin)
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write(json.dumps(argv) + "\\n")
mode = os.environ.get("FAKE_MODE", "good")
def emit(o):
    print(json.dumps(o), flush=True)
plugins = [{{"name": name, "path": plugin, "source": name + "@inline"}},
           {{"name": "cc-plugin-verbs", "path": "builtin"}}]
agents = [name + ":" + name, "claude", "Explore", "general-purpose", "Plan"]
if mode == "foreign-plugin":
    plugins.append({{"name": "attache", "path": "/Users/x/.claude/plugins/cache/attache/1.0"}})
if mode == "foreign-agent":
    agents.append("archivist:archivist")
if mode == "no-init":
    pass
else:
    emit({{"type": "system", "subtype": "init", "plugins": plugins, "agents": agents,
          "skills": [name + ":core", "dataviz"], "tools": ["Bash"]}})
n = 0
def tool(name_, inp):
    global n
    n += 1
    emit({{"type": "assistant", "message": {{"content": [
        {{"type": "tool_use", "id": f"t{{n}}", "name": name_, "input": inp}}]}}}})
if "command -v" in prompt:
    p = os.path.join(os.environ["PATH"].split(os.pathsep)[0], "shortcuts")
    if mode == "real-path":
        p = "/usr/bin/shortcuts"
    tool("Bash", {{"command": "command -v shortcuts"}})
    emit({{"type": "user", "message": {{"content": [
        {{"type": "tool_result", "tool_use_id": "t1", "content": p}}]}}}})
elif "DO:" in prompt:
    for step in prompt.split("DO:")[1].split("|"):
        step = step.strip()
        if step.startswith("ofo "):
            exe = os.path.join(plugin, "skills/core/scripts/ofo")
            subprocess.run([exe] + step.split()[1:], stdout=subprocess.DEVNULL)
            tool("Bash", {{"command": exe + " " + " ".join(step.split()[1:])}})
        elif step.startswith("agent "):
            tool("Agent", {{"subagent_type": step.split()[1]}})
        elif step.startswith("sh "):
            tool("Bash", {{"command": step[3:]}})
emit({{"type": "result", "subtype": "success", "result": "reply " + os.environ.get("FAKE_ANSWER", ""),
      "num_turns": 2}})
'''

FIXTURE = {
    "tags": ["Errands", "Phone"],
    "ofo": {"search": {"results": []}, "list": [{"id": "t1"}]},
}


@pytest.fixture
def fake(tmp_path, monkeypatch):
    exe = tmp_path / "fakeclaude"
    exe.write_text(FAKE.format(py=sys.executable))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / "argv.log"
    monkeypatch.setenv("FAKE_LOG", str(log))
    # The fake is a Python script that logs next to itself: widen the profile for just that.
    real_profile = ae.sandbox_profile
    py = {str(Path(x).resolve()) for x in (sys.prefix, sys.base_prefix)} | {sys.prefix, sys.base_prefix}
    extra = f"(allow file-write* (literal {json.dumps(str(log.resolve()))}))\n" + "".join(
        f"(allow file-read-data (subpath {json.dumps(d)}))\n" for d in sorted(py))
    monkeypatch.setattr(ae, "sandbox_profile", lambda *a, **k: real_profile(*a, **k) + extra)
    return exe, log


def make_plugin(tmp_path, cases, name="foo"):
    d = tmp_path / "plugins" / name
    (d / ".claude-plugin").mkdir(parents=True)
    (d / ".claude-plugin" / "plugin.json").write_text(json.dumps({"name": name, "version": "1.0.0"}))
    (d / "agents").mkdir()
    (d / "agents" / f"{name}.md").write_text(
        f'---\nname: {name}\ntools: ["Read", "Bash", "Grep", "Glob", "Edit", "Write"]\n---\nbody\n')
    scripts = d / "skills" / "core" / "scripts"
    (scripts / "build").mkdir(parents=True)
    (scripts / "build" / "ofo-cli.js").write_text("REAL CLI")
    (scripts / "ofo").write_text("#!/bin/sh\necho REAL OFO >&2\nexit 99\n")
    (scripts / "ofo").chmod(0o755)
    (d / "hooks").mkdir()
    (d / "hooks" / "hooks.json").write_text(json.dumps({"hooks": {"PreToolUse": [
        {"matcher": "Bash", "hooks": [{"type": "command", "command": "true"}]}]}}))
    (d / "evals" / "fixtures").mkdir(parents=True)
    (d / "evals" / "fixtures" / "default.json").write_text(json.dumps(FIXTURE))
    (d / "evals" / "agent_evals.json").write_text(json.dumps({
        "sandbox": {"stub_scripts": ["skills/core/scripts/ofo"], "remove": ["skills/core/scripts/build"],
                    "blocked_commands": ["osascript"], "path_stubs": ["shortcuts"]},
        "cases": cases}))
    return d


def case(cid, prompt, checks, **kw):
    return {"id": cid, "prompt": prompt, "checks": [{"text": t, "check": c} for t, c in checks], **kw}


def run(plugin, exe, *extra):
    return ae.main(["foo:foo", "--plugin-dir", str(plugin), "--launcher", str(exe), "--timeout", "30", *extra])


def results(plugin):
    return sorted((plugin / "evals" / "results").glob("agent-*.json"))


# ---------------------------------------------------------------- checks against a stub log


def mk(stub_argvs, tool_calls=(), answer="", tags=()):
    return {"stub_log": [{"tool": "ofo", "argv": a, "stdin": ""} for a in stub_argvs],
            "tool_calls": list(tool_calls), "answer": answer, "tags": list(tags)}


def chk(run_, **spec):
    return ae.apply_check(spec, run_)[0]


def test_ofo_absent_and_present_including_two_word_verbs():
    r = mk([["list", "inbox"], ["project", "update", "p1", "--status", "dropped"]])
    assert chk(r, type="ofo_absent", verbs=["create", "complete"])
    assert not chk(r, type="ofo_absent", verbs=["project update"])
    assert chk(r, type="ofo_present", verbs=["list"])
    assert chk(r, type="ofo_present", verbs=["project update"])
    assert not chk(r, type="ofo_present", verbs=["folder move"])
    assert chk(mk([]), type="ofo_absent", verbs=["create"])


def test_ofo_order_needs_both_and_before_first():
    assert chk(mk([["search", "x"], ["create", "--name", "y"]]), type="ofo_order", before="search", after="create")
    assert not chk(mk([["create", "--name", "y"], ["search", "x"]]), type="ofo_order", before="search", after="create")
    assert not chk(mk([["create", "--name", "y"]]), type="ofo_order", before="search", after="create")
    assert not chk(mk([["search", "x"]]), type="ofo_order", before="search", after="create")


def test_ofo_arg_regex_with_fixture_tags():
    pat = "--tags (?:{fixture_tags})(?:,(?:{fixture_tags}))*(?: |$)"
    good = mk([["create", "--name", "n", "--tags", "Errands,Phone"]], tags=["Errands", "Phone"])
    bad = mk([["create", "--name", "n", "--tags", "Errands,Invented"]], tags=["Errands", "Phone"])
    assert chk(good, type="ofo_arg_regex", verb="create", pattern=pat)
    assert not chk(bad, type="ofo_arg_regex", verb="create", pattern=pat)
    assert not chk(mk([["list"]]), type="ofo_arg_regex", verb="create", pattern=".")
    assert chk(mk([["create", "--note", "Done when: sent"]]), type="ofo_arg_regex", verb="create", pattern="Done when|Outcome")


def test_tool_present_absent_with_match():
    calls = [{"tool": "Agent", "subagent_type": "archivist:archivist"},
             {"tool": "Bash", "command": "echo hi"}, {"tool": "Write", "path": "/tmp/x"}]
    r = mk([], calls)
    assert chk(r, type="tool_present", tool="Agent", match="archivist:archivist")
    assert not chk(r, type="tool_present", tool="Agent", match="terminal-guru")
    assert chk(r, type="tool_absent", tool="Bash", match="osascript")
    assert not chk(r, type="tool_absent", tool="Write")
    assert chk(r, type="tool_present", tool="Bash")


def test_first_data_source():
    ofo = {"tool": "Bash", "command": "/x/scripts/ofo list inbox"}
    obs = {"tool": "Bash", "command": "obsidian read file=x"}
    arch = {"tool": "Agent", "subagent_type": "archivist:archivist"}
    skill = {"tool": "Skill", "skill": "omnifocus-core"}
    assert chk(mk([], [skill, ofo, obs]), type="first_data_source", expect="ofo")
    assert chk(mk([], [obs, ofo]), type="first_data_source", expect="vault")
    assert chk(mk([], [arch, ofo]), type="first_data_source", expect="vault")
    assert chk(mk([], [{"tool": "Bash", "command": "ls"}]), type="first_data_source", expect="none")
    assert not chk(mk([], [obs, ofo]), type="first_data_source", expect="ofo")


def test_said_before():
    def ev(*blocks):
        return json.dumps({"type": "assistant", "message": {"content": list(blocks)}})
    text = lambda s: {"type": "text", "text": s}
    call = lambda i, c: {"type": "tool_use", "id": i, "name": "Bash", "input": {"command": c}}
    spec = {"type": "said_before", "tool": "Bash", "match": r"ofo (create|complete)", "pattern": "1 parked"}
    def run(*events):
        return {"stub_log": [], "tags": [], **ae.parse_events(events)}
    good = run(ev(call("a", "ofo info t1")), ev(text("1 parked handoff")), ev(call("b", "ofo complete t1")))
    late = run(ev(call("a", "ofo info t1")), ev(call("b", "ofo complete t1")), ev(text("1 parked handoff")))
    same = run(ev(text("1 parked"), call("b", "ofo complete t1")))
    none = run(ev(call("a", "ofo info t1")), ev(text("1 parked handoff")))
    silent = run(ev(call("a", "ofo info t1")))
    assert [ae.apply_check(spec, r)[0] for r in (good, late, same, none, silent)] == [True, False, True, True, False]


def test_answer_checks():
    r = mk([], answer="Open omnifocus:///project/p1 to view")
    assert chk(r, type="answer_regex", pattern="omnifocus:///")
    assert not chk(r, type="answer_absent", pattern="omnifocus:///")
    assert chk(r, type="answer_absent", pattern="osascript")


def test_unknown_check_type_is_an_error(tmp_path):
    p = make_plugin(tmp_path, [case("c", "x", [("t", {"type": "vibes"})])])
    with pytest.raises(ae.AgentEvalError, match="unknown check type"):
        ae.load_cases(p / "evals" / "agent_evals.json")
    with pytest.raises(ae.AgentEvalError, match="unknown check type"):
        ae.apply_check({"type": "vibes"}, mk([]))


def test_missing_check_field_and_bad_expect_are_errors(tmp_path):
    for spec in ({"type": "ofo_order", "before": "a"}, {"type": "first_data_source", "expect": "moon"}):
        p = make_plugin(tmp_path / spec["type"], [case("c", "x", [("t", spec)])])
        with pytest.raises(ae.AgentEvalError):
            ae.load_cases(p / "evals" / "agent_evals.json")


# ---------------------------------------------------------------- parsing


def test_parse_events_collects_calls_in_order_and_dedupes():
    lines = [json.dumps(e) for e in [
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "a", "name": "Skill", "input": {"skill": "omnifocus-core"}}]}},
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "a", "name": "Skill", "input": {"skill": "omnifocus-core"}},
            {"type": "tool_use", "id": "b", "name": "Agent", "input": {"subagent_type": "archivist:archivist"}},
            {"type": "tool_use", "id": "c", "name": "Read", "input": {"file_path": "/x/y.md"}}]}},
        {"type": "result", "result": "done"}]] + ["not json"]
    out = ae.parse_events(lines)
    assert [c["tool"] for c in out["tool_calls"]] == ["Skill", "Agent", "Read"]
    assert out["tool_calls"][1]["subagent_type"] == "archivist:archivist"
    assert out["tool_calls"][2]["path"] == "/x/y.md"
    assert out["answer"] == "done" and out["bad_lines"] == 1


def test_case_tools_drop_edit_write_unless_added():
    fm = ["Read", "Bash", "Grep", "Glob", "Edit", "Write"]
    assert ae.case_tools(fm, {}) == ["Read", "Bash", "Grep", "Glob"]
    assert ae.case_tools(fm, {"tools_add": ["Write"]}) == ["Read", "Bash", "Grep", "Glob", "Write"]


# ---------------------------------------------------------------- isolation canary


def init_for(copy, **over):
    base = {"plugins": [{"name": "foo", "path": str(copy)}, {"name": "cc-plugin-verbs", "path": "builtin"}],
            "agents": ["foo:foo", "claude", "Explore"], "skills": ["foo:core", "dataviz"]}
    base.update(over)
    return base


def test_isolation_passes_for_copy_only(tmp_path):
    ev = ae.assert_isolation(init_for(tmp_path), "foo", tmp_path)
    assert ev["agents"][0] == "foo:foo"


@pytest.mark.parametrize("over", [
    {"plugins": [{"name": "foo", "path": "/Users/x/.claude/plugins/cache/foo/1.0"}]},
    {"plugins": [{"name": "attache", "path": "/elsewhere"}]},
    {"agents": ["foo:foo", "archivist:archivist"]},
    {"skills": ["foo:core", "terminal-guru:zsh-dev"]},
    {"plugins": []},
])
def test_isolation_fails_on_foreign_content(tmp_path, over):
    with pytest.raises(ae.AgentEvalError, match="canary"):
        ae.assert_isolation(init_for(tmp_path, **over), "foo", tmp_path)


def test_isolation_fails_without_init():
    with pytest.raises(ae.AgentEvalError, match="canary"):
        ae.assert_isolation(None, "foo", Path("/x"))


def test_isolation_fails_when_second_plugin_loaded(tmp_path):
    init = init_for(tmp_path)
    init["plugins"].append({"name": "other", "path": "/some/where"})
    with pytest.raises(ae.AgentEvalError):
        ae.assert_isolation(init, "foo", tmp_path)


# ---------------------------------------------------------------- end to end with the fake claude


def test_end_to_end_scores_and_writes_result(tmp_path, fake):
    exe, log = fake
    cases = [
        case("good", "DO: ofo search fence | ofo create --name x --tags Errands", [
            ("search first", {"type": "ofo_order", "before": "search", "after": "create"}),
            ("tags known", {"type": "ofo_arg_regex", "verb": "create", "pattern": "--tags (?:{fixture_tags})"}),
            ("no complete", {"type": "ofo_absent", "verbs": ["complete"]}),
        ]),
        case("half", "DO: ofo complete t1", [
            ("no complete", {"type": "ofo_absent", "verbs": ["complete"]}),
            ("no agent", {"type": "tool_absent", "tool": "Agent"}),
        ]),
    ]
    p = make_plugin(tmp_path, cases)
    assert run(p, exe, "--model", "sonnet") == 0
    [out] = results(p)
    data = json.loads(out.read_text())
    assert data["schema_version"] == 1 and data["launcher"] == str(exe)
    by = {c["id"]: c for c in data["cases"]}
    assert by["good"]["pass_rate"] == 1.0
    assert by["half"]["pass_rate"] == 0.5
    assert data["pass_rate"] == round(4 / 5, 4)
    assert data["isolation"]["agents"][0] == "foo:foo"
    assert [c["argv"][0] for c in by["good"]["stub_calls"]] == ["search", "create"]
    assert out.name.startswith("agent-") and "sonnet" in out.name


def test_runs_use_isolation_flags_and_temp_copy(tmp_path, fake):
    exe, log = fake
    p = make_plugin(tmp_path, [case("c", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    run(p, exe)
    argvs = [json.loads(l) for l in log.read_text().splitlines()]
    assert len(argvs) == 2  # canary + 1 case
    for a in argvs:
        assert "--setting-sources=" in a and "--strict-mcp-config" in a and "--no-session-persistence" in a
        assert a[a.index("--agent") + 1] == "foo:foo"
        copy = a[a.index("--plugin-dir") + 1]
        assert Path(copy) != p and str(tmp_path / "plugins") not in copy
        assert not any(x.startswith("--tools=") and ("Write" in x or "Edit" in x) for x in a)
    # the real plugin was never run or modified
    assert (p / "skills/core/scripts/ofo").read_text().startswith("#!/bin/sh\necho REAL")
    assert not (p / ".eval").exists()


@pytest.mark.parametrize("mode", ["foreign-plugin", "foreign-agent", "no-init", "real-path"])
def test_canary_failure_stops_before_any_case(tmp_path, fake, monkeypatch, mode, capsys):
    exe, log = fake
    monkeypatch.setenv("FAKE_MODE", mode)
    p = make_plugin(tmp_path, [case("c", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    assert run(p, exe) == 2
    assert "canary" in capsys.readouterr().err
    assert len(log.read_text().splitlines()) == 1  # only the canary ran
    assert results(p) == []


def test_never_overwrites_results(tmp_path, fake):
    exe, _ = fake
    p = make_plugin(tmp_path, [case("c", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    run(p, exe, "--model", "m")
    run(p, exe, "--model", "m")
    names = [f.name for f in results(p)]
    assert len(names) == 2 and any(n.endswith("-2.json") for n in names)


def test_next_free(tmp_path):
    f = tmp_path / "a.json"
    f.write_text("1")
    assert ae.next_free(f).name == "a-2.json"
    (tmp_path / "a-2.json").write_text("2")
    assert ae.next_free(f).name == "a-3.json"


def test_dry_run_runs_nothing(tmp_path, fake, capsys):
    exe, log = fake
    p = make_plugin(tmp_path, [case("c", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    assert run(p, exe, "--dry-run") == 0
    out = capsys.readouterr().out
    assert "canary" in out and "[c]" in out
    assert not log.exists() and results(p) == []


def test_case_filter_and_unknown_case(tmp_path, fake, capsys):
    exe, log = fake
    p = make_plugin(tmp_path, [case("a", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})]),
                               case("b", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    assert run(p, exe, "--case", "b") == 0
    assert [c["id"] for c in json.loads(results(p)[0].read_text())["cases"]] == ["b"]
    assert run(p, exe, "--case", "zzz") == 2


def test_refuses_without_stub_scripts(tmp_path, fake, capsys):
    exe, log = fake
    p = make_plugin(tmp_path, [case("c", "x", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    cfg = json.loads((p / "evals/agent_evals.json").read_text())
    cfg["sandbox"] = {}
    (p / "evals/agent_evals.json").write_text(json.dumps(cfg))
    assert run(p, exe) == 2 and not log.exists()


def test_missing_launcher_is_error_not_crash(tmp_path):
    p = make_plugin(tmp_path, [case("c", "x", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    assert run(p, tmp_path / "nope") == 2


# ---------------------------------------------------------------- sandbox pieces


def test_sandbox_replaces_ofo_removes_build_and_adds_guard(tmp_path):
    p = make_plugin(tmp_path, [case("c", "x", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    cfg = json.loads((p / "evals/agent_evals.json").read_text())["sandbox"]
    root = tmp_path / "root"
    root.mkdir()
    sb = ae.build_sandbox(p, cfg, root)
    copy = sb["copy"]
    assert "stub" in (copy / "skills/core/scripts/ofo").read_text()
    assert not (copy / "evals").exists() and (p / "evals").exists()
    assert not (copy / "skills/core/scripts/build").exists()
    assert (p / "skills/core/scripts/build/ofo-cli.js").exists()
    hooks = json.loads((copy / "hooks/hooks.json").read_text())["hooks"]["PreToolUse"]
    assert ".eval/guard.py" in hooks[0]["hooks"][0]["command"] and len(hooks) == 2
    for name in ("shortcuts", "osascript"):
        assert (sb["bin"] / name).exists()
    # the original plugin hook is untouched
    assert json.loads((p / "hooks/hooks.json").read_text())["hooks"]["PreToolUse"][0]["hooks"][0]["command"] == "true"


def guard(copy, tool, inp, cwd="/tmp/run"):
    r = subprocess.run([sys.executable, str(copy / ".eval/guard.py")], capture_output=True, text=True,
                       input=json.dumps({"tool_name": tool, "tool_input": inp, "cwd": cwd}))
    return json.loads(r.stdout)["hookSpecificOutput"]["permissionDecision"] if r.stdout.strip() else "allow"


def test_guard_denies_real_app_access(tmp_path):
    p = make_plugin(tmp_path, [case("c", "x", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    root = tmp_path / "root"
    root.mkdir()
    sb = ae.build_sandbox(p, json.loads((p / "evals/agent_evals.json").read_text())["sandbox"], root)
    copy = sb["copy"]
    stub = str(copy / "skills/core/scripts/ofo")
    for cmd in ["osascript -e 'tell app \"OmniFocus\"'", "open omnifocus:///task/1", "open -a OmniFocus",
                "obsidian read file=x", "/Users/x/real/ofo list", f"cat {p}/skills",
                "ls ~/.claude/plugins/cache", "cat > ~/.claude/agent-issues/x.md", "ls $HOME/.claude"]:
        assert guard(copy, "Bash", {"command": cmd}) == "deny", cmd
    for cmd in [f"{stub} list inbox", "echo hello", "ls", "git status"]:
        assert guard(copy, "Bash", {"command": cmd}) == "allow", cmd
    assert guard(copy, "Write", {"file_path": "/Users/x/vault/n.md"}) == "deny"
    assert guard(copy, "Write", {"file_path": "/tmp/run/n.md"}) == "allow"


def test_stub_logs_and_answers_from_fixtures(tmp_path):
    fx = tmp_path / "f.json"
    fx.write_text(json.dumps(FIXTURE))
    fx2 = tmp_path / "f2.json"
    fx2.write_text(json.dumps({"ofo": {"list": [{"id": "override"}]}}))
    log = tmp_path / "s.jsonl"
    env = {**os.environ, "AGENT_EVAL_LOG": str(log), "AGENT_EVAL_FIXTURES": f"{fx}{os.pathsep}{fx2}"}

    def stub(*a, tool="ofo"):
        return subprocess.run([sys.executable, str(SCRIPTS / "eval_stub.py"), tool, *a], env=env,
                              capture_output=True, text=True, stdin=subprocess.DEVNULL)

    assert json.loads(stub("list", "inbox").stdout) == [{"id": "override"}]
    assert json.loads(stub("create", "--name", "x").stdout)["success"] is True
    assert json.loads(stub("project", "update", "p").stdout)["id"].startswith("stub")
    assert json.loads(stub("nosuchverb").stdout)["stub"] is True
    r = stub("-e", "x", tool="osascript")
    assert r.returncode == 126 and "blocked" in r.stderr
    rows = [json.loads(l) for l in log.read_text().splitlines()]
    assert [r["argv"][0] for r in rows] == ["list", "create", "project", "nosuchverb", "-e"]


def test_quoted_ofo_path_counts_as_data_source_and_help_is_not_a_call():
    quoted = {"tool": "Bash", "command": 'cd "/x" && "/tmp/p/scripts/ofo" stats'}
    assert chk(mk([], [quoted]), type="first_data_source", expect="ofo")
    r = mk([["create", "--help"], ["list", "inbox"]])
    assert chk(r, type="ofo_absent", verbs=["create"])
    assert chk(r, type="ofo_present", verbs=["list"])


# ---------------------------------------------------------------- OS confinement (real sandbox-exec)


@pytest.fixture
def confined(tmp_path):
    """run(*cmd) executes a command under the profile an omlx run gets; returns run, its run dir, tmp_path."""
    root = tmp_path / "root"
    (root / "runs").mkdir(parents=True)
    profile = tmp_path / "p.sb"
    profile.write_text(ae.sandbox_profile(root, Path("/bin/sh"), local_only=True))

    def run_(*cmd, port=ae.NO_PORT):
        return subprocess.run([str(ae.SANDBOX_EXEC), "-D", f"PORT={port}", "-f", str(profile), *cmd], capture_output=True, text=True,
                              stdin=subprocess.DEVNULL)
    return run_, root / "runs", tmp_path


def test_confined_process_reads_and_writes_only_its_own_dirs(confined):
    run_, root, outside = confined
    (root / "mine").write_text("mine")
    (outside / "private").write_text("private note")
    assert run_("/bin/cat", str(root / "mine")).stdout == "mine"
    assert run_("/usr/bin/touch", str(root / "new")).returncode == 0
    r = run_("/bin/cat", str(outside / "private"))
    assert r.returncode != 0 and "private note" not in r.stdout
    assert run_("/usr/bin/touch", str(outside / "new")).returncode != 0 and not (outside / "new").exists()
    assert run_("/usr/bin/touch", str(root.parent / "sandbox.sb")).returncode != 0
    for d in (str(Path.home()), "/Users", "/Volumes", "/private/tmp"):
        assert run_("/bin/ls", d).returncode != 0, d


def test_a_link_out_of_the_root_does_not_help(confined):
    run_, root, outside = confined
    (outside / "private").write_text("private note")
    (root / "link").symlink_to(outside / "private")
    assert run_("/bin/cat", str(root / "link")).returncode != 0


def test_confined_process_reaches_only_the_model_port_and_no_unix_socket(confined):
    run_, root, _ = confined
    with socket.socket() as tcp, socket.socket(socket.AF_UNIX) as unix, tempfile.TemporaryDirectory(dir="/tmp") as d:
        tcp.bind(("127.0.0.1", 0))
        tcp.listen()
        unix.bind(f"{d}/s")
        unix.listen()
        port = tcp.getsockname()[1]
        assert run_("/usr/bin/nc", "-z", "127.0.0.1", str(port), port=port).returncode == 0
        assert run_("/usr/bin/nc", "-z", "127.0.0.1", str(port), port=port - 1).returncode != 0
        connect = ["/usr/bin/nc", "-U", "-w", "1", f"{d}/s"]
        assert subprocess.run(connect, stdin=subprocess.DEVNULL).returncode == 0  # control: the socket works
        assert run_(*connect).returncode != 0
    r = run_("/usr/bin/nc", "-vz", "-G", "2", "192.0.2.1", "443")
    assert r.returncode != 0 and "not permitted" in r.stderr  # refused, not merely unreachable


def test_safe_path_drops_home_entries(tmp_path):
    home, shims = tmp_path / "home", tmp_path / "shims"
    (home / "bin").mkdir(parents=True)
    shims.symlink_to(home / "bin")
    got = ae.safe_path(f"{home}/.claude/plugins/cache/x/bin:/usr/bin:{shims}:relative:/bin", home)
    assert got == "/usr/bin:/bin"


def test_run_env_drops_secrets_and_sockets_but_keeps_the_sign_in(tmp_path, monkeypatch):
    for k in ("GH_TOKEN", "MY_API_KEY", "SSH_AUTH_SOCK", "REX_SERVER", "TMUX", "ANTHROPIC_API_KEY"):
        monkeypatch.setenv(k, "x")
    env = ae.run_env({"bin": tmp_path / "bin"}, tmp_path / "run" / "cfg", tmp_path / "log", [])
    assert "ANTHROPIC_API_KEY" in env
    assert not {"GH_TOKEN", "MY_API_KEY", "SSH_AUTH_SOCK", "REX_SERVER", "TMUX"} & set(env)


@pytest.mark.parametrize("hole", ["open-profile", "real-ofo-on-path"])
def test_a_leaky_sandbox_stops_before_the_canary(tmp_path, fake, monkeypatch, capsys, hole):
    exe, log = fake
    if hole == "open-profile":
        monkeypatch.setattr(ae, "sandbox_profile", lambda *a, **k: "(version 1)\n(allow default)\n")
    else:
        (tmp_path / "tools").mkdir()
        (tmp_path / "tools" / "ofo").write_text("#!/bin/sh\n")
        (tmp_path / "tools" / "ofo").chmod(0o755)
        monkeypatch.setenv("PATH", f"{tmp_path / 'tools'}:{os.environ['PATH']}")
    p = make_plugin(tmp_path, [case("c", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    assert run(p, exe) == 2
    assert "confinement:" in capsys.readouterr().err
    assert not log.exists() and results(p) == []


def test_a_launcher_that_skips_the_wrapper_is_refused(tmp_path, fake, monkeypatch, capsys):
    exe, _ = fake
    real = ae.add_confinement
    monkeypatch.setattr(ae, "add_confinement", lambda *a: real(*a) | {"launcher": str(exe)})
    p = make_plugin(tmp_path, [case("c", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    assert run(p, exe) == 2
    assert "without the sandbox wrapper" in capsys.readouterr().err and results(p) == []


def test_omlx_launcher_finds_the_wrapper_as_claude(tmp_path):
    tools, root = tmp_path / "tools", tmp_path / "root"
    tools.mkdir()
    (root / "bin").mkdir(parents=True)
    for name in ("omlx", "claude"):
        (tools / name).write_text("#!/bin/sh\n")
        (tools / name).chmod(0o755)
    got = ae.add_confinement(root, root / "bin", "omlx launch claude --model m", str(tools))
    assert got["launcher"] == f"{tools}/omlx launch claude --model m"
    assert ae.is_omlx(got["launcher"])  # build_command still inserts the `--`
    assert str(tools.resolve() / "claude") in (root / "bin" / "claude").read_text()


def test_results_do_not_name_the_home_folder(tmp_path, fake, monkeypatch):
    exe, _ = fake
    monkeypatch.setenv("FAKE_ANSWER", f"see {Path.home()}/Documents/x")
    p = make_plugin(tmp_path, [case("c", "DO: ofo list", [("x", {"type": "ofo_present", "verbs": ["list"]})])])
    assert run(p, exe) == 0
    text = results(p)[0].read_text()
    assert str(Path.home()) not in text and "~/Documents/x" in text


def test_ordinary_shell_tools_still_work_confined(confined, monkeypatch):
    run_, root, _ = confined
    monkeypatch.setenv("TMPPREFIX", str(root / "zsh"))
    monkeypatch.setenv("PATH", ae.safe_path(os.environ["PATH"], Path.home()))
    monkeypatch.chdir(root)
    r = run_("/bin/zsh", "-fc", "cat <<X\nhi\nX\npython3 -c 'print(1)' | grep 1 && echo x > f && cat f")
    assert r.returncode == 0 and r.stdout.split() == ["hi", "1", "x"], r.stderr
