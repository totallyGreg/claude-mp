#!/usr/bin/env python3
"""The hard-question set for the `deep` tier: 4 questions with known answers, 17 points.

    eval_hard.py <out-dir> <model-id> [<model-id> ...] [--effort high] [--samples 2] [--only 3]

Asks each question --samples times per model through oMLX, one at a time, and saves
the answer, the reasoning and the timings as <out-dir>/<model>[-<effort>]__q<n>_<k>.json.
A saved answer is not asked again, so an interrupted run continues; a failed one is retried.
--effort sends `reasoning_effort`; without it the model's profile decides.

Scoring is by hand (or a hosted model), against assets/hard-questions/rubric.md.
"""
import argparse
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

QUESTIONS = Path(__file__).resolve().parent.parent / "assets" / "hard-questions"
URL = os.environ.get("OMLX_URL", "http://127.0.0.1:8000") + "/v1/chat/completions"


def api_key() -> str:
    return json.loads((Path.home() / ".omlx/settings.json").read_text())["auth"]["api_key"]


def fold(lines) -> dict:
    """Fold streamed chat events into answer, reasoning, usage, finish and time of the first token."""
    answer, reasoning, usage, finish, first = [], [], {}, None, None
    for raw in lines:
        line = raw.decode().strip()
        if not line.startswith("data: ") or line == "data: [DONE]":
            continue
        event = json.loads(line[6:])
        if event.get("error"):
            raise RuntimeError(event["error"])
        usage = event.get("usage") or usage
        for choice in event.get("choices", []):
            delta = choice.get("delta", {})
            finish = choice.get("finish_reason") or finish
            thought = delta.get("reasoning_content") or delta.get("reasoning") or ""
            text = delta.get("content") or ""
            if first is None and (thought or text):
                first = time.time()
            reasoning.append(thought)
            answer.append(text)
    return {"answer": "".join(answer), "reasoning": "".join(reasoning), "usage": usage,
            "finish": finish, "first": first}


def ask(model: str, prompt: str, effort: str | None) -> dict:
    body = {"model": model, "stream": True, "stream_options": {"include_usage": True},
            "messages": [{"role": "user", "content": prompt}]}
    if effort:
        body["reasoning_effort"] = effort
    req = urllib.request.Request(URL, json.dumps(body).encode(),
                                 {"Authorization": f"Bearer {api_key()}", "Content-Type": "application/json"})
    start = time.time()
    with urllib.request.urlopen(req, timeout=3600) as r:
        got = fold(r)
    first = got.pop("first")
    return {"wall_s": round(time.time() - start, 1), "ttft_s": round(first - start, 1) if first else None, **got}


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("out", type=Path)
    p.add_argument("models", nargs="+")
    p.add_argument("--effort")
    p.add_argument("--samples", type=int, default=2)
    p.add_argument("--only", type=int, choices=(1, 2, 3, 4))
    a = p.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    failed = 0
    for model in a.models:
        label = model.replace(":", "_").replace("/", "_") + (f"-{a.effort}" if a.effort else "")
        for n in [a.only] if a.only else (1, 2, 3, 4):
            prompt = (QUESTIONS / f"q{n}.txt").read_text()
            for k in range(1, a.samples + 1):
                path = a.out / f"{label}__q{n}_{k}.json"
                if path.exists():
                    continue
                try:
                    rec = ask(model, prompt, a.effort)
                except (OSError, RuntimeError, ValueError) as e:
                    failed += 1
                    print(f"{label} q{n}#{k}: FAILED {e!r}", flush=True)
                    continue
                path.write_text(json.dumps({"model": model, "effort": a.effort, "q": n, "k": k, **rec}, indent=1))
                print(f"{label} q{n}#{k}: {rec['wall_s']}s, first token {rec['ttft_s']}s, "
                      f"{rec['usage'].get('completion_tokens')} tokens, finish={rec['finish']}, "
                      f"answer {len(rec['answer'])} chars", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
