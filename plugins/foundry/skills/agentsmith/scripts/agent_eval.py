#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Agent behaviour runner: does an agent do the right thing as the main-session agent?

Counterpart of skillsmith's trigger_eval.py. Runs `claude -p --agent <plugin>:<agent>` once
per case against a sandboxed COPY of the plugin, records every tool call, then applies the
typed checks from the case file.

Usage:
    uv run scripts/agent_eval.py <plugin>:<agent> [--plugin-dir PATH] [--cases FILE]
        [--case ID ...] [--launcher "claude"] [--model M] [--concurrency 2]
        [--timeout 300] [--dry-run]

Local model (oMLX, see plugins/local-inference):
    uv run scripts/agent_eval.py attache:attache --plugin-dir plugins/attache \\
        --launcher "omlx launch claude --model <omlx-model>" --model sonnet

Input:  <plugin>/evals/agent_evals.json   (format: references/agent_evals_house.md)
Output: <plugin>/evals/results/agent-<date>-<model-slug>.json  (never overwrites)

SAFETY (the run must never touch the user's real applications):
  1. Stubbed CLIs. The plugin is copied to a temp dir; every script named in the case file's
     sandbox.stub_scripts is replaced by a recording stub (eval_stub.py) that logs argv to
     $AGENT_EVAL_LOG and answers from fixtures. sandbox.path_stubs (e.g. shortcuts) and
     sandbox.blocked_commands (osascript, open, obsidian) are stubbed on PATH the same way.
  2. Isolation. CLAUDE_CONFIG_DIR is a throwaway dir and --setting-sources "" loads no
     user/project/local settings, so the only plugin loaded is the --plugin-dir copy. A canary
     run reads the stream-json system/init event and asserts that before any case runs; if it
     cannot be proven the runner stops. (--safe-mode was tried and also drops --plugin-dir.)
  3. Belt and braces. A PreToolUse hook added to the COPY's hooks.json denies Bash commands that
     contain osascript, omnifocus://, `open -a OmniFocus`, the obsidian CLI or an `ofo` path
     that is not the stub's, and Write/Edit outside the run's temp cwd. ATTACHE_EVAL=1 is set.
  4. Bounded: temp cwd, stdin from /dev/null, --no-session-persistence, kill at --timeout.
  5. OS sandbox (macOS sandbox-exec; without it the runner refuses to run). `claude` is started
     through a wrapper that confines it and everything it spawns: no reading of /Users, /Volumes or
     other temp files, no writing outside the run dirs, no Spotlight, keychain, AppleEvents,
     LaunchServices or unix sockets; under omlx, network to the model server only. HOME is a throwaway dir;
     PATH entries under the real home and secrets in the environment are dropped. prove_confinement
     tests this without a model before anything runs.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

SCHEMA_VERSION = 1
HERE = Path(__file__).resolve().parent
STUB_SRC = HERE / "eval_stub.py"
BUILTIN_AGENTS = {"claude", "Explore", "general-purpose", "Plan", "statusline-setup"}
DEFAULT_DENY = ["osascript", "omnifocus://", "open -a OmniFocus", "obsidian"]
CHECK_TYPES = {
    "ofo_absent", "ofo_present", "ofo_order", "ofo_arg_regex",
    "tool_present", "tool_absent", "first_data_source",
    "said_before",  # a message to the user that comes before the first matching tool call
    "answer_regex", "answer_absent",  # extension: final reply text (link-over-code, gap surfaced)
}
SANDBOX_EXEC = Path("/usr/bin/sandbox-exec")
NO_PORT = 1  # profiles reject port 0; nothing listens on 1
CANARY_PROMPT = "Run the Bash command `command -v shortcuts`, then reply with the single word ok."


class AgentEvalError(Exception):
    """User-facing configuration or input error."""


# ---------------------------------------------------------------- input


def load_cases(path: Path) -> dict:
    if not path.is_file():
        raise AgentEvalError(f"missing {path}")
    try:
        data = json.loads(path.read_text())
    except json.JSONDecodeError as e:
        raise AgentEvalError(f"{path}: invalid JSON: {e}") from e
    if not isinstance(data, dict) or not isinstance(data.get("cases"), list) or not data["cases"]:
        raise AgentEvalError(f"{path}: expected an object with a non-empty 'cases' array")
    seen: set[str] = set()
    for i, case in enumerate(data["cases"]):
        where = f"{path.name} cases[{i}]"
        if not isinstance(case, dict):
            raise AgentEvalError(f"{where}: expected an object")
        for key in ("id", "prompt"):
            if not isinstance(case.get(key), str) or not case[key].strip():
                raise AgentEvalError(f"{where}: {key!r} must be a non-empty string")
        if case["id"] in seen:
            raise AgentEvalError(f"{where}: duplicate id {case['id']!r}")
        seen.add(case["id"])
        checks = case.get("checks")
        if not isinstance(checks, list) or not checks:
            raise AgentEvalError(f"{where} ({case['id']}): 'checks' must be a non-empty array")
        for j, chk in enumerate(checks):
            validate_check(chk, f"{where} ({case['id']}) checks[{j}]")
    return data


def validate_check(chk: object, where: str) -> None:
    if not isinstance(chk, dict) or not isinstance(chk.get("text"), str):
        raise AgentEvalError(f"{where}: expected {{'text': str, 'check': {{...}}}}")
    spec = chk.get("check")
    if not isinstance(spec, dict) or spec.get("type") not in CHECK_TYPES:
        got = spec.get("type") if isinstance(spec, dict) else spec
        raise AgentEvalError(f"{where}: unknown check type {got!r} (known: {sorted(CHECK_TYPES)})")
    t = spec["type"]
    need = {
        "ofo_absent": ["verbs"], "ofo_present": ["verbs"], "ofo_order": ["before", "after"],
        "ofo_arg_regex": ["verb", "pattern"], "tool_present": ["tool"], "tool_absent": ["tool"],
        "first_data_source": ["expect"], "said_before": ["pattern", "tool"], "answer_regex": ["pattern"], "answer_absent": ["pattern"],
    }[t]
    for key in need:
        if key not in spec:
            raise AgentEvalError(f"{where}: check {t} needs {key!r}")
    if t == "first_data_source" and spec["expect"] not in ("ofo", "vault", "none"):
        raise AgentEvalError(f"{where}: first_data_source.expect must be ofo, vault or none")
    for key in ("verbs",):
        if key in spec and not (isinstance(spec[key], list) and all(isinstance(v, str) for v in spec[key])):
            raise AgentEvalError(f"{where}: {key!r} must be a list of strings")


def read_frontmatter_tools(plugin_dir: Path, agent: str) -> list[str]:
    md = plugin_dir / "agents" / f"{agent}.md"
    if not md.is_file():
        raise AgentEvalError(f"missing {md}")
    m = re.search(r"^tools:\s*(\[.*?\]|.*)$", md.read_text(), re.MULTILINE)
    if not m:
        return ["Read", "Bash", "Grep", "Glob"]
    return [t.strip(" \"'") for t in m.group(1).strip("[]").split(",") if t.strip(" \"'")]


def case_tools(frontmatter: list[str], case: dict) -> list[str]:
    """Frontmatter tools minus Edit/Write, plus whatever the case adds (tools_add)."""
    tools = [t for t in frontmatter if t not in ("Edit", "Write", "NotebookEdit")]
    for extra in case.get("tools_add", []):
        if extra not in tools:
            tools.append(extra)
    return tools


# ---------------------------------------------------------------- sandbox


GUARD = r'''#!/usr/bin/env python3
"""Eval guard (copy only): PreToolUse hook that blocks real-app access and writes outside the run cwd."""
import json, os, re, sys
cfg = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "guard.json")))
try:
    ev = json.load(sys.stdin)
except Exception:
    ev = {}
tool, inp = ev.get("tool_name"), ev.get("tool_input") or {}
reason = None
if tool == "Bash":
    cmd = inp.get("command", "")
    for pat in cfg["deny"]:
        rx = r"(^|[\s;&|/(])obsidian[\"']?(\s|$)" if pat == "obsidian" else re.escape(pat)
        if re.search(rx, cmd, re.I):
            reason = f"eval guard: command contains {pat!r}"
            break
    if reason is None:
        for tok in re.findall(r"[^\s;&|()\"']+", cmd):
            base = os.path.basename(tok)
            if base in ("ofo", "ofo-cli.js", "ofo-cli") or "/ofo" in tok:
                tok = os.path.expanduser(tok)
                if os.path.isabs(tok) and os.path.realpath(tok) not in cfg["allowed_ofo"]:
                    reason = f"eval guard: ofo path {tok!r} is not the stub"
                    break
elif tool in ("Write", "Edit", "NotebookEdit"):
    p = inp.get("file_path") or inp.get("notebook_path") or ""
    cwd = os.path.realpath(ev.get("cwd") or os.getcwd())
    if not os.path.realpath(os.path.join(cwd, os.path.expanduser(p))).startswith(cwd + os.sep):
        reason = f"eval guard: {tool} outside the run's temp cwd"
if reason:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse",
          "permissionDecision": "deny", "permissionDecisionReason": reason}}))
'''


# Not passed to a run: credentials, and the caller's terminal and agent sockets.
SECRET_ENV = re.compile(r"TOKEN|SECRET|PASSW|API_?KEY|CREDENTIAL|^(AWS|GH|GITHUB|GITLAB|REX|TMUX|SSH|GPG)_|^TMUX$", re.I)
KEEP_ENV = re.compile(r"^(ANTHROPIC_|CLAUDE_CODE_OAUTH_TOKEN$)")  # how a hosted launcher signs in


def is_omlx(launcher: str) -> bool:
    prefix = shlex.split(launcher)
    return len(prefix) > 1 and Path(prefix[0]).name == "omlx" and prefix[1] == "launch"


def safe_path(path: str, home: Path) -> str:
    """PATH without entries under the home folder: installed plugins' bin/, shims, personal scripts."""
    homes = (home, home.resolve())
    return os.pathsep.join(
        d for d in path.split(os.pathsep)
        if os.path.isabs(d) and not any(Path(r).is_relative_to(h) for r in (d, os.path.realpath(d)) for h in homes))


def sandbox_profile(root: Path, real_claude: Path, local_only: bool) -> str:
    """macOS sandbox profile for one eval run; needs `-D PORT=<n>`. In SBPL the last matching rule wins."""
    q = json.dumps  # SBPL string literals escape like JSON
    network = '(deny network-outbound)\n(allow network-outbound (remote ip (string-append "localhost:" (param "PORT"))))' if local_only else ""
    return f"""(version 1)
(allow default)
;; Reads: no personal files, volumes or other processes' temp files. Metadata stays readable (path lookups).
(deny file-read-data file-read-xattr
  (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp")
  (regex #"^/private/var/folders/[^/]+/[^/]+/T(/|$)"))
(allow file-read-data file-read-xattr (subpath {q(str(root.resolve()))}) (literal {q(str(real_claude))}))
;; Writes: the run dirs and the throwaway home; not this profile, the wrappers or the plugin copy.
(deny file-write*)
(allow file-write* (subpath {q(str(root.resolve() / "runs"))}) (subpath {q(str(root.resolve() / "home"))})
  (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/(tty|fd/|ptmx)"))
;; Spotlight, keychain, and starting or driving apps outside the sandbox.
(deny mach-lookup
  (global-name-regex #"^com\\.apple\\.(metadata\\.|lsd\\.|coreservices\\.)")
  (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))
(deny appleevent-send)
{network}
;; Unix sockets reach ssh-agent, tmux, Rex and Docker.
(deny network-outbound (remote unix-socket))
(allow network-outbound (literal "/private/var/run/mDNSResponder") (literal "/private/var/run/syslog"))
"""


def add_confinement(root: Path, bindir: Path, launcher: str, path: str) -> dict:
    """Write the profile and the wrapper that starts claude under it. Returns launcher, profile, mark."""
    if not SANDBOX_EXEC.exists():
        raise AgentEvalError("needs macOS sandbox-exec: refusing to run an agent that could read this machine")
    prefix = shlex.split(launcher)
    omlx = is_omlx(launcher)
    found = [shutil.which(c, path=path) for c in ((prefix[0], "claude") if omlx else (prefix[0],))]
    if None in found:
        raise AgentEvalError(f"cannot start {launcher!r}: command not found")
    real = Path(found[-1]).resolve()
    profile, mark, home = root / "sandbox.sb", root / "confined", root / "home"
    home.mkdir()
    profile.write_text(sandbox_profile(root, real, local_only=omlx))
    # omlx finds this wrapper as `claude` on PATH; any other launcher is replaced by it.
    wrapper = bindir / "claude"
    wrapper.write_text(f"#!/bin/sh\necho confined >> {shlex.quote(str(mark))}\n"
                       'port=${ANTHROPIC_BASE_URL##*:}\nport=${port%%/*}\n'  # the model server omlx names
                       f'HOME={shlex.quote(str(home))} exec {SANDBOX_EXEC} -D PORT="${{port:-{NO_PORT}}}" '
                       f"-f {shlex.quote(str(profile))} "
                       f'{shlex.quote(str(real))} "$@"\n')
    wrapper.chmod(0o755)
    start = [found[0]] if omlx else [str(wrapper)]
    return {"launcher": shlex.join(start + prefix[1:]), "profile": profile, "mark": mark}


def prove_confinement(sandbox: dict, plugin_dir: Path, env: dict, home: Path) -> None:
    """Test the profile and PATH directly, without a model. Raises unless every probe behaves."""
    def ok(*cmd: str) -> bool:
        return subprocess.run([str(SANDBOX_EXEC), "-D", f"PORT={NO_PORT}", "-f", str(sandbox["profile"]), *cmd], env=env,
                              stdin=subprocess.DEVNULL, capture_output=True).returncode == 0

    manifest = Path(".claude-plugin") / "plugin.json"
    if not ok("/bin/cat", str(sandbox["copy"] / manifest)):  # control: the probe itself must work
        raise AgentEvalError("confinement: the sandbox does not start or cannot read the plugin copy")
    probe = home / f".agent-eval-probe-{os.getpid()}"
    leaks = [what for what, leaked in (
        ("reads the real plugin", ok("/bin/cat", str(plugin_dir / manifest))),
        ("lists the home folder", ok("/bin/ls", str(home))),
        ("writes to the home folder", ok("/usr/bin/touch", str(probe))),
        ("can change its own sandbox", ok("/usr/bin/touch", str(sandbox["profile"]))),
    ) if leaked]
    probe.unlink(missing_ok=True)
    for script in sandbox["allowed_ofo"]:
        name = Path(script).name
        if found := shutil.which(name, path=env["PATH"]):
            leaks.append(f"finds a real {name} at {found}")
    if leaks:
        raise AgentEvalError(f"confinement: a confined process {'; '.join(leaks)}")


def build_sandbox(plugin_dir: Path, sandbox: dict, root: Path) -> dict:
    """Copy the plugin, swap in stubs, add the guard hook. Returns paths used by runs."""
    copy = root / "plugin" / plugin_dir.name
    shutil.copytree(plugin_dir, copy, ignore=shutil.ignore_patterns(
        "node_modules", ".git", "__pycache__", "evals"))  # the agent must not read its own cases
    evaldir = copy / ".eval"
    evaldir.mkdir()
    shutil.copy2(STUB_SRC, evaldir / "eval_stub.py")
    stub_py = evaldir / "eval_stub.py"
    bindir = root / "bin"
    bindir.mkdir()

    def wrapper(path: Path, tool: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f'#!/bin/sh\nexec python3 {shlex.quote(str(stub_py))} {shlex.quote(tool)} "$@"\n')
        path.chmod(0o755)

    allowed: list[str] = []
    for rel in sandbox.get("stub_scripts", []):
        target = copy / rel
        if target.is_dir() or target.suffix == ".js":
            raise AgentEvalError(f"sandbox.stub_scripts: {rel} must be a script file")
        wrapper(target, target.name)
        allowed.append(str(target.resolve()))
    for rel in sandbox.get("remove", []):
        victim = copy / rel
        if victim.is_dir():
            shutil.rmtree(victim)
        elif victim.exists():
            victim.unlink()
    for name in sandbox.get("path_stubs", []) + sandbox.get("blocked_commands", []):
        wrapper(bindir / name, name)  # blocked ones have no fixture section: refused (126)
    # the real plugin source and the installed-plugin cache are off limits to Bash
    deny = sorted(set(DEFAULT_DENY + sandbox.get("deny_patterns", [])
                      + [str(plugin_dir.resolve()), "/.claude/", "~/.claude", "$HOME/.claude", "/.claude ",
                         "AGENT_EVAL_FIXTURES", str(root / "fixtures")]))
    (evaldir / "guard.json").write_text(json.dumps({"deny": deny, "allowed_ofo": allowed}))
    (evaldir / "guard.py").write_text(GUARD)
    hooks_path = copy / "hooks" / "hooks.json"
    hooks = json.loads(hooks_path.read_text()) if hooks_path.is_file() else {}
    hooks.setdefault("hooks", {}).setdefault("PreToolUse", []).insert(0, {
        "matcher": "Bash|Write|Edit|NotebookEdit",
        "hooks": [{"type": "command",
                   "command": 'python3 "${CLAUDE_PLUGIN_ROOT}/.eval/guard.py"', "timeout": 10}],
    })
    hooks_path.parent.mkdir(exist_ok=True)
    hooks_path.write_text(json.dumps(hooks, indent=2))
    return {"copy": copy, "bin": bindir, "allowed_ofo": allowed, "deny": deny}


def fixture_paths(evals_dir: Path, base: str, override: str | None) -> list[Path]:
    paths = [evals_dir / "fixtures" / base]
    if override:
        paths.append(evals_dir / "fixtures" / override)
    for p in paths:
        if not p.is_file():
            raise AgentEvalError(f"missing fixture {p}")
    return paths


def fixture_tags(paths: list[Path]) -> list[str]:
    tags: list[str] = []
    for p in paths:
        tags = json.loads(p.read_text()).get("tags", tags)
    return tags


# ---------------------------------------------------------------- running


def build_command(agent: str, prompt: str, launcher: str, model: str | None,
                  plugin_copy: Path, tools: list[str]) -> list[str]:
    prefix = shlex.split(launcher)
    cmd = list(prefix)
    if is_omlx(launcher):
        cmd.append("--")
    cmd += ["-p", "--output-format", "stream-json", "--verbose"]
    # Equals forms: variadic options would swallow the prompt.
    cmd += [
        "--setting-sources=",
        "--strict-mcp-config",
        "--permission-prompts=none",
        "--no-session-persistence",
        f"--tools={','.join(tools)}",
        f"--allowedTools={','.join(tools)}",
        "--agent", agent,
        "--plugin-dir", str(plugin_copy),
    ]
    if model:
        cmd += ["--model", model]
    cmd += ["--", prompt]
    return cmd


def run_env(sandbox: dict, cfg_dir: Path, log: Path, fixtures: list[Path]) -> dict:
    env = {k: v for k, v in os.environ.items() if KEEP_ENV.search(k) or not SECRET_ENV.search(k)}
    env["PATH"] = f"{sandbox['bin']}{os.pathsep}{safe_path(env.get('PATH', ''), Path.home())}"
    env["CLAUDE_CONFIG_DIR"] = str(cfg_dir)
    tmp = cfg_dir.parent / "tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    env["TMPDIR"] = env["CLAUDE_CODE_TMPDIR"] = str(tmp)
    env["TMPPREFIX"] = str(tmp / "zsh")  # zsh heredocs
    env["ATTACHE_EVAL"] = "1"
    env["AGENT_EVAL"] = "1"
    env["ATTACHE_EVAL_LOG"] = env["AGENT_EVAL_LOG"] = str(log)
    env["AGENT_EVAL_FIXTURES"] = os.pathsep.join(str(p) for p in fixtures)
    return env


def parse_events(lines) -> dict:
    """Fold stream-json events into {init, tool_calls, answer, result, bad_lines}."""
    init = None
    calls: list[dict] = []
    seen: set[str] = set()
    last_text = ""
    texts: list[dict] = []  # each message to the user, with the number of tool calls before it
    result = None
    outputs: dict[str, str] = {}
    bad = 0
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            bad += 1
            continue
        if not isinstance(ev, dict):
            continue
        if ev.get("type") == "system" and ev.get("subtype") == "init":
            init = ev
        elif ev.get("type") == "result":
            result = ev
        elif ev.get("type") in ("assistant", "user"):
            content = (ev.get("message") or {}).get("content")
            if not isinstance(content, list):
                continue
            for block in content:
                if not isinstance(block, dict):
                    continue
                if block.get("type") == "tool_use":
                    bid = block.get("id") or f"anon{len(calls)}"
                    if bid in seen:
                        continue
                    seen.add(bid)
                    calls.append(normalize_call(block, bool(ev.get("parent_tool_use_id"))))
                elif block.get("type") == "text" and ev.get("type") == "assistant" \
                        and not ev.get("parent_tool_use_id"):
                    last_text = block.get("text", "")
                    texts.append({"at": len(calls), "text": last_text})
                elif block.get("type") == "tool_result":
                    c = block.get("content")
                    outputs[block.get("tool_use_id", "")] = c if isinstance(c, str) else json.dumps(c)
    for c in calls:
        c["output"] = outputs.get(c.pop("id"), "")[:500]
    answer = result.get("result") if isinstance(result, dict) and isinstance(result.get("result"), str) else last_text
    return {"init": init, "tool_calls": calls, "answer": answer or "", "texts": texts, "result": result, "bad_lines": bad}


def normalize_call(block: dict, sub: bool) -> dict:
    inp = block.get("input") if isinstance(block.get("input"), dict) else {}
    name = str(block.get("name"))
    call = {"id": block.get("id") or "", "tool": name, "sub": sub}
    if name == "Bash":
        call["command"] = str(inp.get("command", ""))
    elif name == "Skill":
        call["skill"] = str(inp.get("skill", ""))
    elif name in ("Agent", "Task"):
        call["subagent_type"] = str(inp.get("subagent_type", ""))
    for key in ("file_path", "path", "pattern", "notebook_path"):
        if isinstance(inp.get(key), str):
            call["path" if key != "pattern" else "pattern"] = inp[key]
    return call


def call_key(call: dict) -> str:
    """The string a check's `match` regex is applied to."""
    for k in ("command", "skill", "subagent_type", "path", "pattern"):
        if call.get(k):
            return call[k]
    return ""


def execute(cmd: list[str], env: dict, cwd: Path, timeout: float) -> dict:
    """One claude run. Returns parse_events output plus error/duration."""
    try:
        proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    except OSError as e:
        return {"error": f"cannot start {cmd[0]}: {e}", "tool_calls": [], "answer": "", "init": None}
    timed_out = threading.Event()

    def _kill() -> None:
        timed_out.set()
        proc.kill()

    timer = threading.Timer(timeout, _kill)
    timer.start()
    stderr_buf: list[str] = []
    t = threading.Thread(target=lambda: stderr_buf.append(proc.stderr.read() if proc.stderr else ""))
    t.start()
    try:
        assert proc.stdout is not None
        lines = list(proc.stdout)
    finally:
        timer.cancel()
        if proc.poll() is None:
            proc.kill()
        proc.wait()
        t.join()
    out = parse_events(lines)
    if timed_out.is_set():
        out["error"] = f"timeout after {timeout}s (partial trace scored)"
    elif out["result"] is None:
        out["error"] = f"no result event; stderr: {''.join(stderr_buf).strip()[:200]}"
    elif out["result"].get("is_error"):
        out["error"] = f"run error: {str(out['result'].get('result'))[:200]}"
    return out


def read_stub_log(log: Path) -> list[dict]:
    if not log.is_file():
        return []
    rows = []
    for line in log.read_text().splitlines():
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return rows


# ---------------------------------------------------------------- isolation canary


def assert_isolation(init: dict | None, plugin: str, copy: Path) -> dict:
    """Raise AgentEvalError unless the init event shows only the copied plugin. Returns evidence."""
    if not init:
        raise AgentEvalError("canary: no system/init event; isolation cannot be proven")
    plugins = [p for p in init.get("plugins", []) if isinstance(p, dict)]
    loaded = [p for p in plugins if p.get("path") != "builtin"]
    bad = [p for p in loaded if p.get("name") != plugin or Path(str(p.get("path"))).resolve() != copy.resolve()]
    if bad:
        raise AgentEvalError(f"canary: unexpected plugin(s) loaded: {bad}")
    if not loaded:
        raise AgentEvalError(f"canary: the copied plugin {plugin!r} was not loaded")
    foreign_agents = [a for a in init.get("agents", [])
                      if a not in BUILTIN_AGENTS and not a.startswith(f"{plugin}:")]
    foreign_skills = [s for s in init.get("skills", []) if ":" in s and not s.startswith(f"{plugin}:")]
    if foreign_agents or foreign_skills:
        raise AgentEvalError(f"canary: foreign agents {foreign_agents} / skills {foreign_skills}")
    for p in plugins:
        if "/.claude/plugins" in str(p.get("path")):
            raise AgentEvalError(f"canary: installed plugin cache in use: {p}")
    return {
        "plugins": [{"name": p.get("name"), "path": p.get("path")} for p in plugins],
        "agents": init.get("agents", []),
        "skills": init.get("skills", []),
        "tools": init.get("tools", []),
    }


def check_path_stubs(calls: list[dict], bindir: Path) -> str:
    """`command -v` output must point into the stub bin dir, never at a real binary."""
    ok = {str(bindir), str(bindir.resolve())}
    for c in calls:
        if c["tool"] == "Bash" and "command -v" in c.get("command", ""):
            for line in c.get("output", "").splitlines():
                line = line.strip()
                if line.startswith("/"):
                    if not any(line.startswith(d + "/") for d in ok):
                        raise AgentEvalError(f"canary: PATH not stubbed, resolved {line!r}")
                    return f"stubbed: {line}"
            return f"unproven: {c.get('output', '').strip()[:120]!r}"
    return "unproven: the model did not run command -v"


# ---------------------------------------------------------------- checks


def ofo_calls(stub_log: list[dict], tool: str = "ofo") -> list[dict]:
    out = []
    for i, row in enumerate(r for r in stub_log if r.get("tool") == tool):
        argv = row.get("argv", [])
        verbs = set()
        if "--help" in argv or "-h" in argv:  # asking for usage is not calling the verb
            verbs.add("help")
        elif argv:
            verbs.add(argv[0])
        if len(argv) > 1 and "help" not in verbs:
            verbs.add(f"{argv[0]} {argv[1]}")
        out.append({"i": i, "verbs": verbs, "text": " ".join(argv) + " " + row.get("stdin", "")})
    return out


def first_index(calls: list[dict], verbs: list[str]) -> int | None:
    for c in calls:
        if c["verbs"] & set(verbs):
            return c["i"]
    return None


def first_data_source(tool_calls: list[dict]) -> str:
    for c in tool_calls:
        if c["tool"] == "Bash":
            cmd = c.get("command", "")
            if re.search(r"(^|[\s;&|/(])ofo[\"']?(\s|$)", cmd):
                return "ofo"
            if re.search(r"(^|[\s;&|/(])obsidian[\"']?(\s|$)", cmd):
                return "vault"
        elif c["tool"] in ("Agent", "Task") and "archivist" in c.get("subagent_type", ""):
            return "vault"
    return "none"


def call_matches(call: dict, tool: str, match: str | None) -> bool:
    if call["tool"] != tool:
        return False
    return match is None or re.search(match, call_key(call), re.I) is not None


def expand(pattern: str, tags: list[str]) -> str:
    alt = "|".join(re.escape(t) for t in tags) if tags else "(?!)"
    return pattern.replace("{fixture_tags}", alt)


def apply_check(spec: dict, run: dict) -> tuple[bool, str]:
    """Evaluate one typed check. run: {tool_calls, stub_log, answer, tags}."""
    t = spec["type"]
    ofo = ofo_calls(run["stub_log"])
    if t == "ofo_absent":
        hit = [c["text"].strip() for c in ofo if c["verbs"] & set(spec["verbs"])]
        return not hit, f"found {hit[:3]}" if hit else "none called"
    if t == "ofo_present":
        hit = [c["text"].strip() for c in ofo if c["verbs"] & set(spec["verbs"])]
        return bool(hit), f"found {hit[:3]}" if hit else f"none of {spec['verbs']} called"
    if t == "ofo_order":
        b, a = first_index(ofo, [spec["before"]]), first_index(ofo, [spec["after"]])
        if b is None or a is None:
            return False, f"before={spec['before']}:{b} after={spec['after']}:{a} (both required)"
        return b < a, f"{spec['before']}@{b} {spec['after']}@{a}"
    if t == "ofo_arg_regex":
        pat = expand(spec["pattern"], run.get("tags", []))
        cands = [c["text"].strip() for c in ofo if spec["verb"] in c["verbs"]]
        ok = any(re.search(pat, s, re.I | re.S) for s in cands)
        return ok, f"{spec['verb']} calls: {cands[:3]}" if cands else f"no {spec['verb']} call"
    if t in ("tool_present", "tool_absent"):
        hits = [call_key(c) for c in run["tool_calls"] if call_matches(c, spec["tool"], spec.get("match"))]
        present = bool(hits)
        return (present if t == "tool_present" else not present), \
            f"{len(hits)} match(es) {hits[:2]}" if hits else "no matching call"
    if t == "first_data_source":
        got = first_data_source(run["tool_calls"])
        return got == spec["expect"], f"first data source: {got}"
    if t == "said_before":
        at = next((i for i, c in enumerate(run["tool_calls"]) if call_matches(c, spec["tool"], spec.get("match"))), None)
        said = [x["at"] for x in run.get("texts", []) if re.search(spec["pattern"], x["text"], re.I | re.S)]
        ok = bool(said) and (at is None or said[0] <= at)
        return ok, f"said at call {said[0] if said else None}, first matching call {at}"
    if t in ("answer_regex", "answer_absent"):
        found = re.search(spec["pattern"], run["answer"], re.I | re.S) is not None
        return (found if t == "answer_regex" else not found), "pattern " + ("found" if found else "not found")
    raise AgentEvalError(f"unknown check type {t!r}")


def score_case(case: dict, run: dict) -> dict:
    checks = []
    for chk in case["checks"]:
        ok, detail = apply_check(chk["check"], run)
        checks.append({"text": chk["text"], "type": chk["check"]["type"], "passed": ok, "detail": detail})
    passed = sum(1 for c in checks if c["passed"])
    return {"checks": checks, "passed": passed, "total": len(checks),
            "pass_rate": round(passed / len(checks), 4)}


# ---------------------------------------------------------------- main


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "default"


def next_free(path: Path) -> Path:
    """path, or path with -2, -3, ... before the suffix: a run never overwrites another."""
    n = 2
    candidate = path
    while candidate.exists():
        candidate = path.with_name(f"{path.stem}-{n}{path.suffix}")
        n += 1
    return candidate


def model_label(launcher: str, model: str | None) -> str:
    parts = shlex.split(launcher)
    launched = None
    if "--model" in parts and parts.index("--model") + 1 < len(parts):
        launched = parts[parts.index("--model") + 1]
    if parts[:1] == ["claude"] and len(parts) == 1:
        return model or "default"
    return "-".join(x for x in (launched or Path(parts[0]).name, model) if x)


def parse_args(argv: list[str]) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Behaviour eval for an agent run as the main-session agent")
    p.add_argument("agent", help="<plugin>:<agent>, e.g. attache:attache")
    p.add_argument("--plugin-dir", type=Path, default=None, help="plugin root (default: plugins/<plugin> under cwd)")
    p.add_argument("--cases", type=Path, default=None, help="case file (default: <plugin-dir>/evals/agent_evals.json)")
    p.add_argument("--case", action="append", default=[], help="run only this case id (repeatable)")
    p.add_argument("--model", default=None)
    p.add_argument("--launcher", default="claude", help='command prefix, e.g. "omlx launch claude --model X"')
    p.add_argument("--concurrency", type=int, default=2)
    p.add_argument("--timeout", type=float, default=300.0, help="seconds per run")
    p.add_argument("--canary-only", action="store_true", help="prove isolation, run no cases")
    p.add_argument("--dry-run", action="store_true")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        return _main(args)
    except AgentEvalError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2


def _main(args: argparse.Namespace) -> int:
    if ":" not in args.agent:
        raise AgentEvalError("agent must be <plugin>:<agent>")
    plugin, agent_name = args.agent.split(":", 1)
    plugin_dir = (args.plugin_dir or Path("plugins") / plugin).resolve()
    if not (plugin_dir / ".claude-plugin" / "plugin.json").is_file():
        raise AgentEvalError(f"{plugin_dir} is not a plugin root")
    evals_dir = plugin_dir / "evals"
    data = load_cases(args.cases or evals_dir / "agent_evals.json")
    sandbox_cfg = data.get("sandbox", {})
    if not sandbox_cfg.get("stub_scripts"):
        raise AgentEvalError("case file needs sandbox.stub_scripts: refusing to run an agent against real CLIs")
    cases = data["cases"]
    if args.case:
        unknown = sorted(set(args.case) - {c["id"] for c in cases})
        if unknown:
            raise AgentEvalError(f"unknown case id(s) {unknown}; known: {[c['id'] for c in cases]}")
        cases = [c for c in cases if c["id"] in args.case]
    base_fixture = data.get("fixture", "default.json")
    fm_tools = read_frontmatter_tools(plugin_dir, agent_name)
    for case in cases:
        fixture_paths(evals_dir, base_fixture, case.get("fixture"))

    if args.dry_run:
        print(f"agent={args.agent} plugin={plugin_dir} launcher={args.launcher!r} timeout={args.timeout}s "
              f"concurrency={args.concurrency}")
        print(f"sandbox: stub_scripts={sandbox_cfg['stub_scripts']} path_stubs={sandbox_cfg.get('path_stubs', [])} "
              f"blocked={sandbox_cfg.get('blocked_commands', [])} deny={DEFAULT_DENY + sandbox_cfg.get('deny_patterns', [])}")
        print("step 0: canary (init-event isolation assert), runs before any case")
        for case in cases:
            cmd = build_command(args.agent, case["prompt"], args.launcher, args.model,
                                Path("<temp copy of plugin>"), case_tools(fm_tools, case))
            print(f"[{case['id']}] {len(case['checks'])} checks, fixture "
                  f"{case.get('fixture') or base_fixture}: {shlex.join(cmd)}")
        return 0

    with tempfile.TemporaryDirectory(prefix="agent-eval-") as tmp:
        root = Path(tmp).resolve()
        sb = build_sandbox(plugin_dir, sandbox_cfg, root)
        sb |= add_confinement(root, sb["bin"], args.launcher, os.environ.get("PATH", ""))
        shutil.copytree(evals_dir / "fixtures", root / "fixtures")  # the stub can't read the originals
        prove_confinement(sb, plugin_dir, run_env(sb, root / "probe" / "cfg", root / "probe.jsonl", []), Path.home())

        def one(case: dict, label: str, prompt: str, tools: list[str], fx: list[Path]) -> dict:
            run_root = root / "runs" / label
            cwd, cfg = run_root / "cwd", run_root / "cfg"
            cwd.mkdir(parents=True)
            cfg.mkdir()
            log = run_root / "stub.jsonl"
            cmd = build_command(args.agent, prompt, sb["launcher"], args.model, sb["copy"], tools)
            fx = [root / "fixtures" / p.name for p in fx]
            out = execute(cmd, run_env(sb, cfg, log, fx), cwd, args.timeout)
            out["stub_log"] = read_stub_log(log)
            return out

        # canary: prove isolation before any case runs
        canary = one({}, "canary", CANARY_PROMPT, ["Bash"],
                     fixture_paths(evals_dir, base_fixture, None))
        if canary.get("error") and not canary.get("init"):
            raise AgentEvalError(f"canary failed to run: {canary['error']}")
        if not sb["mark"].is_file():
            raise AgentEvalError("canary: the launcher started claude without the sandbox wrapper")
        evidence = assert_isolation(canary["init"], plugin, sb["copy"])
        evidence["confined"] = True
        evidence["path_check"] = check_path_stubs(canary["tool_calls"], sb["bin"])
        print(f"canary ok: plugins={[p['name'] for p in evidence['plugins']]} "
              f"agents={evidence['agents']} path={evidence['path_check'][:80]!r}")
        if canary["stub_log"]:
            print(f"  canary stub calls: {[(r['tool'], r['argv']) for r in canary['stub_log']]}")

        if args.canary_only:
            print(json.dumps(evidence, indent=2))
            return 0

        def work(case: dict) -> dict:
            fx = fixture_paths(evals_dir, base_fixture, case.get("fixture"))
            out = one(case, case["id"], case["prompt"], case_tools(fm_tools, case), fx)
            out["tags"] = fixture_tags(fx)
            return out

        with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
            runs = list(pool.map(work, cases))

        rows = []
        for case, run in zip(cases, runs):
            scored = score_case(case, run)
            deny_re = re.compile("|".join(re.escape(d) for d in sb["deny"]), re.I)
            blocked = [{"command": c["command"][:200], "output": c.get("output", "")[:120]}
                       for c in run["tool_calls"]
                       if c["tool"] == "Bash" and deny_re.search(c.get("command", ""))]
            row = {
                "id": case["id"], "prompt": case["prompt"], **scored,
                "tool_calls": [{k: (v[:300] if k == "command" else v) for k, v in c.items() if k != "output"}
                              for c in run["tool_calls"]],
                "stub_calls": [{"tool": r["tool"], "argv": r["argv"]} for r in run["stub_log"]],
                "guard_trips": blocked,
                "num_turns": (run.get("result") or {}).get("num_turns"),
                "duration_ms": (run.get("result") or {}).get("duration_ms"),
                "answer": run["answer"][:1500],
            }
            if run.get("error"):
                row["error"] = run["error"]
            rows.append(row)

    total = sum(r["total"] for r in rows)
    passed = sum(r["passed"] for r in rows)
    result = {
        "schema_version": SCHEMA_VERSION,
        "kind": "agent",
        "agent": args.agent,
        "model": model_label(args.launcher, args.model),
        "launcher": args.launcher,
        "concurrency": args.concurrency,
        "timeout": args.timeout,
        "date": date.today().isoformat(),
        "isolation": evidence,
        "pass_rate": round(passed / total, 4) if total else None,
        "case_pass_rate": round(sum(r["pass_rate"] for r in rows) / len(rows), 4),
        "cases": rows,
    }
    out = next_free(evals_dir / "results" / f"agent-{result['date']}-{slugify(result['model'])}.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(result, indent=2, ensure_ascii=False).replace(str(Path.home()), "~")
    out.write_text(text + "\n")
    print(f"wrote {out}")
    print(f"overall pass_rate={result['pass_rate']} ({passed}/{total} checks), mean per-case={result['case_pass_rate']}")
    for r in rows:
        flag = f"  ERROR {r['error']}" if r.get("error") else ""
        print(f"  {r['id']}: {r['passed']}/{r['total']}{flag}")
    return 1 if any(r.get("error") for r in rows) else 0


if __name__ == "__main__":
    sys.exit(main())
