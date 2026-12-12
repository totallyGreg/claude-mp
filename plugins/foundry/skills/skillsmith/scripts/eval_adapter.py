#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# dependencies = ["pyyaml"]
# ///
"""
Eval adapter: agentskills evals.json <-> `claude plugin eval`.

Subcommands:
    build   <skill-dir> [--out DIR]
        Turn <skill-dir>/evals/evals.json into plugin-eval case directories
        (default: <skill-dir>/eval-build/plugin-eval/).
    convert <aggregate-result.json> --skill <skill-dir>
        Turn a plugin-eval JSON report into
        <skill-dir>/evals/results/effectiveness-<date>-<model-slug>.json.
    run     <skill-dir> --plugin-root DIR --max-cost-usd N [options]
        build, then `claude plugin eval`, then convert. --dry-run prints the
        command and runs nothing.

Assertions in evals.json are a plain string (llm grader) or the house
extension {"text": "...", "check": {"type": "regex"|"file_exists", ...}}
(deterministic grader: free, and a better fit for local models).

See references/evaluating_effectiveness.md.
"""

import argparse
import base64
import json
import re
import shlex
import shutil
import subprocess
import sys
from datetime import date
from pathlib import Path

import yaml

DEFAULT_ALLOWED_TOOLS = ["Read", "Glob", "Grep", "Skill"]
CHECK_KEYS = {
    "regex": {"pattern": True, "flags": False, "match": False, "target": False},
    "file_exists": {"path": True, "exists": False},
}
SAFE_ID = re.compile(r"^[A-Za-z0-9_-]+$")
RESULT_ENUM = ("pass", "fail", "error")


class SchemaError(ValueError):
    """Raised with every problem found in an evals.json, one per line."""


# ---------------------------------------------------------------- validation

def validate_evals(data, skill_dir: Path) -> list[str]:
    """Return a list of error strings naming the offending field."""
    errs: list[str] = []
    if not isinstance(data, dict):
        return ["evals.json: top level must be an object with 'skill_name' and 'evals'"]
    if not isinstance(data.get("skill_name"), str) or not data["skill_name"].strip():
        errs.append("skill_name: required non-empty string")
    evals = data.get("evals")
    if not isinstance(evals, list) or not evals:
        errs.append("evals: required non-empty array")
        return errs
    seen = set()
    for i, ev in enumerate(evals):
        p = f"evals[{i}]"
        if not isinstance(ev, dict):
            errs.append(f"{p}: must be an object")
            continue
        eid = ev.get("id")
        if isinstance(eid, bool) or not isinstance(eid, (int, str)) or not SAFE_ID.match(str(eid)):
            errs.append(f"{p}.id: required integer or string matching [A-Za-z0-9_-]+, got {eid!r}")
        elif str(eid) in seen:
            errs.append(f"{p}.id: duplicate id {eid!r}")
        else:
            seen.add(str(eid))
        if not isinstance(ev.get("prompt"), str) or not ev["prompt"].strip():
            errs.append(f"{p}.prompt: required non-empty string")
        if "expected_output" in ev and not isinstance(ev["expected_output"], str):
            errs.append(f"{p}.expected_output: must be a string")
        errs += _validate_files(ev.get("files"), p, skill_dir)
        errs += _validate_assertions(ev.get("assertions"), p)
        at = ev.get("allowed_tools")
        if at is not None and not (isinstance(at, list) and all(isinstance(t, str) for t in at)):
            errs.append(f"{p}.allowed_tools: must be an array of strings")
        for key in ("max_turns", "timeout_seconds"):  # house extension, passed to prompt.md
            v = ev.get(key)
            if v is not None and not (isinstance(v, int) and not isinstance(v, bool) and v > 0):
                errs.append(f"{p}.{key}: must be a positive integer")
    return errs


def _validate_files(files, p, skill_dir: Path) -> list[str]:
    if files is None:
        return []
    if not isinstance(files, list):
        return [f"{p}.files: must be an array of relative paths"]
    errs = []
    for j, f in enumerate(files):
        q = f"{p}.files[{j}]"
        if not isinstance(f, str) or not f:
            errs.append(f"{q}: must be a non-empty string")
        elif Path(f).is_absolute() or ".." in Path(f).parts:
            errs.append(f"{q}: must be relative to the skill dir without '..', got {f!r}")
        elif not (skill_dir / f).exists():
            errs.append(f"{q}: file not found: {skill_dir / f}")
    return errs


