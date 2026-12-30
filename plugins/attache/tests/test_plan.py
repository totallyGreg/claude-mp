"""Tests for scripts/plan: one test per rule in docs/reference/planning.md (stdlib unittest; runs under pytest)."""

import contextlib
import datetime as dt
import importlib.machinery
import importlib.util
import io
import json
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"


def load_script(name):
    loader = importlib.machinery.SourceFileLoader(name, str(SCRIPTS / name))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, loader))
    loader.exec_module(module)
    return module


plan = load_script("plan")
TODAY = dt.date(2026, 12, 20)
DONE = "## Done when\n- [ ] it works\n"


def ref(n, project="group/app"):
    return f"gitlab:{project}#{n}"


def item(n, project="group/app", **kw):
    base = {"tracker": "gitlab", "ref": ref(n, project), "id": str(n), "title": f"Item {n}", "state": "open",
            "url": f"https://x/{project}/-/issues/{n}", "assignees": ["alice"], "labels": [], "updated": "",
            "container": f"gitlab:{project}", "body": DONE, "milestone": "M1", "due": "2026-12-30",
            "workItemDue": "2026-12-30", "pinned": True, "openBlockers": []}
    base.update(kw)
    return base


def rules(items, **kw):  # kw: status_prefix, area_prefix, person_check, manual_phrase
    return [(f["rule"], f["ref"]) for f in plan.lint(items, TODAY, **kw)]


class DateRules(unittest.TestCase):
    def test_clean_item(self):
        self.assertEqual(rules([item(1)]), [])

    def test_no_due_date(self):
        self.assertEqual(rules([item(1, due=None, workItemDue=None)]), [("no-due-date", ref(1))])

    def test_overdue(self):
        self.assertEqual(rules([item(1, due="2026-12-19", workItemDue="2026-12-19")]), [("overdue", ref(1))])

    def test_due_today_is_not_overdue(self):
        self.assertEqual(rules([item(1, due="2026-12-20", workItemDue="2026-12-20")]), [])

    def test_date_not_pinned(self):
        self.assertEqual(rules([item(1, pinned=False)]), [("date-not-pinned", ref(1))])

    def test_undated_unpinned_is_only_no_due_date(self):
        self.assertEqual(rules([item(1, due=None, workItemDue=None, pinned=False)]), [("no-due-date", ref(1))])

    def test_date_mismatch(self):
        self.assertEqual(rules([item(1, due="2026-12-30", workItemDue="2026-12-28")]), [("date-mismatch", ref(1))])

    def test_unpinned_and_mismatched_report_both(self):
        self.assertEqual(rules([item(1, due=None, workItemDue="2026-12-28", pinned=False)]),
                         [("no-due-date", ref(1)), ("date-not-pinned", ref(1)), ("date-mismatch", ref(1))])

    def test_due_before_blocker(self):
        blocker = item(2, due="2026-12-31", workItemDue="2026-12-31")
        blocked = item(1, openBlockers=[ref(2)])
        self.assertEqual(rules([blocked, blocker]), [("due-before-blocker", ref(1))])

    def test_due_after_blocker_is_fine(self):
        blocker = item(2, due="2026-12-25", workItemDue="2026-12-25")
        self.assertEqual(rules([item(1, openBlockers=[ref(2)]), blocker]), [])


class ContentRules(unittest.TestCase):
    def test_no_assignee(self):
        self.assertEqual(rules([item(1, assignees=[])]), [("no-assignee", ref(1))])

    def test_no_done_when_section(self):
        self.assertEqual(rules([item(1, body="just text")]), [("no-done-when", ref(1))])

    def test_done_when_without_boxes(self):
        self.assertEqual(rules([item(1, body="## Done when\nit works\n")]), [("no-done-when", ref(1))])

    def test_done_when_heading_level_and_case(self):
        self.assertEqual(rules([item(1, body="### done WHEN\n* [x] yes\n")]), [])

    def test_closed_issues_are_not_linted(self):
        self.assertEqual(rules([item(1, state="closed", assignees=[], body="")]), [])


