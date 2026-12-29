"""eval_hard.py: stream folding, and the question set matches its scoring guide."""
import importlib.util
import json
import re
from pathlib import Path

import pytest

SKILL = Path(__file__).resolve().parents[1] / "skills" / "local-inference"
spec = importlib.util.spec_from_file_location("eval_hard", SKILL / "scripts" / "eval_hard.py")
eh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(eh)


def sse(**event):
    return b"data: " + json.dumps(event).encode() + b"\n"


def test_fold_separates_reasoning_from_answer():
    got = eh.fold([sse(choices=[{"delta": {"reasoning_content": "hmm"}}]), b"\n",
                   sse(choices=[{"delta": {"content": "42"}, "finish_reason": "stop"}]),
                   sse(choices=[], usage={"completion_tokens": 9}), b"data: [DONE]\n"])
    assert (got["answer"], got["reasoning"], got["finish"]) == ("42", "hmm", "stop")
    assert got["usage"] == {"completion_tokens": 9} and got["first"]


def test_fold_raises_on_a_server_error_mid_stream():
    with pytest.raises(RuntimeError):
        eh.fold([sse(error={"message": "memory guard"})])


def test_rubric_has_17_points_over_the_four_questions():
    rubric = (eh.QUESTIONS / "rubric.md").read_text()
    assert len(re.findall(r"^[a-e]\. ", rubric, re.M)) == 17
    assert re.findall(r"^## Q(\d)", rubric, re.M) == ["1", "2", "3", "4"]
    for n in range(1, 5):
        text = (eh.QUESTIONS / f"q{n}.txt").read_text()
        assert "Questions" in text and "Rubric" not in text