def _validate_assertions(assertions, p) -> list[str]:
    if assertions is None:
        return []
    if not isinstance(assertions, list):
        return [f"{p}.assertions: must be an array"]
    errs = []
    for j, a in enumerate(assertions):
        q = f"{p}.assertions[{j}]"
        if isinstance(a, str):
            if not a.strip():
                errs.append(f"{q}: empty string")
            continue
        if not isinstance(a, dict):
            errs.append(f"{q}: must be a string or an object {{text, check}}")
            continue
        if not isinstance(a.get("text"), str) or not a["text"].strip():
            errs.append(f"{q}.text: required non-empty string")
        check = a.get("check")
        if not isinstance(check, dict):
            errs.append(f"{q}.check: required object with 'type' regex|file_exists")
            continue
        ctype = check.get("type")
        if ctype not in CHECK_KEYS:
            errs.append(f"{q}.check.type: must be one of {sorted(CHECK_KEYS)}, got {ctype!r}")
            continue
        spec = CHECK_KEYS[ctype]
        for key in check:
            if key != "type" and key not in spec:
                errs.append(f"{q}.check.{key}: unknown key for {ctype}; allowed: {sorted(spec)}")
        for key, required in spec.items():
            if required and not isinstance(check.get(key), str):
                errs.append(f"{q}.check.{key}: required string for {ctype}")
        if ctype == "regex" and isinstance(check.get("pattern"), str):
            try:
                re.compile(check["pattern"])
            except re.error as e:
                errs.append(f"{q}.check.pattern: invalid regex ({e})")
    return errs


def load_evals(skill_dir: Path) -> dict:
    path = skill_dir / "evals" / "evals.json"
    if not path.is_file():
        raise SchemaError(f"{path}: not found (expected <skill-dir>/evals/evals.json)")
    try:
        data = json.loads(path.read_text())
    except json.JSONDecodeError as e:
        raise SchemaError(f"{path}: invalid JSON ({e})")
    errs = validate_evals(data, skill_dir)
    if errs:
        raise SchemaError(f"{path}:\n  " + "\n  ".join(errs))
    return data


# --------------------------------------------------------------------- build

def _frontmatter(meta: dict, body: str = "") -> str:
    fm = yaml.safe_dump(meta, sort_keys=False, allow_unicode=True, width=1000).rstrip()
    return f"---\n{fm}\n---\n\n{body.strip()}\n" if body.strip() else f"---\n{fm}\n---\n"


def _scaffold_script(files: list[str], skill_dir: Path) -> str:
    """Self-contained bash that recreates the files in the empty workspace.

    Content is embedded (base64) because the script is not documented to know
    where the case directory lives, and add_dirs is read-only and path-opaque.
    """
    lines = ["#!/usr/bin/env bash", "set -euo pipefail"]
    for rel in files:
        src = skill_dir / rel
        paths = sorted(p for p in src.rglob("*") if p.is_file()) if src.is_dir() else [src]
        if src.is_dir():
            lines.append(f"mkdir -p {shlex.quote(rel)}")
        for p in paths:
            r = p.relative_to(skill_dir).as_posix()
            blob = base64.b64encode(p.read_bytes()).decode()
            lines.append(f"mkdir -p {shlex.quote(str(Path(r).parent))}")
            lines.append(f"printf %s {shlex.quote(blob)} | base64 -d > {shlex.quote(r)}")
    return "\n".join(lines) + "\n"


# claude plugin eval rules for --eval-dir (seen live): a path below the plugin root, plain
# component names (no leading dot), and not inside a loaded component directory.
PLAIN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._@+-]*$")
COMPONENT_DIRS = {"skills", "commands", "agents", "hooks", "output-styles"}


def default_build_dir(skill_dir: Path, plugin_root: Path | None = None) -> Path:
    """<plugin-root>/eval-build/<skill>/plugin-eval; the plugin root defaults to skills/<x>/../.."""
    skill_dir = skill_dir.resolve()
    root = (plugin_root or skill_dir.parents[1]).resolve()
    return root / "eval-build" / skill_dir.name / "plugin-eval"


def eval_dir_arg(build_dir: Path, plugin_root: Path) -> str:
    """The --eval-dir value, checked against claude plugin eval's rules before any run."""
    try:
        rel = build_dir.resolve().relative_to(plugin_root.resolve())
    except ValueError:
        raise SchemaError(f"--out {build_dir} must be inside --plugin-root {plugin_root} "
                          "(claude plugin eval --eval-dir takes a path below the plugin)")
    parts = rel.parts
    bad = [c for c in parts if not PLAIN.match(c)]
    if bad:
        raise SchemaError(f"--eval-dir component(s) {bad} not allowed: claude plugin eval needs plain "
                          "names (a letter or digit first, then letters, digits, . _ - @ +)")
    if parts and parts[0] in COMPONENT_DIRS:
        raise SchemaError(f"--eval-dir {rel} is inside the plugin's {parts[0]}/ directory, which "
                          "claude plugin eval rejects; use the default <plugin-root>/eval-build/<skill>/")
    return rel.as_posix()


