"""Tests for scripts/handoffs against a captured perspective fixture (no live ofo)."""

import json
import os
import stat
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "handoffs"
FIXTURE = ROOT / "tests" / "fixtures" / "handoffs" / "perspective.json"


ROLES = {"reviewTag": "My Approval ✅", "actionTag": "My Action 👤"}


def run(*args, ofo_body=None, path=None, roles=ROLES, tagged=None, due=None):
    """Run the helper with HANDOFFS_OFO pointing at a stub that prints the fixture."""
    with tempfile.TemporaryDirectory() as d:
        stub = Path(d, "ofo")
        body = ofo_body or f"#!/bin/sh\ncat '{FIXTURE}'\n"
        shebang, rest = body.split("\n", 1)
        answer = f"if [ \"$1\" = system-map ]; then echo '{json.dumps(roles, ensure_ascii=False)}'; exit 0; fi\n" if roles is not None else ""
        if tagged is not None:
            Path(d, "tagged.json").write_text(json.dumps({"groups": [{"tasks": tagged}]}))
            answer += f"if [ \"$1 $2\" = 'list tagged' ]; then cat '{d}/tagged.json'; exit 0; fi\n"
        if due is not None:
            Path(d, "due.json").write_text(json.dumps(due))
            answer += f"if [ \"$1 $2\" = 'projects review' ]; then cat '{d}/due.json'; exit 0; fi\n"
        stub.write_text(f"{shebang}\n{answer}{rest}")
        stub.chmod(stub.stat().st_mode | stat.S_IEXEC)
        env = {**os.environ, "HANDOFFS_OFO": str(stub)}
        if path is not None:
            env["PATH"] = path
        return subprocess.run(["/bin/bash", str(SCRIPT), *args], capture_output=True, text=True, env=env)


def show(items):
    """An ofo stub whose perspective holds these items."""
    return "#!/bin/sh\ncat <<'EOF'\n" + json.dumps({"truncated": False, "items": items}) + "\nEOF\n"


def due_project(i, days_ago, name=None, status="[object Project.Status: Active]"):
    when = datetime.now(timezone.utc) - timedelta(days=days_ago)
    return {"id": i, "name": name or f"Project {i}", "folder": "F", "status": status,
            "nextReviewDate": when.strftime("%Y-%m-%dT%H:%M:%S.000Z")}