class MissingKeysAreSkipped(unittest.TestCase):
    def test_github_style_item_gets_no_date_or_blocker_findings(self):
        bare = {k: v for k, v in item(1).items() if k not in ("due", "workItemDue", "pinned", "openBlockers")}
        self.assertEqual(rules([bare]), [])

    def test_plain_list_item_without_body_is_not_flagged_for_done_when(self):
        bare = {k: v for k, v in item(1).items() if k not in ("body", "milestone")}
        self.assertNotIn("no-done-when", [r for r, _ in rules([bare])])


class LabelRules(unittest.TestCase):
    def test_off_without_prefixes(self):
        self.assertEqual(rules([item(1, labels=[])]), [])

    def test_no_status_label(self):
        self.assertEqual(rules([item(1)], status_prefix="status::"), [("no-status-label", ref(1))])

    def test_no_area_label(self):
        self.assertEqual(rules([item(1)], area_prefix="area::"), [("no-area-label", ref(1))])

    def test_many_area_labels(self):
        got = rules([item(1, labels=["area::a", "area::b"])], area_prefix="area::")
        self.assertEqual(got, [("many-area-labels", ref(1))])

    def test_blocked_not_labelled(self):
        got = rules([item(1, labels=["status::ready"], openBlockers=[ref(2)]), item(2, labels=["status::doing"])],
                    status_prefix="status::")
        self.assertEqual(got, [("blocked-not-labelled", ref(1))])

    def test_blocked_label_without_blocker(self):
        got = rules([item(1, labels=["status::blocked"])], status_prefix="status::")
        self.assertEqual(got, [("blocked-without-blocker", ref(1))])

    def test_blocked_and_labelled_is_fine(self):
        got = rules([item(1, labels=["status::blocked"], openBlockers=[ref(2)]), item(2, labels=["status::doing"])],
                    status_prefix="status::")
        self.assertEqual(got, [])


class ProseDependency(unittest.TestCase):
    def body(self, line):
        return f"## Done when\n- [ ] {line}\n"

    def test_citation_without_link(self):
        got = rules([item(1, body=self.body("needs #2 first")), item(2)])
        self.assertEqual(got, [("prose-dependency", ref(1))])

    def test_citation_with_link_is_fine(self):
        got = rules([item(1, body=self.body("needs #2 first"), openBlockers=[ref(2)]), item(2)])
        self.assertEqual(got, [])

    def test_cross_project_citation(self):
        got = rules([item(1, body=self.body("needs other#5")), item(5, project="group/other")])
        self.assertEqual(got, [("prose-dependency", ref(1))])
        got = rules([item(1, body=self.body("needs group/other#5")), item(5, project="group/other")])
        self.assertEqual(got, [("prose-dependency", ref(1))])

    def test_ticked_line_is_not_a_dependency(self):
        got = rules([item(1, body="## Done when\n- [x] needs #2\n- [ ] other\n"), item(2)])
        self.assertEqual(got, [])

    def test_closed_or_absent_cited_issue_is_ignored(self):
        self.assertEqual(rules([item(1, body=self.body("needs #2")), item(2, state="closed")]), [])
        self.assertEqual(rules([item(1, body=self.body("needs #99"))]), [])

    def test_self_citation_is_ignored(self):
        self.assertEqual(rules([item(1, body=self.body("see #1"))]), [])

    def test_downstream_mention_is_not_a_dependency(self):
        got = rules([item(1, body=self.body("unblocks #2")), item(2, openBlockers=[ref(1)])])
        self.assertEqual(got, [])

    def test_person_check_line_is_exempt(self):
        got = rules([item(1, body=self.body("Person check: the trainer looks (automation #2)")), item(2)],
                    person_check="^person check")
        self.assertEqual(got, [])

    def test_person_check_exemption_is_off_without_config(self):
        got = rules([item(1, body=self.body("Person check: the trainer looks (automation #2)")), item(2)])
        self.assertEqual(got, [("prose-dependency", ref(1))])

    def test_citation_in_the_automation_issues_person_check_is_exempt(self):
        owner = item(2, body=self.body("Person check: trainer ok (automated by #1)"))
        got = rules([item(1, body=self.body("needs #2")), owner], person_check="^person check")
        self.assertEqual(got, [])

    def test_wrapped_line_counts(self):
        got = rules([item(1, body="## Done when\n- [ ] first part\n  needs #2 here\n"), item(2)])
        self.assertEqual(got, [("prose-dependency", ref(1))])