def build(skill_dir: Path, out: Path | None = None) -> tuple[Path, list[str]]:
    """Generate case dirs. Returns (build dir, case names)."""
    skill_dir = skill_dir.resolve()
    data = load_evals(skill_dir)
    out = (out or default_build_dir(skill_dir)).resolve()
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("eval-*"):
        if old.is_dir():
            shutil.rmtree(old)
    skill = data["skill_name"]
    names = []
    for ev in data["evals"]:
        name = f"eval-{ev['id']}"
        names.append(name)
        case = out / name
        (case / "graders").mkdir(parents=True)
        meta = {
            "name": name,
            "allowed_tools": ev.get("allowed_tools", DEFAULT_ALLOWED_TOOLS),
        }
        for key in ("max_turns", "timeout_seconds"):
            if ev.get(key):
                meta[key] = ev[key]
        if ev.get("expected_output"):
            meta["expected_outcome"] = ev["expected_output"]
        (case / "prompt.md").write_text(_frontmatter(meta, ev["prompt"]))

        if ev.get("files"):
            (case / "scaffold.sh").write_text(_scaffold_script(ev["files"], skill_dir))
            (case / "case.yaml").write_text(yaml.safe_dump({
                "schema_version": "1.1",
                "name": name,
                "context": {"scaffold_script": "scaffold.sh"},
            }, sort_keys=False))

        g = case / "graders"
        (g / "skill-fired.md").write_text(_frontmatter({
            "type": "tool_used",
            "tool": "Skill",
            "input_match": rf'"skill"\s*:\s*"(?:[\w-]+:)?{re.escape(skill)}"',
        }))
        if ev.get("expected_output"):
            (g / "expected-output.md").write_text(_frontmatter(
                {"type": "llm"},
                "PASS if the final response satisfies this description of the expected output:\n\n"
                f"{ev['expected_output']}\n\nFAIL if it contradicts the description or omits its key elements."))
        for j, a in enumerate(ev.get("assertions", []), 1):
            if isinstance(a, str):
                (g / f"assertion-{j}.md").write_text(_frontmatter(
                    {"type": "llm"}, f"PASS if: {a}\nFAIL otherwise."))
            else:
                (g / f"assertion-{j}.md").write_text(_frontmatter(dict(a["check"]), a["text"]))
    return out, names


def _needs_scaffold(build_dir: Path) -> bool:
    return any(build_dir.glob("eval-*/scaffold.sh"))


# ------------------------------------------------------------------- convert

def slugify(s: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (s or "unknown").lower()).strip("-") or "unknown"


def _case_id(name: str, known: dict):
    key = name[5:] if name.startswith("eval-") else name
    if key in known:
        return known[key]
    return int(key) if key.isdigit() else key


def _case_result(case: dict, threshold: float) -> str:
    runs = (case.get("arms") or {}).get("with") or []
    score = (case.get("aggregates") or {}).get("score")
    if score is None or (runs and all(r.get("error") or r.get("aborted") for r in runs)):
        return "error"
    return "pass" if score >= threshold else "fail"


def convert(report_path: Path, skill_dir: Path, *, model=None, judge_model=None,
            threshold: float = 1.0, day: str | None = None) -> Path:
    report = json.loads(Path(report_path).read_text())
    skill_dir = Path(skill_dir).resolve()
    agg = report.get("aggregates") or {}
    cfg = report.get("config") if isinstance(report.get("config"), dict) else {}
    model = report.get("model") or cfg.get("model") or model
    judge_model = report.get("judgeModel") or cfg.get("judgeModel") or judge_model
    try:
        known = {str(e["id"]): e["id"] for e in json.loads(
            (skill_dir / "evals" / "evals.json").read_text()).get("evals", [])}
        skill_name = json.loads((skill_dir / "evals" / "evals.json").read_text()).get("skill_name")
    except (OSError, json.JSONDecodeError, KeyError):
        known, skill_name = {}, None
    per_case = []
    for c in report.get("cases") or []:
        ca = c.get("aggregates") or {}
        per_case.append({
            "id": _case_id(c.get("name", ""), known),
            "score": ca.get("score"),
            "delta": ca.get("delta"),
            "result": _case_result(c, threshold),
        })
    result = {
        "schema_version": 1,
        "kind": "effectiveness",
        "runner": "claude-plugin-eval",
        "skill": skill_name or skill_dir.name,
        "model": model,
        "judge_model": judge_model,
        "claude_version": report.get("claudeVersion"),
        "date": day or date.today().isoformat(),
        "partial": bool(report.get("partial", False)),
        "cases_total": agg.get("casesTotal", len(per_case)),
        "cases_passed": agg.get("casesPassed"),
        "overall_score": agg.get("overallScore"),
        "mean_delta": agg.get("meanDelta"),
        "cost_usd": report.get("costUsd"),
        "duration_seconds": report.get("durationSeconds"),
        "per_case": per_case,
    }
    out = skill_dir / "evals" / "results" / f"effectiveness-{result['date']}-{slugify(model)}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=2) + "\n")
    return out


