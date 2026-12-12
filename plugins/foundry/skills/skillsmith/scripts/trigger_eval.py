#!/usr/bin/env python3
# /// script
# dependencies = []
# ///
"""
Trigger-accuracy runner: does a skill's description make Claude invoke it?

Method: agentskills.io "optimizing descriptions" (see
references/evaluating_effectiveness.md, section "Trigger accuracy").

Usage:
    uv run scripts/trigger_eval.py <skill-dir> [--runs 3] [--threshold 0.5]
        [--model M] [--launcher "claude"] [--plugin-dir PATH ...]
        [--concurrency 1] [--max-queries N] [--timeout 120]
        [--resplit] [--seed 42] [--dry-run]

Local model sweep (oMLX, see plugins/local-inference):
    uv run scripts/trigger_eval.py <skill-dir> \\
        --launcher "omlx launch claude --model <omlx-model>" --model haiku

Input:  <skill-dir>/evals/eval_queries.json  [{"query": str, "should_trigger": bool}]
Split:  <skill-dir>/evals/trigger_split.json (created once; --resplit to redo)
Output: <skill-dir>/evals/results/trigger-<date>-<model-slug>.json

SAFETY: queries are realistic requests ("rename my files", "fix this bug"). A
run must only decide whether to call the Skill tool, never do the work:
  * --tools=Skill: the only built-in tool that exists in the run is Skill
  * --disallowedTools=<all work tools>: belt and braces
  * --strict-mcp-config: no MCP servers (no MCP tools)
  * --permission-prompts none: anything that would prompt is denied
  * no permission-bypass flags
  * temp working directory, --no-session-persistence
  * the process is killed at the first tool_use event, which is emitted before
    the tool executes, so even the Skill is never actually run.
  (This claude version has no --max-turns; the early kill and --timeout bound
  the run instead.)
"""

from __future__ import annotations

import argparse
from collections import Counter
import json
import random
import re
import shlex
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

SCHEMA_VERSION = 1
TRAIN_FRACTION = 0.6
WORK_TOOLS = (
    "Bash,Edit,Write,NotebookEdit,Read,Grep,Glob,WebFetch,WebSearch,Agent,Task,"
    "PowerShell,TodoWrite"
)


class TriggerEvalError(Exception):
    """User-facing configuration or input error."""


# ---------------------------------------------------------------- input


def load_queries(path: Path) -> list[dict]:
    if not path.is_file():
        raise TriggerEvalError(f"missing {path}")
    try:
        data = json.loads(path.read_text())
    except json.JSONDecodeError as e:
        raise TriggerEvalError(f"{path}: invalid JSON: {e}") from e
    if not isinstance(data, list) or not data:
        raise TriggerEvalError(f"{path}: expected a non-empty array")
    seen: set[str] = set()
    for i, item in enumerate(data):
        where = f"{path.name}[{i}]"
        if not isinstance(item, dict):
            raise TriggerEvalError(f"{where}: expected an object, got {type(item).__name__}")
        q = item.get("query")
        if not isinstance(q, str) or not q.strip():
            raise TriggerEvalError(f"{where}: 'query' must be a non-empty string")
        if not isinstance(item.get("should_trigger"), bool):
            raise TriggerEvalError(f"{where} ({q[:40]!r}): 'should_trigger' must be true or false")
        extra = set(item) - {"query", "should_trigger"}
        if extra:
            raise TriggerEvalError(f"{where} ({q[:40]!r}): unknown keys {sorted(extra)}")
        if q in seen:
            raise TriggerEvalError(f"{where}: duplicate query {q[:40]!r}")
        seen.add(q)
    return data


def read_skill_name(skill_dir: Path) -> str:
    skill_md = skill_dir / "SKILL.md"
    if not skill_md.is_file():
        raise TriggerEvalError(f"missing {skill_md}")
    m = re.search(r"^name:\s*['\"]?([^\s'\"]+)", skill_md.read_text(), re.MULTILINE)
    if not m:
        raise TriggerEvalError(f"{skill_md}: no 'name:' in frontmatter")
    return m.group(1)


# ---------------------------------------------------------------- split


def make_split(queries: list[dict], seed: int) -> dict:
    """Seeded, stratified ~60/40 split. Stored by query text."""
    rng = random.Random(seed)
    train: list[str] = []
    validation: list[str] = []
    for flag in (True, False):
        group = sorted(q["query"] for q in queries if q["should_trigger"] is flag)
        rng.shuffle(group)
        n_train = round(len(group) * TRAIN_FRACTION)
        if len(group) >= 2:
            n_train = min(max(n_train, 1), len(group) - 1)
        train += group[:n_train]
        validation += group[n_train:]
    return {"seed": seed, "train": sorted(train), "validation": sorted(validation)}


