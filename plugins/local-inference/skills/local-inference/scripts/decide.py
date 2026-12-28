#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Ask the local `decide` tier one constrained question; print only the answer.

    decide.py --choices fast,code,deep "Which tier fits: rename 40 test files?"
    decide.py --schema schema.json "Extract the version and date from: ..."
    cat item.txt | decide.py --choices bug,improvement --system "Classify the backlog item."

With --choices the answer is exactly one of the choices: oMLX's decision model
(d3-flash, `/v1/decisions`) picks it. If d3-flash isn't served or fails, it
exits 1: no silent fallback, because the `:decide` chat model classifies badly
(area 24/67 vs 60; references/tiers.md derivation 19). --chat asks that chat
model under a choice grammar on purpose.
With --schema it is JSON matching the schema, from the chat model through
`response_format`. If the server can't enforce it (HTTP 400, an "unenforced"
warning, or an answer that doesn't match), Apple's on-device `fm` answers
instead when the input fits its 8K context; otherwise it exits 1 saying why.
--schema and --chat name the backend that answered on stderr.
Exit 1 on error.

**Guardrails:**
- Rejects >20 choices (the model's accuracy drops sharply with many options).
- Requires --system with a criterion when using --choices (no bare "pick one").
- If --choices has an "other" option, the model can abstain instead of guessing.
- The grammar guarantees the *shape* of the answer, not its correctness.
  When in doubt, run again with a sharper criterion or fall back to the cloud model.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8000/v1"
TIER = ":decide"  # the exposed oMLX profile; which model backs it is in references/tiers.md
DECISION_MODEL = "d3-flash-oQ8e"  # labels via /v1/decisions; references/tiers.md derivation 15
HERE = os.path.dirname(os.path.realpath(__file__))
FM_SH = os.path.join(HERE, "fm.sh")
FM_WINDOW, FM_RESERVE = 8192, 800  # shared by input and answer; references/apple-fm.md § Context
TYPES = {"object": dict, "array": list, "string": str, "integer": int, "number": (int, float),
         "boolean": bool, "null": type(None)}


class Unenforced(RuntimeError):
    """The server did not hold the answer to the schema."""


class HTTPFailure(RuntimeError):
    def __init__(self, code: int, detail: str):
        super().__init__(f"HTTP {code}: {detail}")
        self.code = code


def api_key() -> str:
    with open(os.path.expanduser("~/.omlx/settings.json")) as f:
        return json.load(f)["auth"]["api_key"]


def call(path: str, key: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(
        BASE + path, json.dumps(body).encode() if body else None,
        {"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            warning = r.headers.get("Warning") or ""
            if "not enforced" in warning:  # oMLX fell back to asking nicely
                raise Unenforced(warning)
            return json.load(r)
    except urllib.error.HTTPError as e:  # the server's reason, not just "400 Bad Request"
        raise HTTPFailure(e.code, e.read().decode(errors="replace")[:300]) from e


def mismatch(value, schema: dict, at: str = "answer") -> str | None:
    """Why `value` breaks `schema`, checking type, enum, required, properties and items."""
    types = schema.get("type")
    types = [types] if isinstance(types, str) else types or []
    if types and not any(isinstance(value, TYPES[t]) and (t == "boolean" or not isinstance(value, bool))
                         for t in types if t in TYPES):
        return f"{at} is not {'/'.join(types)}"
    if "enum" in schema and value not in schema["enum"]:
        return f"{at} is not one of the enum values"
    if isinstance(value, dict):
        props = schema.get("properties", {})
        if missing := [k for k in schema.get("required", []) if k not in value]:
            return f"{at} lacks {missing}"
        if schema.get("additionalProperties") is False and (extra := [k for k in value if k not in props]):
            return f"{at} has extra {extra}"
        return next((m for k, v in value.items() if k in props and (m := mismatch(v, props[k], f"{at}.{k}"))), None)
    if isinstance(value, list) and isinstance(schema.get("items"), dict):
        return next((m for i, v in enumerate(value) if (m := mismatch(v, schema["items"], f"{at}[{i}]"))), None)
    return None


def checked(text: str, schema: dict) -> str:
    try:
        why = mismatch(json.loads(text), schema)
    except ValueError:
        why = "answer is not JSON"
    if why:
        raise Unenforced(f"{why}: {text[:120]!r}")
    return text


def decide_model(key: str) -> str:
    """The served ID ending in :decide, so swapping its model needs no edit here.

    Resolved from /v1/models rather than configurable: oMLX's model_fallback
    answers an unknown model name with some other model, silently.
    """
    ids = [m["id"] for m in call("/models", key)["data"] if m["id"].endswith(TIER)]
    if len(ids) != 1:
        raise RuntimeError(f"expected one oMLX model ending in {TIER}, found {ids}")
    return ids[0]


def chat(key: str, system: str, question: str, schema: dict) -> tuple[str, str]:
    """(model, answer). `response_format`, not `structured_outputs`: Splash enforces the
    former itself and oMLX refuses the latter for a Splash model. Splash doesn't show the
    model the schema, so the system prompt does."""
    model = decide_model(key)
    body = {
        "model": model,
        "messages": [{"role": "system", "content": f"{system}\nReply with JSON matching this schema: {json.dumps(schema)}"},
                     {"role": "user", "content": question}],
        "response_format": {"type": "json_schema", "json_schema": {"name": "answer", "schema": schema}},
    }
    try:
        text = call("/chat/completions", key, body)["choices"][0]["message"]["content"] or ""
    except HTTPFailure as e:
        if e.code == 400 and any(w in str(e).lower() for w in ("structured", "schema", "grammar", "response_format")):
            raise Unenforced(str(e)) from e
        raise
    return model, checked(text.strip(), schema)


def fm(args: list[str], stdin: str) -> str:
    r = subprocess.run([FM_SH, *args], input=stdin, capture_output=True, text=True, timeout=120,
                       env={**os.environ, "NO_COLOR": "1"})
    if r.returncode:
        raise RuntimeError(r.stderr.strip() or r.stdout.strip() or f"fm exited {r.returncode}")
    return r.stdout.strip()


def fm_schema(system: str, question: str, path: str, schema: dict) -> str:
    """Answer the --schema question with Apple's on-device model, or raise saying why not."""
    count = fm(["count-tokens", "-q", "-i", system], f"{question}\n{json.dumps(schema)}")
    if int(count) + FM_RESERVE > FM_WINDOW:
        raise RuntimeError(f"the input is {count} tokens, too long for fm's {FM_WINDOW}-token context")
    with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
        subprocess.run(["/usr/bin/jq", "-f", os.path.join(HERE, "fm_schema.jq"), path], stdout=f, check=True)
        return checked(fm(["respond", "--no-stream", "-g", "-i", system, "--schema", f.name], question), schema)


def decision(key: str, system: str, question: str, choices: list[str]) -> str:
    """One `choice` question to the decision model; its answer is always one of the choices."""
    body = {"model": DECISION_MODEL, "input": question,
            "questions": [{"type": "choice", "name": "answer", "instructions": system, "choices": choices}]}
    return call("/decisions", key, body)["answers"][0]["choice"]


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    shape = p.add_mutually_exclusive_group(required=True)
    shape.add_argument("--choices", help="comma-separated allowed answers")
    shape.add_argument("--schema", help="path to a JSON Schema file")
    p.add_argument("--system", default="Answer the question.", help="instruction for the model")
    p.add_argument("--chat", action="store_true", help="--choices on the :decide chat model, not the decision model")
    p.add_argument("question", nargs="?", help="the question; read from stdin when omitted")
    a = p.parse_args()

    question = a.question if a.question is not None else sys.stdin.read()
    if a.choices:
        choices = [c.strip() for c in a.choices.split(",") if c.strip()]
        if len(choices) > 20:
            print(f"decide: too many choices ({len(choices)}); cap is 20 — split the question or narrow the options", file=sys.stderr)
            return 1
        if a.system.strip() == "Answer the question.":
            print("decide: --choices requires --system with a criterion (e.g. 'Classify this as bug or improvement')", file=sys.stderr)
            return 1
        schema = {"type": "object", "additionalProperties": False, "required": ["answer"],
                  "properties": {"answer": {"type": "string", "enum": choices}}}

    try:
        if a.schema:
            with open(a.schema) as f:
                schema = json.load(f)
        key = api_key()
        if a.choices and not a.chat:
            if not any(m["id"] == DECISION_MODEL for m in call("/models", key)["data"]):
                raise RuntimeError(f"{DECISION_MODEL} is not served; install it, or pass --chat "
                                   "to use the chat model (weak at classification)")
            try:
                print(decision(key, a.system, question, choices))
            except Exception as e:  # noqa: BLE001
                raise RuntimeError(f"{DECISION_MODEL} failed ({e}); retry, or pass --chat "
                                   "to use the chat model (weak at classification)") from e
            return 0
        try:
            model, answer = chat(key, a.system, question, schema)
        except Unenforced as e:
            why = f"oMLX could not enforce the schema ({e})"
            if a.choices:
                raise RuntimeError(f"{why}; drop --chat to use {DECISION_MODEL}") from e
            try:
                answer = fm_schema(a.system, question, a.schema, schema)
            except Exception as fe:  # noqa: BLE001
                raise RuntimeError(f"{why}, and fm can't answer instead: {fe}") from fe
            model = f"fm (Apple on-device), because {why}"
        print(f"decide: answered by {model}", file=sys.stderr)
        print(json.loads(answer)["answer"] if a.choices else answer)
    except Exception as e:  # noqa: BLE001 — one line for the caller, not a traceback
        print(f"decide: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