class HandoffsTests(unittest.TestCase):
    def test_lists_handoffs_in_order_with_count(self):
        r = run()
        self.assertEqual(r.returncode, 0, r.stderr)
        out = json.loads(r.stdout)
        self.assertEqual(out["n"], 2)
        self.assertFalse(out["truncated"])
        self.assertEqual([h["id"] for h in out["handoffs"]], ["h1", "h2"])
        self.assertEqual([h["flagged"] for h in out["handoffs"]], [True, False])
        self.assertEqual(out["handoffs"][0]["project"], "Attache: Handoffs")

    def test_one_line_names_cut_to_60(self):
        r = run()
        self.assertEqual(len(r.stdout.strip().splitlines()), 1)
        self.assertLessEqual(len(json.loads(r.stdout)["handoffs"][0]["name"]), 60)
        self.assertLess(len(r.stdout), 800)

    def test_prefix_only_at_start(self):
        ids = [h["id"] for h in json.loads(run().stdout)["handoffs"]]
        self.assertNotIn("t4", ids)

    def test_truncated_is_passed_through(self):
        body = "#!/bin/sh\necho '{\"truncated\": true, \"items\": []}'\n"
        out = json.loads(run(ofo_body=body).stdout)
        self.assertTrue(out["truncated"])
        self.assertEqual(out["n"], 0)

    def test_next_returns_first_item_of_the_project(self):
        out = json.loads(run("next", "Repaint the porch").stdout)
        self.assertEqual(out["next"]["id"], "h2")
        out = json.loads(run("next", "Plan the spring garden").stdout)
        self.assertEqual(out["next"]["id"], "t1")

    def test_next_with_no_item_is_null(self):
        self.assertIsNone(json.loads(run("next", "No such project").stdout)["next"])

    def test_lists_the_users_review_items_with_their_count(self):
        review = json.loads(run().stdout)["review"]
        self.assertEqual(review["n"], 1)
        self.assertEqual(review["items"], [{"id": "t3", "name": "Approve the porch paint colour", "project": "Repaint the porch"}])

    def test_review_list_stops_at_ten_and_still_counts_all(self):
        items = [{"id": f"r{i}", "name": f"Review {i}", "project": "P", "flagged": False, "dueDate": None,
                  "tags": ["My Approval ✅"]} for i in range(12)]
        review = json.loads(run(ofo_body=show(items)).stdout)["review"]
        self.assertEqual(review["n"], 12)
        self.assertEqual([i["id"] for i in review["items"]], [f"r{i}" for i in range(10)])

    def test_a_renamed_tag_is_still_found_and_actions_are_counted(self):
        items = [{"id": i, "name": i, "project": "P", "flagged": False, "dueDate": None, "tags": [t]}
                 for i, t in (("a", "Yes please"), ("b", "Mine"), ("c", "Mine"), ("d", "Other"))]
        out = json.loads(run(ofo_body=show(items), roles={"reviewTag": "Yes please", "actionTag": "Mine"}).stdout)
        self.assertEqual(([i["id"] for i in out["review"]["items"]], out["action"]["n"]), (["a"], 2))
        out = json.loads(run(ofo_body=show(items), roles={"reviewTag": "Yes please"}).stdout)
        self.assertIsNone(out["action"]["n"])

    def test_apply_tasks_whose_approval_is_answered(self):
        items = [{"id": i, "name": n, "project": "P", "flagged": False, "dueDate": None, "tags": [], "taskStatus": s}
                 for i, n, s in (("a", "Apply: paint it", "Available"), ("b", "Apply: sell it", "Blocked"), ("c", "Paint", "Next"))]
        out = json.loads(run(ofo_body=show(items)).stdout)
        self.assertEqual(out["apply"], [{"id": "a", "name": "Apply: paint it", "project": "P"}])

    def test_feedback_written_on_an_open_approval_is_quoted(self):
        def task(i, note):
            return {"id": i, "name": i, "project": "P", "note": note}
        out = json.loads(run(tagged=[
            task("empty", "Decision: x\n\nFeedback:\n\nOutcome: y"), task("none", "Outcome: y"), task("no note", None),
            task("text", "Decision: x\n\nFeedback: keep Quicksilver\nKeep: the clone too\n\nOutcome: y"),
            task("bold", "**Decision:** x\n\n**Feedback:**\nnot yet"),
        ]).stdout)["feedback"]
        self.assertEqual([(f["id"], f["text"]) for f in out], [("text", "keep Quicksilver\nKeep: the clone too"), ("bold", "not yet")])

    def test_no_review_role_is_an_error_not_an_empty_list(self):
        for roles in ({}, {"reviewTag": None}):
            r = run(roles=roles)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("reviewTag", r.stderr)

    def test_next_without_a_project_takes_the_first_flagged_project_in_the_users_order(self):
        for flagged in ('{"projects": [{"name": "Repaint the porch"}, {"name": "Elsewhere"}]}', '[{"name": "Repaint the porch"}]'):
            body = f"#!/bin/sh\nif [ \"$1\" = projects ]; then echo '{flagged}'; else cat '{FIXTURE}'; fi\n"
            out = json.loads(run("next", ofo_body=body).stdout)
            self.assertEqual((out["project"], out["next"]["id"]), ("Repaint the porch", "h2"))

    def test_next_without_a_project_and_none_flagged_is_null(self):
        body = f"#!/bin/sh\nif [ \"$1\" = projects ]; then echo '{{\"projects\": []}}'; else cat '{FIXTURE}'; fi\n"
        out = json.loads(run("next", ofo_body=body).stdout)
        self.assertEqual((out["project"], out["next"]), (None, None))

    def test_next_reports_flagged_and_overdue_items_and_skips_the_project_row(self):
        def item(i, name, flagged=False, due=None):
            return {"id": i, "name": name, "project": "P", "flagged": flagged, "dueDate": due, "tags": []}
        out = json.loads(run("next", "P", ofo_body=show([
            item("p", "P"), item("a", "First"), item("b", "Flagged one", flagged=True),
            item("c", "Late one", due="2020-01-01T00:00:00.000Z"), item("d", "Later", due="2999-01-01T00:00:00.000Z"),
        ])).stdout)
        self.assertEqual(out["next"]["id"], "a")
        self.assertEqual([i["id"] for i in out["flagged"]], ["b"])
        self.assertEqual([i["id"] for i in out["overdue"]], ["c"])

    def test_projects_that_newly_came_due_are_named_and_the_older_backlog_only_counted(self):
        rows = [due_project("old1", 40), due_project("new1", 2, "Repaint the porch"), due_project("old2", 9), due_project("new2", 0.5)]
        out = json.loads(run(due={"success": True, "projects": rows}).stdout)["reviewDue"]
        self.assertEqual(out["n"], 4)
        self.assertEqual(out["older"], 2)
        self.assertEqual([p["id"] for p in out["newly"]], ["new2", "new1"])
        self.assertEqual(out["newly"][1], {"id": "new1", "name": "Repaint the porch", "days": 2})

    def test_newly_due_stops_at_ten_and_still_counts_all(self):
        rows = [due_project(f"p{i}", 1) for i in range(12)]
        out = json.loads(run(due={"success": True, "projects": rows}).stdout)["reviewDue"]
        self.assertEqual((out["n"], len(out["newly"]), out["older"]), (12, 10, 0))

    def test_nothing_due_is_zero_and_an_unreadable_answer_is_null(self):
        self.assertEqual(json.loads(run(due={"success": True, "projects": []}).stdout)["reviewDue"], {"n": 0, "newly": [], "older": 0})
        self.assertIsNone(json.loads(run().stdout)["reviewDue"])  # the stub answers the perspective, not projects
        self.assertIsNone(json.loads(run(due={"success": False, "error": "x"}).stdout)["reviewDue"])

    def test_missing_jq_stops_without_fallback(self):
        r = run(path="/nonexistent")
        self.assertEqual(r.returncode, 3)
        self.assertIn("jq", r.stderr)
        self.assertEqual(r.stdout, "")

    def test_ofo_failure_is_reported(self):
        r = run(ofo_body="#!/bin/sh\nexit 7\n")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("ofo perspective show failed", r.stderr)

    def test_bad_json_is_reported(self):
        r = run(ofo_body="#!/bin/sh\necho oops\n")
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(r.stdout, "")


if __name__ == "__main__":
    unittest.main()