class PersonCheckRules(unittest.TestCase):
    def body(self, line):
        return f"## Done when\n- [ ] {line}\n"

    def test_off_by_default(self):
        self.assertEqual(rules([item(1, body=self.body("Person check: looks fine"))]), [])

    def test_unautomated_person_check(self):
        got = rules([item(1, body=self.body("Person check: looks fine"))], person_check="^person check")
        self.assertEqual(got, [("unautomated-person-check", ref(1))])

    def test_names_an_issue(self):
        got = rules([item(1, body=self.body("Person check: looks fine (see #7)"))], person_check="^person check")
        self.assertEqual(got, [])

    def test_manual_phrase_excuses_it(self):
        text = self.body("Person check: looks fine; no tool can prove it")
        self.assertEqual(rules([item(1, body=text)], person_check="^person check", manual_phrase="No tool can prove it"), [])
        self.assertEqual(rules([item(1, body=text)], person_check="^person check"), [("unautomated-person-check", ref(1))])

    def test_ticked_person_check_is_ignored(self):
        text = "## Done when\n- [x] Person check: looks fine\n- [ ] other\n"
        self.assertEqual(rules([item(1, body=text)], person_check="^person check"), [])


class Next(unittest.TestCase):
    def run_next(self, items, **kw):
        return plan.next_up(items, TODAY, **kw)

    def refs(self, out, group):
        return [r["ref"] for r in out["groups"][group]]

    def test_ready_sorted_by_due_undated_last(self):
        items = [item(1, due=None), item(2, due="2026-12-28"), item(3, due="2026-12-24")]
        out = self.run_next(items)
        self.assertEqual(self.refs(out, "ready"), [ref(3), ref(2), ref(1)])
        self.assertEqual(out["next"]["ref"], ref(3))

    def test_blocked_group(self):
        out = self.run_next([item(1, openBlockers=[ref(2)]), item(2)])
        self.assertEqual((self.refs(out, "blocked"), self.refs(out, "ready")), ([ref(1)], [ref(2)]))
        self.assertEqual(out["next"]["ref"], ref(2))

    def test_doing_group_needs_the_status_prefix(self):
        items = [item(1, labels=["status::doing"]), item(2, labels=["status::review"]), item(3)]
        out = self.run_next(items, status_prefix="status::")
        self.assertEqual((self.refs(out, "doing"), self.refs(out, "ready")), ([ref(1), ref(2)], [ref(3)]))
        self.assertEqual(self.refs(self.run_next(items), "doing"), [])

    def test_critical_path_first_then_due(self):
        items = [item(1, due="2026-12-21"), item(2, due="2026-12-25", labels=["critical-path"])]
        out = self.run_next(items, critical_label="critical-path")
        self.assertEqual(out["next"]["ref"], ref(2))
        self.assertEqual(self.run_next(items)["next"]["ref"], ref(1))

    def test_next_skips_doing_and_blocked(self):
        items = [item(1, labels=["status::doing", "critical-path"]), item(2, openBlockers=[ref(1)]), item(3)]
        out = self.run_next(items, status_prefix="status::", critical_label="critical-path")
        self.assertEqual(out["next"]["ref"], ref(3))

    def test_nothing_ready(self):
        self.assertIsNone(self.run_next([])["next"])

    def test_closed_items_are_left_out(self):
        out = self.run_next([item(1, state="closed")])
        self.assertEqual(out["groups"], {"doing": [], "ready": [], "blocked": []})

    def test_row_fields(self):
        out = self.run_next([item(1, due="2026-12-19", body="## Done when\n- [x] a\n- [ ] b\n")])
        self.assertEqual(out["next"], {"ref": ref(1), "title": "Item 1", "due": "2026-12-19", "overdue": True,
                                       "assignees": ["alice"], "doneWhen": {"ticked": 1, "total": 2},
                                       "openBlockers": []})


