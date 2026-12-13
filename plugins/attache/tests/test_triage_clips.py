"""Tests for scripts/triage-clips (stdlib unittest; also runs under pytest)."""

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import unittest
from pathlib import Path
from unittest import mock

PATH = Path(__file__).resolve().parent.parent / "scripts" / "triage-clips"
loader = importlib.machinery.SourceFileLoader("triage_clips", str(PATH))
spec = importlib.util.spec_from_loader("triage_clips", loader)
tc = importlib.util.module_from_spec(spec)
loader.exec_module(tc)

CLIP = '---\ntitle: "A clip"\nsource: "https://x.test/a"\n---\nbody text\n'


def ctx(candidates=None):
    return {"key": "k", "model": "m:fast", "decide": "/d/decide.py",
            "candidates": candidates or {"skill": ["local-inference", "gtd-coach"]}}


class DiscoveryTests(unittest.TestCase):
    def test_env_wins(self):
        self.assertEqual(tc.find_decide({"TRIAGE_DECIDE": "/x/decide.py"}), "/x/decide.py")

    def test_glob_picks_highest_version(self):
        hits = ["/c/t/local-inference/2.9.0/s/decide.py", "/c/t/local-inference/2.11.0/s/decide.py"]
        with mock.patch.object(tc.glob, "glob", return_value=hits):
            self.assertEqual(tc.find_decide({}), hits[1])

    def test_missing_raises(self):
        with mock.patch.object(tc.glob, "glob", return_value=[]):
            with self.assertRaises(tc.TriageError):
                tc.find_decide({})


class CandidateTests(unittest.TestCase):
    def test_collect(self):
        dirs = {"p1": "/c/p1/2.0.0"}

        def fake_glob(pattern):
            if pattern.endswith("skills/*"):
                return ["/c/p1/2.0.0/skills/alpha"]
            if pattern.endswith("agents/*.md"):
                return ["/c/p1/2.0.0/agents/bot.md"]
            return []

        def fake_run(cmd, stdin=None):
            return "700 Notes/Workflows/Flow A.md\nx/Flow B.md\n" if "Workflows.base" in cmd[3] else "t/Tool A.md\n"

        with mock.patch.object(tc, "highest_version_dirs", return_value=dirs), \
             mock.patch.object(tc.glob, "glob", side_effect=fake_glob), \
             mock.patch.object(tc.os.path, "isdir", return_value=True), \
             mock.patch.object(tc, "run", side_effect=fake_run):
            c = tc.collect_candidates()
        self.assertEqual(c["skill"], ["alpha"])
        self.assertEqual(c["agent"], ["bot"])
        self.assertEqual(c["plugin"], ["p1"])
        self.assertEqual(c["workflow"], ["Flow A", "Flow B"])
        self.assertEqual(c["tool"], ["Tool A"])


class SchemaTests(unittest.TestCase):
    def test_enum_includes_none(self):
        s = tc.target_schema(["a", "b"])
        self.assertEqual(s["properties"]["target"]["enum"], ["a", "b", "none"])
        self.assertEqual(s["properties"]["confidence"]["enum"], ["High", "Medium", "Low"])

    def test_narrow_keeps_small_lists(self):
        self.assertEqual(tc.narrow(["a", "b"], "zzz"), ["a", "b"])

    def test_narrow_filters_big_lists_by_overlap(self):
        names = [f"filler {i}" for i in range(300)] + ["Apple Foundation Models"]
        out = tc.narrow(names, "the foundation models cli from apple")
        self.assertEqual(len(out), tc.TOP_N)
        self.assertEqual(out[0], "Apple Foundation Models")