# ----------------------------------------------------------------------- run

def build_command(skill_dir: Path, build_dir: Path, plugin_root: Path, json_path: Path,
                  args) -> list[str]:
    rel = eval_dir_arg(build_dir, plugin_root)
    prefix = shlex.split(getattr(args, "launcher", None) or "claude")
    # `omlx launch claude [opts] -- <claude args>` (local-inference); children inherit its env.
    if prefix[:2] == ["omlx", "launch"]:
        prefix.append("--")
    cmd = [*prefix, "plugin", "eval", str(plugin_root), "--eval-dir", rel,
           "--json", str(json_path), "--output-dir", str(json_path.parent / "results"),
           "--trust-plugin", "--no-publish", "--max-cost-usd", str(args.max_cost_usd)]
    if args.model:
        cmd += ["--model", args.model]
    if args.judge_model:
        cmd += ["--judge-model", args.judge_model]
    if args.runs is not None:
        cmd += ["--runs", str(args.runs)]
    if args.threshold is not None:
        cmd += ["--threshold", str(args.threshold)]
    if args.ablation:
        cmd += ["--ablation", args.ablation]
    if _needs_scaffold(build_dir) or any(
            e.get("files") for e in json.loads((skill_dir / "evals" / "evals.json").read_text())["evals"]):
        cmd += ["--scaffold"]
    if args.allow_tools:
        cmd += ["--allow-tools", *args.allow_tools]
    return cmd


def cmd_run(args) -> int:
    skill_dir = Path(args.skill_dir).resolve()
    plugin_root = Path(args.plugin_root).resolve()
    out = Path(args.out).resolve() if args.out else None
    load_evals(skill_dir)  # fail fast before any build
    build_dir = out or default_build_dir(skill_dir, plugin_root)
    json_path = build_dir.parent / "aggregate-result.json"
    cmd = build_command(skill_dir, build_dir, plugin_root, json_path, args)
    if args.dry_run:
        print(shlex.join(cmd))
        return 0
    build(skill_dir, out)
    json_path.unlink(missing_ok=True)
    proc = subprocess.run(cmd)
    # 1 = a case is below threshold, 2 = cost ceiling hit; both leave a report.
    if proc.returncode not in (0, 1, 2) or not json_path.is_file():
        print(f"claude plugin eval failed (exit {proc.returncode}); no report to convert",
              file=sys.stderr)
        return proc.returncode or 1
    dest = convert(json_path, skill_dir, model=args.model, judge_model=args.judge_model,
                   threshold=args.threshold if args.threshold is not None else 1.0)
    print(f"result: {dest}")
    return proc.returncode


# ----------------------------------------------------------------------- CLI

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("build", help="generate plugin-eval case dirs")
    b.add_argument("skill_dir")
    b.add_argument("--out")

    c = sub.add_parser("convert", help="plugin-eval report -> skillsmith result file")
    c.add_argument("report")
    c.add_argument("--skill", required=True)
    c.add_argument("--model", help="fallback if the report does not name the model")
    c.add_argument("--judge-model")
    c.add_argument("--threshold", type=float, default=1.0)
    c.add_argument("--date", help="YYYY-MM-DD (default: today)")

    r = sub.add_parser("run", help="build, run claude plugin eval, convert")
    r.add_argument("skill_dir")
    r.add_argument("--plugin-root", required=True)
    r.add_argument("--max-cost-usd", type=float, required=True,
                   help="REQUIRED hard cost ceiling (house rule)")
    r.add_argument("--model")
    r.add_argument("--judge-model")
    r.add_argument("--runs", type=int)
    r.add_argument("--threshold", type=float)
    r.add_argument("--ablation", choices=["none", "with-without"])
    r.add_argument("--allow-tools", nargs="+", help="e.g. Bash Write; passed through")
    r.add_argument("--out")
    r.add_argument("--launcher", default="claude",
                   help='command prefix, e.g. "omlx launch claude --model X" for a local server')
    r.add_argument("--dry-run", action="store_true")

    args = ap.parse_args(argv)
    try:
        if args.cmd == "build":
            out, names = build(Path(args.skill_dir), Path(args.out) if args.out else None)
            print(f"built {len(names)} case(s) in {out}")
            return 0
        if args.cmd == "convert":
            print(convert(Path(args.report), Path(args.skill), model=args.model,
                          judge_model=args.judge_model, threshold=args.threshold, day=args.date))
            return 0
        return cmd_run(args)
    except SchemaError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