def load_or_create_split(path: Path, queries: list[dict], seed: int, resplit: bool) -> dict:
    if path.exists() and not resplit:
        split = json.loads(path.read_text())
        known = set(split["train"]) | set(split["validation"])
        current = {q["query"] for q in queries}
        if known != current:
            added = sorted(current - known)
            removed = sorted(known - current)
            raise TriggerEvalError(
                f"{path.name} does not match eval_queries.json "
                f"(new: {[a[:30] for a in added]}, removed: {[r[:30] for r in removed]}); "
                "rerun with --resplit to rebuild it"
            )
        return split
    split = make_split(queries, seed)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(split, indent=2, ensure_ascii=False) + "\n")
    return split


# ---------------------------------------------------------------- running


def build_command(
    query: str,
    launcher: str,
    model: str | None,
    plugin_dirs: list[str],
) -> list[str]:
    """argv for one run. Safety flags are always present."""
    prefix = shlex.split(launcher)
    cmd = list(prefix)
    # `omlx launch claude [opts] -- <claude args>` (local-inference claude_team.sh)
    if prefix[:2] == ["omlx", "launch"]:
        cmd.append("--")
    cmd += ["-p", "--output-format", "stream-json", "--verbose"]
    # Equals forms: these options are variadic and would swallow the prompt.
    cmd += [
        "--tools=Skill",
        f"--disallowedTools={WORK_TOOLS}",
        "--strict-mcp-config",
        "--permission-prompts=none",
        "--no-session-persistence",
    ]
    if model:
        cmd += ["--model", model]
    for p in plugin_dirs:
        cmd += ["--plugin-dir", p]
    cmd += ["--", query]
    return cmd


def skill_matches(tool_input: object, names: set[str]) -> bool:
    """True when the Skill call names the skill under test or an accepted alias (e.g. a slash
    command that wraps it), bare or plugin-scoped."""
    if not isinstance(tool_input, dict):
        return False
    name = tool_input.get("skill")
    return isinstance(name, str) and any(name == n or name.endswith(f":{n}") for n in names)


def invoked_name(block: dict) -> str:
    """What the run called: the Skill's name, or the tool's name for any other tool."""
    tool_input = block.get("input")
    if block.get("name") == "Skill" and isinstance(tool_input, dict) and isinstance(tool_input.get("skill"), str):
        return tool_input["skill"]
    return str(block.get("name"))


def classify_event(event: object, names: set[str]) -> tuple[str, str | None] | None:
    """('trigger' | 'other_tool', invoked name) when the event holds a tool_use, ('done', None) on result."""
    if not isinstance(event, dict):
        return None
    if event.get("type") == "result":
        return "done", None
    if event.get("type") != "assistant":
        return None
    content = (event.get("message") or {}).get("content")
    if not isinstance(content, list):
        return None
    for block in content:
        if isinstance(block, dict) and block.get("type") == "tool_use":
            hit = block.get("name") == "Skill" and skill_matches(block.get("input"), names)
            return ("trigger" if hit else "other_tool"), invoked_name(block)
    return None


