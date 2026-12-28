"""The two silent failures, with a stubbed `fm` and stubbed HTTP: no license change, no GPU."""

import importlib.util
import io
import json
import os
import subprocess
import sys
import urllib.error
from email.message import Message
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/local-inference/scripts"
spec = importlib.util.spec_from_file_location("decide", SCRIPTS / "decide.py")
decide = importlib.util.module_from_spec(spec)
spec.loader.exec_module(decide)

NOTICE = "LEGAL NOTICE & TERMS\n\nYOU HAVE NOT AGREED TO THE FOUNDATION MODELS CLI LEGAL NOTICE & TERMS."
# Like the real one: unlicensed, every command prints the notice and exits 0.
STUB = f"""#!/bin/sh
echo "$*" >> "$STUB_LOG"
[ -n "$STUB_LICENSED" ] || {{ printf '%s\\n' '{NOTICE}'; exit 0; }}
case $1 in
  license) echo 'Agreed to license FM1 version 1.1.' ;;
  count-tokens) echo "${{STUB_TOKENS:-50}}" ;;
  respond) cat >/dev/null; printf '%s\\n' "$STUB_ANSWER" ;;
esac
"""
SCHEMA = {"type": "object", "required": ["version"], "properties": {"version": {"type": "string"}}}
XGRAMMAR = '{"error": "Structured output is unavailable: xgrammar failed to load in this build."}'


@pytest.fixture
def fm(tmp_path, monkeypatch):
    stub = tmp_path / "fm"
    stub.write_text(STUB)
    stub.chmod(0o755)
    log = tmp_path / "fm.log"
    log.touch()
    for k, v in {"FM": str(stub), "STUB_LOG": str(log), "STUB_LICENSED": "1",
                 "STUB_ANSWER": '{"version": "from-fm"}'}.items():
        monkeypatch.setenv(k, v)
    return log


def run(*args, **kw):
    return subprocess.run([str(a) for a in args], capture_output=True, text=True, timeout=60, **kw)


def assert_names_the_fix(r, code):
    assert r.returncode == code, r.stderr
    assert "sudo fm license" in r.stderr
    assert "NOTICE" not in r.stdout


def test_unlicensed_fm_fails_and_names_the_fix(fm, monkeypatch):
    monkeypatch.setenv("STUB_LICENSED", "")
    r = run(SCRIPTS / "fm.sh", "respond", "--no-stream", "hi")
    assert_names_the_fix(r, 3)
    assert "respond" not in fm.read_text()


def test_licensed_fm_passes_through(fm):
    r = run(SCRIPTS / "fm.sh", "respond", "--no-stream", "hi")
    assert (r.returncode, r.stdout) == (0, '{"version": "from-fm"}\n')


def test_see_sh_unlicensed(fm, monkeypatch, tmp_path):
    monkeypatch.setenv("STUB_LICENSED", "")
    (tmp_path / "a.png").touch()
    assert_names_the_fix(run(SCRIPTS / "see.sh", "--fm", tmp_path / "a.png"), 3)


def test_see_sh_licensed(fm, tmp_path):
    (tmp_path / "a.png").touch()
    r = run(SCRIPTS / "see.sh", "--fm", tmp_path / "a.png")
    assert (r.returncode, r.stdout) == (0, '{"version": "from-fm"}\n'), r.stderr


def test_eval_decide_unlicensed_stops(fm, monkeypatch, tmp_path):
    monkeypatch.setenv("STUB_LICENSED", "")
    backlog = tmp_path / "b.md"
    backlog.write_text("- **P1** bug `Audio` · 2026-01-01 · It crashes\n")
    assert_names_the_fix(run(sys.executable, SCRIPTS / "eval_decide.py", backlog, "fm"), 1)


class Response(io.BytesIO):
    def __init__(self, body, headers=()):
        super().__init__(json.dumps(body).encode())
        self.headers = dict(headers)