def call(*argv):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = plan.main(list(argv))
    return code, json.loads(buf.getvalue())


class Cli(unittest.TestCase):
    def test_lint_output(self):
        with mock.patch.object(plan, "load", return_value=[item(1, assignees=[])]) as load:
            code, out = call("lint", "gitlab:group/app", "--milestone", "M1", "--today", "2026-12-20")
        load.assert_called_once_with(["gitlab:group/app"], "M1")
        self.assertEqual((code, out["success"], out["clean"]), (0, True, False))
        self.assertEqual(out["findings"], [{"rule": "no-assignee", "ref": ref(1), "message": "no assignee"}])

    def test_clean_lint(self):
        with mock.patch.object(plan, "load", return_value=[item(1)]):
            code, out = call("lint", "gitlab:group/app", "--today", "2026-12-20")
        self.assertEqual((out["clean"], out["findings"]), (True, []))

    def test_next_output(self):
        with mock.patch.object(plan, "load", return_value=[item(1)]):
            code, out = call("next", "gitlab:group/app", "--today", "2026-12-20")
        self.assertEqual(out["next"]["ref"], ref(1))

    def config(self, text):
        import tempfile
        f = tempfile.NamedTemporaryFile("w", suffix=".toml", delete=False)
        f.write(text)
        f.close()
        self.addCleanup(Path(f.name).unlink)
        return f.name

    CONFIG = """
containers = ["gitlab:group/app", "gitlab:group/other"]
milestone = "Milestone One"
[labels]
status_prefix = "status::"
area_prefix = "area::"
critical = "critical-path"
[person_check]
pattern = "^person check"
manual_phrase = "no tool can prove it"
"""

    def test_config_supplies_containers_milestone_and_patterns(self):
        cfg = self.config(self.CONFIG)
        with mock.patch.object(plan, "load", return_value=[item(1)]) as load:
            code, out = call("lint", "--config", cfg, "--today", "2026-12-20")
        load.assert_called_once_with(["gitlab:group/app", "gitlab:group/other"], "Milestone One")
        self.assertEqual({f["rule"] for f in out["findings"]}, {"no-status-label", "no-area-label"})

    def test_flags_override_the_config(self):
        cfg = self.config(self.CONFIG)
        with mock.patch.object(plan, "load", return_value=[item(1)]) as load:
            code, out = call("lint", "gitlab:group/x", "--config", cfg, "--milestone", "Two", "--status-prefix", "st::",
                             "--area-prefix", "a::", "--today", "2026-12-20")
        load.assert_called_once_with(["gitlab:group/x"], "Two")
        self.assertEqual({f["message"] for f in out["findings"]}, {"no st:: label", "no a:: label"})

    def test_config_critical_label_and_person_pattern_reach_the_rules(self):
        cfg = self.config(self.CONFIG)
        items = [item(1, due="2026-12-21"), item(2, due="2026-12-25", labels=["critical-path"])]
        with mock.patch.object(plan, "load", return_value=items):
            code, out = call("next", "--config", cfg, "--today", "2026-12-20")
        self.assertEqual(out["next"]["ref"], ref(2))
        with mock.patch.object(plan, "load", return_value=[item(1, body="## Done when\n- [ ] Person check: ok")]):
            code, out = call("lint", "--config", cfg, "--today", "2026-12-20")
        self.assertIn("unautomated-person-check", {f["rule"] for f in out["findings"]})

    def test_no_config_means_no_project_patterns(self):
        with mock.patch.object(plan, "load", return_value=[item(1, body="## Done when\n- [ ] Person check: ok")]):
            code, out = call("lint", "gitlab:group/app", "--today", "2026-12-20")
        self.assertEqual(out["findings"], [])

    def test_no_container_is_an_error(self):
        code, out = call("lint")
        self.assertEqual(code, 1)
        self.assertIn("name a container", out["error"])

    def test_bad_config_is_an_error(self):
        code, out = call("lint", "gitlab:g/a", "--config", "/nonexistent.toml")
        self.assertEqual(code, 1)
        self.assertIn("cannot read config", out["error"])
        code, out = call("lint", "gitlab:g/a", "--config", self.config("not = [toml"))
        self.assertIn("cannot read config", out["error"])

    def test_load_error_is_reported(self):
        with mock.patch.object(plan, "load", side_effect=plan.PlanError("glab not found")):
            code, out = call("next", "gitlab:group/app")
        self.assertEqual((code, out), (1, {"success": False, "error": "glab not found"}))

    def test_load_calls_trk_and_keeps_open_items(self):
        listing = {"success": True, "items": [item(1), item(2, state="closed")]}
        done = mock.Mock(stdout=json.dumps(listing), stderr="", returncode=0)
        with mock.patch.object(plan.subprocess, "run", return_value=done) as run:
            got = plan.load(["gitlab:group/app"], "M1")
        cmd = run.call_args[0][0]
        self.assertEqual(cmd[2:], ["list", "gitlab:group/app", "--full", "--limit", "500", "--milestone", "M1"])
        self.assertEqual([i["ref"] for i in got], [ref(1)])

    def test_several_containers_are_merged(self):
        def run(cmd, **kw):
            n = 1 if "gitlab:g/a" in cmd else 2
            return mock.Mock(stdout=json.dumps({"success": True, "items": [item(n)]}), stderr="")
        with mock.patch.object(plan.subprocess, "run", side_effect=run):
            got = plan.load(["gitlab:g/a", "gitlab:g/b"])
        self.assertEqual([i["id"] for i in got], ["1", "2"])

    def test_trk_error_is_passed_on(self):
        done = mock.Mock(stdout=json.dumps({"success": False, "error": "gitlab project not found: x"}), stderr="")
        with mock.patch.object(plan.subprocess, "run", return_value=done):
            with self.assertRaises(plan.PlanError) as ctx:
                plan.load(["gitlab:x"])
        self.assertEqual(str(ctx.exception), "gitlab project not found: x")


