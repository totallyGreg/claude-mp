#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Quick check of a changed description or instruction, on Apple's on-device model (`fm`).

    uv run scripts/fm_eval.py trigger <skill-dir> [--against REF]
    uv run scripts/fm_eval.py instructions <cases.json> [--id ID ...] [--against REF]

`trigger` shows the model every skill description in the plugin and asks which one fits each query
of <skill-dir>/evals/eval_queries.json. `instructions` shows one section of a file and asks what to
do next, from a fixed list. Every question is asked twice, the second time with the options
reversed, and passes only if both answers are right, so a guess by position fails.
`--against REF` also asks about the text at that git ref and reports what changed.

Instruction case: {"id", "source" (relative to the case file), "section" (a markdown heading),
"question", "choices": {label: meaning}, "want": label}

It measures whether the text is clear to a small model, not what Claude does with its tools:
use trigger_eval.py or agent_eval.py, narrowed to the case in doubt, for that.
Exit: 0 all pass, 1 a case fails, 2 it could not run.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trigger_eval import TriggerEvalError, load_or_create_split, load_queries  # noqa: E402

NONE = "none"


def read(path: Path, ref: str | None) -> str | None:
    """The file's text, now or at a git ref; None when it did not exist there."""
    if ref is None:
        return path.read_text() if path.is_file() else None
    r = subprocess.run(["git", "-C", str(path.parent), "show", f"{ref}:./{path.name}"],
                       capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else None


def description(text: str) -> str:
    """The frontmatter description: plain, quoted or folded."""
    front = text.split("\n---", 1)[0]
    m = re.search(r"^description:[ \t]*(.*?)(?=^[\w-]+:|\Z)", front, re.S | re.M)
    if not m:
        raise TriggerEvalError("a SKILL.md has no description")
    return " ".join(re.sub(r"^[>|][+-]?\s", "", m[1]).split()).strip("\"'")


def section(text: str, heading: str) -> str:
    """The heading and everything up to the next heading of the same or a higher level."""
    lines = text.splitlines()
    if heading not in lines:
        raise TriggerEvalError(f"no section {heading!r}")
    start = lines.index(heading)
    level = len(heading) - len(heading.lstrip("#"))
    end = next((i for i in range(start + 1, len(lines))
                if re.match(rf"#{{1,{level}}} ", lines[i])), len(lines))
    return "\n".join(lines[start:end])


def options(items: dict[str, str], backwards: bool) -> str:
    pairs = list(items.items())
    return "\n".join(f"- {k}: {v}" for k, v in (reversed(pairs) if backwards else pairs))


def ask(instructions: str, question: str, labels: list[str]) -> str:
    schema = {"title": "Choice", "type": "object", "additionalProperties": False,
              "x-order": ["choice"], "required": ["choice"],
              "properties": {"choice": {"type": "string", "enum": labels}}}
    with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
        json.dump(schema, f)
        f.flush()
        try:
            r = subprocess.run(["fm", "respond", "--no-stream", "-g", "-i", instructions,
                                "--schema", f.name],
                               input=question, capture_output=True, text=True, timeout=60)
            return json.loads(r.stdout)["choice"]
        except subprocess.TimeoutExpired:
            return "error: timeout"
        except (json.JSONDecodeError, KeyError):
            return "error: " + " ".join((r.stderr or r.stdout).split())[:120]


def trigger_cases(skill_dir: Path, ref: str | None) -> list[dict]:
    queries_file = skill_dir / "evals" / "eval_queries.json"
    queries = load_queries(queries_file)
    split = load_or_create_split(skill_dir / "evals" / "trigger_split.json", queries, 42, False)
    skills = {}
    for p in sorted(skill_dir.parent.glob("*/SKILL.md")):
        text = read(p, ref)
        if text is not None:
            skills[p.parent.name] = description(text)
    if skill_dir.name not in skills:
        raise TriggerEvalError(f"{skill_dir.name} has no SKILL.md at {ref or 'this path'}")
    skills[NONE] = "no skill above fits the request"
    head = "Pick the one skill whose description best fits the user's request.\n\n"
    return [{"id": q["query"], "group": "train" if q["query"] in split["train"] else "validation",
             "question": q["query"], "labels": skills, "head": head,
             "want": skill_dir.name if q["should_trigger"] else None, "skill": skill_dir.name}
            for q in queries]


def instruction_cases(path: Path, ids: list[str], ref: str | None) -> list[dict]:
    cases = json.loads(path.read_text())
    unknown = set(ids) - {c["id"] for c in cases}
    if unknown:
        raise TriggerEvalError(f"no case {sorted(unknown)}")
    out = []
    for c in cases:
        if ids and c["id"] not in ids:
            continue
        if c["want"] not in c["choices"]:
            raise TriggerEvalError(f"{c['id']}: 'want' is not one of its choices")
        text = read((path.parent / c["source"]).resolve(), ref)
        if text is None:
            raise TriggerEvalError(f"{c['id']}: no {c['source']} at {ref or 'this path'}")
        out.append({"id": c["id"], "group": "instructions", "question": c["question"],
                    "labels": c["choices"], "want": c["want"],
                    "head": f"Follow these instructions exactly.\n\n{section(text, c['section'])}"
                            "\n\nPick what the instructions say to do next.\n\n"})
    return out


def passed(case: dict, answers: list[str]) -> bool:
    if any(a.startswith("error:") for a in answers):
        return False
    if case["want"] is None:  # a query the skill must leave alone: any other answer is right
        return case["skill"] not in answers
    return all(a == case["want"] for a in answers)


def run(cases: list[dict], workers: int) -> list[dict]:
    jobs = [(c, back) for c in cases for back in (False, True)]

    def one(job):
        c, back = job
        labels = list(c["labels"])
        return ask(c["head"] + options(c["labels"], back), c["question"],
                   labels[::-1] if back else labels)
    with ThreadPoolExecutor(workers) as ex:
        answers = list(ex.map(one, jobs))
    return [{**c, "answers": answers[2 * i:2 * i + 2],
             "pass": passed(c, answers[2 * i:2 * i + 2])} for i, c in enumerate(cases)]


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="mode", required=True)
    for name, arg in (("trigger", "skill_dir"), ("instructions", "cases")):
        p = sub.add_parser(name)
        p.add_argument(arg, type=Path)
        p.add_argument("--against", metavar="REF", help="also ask about the text at this git ref")
        p.add_argument("--concurrency", type=int, default=4)
    sub.choices["instructions"].add_argument("--id", action="append", default=[])
    args = ap.parse_args(argv)
    try:
        status = subprocess.run(["fm", "license", "--status"], capture_output=True, text=True)
        if "Agreed" not in status.stdout + status.stderr:
            raise TriggerEvalError("fm is not licensed: run `sudo fm license`")

        def load(ref):
            if args.mode == "trigger":
                return trigger_cases(args.skill_dir.resolve(), ref)
            return instruction_cases(args.cases.resolve(), args.id, ref)
        now = load(None)
        before = load(args.against) if args.against else []
        rows = run(now + before, args.concurrency)
    except FileNotFoundError as e:
        print(f"error: {e.filename or 'file'} not found (fm needs macOS 27)", file=sys.stderr)
        return 2
    except (TriggerEvalError, json.JSONDecodeError, KeyError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    rows, old = rows[:len(now)], {r["id"]: r for r in rows[len(now):]}
    for r in rows:
        was = old.get(r["id"])
        change = "" if not was or was["pass"] == r["pass"] else (
            "  (fixed)" if r["pass"] else "  (REGRESSED)")
        got = "" if r["pass"] else f"  want {r['want'] or 'not ' + r['skill']}, got {' / '.join(r['answers'])}"
        print(f"{'ok  ' if r['pass'] else 'FAIL'} [{r['group']}] {r['id']}{got}{change}")
    for g in dict.fromkeys(r["group"] for r in rows):
        mine = [r for r in rows if r["group"] == g]
        line = f"{g}: {sum(r['pass'] for r in mine)}/{len(mine)}"
        if old:
            line += f" (at {args.against}: {sum(old[r['id']]['pass'] for r in mine)}/{len(mine)})"
        print(line)
    if any(a.startswith("error:") for r in [*rows, *old.values()] for a in r["answers"]):
        return 2
    return 0 if all(r["pass"] for r in rows) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