@pytest.fixture
def omlx(monkeypatch, tmp_path):
    """Stub oMLX. `reply` is the chat answer: a string, (string, headers), or (code, body)."""
    state = {"reply": '{"version": "from-omlx"}', "sent": []}

    def urlopen(req, timeout=None):
        if req.full_url.endswith("/models"):
            return Response({"data": [{"id": "M:decide"}]})
        state["sent"].append(json.loads(req.data))
        reply = state["reply"]
        if isinstance(reply, tuple) and isinstance(reply[0], int):
            raise urllib.error.HTTPError(req.full_url, reply[0], "", Message(), io.BytesIO(reply[1].encode()))
        text, headers = reply if isinstance(reply, tuple) else (reply, {})
        return Response({"choices": [{"message": {"content": text}}]}, headers)

    monkeypatch.setattr(decide.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(decide, "api_key", lambda: "k")
    schema = tmp_path / "s.json"
    schema.write_text(json.dumps(SCHEMA))
    state["schema"] = str(schema)
    return state


def ask(monkeypatch, capsys, *args):
    monkeypatch.setattr(sys, "argv", ["decide.py", *args, "which version?"])
    code = decide.main()
    out = capsys.readouterr()
    return code, out.out.strip(), out.err


def test_schema_answered_by_omlx_through_response_format(fm, omlx, monkeypatch, capsys):
    code, out, err = ask(monkeypatch, capsys, "--schema", omlx["schema"])
    assert (code, json.loads(out)) == (0, {"version": "from-omlx"})
    assert "answered by M:decide" in err
    body = omlx["sent"][0]
    assert body["response_format"]["json_schema"]["schema"] == SCHEMA
    assert "structured_outputs" not in body and '"version"' in body["messages"][0]["content"]
    assert fm.read_text() == ""


@pytest.mark.parametrize("reply", [
    (400, XGRAMMAR),
    ('{"version": "x"}', {"Warning": '199 omlx "response_format json_schema not enforced"'}),
    "Sure! The version is 2.",
    '{"other": 1}',
    '{"version": 2}',
])
def test_schema_falls_back_to_fm_and_says_so(fm, omlx, monkeypatch, capsys, reply):
    omlx["reply"] = reply
    code, out, err = ask(monkeypatch, capsys, "--schema", omlx["schema"])
    assert (code, json.loads(out)) == (0, {"version": "from-fm"}), err
    assert "answered by fm" in err and "could not enforce" in err


def test_input_too_long_for_fm(fm, omlx, monkeypatch, capsys):
    omlx["reply"] = (400, XGRAMMAR)
    monkeypatch.setenv("STUB_TOKENS", "7500")
    code, out, err = ask(monkeypatch, capsys, "--schema", omlx["schema"])
    assert (code, out) == (1, "")
    assert "xgrammar" in err and "too long for fm" in err
    assert "respond" not in fm.read_text()


def test_fallback_with_unlicensed_fm_names_the_fix(fm, omlx, monkeypatch, capsys):
    omlx["reply"] = (400, XGRAMMAR)
    monkeypatch.setenv("STUB_LICENSED", "")
    code, out, err = ask(monkeypatch, capsys, "--schema", omlx["schema"])
    assert (code, out) == (1, "")
    assert "xgrammar" in err and "sudo fm license" in err


def test_fm_answer_is_checked_too(fm, omlx, monkeypatch, capsys):
    omlx["reply"] = (400, XGRAMMAR)
    monkeypatch.setenv("STUB_ANSWER", "I can't help with that.")
    code, out, err = ask(monkeypatch, capsys, "--schema", omlx["schema"])
    assert (code, out) == (1, "")
    assert "not JSON" in err


def test_other_server_errors_do_not_reach_fm(fm, omlx, monkeypatch, capsys):
    omlx["reply"] = (500, "boom")
    code, out, err = ask(monkeypatch, capsys, "--schema", omlx["schema"])
    assert (code, out) == (1, "") and "HTTP 500" in err
    assert fm.read_text() == ""


def test_chat_choices(fm, omlx, monkeypatch, capsys):
    omlx["reply"] = '{"answer": "bug"}'
    code, out, err = ask(monkeypatch, capsys, "--choices", "bug,other", "--chat", "--system", "c")
    assert (code, out) == (0, "bug")
    omlx["reply"] = (400, XGRAMMAR)
    code, out, err = ask(monkeypatch, capsys, "--choices", "bug,other", "--chat", "--system", "c")
    assert (code, out) == (1, "") and "drop --chat" in err
    assert fm.read_text() == ""


def test_installer_copies_what_see_sh_needs(tmp_path):
    r = run(SCRIPTS / "install_pi_extensions.sh", env={**os.environ, "PI_CODING_AGENT_DIR": str(tmp_path)})
    assert r.returncode == 0, r.stderr
    assert {"see.sh", "fm.sh", "fm_schema.jq"} <= {p.name for p in (tmp_path / "extensions").iterdir()}