class PlainBullets(unittest.TestCase):
    """An issue's Done when is plain bullets; the older checkbox form still reads."""

    def test_bullets_satisfy_done_when(self):
        self.assertEqual(rules([item(1, body="## Done when\n- it works\n- it is fast\n")]), [])

    def test_nested_and_wrapped_lines_belong_to_their_bullet(self):
        got = plan.done_when_items("- first\n  wrapped\n  - detail\n- second\n")
        self.assertEqual(got, [(False, "first wrapped detail"), (False, "second")])

    def test_a_list_with_boxes_reads_only_the_boxes(self):
        self.assertEqual(plan.done_when_items("- note\n- [x] a\n- [ ] b\n"), [(True, "a"), (False, "b")])

    def test_dependency_and_person_check_rules_read_bullets(self):
        self.assertEqual(rules([item(1, body="## Done when\n- needs #2\n"), item(2)]), [("prose-dependency", ref(1))])
        self.assertEqual(rules([item(1, body="## Done when\n- Person check: ok\n")], person_check="^person check"),
                         [("unautomated-person-check", ref(1))])


def pull(body, *closes, **kw):
    return {"ref": "github:o/r#9", "body": body, "closes": list(closes), "draft": False, **kw}


def issue(n, *points):
    return {"ref": f"github:o/r#{n}", "body": "## Done when\n" + "".join(f"- {p}\n" for p in points)}