def run_once(cmd: list[str], names: set[str], timeout: float) -> dict:
    """One run. Returns {"triggered": bool, "invoked": str | None} or {"error": str}."""
    with tempfile.TemporaryDirectory(prefix="trigger-eval-") as cwd:
        try:
            proc = subprocess.Popen(
                cmd,
                cwd=cwd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
        except OSError as e:
            return {"error": f"cannot start {cmd[0]}: {e}"}
        timed_out = threading.Event()

        def _kill() -> None:
            timed_out.set()
            proc.kill()

        timer = threading.Timer(timeout, _kill)
        timer.start()
        outcome: str | None = None
        invoked: str | None = None
        bad_lines = 0
        try:
            assert proc.stdout is not None
            for line in proc.stdout:
                line = line.strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    bad_lines += 1
                    continue
                decision = classify_event(event, names)
                if decision:
                    outcome, invoked = decision
                    break
        finally:
            timer.cancel()
            if proc.poll() is None:
                proc.kill()  # decision made (or timeout): never let the run continue
            stderr = proc.stderr.read() if proc.stderr else ""
            proc.wait()
    if timed_out.is_set() and outcome is None:
        return {"error": f"timeout after {timeout}s"}
    if outcome in ("trigger", "other_tool", "done"):
        return {"triggered": outcome == "trigger", "invoked": invoked}
    detail = f"{bad_lines} unparsable line(s); " if bad_lines else ""
    return {"error": f"no result event; {detail}stderr: {stderr.strip()[:200]}"}


# ---------------------------------------------------------------- metrics


def summarize_query(q: dict, runs: list[dict], threshold: float) -> dict:
    errors = [r["error"] for r in runs if "error" in r]
    valid = [r for r in runs if "error" not in r]
    triggers = sum(1 for r in valid if r["triggered"])
    rate = triggers / len(valid) if valid else 0.0
    if errors:
        result = "error"
    elif q["should_trigger"]:
        result = "pass" if rate > threshold else "fail"
    else:
        result = "pass" if rate < threshold else "fail"
    out = {
        "query": q["query"],
        "should_trigger": q["should_trigger"],
        "split": q["split"],
        "triggers": triggers,
        "runs": len(valid),
        "rate": round(rate, 4),
        "result": result,
        "invoked": dict(Counter(r.get("invoked") or "(none)" for r in valid)),
    }
    if errors:
        out["errors"] = errors
    return out


def _ratio(num: int, den: int) -> float | None:
    return round(num / den, 4) if den else None


def split_stats(rows: list[dict]) -> dict:
    scored = [r for r in rows if r["result"] != "error"]
    passed = sum(1 for r in scored if r["result"] == "pass")
    return {"pass_rate": _ratio(passed, len(scored)), "passed": passed, "total": len(scored)}


def run_metrics(rows: list[dict]) -> dict:
    tp = sum(r["triggers"] for r in rows if r["should_trigger"])
    fn = sum(r["runs"] - r["triggers"] for r in rows if r["should_trigger"])
    fp = sum(r["triggers"] for r in rows if not r["should_trigger"])
    tn = sum(r["runs"] - r["triggers"] for r in rows if not r["should_trigger"])
    return {
        "precision": _ratio(tp, tp + fp),
        "recall": _ratio(tp, tp + fn),
        "false_positive_rate": _ratio(fp, fp + tn),
    }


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


# ---------------------------------------------------------------- main


def parse_args(argv: list[str]) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Trigger-accuracy runner for a skill")
    p.add_argument("skill_dir", type=Path)
    p.add_argument("--runs", type=int, default=3)
    p.add_argument("--threshold", type=float, default=0.5)
    p.add_argument("--model", default=None)
    p.add_argument("--launcher", default="claude", help='command prefix, e.g. "omlx launch claude --model X"')
    p.add_argument("--plugin-dir", action="append", default=[], help="plugin dir to load (repeatable)")
    p.add_argument("--accept", action="append", default=[],
                   help="another skill name that counts as triggering, e.g. a slash command wrapping it (repeatable)")
    p.add_argument("--concurrency", type=int, default=1)
    p.add_argument("--max-queries", type=int, default=None)
    p.add_argument("--timeout", type=float, default=120.0, help="seconds per run")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--resplit", action="store_true")
    p.add_argument("--dry-run", action="store_true")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        return _main(args)
    except TriggerEvalError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2


def _main(args: argparse.Namespace) -> int:
    skill_dir = args.skill_dir.resolve()
    skill = read_skill_name(skill_dir)
    names = {skill, *args.accept}
    evals = skill_dir / "evals"
    queries = load_queries(evals / "eval_queries.json")
    split = load_or_create_split(evals / "trigger_split.json", queries, args.seed, args.resplit)
    train = set(split["train"])
    for q in queries:
        q["split"] = "train" if q["query"] in train else "validation"
    selected = queries[: args.max_queries] if args.max_queries else queries

    if args.dry_run:
        for q in selected:
            cmd = build_command(q["query"], args.launcher, args.model, args.plugin_dir)
            print(f"[{q['split']}] x{args.runs}: {shlex.join(cmd)}")
        return 0

    tasks = [
        (i, build_command(q["query"], args.launcher, args.model, args.plugin_dir))
        for i, q in enumerate(selected)
        for _ in range(args.runs)
    ]
    with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        outcomes = list(pool.map(lambda t: (t[0], run_once(t[1], names, args.timeout)), tasks))
    per_query: dict[int, list[dict]] = {i: [] for i in range(len(selected))}
    for i, res in outcomes:
        per_query[i].append(res)
    rows = [summarize_query(q, per_query[i], args.threshold) for i, q in enumerate(selected)]

    result = {
        "schema_version": SCHEMA_VERSION,
        "kind": "trigger",
        "skill": skill,
        "accepted_names": sorted(names),
        "model": model_label(args.launcher, args.model),
        "launcher": args.launcher,
        "runs_per_query": args.runs,
        "concurrency": args.concurrency,
        "threshold": args.threshold,
        "date": date.today().isoformat(),
        "train": split_stats([r for r in rows if r["split"] == "train"]),
        "validation": split_stats([r for r in rows if r["split"] == "validation"]),
        **run_metrics([r for r in rows if r["result"] != "error"]),
        "queries": rows,
    }
    out = next_free(evals / "results" / f"trigger-{result['date']}-{slugify(result['model'])}.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")

    errored = [r for r in rows if r["result"] == "error"]
    print(f"wrote {out}")
    print(f"train {result['train']}  validation {result['validation']}")
    print(f"precision={result['precision']} recall={result['recall']} fpr={result['false_positive_rate']}")
    for r in errored:
        print(f"ERROR {r['query'][:60]!r}: {r['errors'][0]}", file=sys.stderr)
    return 1 if errored else 0


if __name__ == "__main__":
    sys.exit(main())