class TriageTests(unittest.TestCase):
    def run_clip(self, verdict, ttype="skill", schema_result=None):
        calls = []

        def fake_decide(decide_py, args, question):
            calls.append(args[1] if args[0] == "--choices" else args[0])
            return verdict if "incorporate" in args[1] else ttype

        with mock.patch.object(tc, "run", return_value=CLIP), \
             mock.patch.object(tc, "summarize", return_value=("sum", ["c1"])), \
             mock.patch.object(tc, "decide", side_effect=fake_decide), \
             mock.patch.object(tc, "decide_json", return_value=schema_result) as dj:
            out = tc.triage_clip("Inbox/a.md", ctx())
        return out, dj, calls

    def test_remove_skips_schema_and_type(self):
        out, dj, calls = self.run_clip("remove")
        dj.assert_not_called()
        self.assertEqual(len(calls), 1)
        self.assertEqual((out["verdict"], out["target"], out["change"]), ("remove", "none", ""))
        self.assertEqual((out["title"], out["source"]), ("A clip", "https://x.test/a"))

    def test_incorporate_uses_schema(self):
        res = {"target": "local-inference", "change": "add fm", "confidence": "High"}
        out, dj, _ = self.run_clip("incorporate", schema_result=res)
        schema = dj.call_args[0][1]
        self.assertEqual(schema["properties"]["target"]["enum"], ["local-inference", "gtd-coach", "none"])
        self.assertEqual((out["target_type"], out["target"], out["change"]), ("skill", "local-inference", "add fm"))

    def test_schema_failure_falls_back_to_chat_and_validates(self):
        with mock.patch.object(tc, "run", return_value=CLIP), \
             mock.patch.object(tc, "summarize", return_value=("s", [])), \
             mock.patch.object(tc, "decide", side_effect=lambda d, a, q: "incorporate" if "incorporate" in a[1] else "skill"), \
             mock.patch.object(tc, "decide_json", side_effect=tc.TriageError("400")), \
             mock.patch.object(tc, "chat_json", return_value={"target": "invented", "change": "x", "confidence": "High"}):
            out = tc.triage_clip("Inbox/a.md", ctx())
        self.assertEqual(out["target"], "none")
        self.assertEqual(out["change"], "")

    def fallback_clip(self, c, chat_result):
        with mock.patch.object(tc, "run", return_value=CLIP), \
             mock.patch.object(tc, "summarize", return_value=("s", [])), \
             mock.patch.object(tc, "decide", side_effect=lambda d, a, q: "incorporate" if "incorporate" in a[1] else "skill"), \
             mock.patch.object(tc, "decide_json", side_effect=tc.TriageError("HTTP 400 xgrammar")) as dj, \
             mock.patch.object(tc, "chat_json", return_value=chat_result):
            return tc.triage_clip("Inbox/a.md", c), dj

    def test_invalid_target_becomes_none_low(self):
        out, _ = self.fallback_clip(ctx(), {"target": "invented", "change": "x", "confidence": "High"})
        self.assertEqual((out["target"], out["confidence"], out["change"]), ("none", "Low", ""))

    def test_schema_skipped_after_first_400(self):
        c = ctx()
        res = {"target": "gtd-coach", "change": "x", "confidence": "High"}
        _, dj = self.fallback_clip(c, res)
        self.assertEqual(dj.call_count, 1)
        self.assertFalse(c["schema_ok"])
        _, dj2 = self.fallback_clip(c, res)
        dj2.assert_not_called()

    def test_chat_json_body_is_deterministic(self):
        with mock.patch.object(tc, "api", return_value={"choices": [{"message": {"content": "{}"}}]}) as api:
            tc.chat_json("k", "m", "sys", "user")
        body = api.call_args[0][2]
        self.assertEqual((body["temperature"], body["top_p"]), (0, 1))


class MainTests(unittest.TestCase):
    def main(self, *argv, side_effect):
        buf = io.StringIO()
        with mock.patch.object(tc, "api_key", return_value="k"), \
             mock.patch.object(tc, "fast_model", return_value="m:fast"), \
             mock.patch.object(tc, "find_decide", return_value="/d"), \
             mock.patch.object(tc, "collect_candidates", return_value={}), \
             mock.patch.object(tc, "triage_clip", side_effect=side_effect), \
             contextlib.redirect_stdout(buf), contextlib.redirect_stderr(io.StringIO()):
            code = tc.main(list(argv))
        return code, buf.getvalue()

    def test_one_error_does_not_stop_batch(self):
        good = {"path": "b.md", "title": "B", "source": "", "summary": "s", "claims": [], "verdict": "remove",
                "target_type": "none", "target": "none", "change": "", "confidence": "Low"}
        code, out = self.main("a.md", "b.md", side_effect=[RuntimeError("boom"), good])
        data = json.loads(out)
        self.assertEqual(code, 0)
        self.assertEqual(len(data["proposals"]), 1)
        self.assertEqual(data["errors"], [{"path": "a.md", "error": "boom"}])

    def test_limit(self):
        with mock.patch.object(tc, "queue", return_value=["1.md", "2.md", "3.md"]):
            _, out = self.main("--limit", "2", side_effect=RuntimeError("x"))
        self.assertEqual(len(json.loads(out)["errors"]), 2)

    def test_md_rendering(self):
        result = {"proposals": [{"path": "p", "title": "T", "source": "http://s", "summary": "Sum.", "claims": ["c1"],
                                 "verdict": "incorporate", "target_type": "tool", "target": "Tool A",
                                 "change": "add x | y", "confidence": "High"}], "errors": []}
        md = tc.render_md(result)
        self.assertIn("| 1 | T | incorporate | tool: Tool A | add x \\| y | High |", md)
        self.assertIn("1. **T** (http://s)\n   Sum.\n   - c1", md)


if __name__ == "__main__":
    unittest.main()