class MergeCheck(unittest.TestCase):
    def rules(self, pr):
        return [(f["rule"], f["ref"]) for f in plan.check_merge(pr)]

    def test_clean(self):
        pr = pull("- [x] It `works`: 12 tests pass\n- [x] it is\n  fast (3 ms)\nCloses #1", issue(1, "it works", "It is fast."))
        self.assertEqual(self.rules(pr), [])

    def test_unticked_box(self):
        pr = pull("- [ ] it works", issue(1, "it works"))
        self.assertEqual(self.rules(pr), [("merge-unticked", "github:o/r#9")])

    def test_point_left_out(self):
        got = plan.check_merge(pull("- [x] it works: yes", issue(1, "it works", "it is fast")))
        self.assertEqual([(f["rule"], f["ref"]) for f in got], [("merge-missing-point", "github:o/r#1")])
        self.assertIn("it is fast", got[0]["message"])

    def test_a_point_only_in_prose_is_missing(self):
        self.assertEqual(self.rules(pull("it works", issue(1, "it works"))), [("merge-missing-point", "github:o/r#1")])

    def test_closes_nothing(self):
        self.assertEqual(self.rules(pull("Refs #1")), [("merge-closes-nothing", "github:o/r#9")])

    def test_issue_without_done_when(self):
        self.assertEqual(self.rules(pull("- [x] a", {"ref": "github:o/r#1", "body": "text"})),
                         [("no-done-when", "github:o/r#1")])

    def test_every_closed_issue_is_checked(self):
        pr = pull("- [x] a", issue(1, "a"), issue(2, "b"))
        self.assertEqual(self.rules(pr), [("merge-missing-point", "github:o/r#2")])

    def test_cli_exit_code_says_whether_it_is_clean(self):
        for body, want in (("- [x] a", (0, True)), ("- [ ] a", (1, False))):
            done = mock.Mock(stdout=json.dumps({"success": True, "item": pull(body, issue(1, "a"))}), stderr="")
            with mock.patch.object(plan.subprocess, "run", return_value=done) as run:
                code, out = call("merge", "github:o/r#9")
            self.assertEqual(run.call_args[0][0][2:], ["change", "github:o/r#9"])
            self.assertEqual((code, out["clean"]), want)
            self.assertTrue(out["success"])


class ThroughTheRealAdapter(unittest.TestCase):
    """trk (GitLab adapter on the recorded fixtures) feeds plan: the seam holds."""

    def test_fixture_issues_lint_and_order(self):
        import test_trk
        fake = test_trk.FakeGlab()

        def run_trk(cmd, **kw):
            with mock.patch.dict("os.environ", test_trk.HOST_ENV), mock.patch.object(test_trk.trk, "run", side_effect=fake):
                code, out = test_trk.call(*cmd[2:])
            return mock.Mock(stdout=json.dumps(out), stderr="", returncode=code)

        with mock.patch.object(plan.subprocess, "run", side_effect=run_trk):
            items = plan.load(["gitlab:group/sub/app"])
        found = {(f["rule"], f["ref"]) for f in plan.lint(items, TODAY, status_prefix="status::")}
        # item 1 is dated 2026-12-16 (overdue by TODAY); item 2 is undated, unassigned, has no Done when, and
        # is labelled status::blocked with open blockers, so it draws no label finding
        app = "gitlab:group/sub/app"
        self.assertEqual(found, {("overdue", f"{app}#1"), ("no-due-date", f"{app}#2"),
                                 ("no-assignee", f"{app}#2"), ("no-done-when", f"{app}#2")})
        out = plan.next_up(items, TODAY, status_prefix="status::")
        self.assertEqual([r["ref"] for r in out["groups"]["blocked"]], ["gitlab:group/sub/app#2"])
        self.assertEqual(out["next"]["ref"], "gitlab:group/sub/app#1")


if __name__ == "__main__":
    unittest.main()
