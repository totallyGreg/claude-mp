"""Tests for scripts/trk (stdlib unittest; also runs under pytest)."""

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
import re
import unittest
from pathlib import Path
from unittest import mock

TRK_PATH = Path(__file__).resolve().parent.parent / "scripts" / "trk"
loader = importlib.machinery.SourceFileLoader("trk", str(TRK_PATH))
spec = importlib.util.spec_from_loader("trk", loader)
trk = importlib.util.module_from_spec(spec)
loader.exec_module(trk)

RAW = {
    "number": 113, "title": "Add tracker adapter", "state": "OPEN",
    "url": "https://github.com/o/r/issues/113",
    "assignees": [{"login": "me"}], "labels": [{"name": "bug"}],
    "updatedAt": "2026-12-01T00:00:00Z",
}


def call(*argv):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = trk.main(list(argv))
    return code, json.loads(buf.getvalue())


class RefParsing(unittest.TestCase):
    def test_container(self):
        self.assertEqual(trk.parse_ref("github:o/r"), ("github", "o/r", None))

    def test_item(self):
        self.assertEqual(trk.parse_ref("github:o/r#12"), ("github", "o/r", 12))

    def test_issue_url(self):
        self.assertEqual(trk.parse_ref("https://github.com/o/r/issues/7"), ("github", "o/r", 7))

    def test_pr_url(self):
        self.assertEqual(trk.parse_ref("https://github.com/o/r/pull/8"), ("github", "o/r", 8))

    def test_bad(self):
        with self.assertRaises(trk.TrkError):
            trk.parse_ref("nonsense")


def fake_git(remote, override=None):
    """Stand-in for run(): answers `git remote get-url origin` and `git config --get attache.tracker`."""
    def fake(cmd):
        if "get-url" in cmd:
            return remote + "\n"
        if "attache.tracker" in cmd:
            if override is None:
                raise trk.TrkError("git failed")
            return override + "\n"
        raise AssertionError(f"unexpected command {cmd}")
    return fake


class Detection(unittest.TestCase):
    def detect(self, remote, override=None):
        with mock.patch.object(trk, "run", side_effect=fake_git(remote, override)):
            return trk.detect()

    def test_remote_forms(self):
        for url, host, path in (
            ("https://github.com/o/r.git", "github.com", "o/r"),
            ("git@github.com:o/r.git", "github.com", "o/r"),
            ("ssh://git@gitlab.example.com:2222/group/sub/app.git", "gitlab.example.com", "group/sub/app"),
            ("https://gitlab.com/g/sub/p", "gitlab.com", "g/sub/p"),
        ):
            self.assertEqual(trk.parse_remote(url), (host, path))

    def test_github_host(self):
        self.assertEqual(self.detect("git@github.com:o/r.git"),
                         {"tracker": "github", "container": "github:o/r", "host": "github.com", "source": "remote"})

    def test_gitlab_hosts(self):
        for url in ("https://gitlab.example.com/group/sub/app.git", "git@gitlab.com:g/p.git", "https://git.example.org/a/b"):
            self.assertEqual(self.detect(url)["tracker"], "gitlab")

    def test_override_wins(self):
        out = self.detect("https://github.corp.example/o/r.git", "github")
        self.assertEqual((out["tracker"], out["container"], out["source"]), ("github", "github:o/r", "override"))

    def test_bad_override(self):
        with self.assertRaises(trk.TrkError):
            self.detect("git@github.com:o/r.git", "bitbucket")

    def test_bad_remote(self):
        with self.assertRaises(trk.TrkError):
            trk.parse_remote("not a remote")

    def test_detect_verb(self):
        with mock.patch.object(trk, "run", side_effect=fake_git("git@gitlab.example.com:a/b.git")):
            code, out = call("detect")
        self.assertEqual((code, out["tracker"], out["container"]), (0, "gitlab", "gitlab:a/b"))

    def test_unprefixed_ref_takes_remote_tracker(self):
        with mock.patch.object(trk, "run", side_effect=fake_git("git@gitlab.example.com:a/b.git")):
            self.assertEqual(trk.parse_ref("x/y#4"), ("gitlab", "x/y", 4))
            self.assertEqual(trk.parse_ref("#9"), ("gitlab", "a/b", 9))
        with mock.patch.object(trk, "run", side_effect=fake_git("git@github.com:o/r.git")):
            self.assertEqual(trk.parse_ref("x/y"), ("github", "x/y", None))

    def test_unprefixed_ref_in_gitlab_repo_reaches_adapter(self):
        git = fake_git("git@gitlab.example.com:a/b.git")

        def fake(cmd):
            if cmd[0] == "glab":
                raise trk.TrkError("glab reached")
            return git(cmd)
        with mock.patch.object(trk, "run", side_effect=fake):
            code, out = call("status", "#3")
        self.assertEqual((code, out["error"]), (1, "glab reached"))


class Normalize(unittest.TestCase):
    def test_open(self):
        item = trk.GitHub.normalize(RAW, "o/r")
        self.assertEqual(item, {
            "tracker": "github", "ref": "github:o/r#113", "id": "113",
            "title": "Add tracker adapter", "state": "open",
            "url": "https://github.com/o/r/issues/113", "assignees": ["me"],
            "labels": ["bug"], "updated": "2026-12-01T00:00:00Z", "container": "github:o/r",
        })

    def test_merged_is_closed(self):
        self.assertEqual(trk.GitHub.normalize({**RAW, "state": "MERGED"}, "o/r")["state"], "closed")

    def test_list_uses_gh(self):
        with mock.patch.object(trk, "run", return_value=json.dumps([RAW])) as r:
            code, out = call("list", "github:o/r", "--mine", "--label", "bug", "--limit", "3")
        self.assertEqual(code, 0)
        self.assertEqual(out["items"][0]["id"], "113")
        cmd = r.call_args[0][0]
        self.assertEqual(cmd[:3], ["gh", "issue", "list"])
        self.assertIn("@me", cmd)

    def test_status_pr_fallback(self):
        def fake(cmd):
            if cmd[1] == "issue":
                raise trk.TrkError("not an issue")
            return json.dumps(RAW)
        with mock.patch.object(trk, "run", side_effect=fake):
            code, out = call("status", "github:o/r#113")
        self.assertEqual(out["item"]["type"], "pr")

    def test_link(self):
        with mock.patch.object(trk, "run", return_value=json.dumps(RAW)):
            code, out = call("link", "https://github.com/o/r/issues/113")
        self.assertEqual(out["item"]["markdown"], "[Add tracker adapter](https://github.com/o/r/issues/113)")
        self.assertTrue(out["item"]["noteLine"].startswith("Issue: ["))


class Changes(unittest.TestCase):
    def test_github_pr_with_the_issues_it_closes(self):
        def fake(cmd):
            if cmd[:3] == ["gh", "pr", "view"]:
                return json.dumps({**RAW, "number": 9, "body": "Closes #113", "isDraft": True,
                                   "closingIssuesReferences": [{"number": 113, "url": RAW["url"]}]})
            self.assertEqual(cmd[:6], ["gh", "issue", "view", "113", "-R", "o/r"])
            return json.dumps({**RAW, "body": "## Done when\n- a"})
        with mock.patch.object(trk, "run", side_effect=fake):
            code, out = call("change", "github:o/r#9")
        self.assertEqual(code, 0)
        got = out["item"]
        self.assertEqual((got["ref"], got["type"], got["body"], got["draft"]), ("github:o/r#9", "change", "Closes #113", True))
        self.assertEqual([(c["ref"], c["body"]) for c in got["closes"]], [("github:o/r#113", "## Done when\n- a")])

    def test_gitlab_merge_request(self):
        base = "https://gitlab.example.com/g/a/-/"
        def fake(cmd):
            self.assertIn("projects/g%2Fa/merge_requests/4", cmd[-1])
            if cmd[-1].endswith("/closes_issues"):
                return json.dumps([{"iid": 2, "title": "I", "state": "opened", "web_url": base + "issues/2", "description": None}])
            return json.dumps({"iid": 4, "title": "M", "state": "opened", "web_url": base + "merge_requests/4",
                               "description": "Closes #2", "draft": False})
        with mock.patch.dict(os.environ, {"GITLAB_HOST": "gitlab.example.com"}), mock.patch.object(trk, "run", side_effect=fake):
            code, out = call("change", "gitlab:g/a!4")
        self.assertEqual(code, 0)
        self.assertEqual((out["item"]["ref"], out["item"]["body"]), ("gitlab:g/a!4", "Closes #2"))
        self.assertEqual([(c["ref"], c["body"]) for c in out["item"]["closes"]], [("gitlab:g/a#2", "")])


class Steps(unittest.TestCase):
    """The four steps (vault note Work Items) for every store, from scripts/steps.json."""

    STEPS = ("define", "prove", "check", "close")

    def steps(self, ref, repo="git@github.com:o/r.git", check=None):
        def fake(cmd):
            if "attache.check" in cmd:
                if check is None:
                    raise trk.TrkError("unset")
                return check + "\n"
            return fake_git(repo)(cmd)
        with mock.patch.object(trk, "run", side_effect=fake):
            return call("steps", *([ref] if ref else []))

    def test_every_store_answers_every_step(self):
        self.assertEqual(set(trk.STEPS), set(trk.ADAPTERS) | {"omnifocus"})
        for store, steps in trk.STEPS.items():
            self.assertEqual(tuple(steps), self.STEPS, store)
            for name, step in steps.items():
                with self.subTest(store=store, step=name):
                    self.assertLessEqual(set(step), {"where", "read", "write", "asks", "note"})
                    self.assertTrue(step["where"])
                    self.assertIsInstance(step["asks"], bool)
                    if not (step["read"] or step["write"]):
                        self.assertTrue(step.get("note"), "a step with no command says what to do instead")

    def test_the_trk_and_plan_commands_it_names_exist(self):
        import shlex
        from test_plan import plan
        for ref in ("github:o/r#12", "gitlab:g/a#12"):
            for name, step in self.steps(ref)[1]["steps"].items():
                for cmd in filter(None, (step["read"], step["write"])):
                    tool, *args = shlex.split(cmd)
                    parser = {"trk": trk, "plan": plan}.get(tool)
                    if parser:
                        parser.build_parser().parse_args(args)

    def test_placeholders_are_filled(self):
        for ref, want in (("github:o/r#12", "trk complete github:o/r#12"), ("gitlab:g/a#12", "trk complete gitlab:g/a#12"),
                          ("omnifocus:///task/abc", "ofo complete abc"), ("omnifocus:abc", "ofo complete abc")):
            code, out = self.steps(ref)
            self.assertEqual(code, 0, out)
            self.assertIn(want, out["steps"]["close"]["write"])
            self.assertNotRegex(json.dumps(out["steps"]), r"\{\w+\}")

    def test_a_ref_that_is_not_safe_in_a_shell_command_is_refused(self):
        for ref in ("omnifocus:a;id", "github:o/$(id)#1", "gitlab:g/a'b#1"):
            self.assertEqual(self.steps(ref)[0], 1, ref)

    def test_no_ref_uses_the_repo_you_are_in(self):
        code, out = self.steps(None)
        self.assertEqual((out["store"], out["ref"]), ("github", "github:o/r"))

    def test_check_mode(self):
        self.assertEqual(self.steps("#12")[1]["checkMode"], "warn")
        self.assertEqual(self.steps("#12", check="block")[1]["checkMode"], "block")
        self.assertEqual(self.steps("github:other/repo#1", check="block")[1]["checkMode"], "warn")
        self.assertEqual(self.steps("omnifocus:abc", check="block")[1]["checkMode"], "warn")
        self.assertEqual(self.steps("#12", check="maybe")[0], 1)

    def test_asana_is_by_hand_not_an_error(self):
        code, out = self.steps("asana:123#4")
        self.assertEqual(code, 0)
        self.assertIn("by hand", out["steps"]["close"]["note"])

    def test_unknown_store(self):
        self.assertEqual(self.steps("jira:x#1")[0], 1)


class Stubs(unittest.TestCase):
    def test_stub_errors(self):
        code, out = call("list", "asana:x/y")
        self.assertEqual(code, 1)
        self.assertEqual(out, {"success": False, "error": "asana adapter not implemented yet"})

    def test_unknown_tracker(self):
        code, out = call("status", "jira:x#1")
        self.assertEqual(code, 1)
        self.assertFalse(out["success"])


class DryRun(unittest.TestCase):
    def test_capture(self):
        with mock.patch.object(trk, "run") as r:
            code, out = call("capture", "github:o/r", "--title", "T", "--body", "B", "--label", "a", "--label", "b", "--dry-run")
        r.assert_not_called()
        self.assertEqual(out["command"], ["gh", "issue", "create", "-R", "o/r", "--title", "T",
                                          "--body", "B", "--label", "a", "--label", "b"])
        self.assertTrue(out["dryRun"])

    def test_complete(self):
        with mock.patch.object(trk, "run") as r:
            code, out = call("complete", "github:o/r#5", "--comment", "done", "--reason", "not_planned", "--dry-run")
        r.assert_not_called()
        self.assertEqual(out["command"], ["gh", "issue", "close", "5", "-R", "o/r",
                                          "--reason", "not planned", "--comment", "done"])


FIXTURES = Path(__file__).resolve().parent / "fixtures" / "gitlab"
HOST_ENV = {"GITLAB_HOST": "https://gitlab.example.com"}


def fixture(name):
    return json.loads((FIXTURES / name).read_text())


class FakeGlab:
    """Stand-in for run(): answers `glab` calls from the recorded fixtures and keeps the commands it saw."""

    def __init__(self, pinned_due="2026-12-16", mutation=None, pinned_start=None):
        self.cmds, self.mutations = [], []
        self.workitems = fixture("workitem_dates.json")
        self.workitems["data"]["w9001"]["widgets"][1]["dueDate"] = pinned_due
        self.workitems["data"]["w9001"]["widgets"][1]["startDate"] = pinned_start
        self.mutation = mutation or {"data": {"workItemUpdate": {"errors": [], "workItem": {"id": "gid://gitlab/WorkItem/9001"}}}}

    def __call__(self, cmd):
        self.cmds.append(cmd)
        if cmd[0] != "glab":
            raise AssertionError(f"unexpected command {cmd}")
        if "graphql" in cmd:
            query = cmd[-1].removeprefix("query=")
            if query.startswith("mutation"):
                self.mutations.append(query)
                return json.dumps(self.mutation)
            if "workItem(id" in query:
                return json.dumps(self.workitems)
            page = fixture("graphql_issues_page.json")
            wanted = re.search(r'iids: \["(\d+)"\]', query)
            if wanted:
                nodes = page["data"]["project"]["issues"]["nodes"]
                page["data"]["project"]["issues"]["nodes"] = [n for n in nodes if n["iid"] == wanted.group(1)]
            return json.dumps(page)
        if cmd[-1] == "user":
            return json.dumps({"username": "alice"})
        if re.search(r"projects/.+/issues/\d+$", cmd[-1]):
            return json.dumps(fixture("rest_issue.json"))
        if cmd[:3] == ["glab", "issue", "create"]:
            return "Creating issue\nhttps://gitlab.example.com/group/sub/app/-/issues/2\n"
        return ""

    def workitem_queries(self):
        return [q for q in self.graphql_queries() if "workItem(id" in q]

    def graphql_queries(self):
        return [c[-1] for c in self.cmds if "graphql" in c]


def glab_call(fake, *argv):
    with mock.patch.dict(os.environ, HOST_ENV), mock.patch.object(trk, "run", side_effect=fake):
        return call(*argv)


class GitLabReads(unittest.TestCase):
    def test_list_normalizes(self):
        code, out = glab_call(FakeGlab(), "list", "gitlab:group/sub/app")
        self.assertEqual(code, 0)
        self.assertEqual(out["items"][0], {
            "tracker": "gitlab", "ref": "gitlab:group/sub/app#1", "id": "1", "title": "Item 1", "state": "open",
            "url": "https://gitlab.example.com/group/sub/app/-/issues/1", "assignees": ["alice"],
            "labels": ["area::web", "status::ready"], "updated": "2026-12-02T00:00:00Z",
            "container": "gitlab:group/sub/app"})

    def test_list_filters_go_into_the_query(self):
        fake = FakeGlab()
        glab_call(fake, "list", "gitlab:group/sub/app", "--state", "closed", "--mine", "--label", "a b",
                  "--milestone", 'M "1"', "--limit", "7")
        query = fake.graphql_queries()[-1]
        for part in ('fullPath: "group/sub/app"', "state: closed", 'assigneeUsernames: ["alice"]',
                     'labelName: ["a b"]', 'milestoneTitle: ["M \\"1\\""]', "first: 7"):
            self.assertIn(part, query)

    def test_state_all_sends_no_state(self):
        fake = FakeGlab()
        glab_call(fake, "list", "gitlab:group/sub/app", "--state", "all")
        self.assertNotIn("state:", fake.graphql_queries()[-1])

    def test_host_comes_from_gitlab_host(self):
        fake = FakeGlab()
        glab_call(fake, "list", "gitlab:group/sub/app")
        self.assertEqual(fake.cmds[0][:4], ["glab", "api", "--hostname", "gitlab.example.com"])

    def test_full_adds_planning_fields(self):
        code, out = glab_call(FakeGlab(), "list", "gitlab:group/sub/app", "--full")
        first, second = out["items"]
        self.assertEqual((first["due"], first["workItemDue"], first["pinned"], first["milestone"]),
                         ("2026-12-16", "2026-12-16", True, "M1"))
        self.assertIn("- [ ] one", first["body"])
        self.assertEqual(first["openBlockers"], [])
        self.assertEqual((second["due"], second["workItemDue"], second["pinned"]), (None, None, False))
        self.assertEqual(second["openBlockers"], ["gitlab:group/sub/app#1", "gitlab:group/sub/other#5"])

    def test_without_full_no_planning_fields(self):
        code, out = glab_call(FakeGlab(), "list", "gitlab:group/sub/app")
        self.assertNotIn("pinned", out["items"][0])
        self.assertNotIn("body", out["items"][0])

    def test_closed_blocker_is_not_a_blocker(self):
        page = fixture("graphql_issues_page.json")
        closed = {"iid": "9", "webUrl": "https://gitlab.example.com/group/sub/app/-/issues/9", "state": "closed"}
        page["data"]["project"]["issues"]["nodes"][1]["blockedByIssues"]["nodes"].append(closed)
        base = FakeGlab()

        def fake(cmd):
            return json.dumps(page) if "graphql" in cmd and "project(" in cmd[-1] else base(cmd)
        code, out = glab_call(fake, "list", "gitlab:group/sub/app", "--full")
        self.assertNotIn("gitlab:group/sub/app#9", out["items"][1]["openBlockers"])

    def test_status_and_link(self):
        code, out = glab_call(FakeGlab(), "link", "gitlab:group/sub/app#1")
        self.assertEqual(out["item"]["markdown"], "[Item 1](https://gitlab.example.com/group/sub/app/-/issues/1)")
        self.assertTrue(out["item"]["noteLine"].startswith("Issue: ["))

    def test_status_missing(self):
        code, out = glab_call(FakeGlab(), "status", "gitlab:group/sub/app#99")
        self.assertEqual((code, out["error"]), (1, "gitlab issue not found: group/sub/app#99"))

    def test_graphql_error_is_reported(self):
        def fake(cmd):
            return json.dumps({"errors": [{"message": "boom"}]})
        code, out = glab_call(fake, "list", "gitlab:group/sub/app")
        self.assertEqual((code, out["error"]), (1, "gitlab graphql: boom"))

    def test_unknown_project(self):
        def fake(cmd):
            return json.dumps({"data": {"project": None}})
        code, out = glab_call(fake, "list", "gitlab:nope/x")
        self.assertEqual(out["error"], "gitlab project not found: nope/x")


class GitLabWrites(unittest.TestCase):
    def test_capture_dry_run(self):
        fake = FakeGlab()
        code, out = glab_call(fake, "capture", "gitlab:group/sub/app", "--title", "T", "--body", "B",
                              "--label", "a", "--label", "b", "--dry-run")
        self.assertEqual(out["command"], ["glab", "issue", "create", "-R", "https://gitlab.example.com/group/sub/app",
                                          "--title", "T", "--description", "B", "--yes", "--label", "a,b"])
        self.assertEqual(fake.cmds, [])

    def test_capture_reads_back_the_new_issue(self):
        fake = FakeGlab()
        code, out = glab_call(fake, "capture", "gitlab:group/sub/app", "--title", "T")
        self.assertEqual((code, out["item"]["id"]), (0, "2"))
        self.assertIn('iids: ["2"]', fake.graphql_queries()[0])

    def test_capture_without_url_fails(self):
        code, out = glab_call(lambda cmd: "nothing useful", "capture", "gitlab:group/sub/app", "--title", "T")
        self.assertEqual((code, out["error"]), (1, "glab issue create printed no issue URL"))

    def test_complete_dry_run_comment_then_close(self):
        fake = FakeGlab()
        code, out = glab_call(fake, "complete", "gitlab:group/sub/app#3", "--comment", "done", "--dry-run")
        self.assertEqual(out["command"], [
            ["glab", "issue", "note", "3", "-R", "https://gitlab.example.com/group/sub/app", "-m", "done"],
            ["glab", "issue", "close", "3", "-R", "https://gitlab.example.com/group/sub/app"]])
        self.assertEqual(fake.cmds, [])

    def test_complete_without_comment_is_one_command(self):
        code, out = glab_call(FakeGlab(), "complete", "gitlab:group/sub/app#3", "--dry-run")
        self.assertEqual(out["command"][:3], ["glab", "issue", "close"])

    def test_not_planned_is_said_in_the_comment(self):
        code, out = glab_call(FakeGlab(), "complete", "gitlab:group/sub/app#3", "--reason", "not_planned", "--dry-run")
        self.assertEqual(out["command"][0][-1], "Closed as not planned.")

    def test_complete_runs_note_close_then_reads_back(self):
        fake = FakeGlab()
        code, out = glab_call(fake, "complete", "gitlab:group/sub/app#1", "--comment", "x")
        self.assertEqual([c[2] for c in fake.cmds[:2]], ["note", "close"])
        self.assertEqual(out["item"]["id"], "1")


class GitLabDates(unittest.TestCase):
    def test_dry_run_shows_the_pinned_mutation_and_writes_nothing(self):
        fake = FakeGlab()
        code, out = glab_call(fake, "set-dates", "gitlab:group/sub/app#1", "--due", "2026-12-30", "--dry-run")
        self.assertEqual(code, 0)
        self.assertEqual(fake.mutations, [])
        self.assertEqual(out["command"][:6], ["glab", "api", "--hostname", "gitlab.example.com", "graphql", "-f"])
        self.assertEqual(out["command"][-1],
                         'query=mutation { workItemUpdate(input: { id: "gid://gitlab/WorkItem/9001", '
                         'startAndDueDateWidget: { isFixed: true, dueDate: "2026-12-30" } }) { errors workItem { id } } }')

    def test_start_date_too(self):
        code, out = glab_call(FakeGlab(), "set-dates", "gitlab:group/sub/app#1", "--start", "2026-12-01",
                              "--due", "2026-12-30", "--dry-run")
        self.assertIn('isFixed: true, dueDate: "2026-12-30", startDate: "2026-12-01"', out["command"][-1])

    def test_mutation_uses_only_fields_the_recorded_schema_has(self):
        schema = {f["name"] for f in fixture("schema_start_and_due_date_input.json")["data"]["__type"]["inputFields"]}
        code, out = glab_call(FakeGlab(), "set-dates", "gitlab:group/sub/app#1", "--start", "2026-12-01",
                              "--due", "2026-12-30", "--dry-run")
        used = set(re.findall(r"(\w+):", re.search(r"startAndDueDateWidget: \{(.*?)\}", out["command"][-1]).group(1)))
        self.assertEqual(used, {"isFixed", "dueDate", "startDate"})
        self.assertLessEqual(used, schema)

    def test_set_dates_writes_then_verifies(self):
        fake = FakeGlab()
        code, out = glab_call(fake, "set-dates", "gitlab:group/sub/app#1", "--due", "2026-12-16")
        self.assertEqual(code, 0)
        self.assertEqual(len(fake.mutations), 1)
        self.assertEqual((out["item"]["pinned"], out["item"]["due"], out["item"]["workItemDue"]), (True, "2026-12-16", "2026-12-16"))

    def test_start_date_is_read_back(self):
        fake = FakeGlab(pinned_start="2026-12-01")
        code, out = glab_call(fake, "set-dates", "gitlab:group/sub/app#1", "--start", "2026-12-01", "--due", "2026-12-16")
        self.assertEqual((code, out["item"]["workItemStart"]), (0, "2026-12-01"))
        self.assertIn("startDate", fake.workitem_queries()[-1])

    def test_a_start_date_that_did_not_stick_is_an_error(self):
        code, out = glab_call(FakeGlab(pinned_start="2026-11-15"), "set-dates", "gitlab:group/sub/app#1",
                              "--start", "2026-12-01", "--due", "2026-12-16")
        self.assertEqual(code, 1)
        self.assertIn("workItemStart is '2026-11-15', wanted '2026-12-01'", out["error"])

    def test_start_never_written_is_an_error(self):
        code, out = glab_call(FakeGlab(), "set-dates", "gitlab:group/sub/app#1", "--start", "2026-12-01")
        self.assertEqual(code, 1)
        self.assertIn("workItemStart is None", out["error"])

    def test_a_write_that_did_not_stick_is_an_error(self):
        code, out = glab_call(FakeGlab(), "set-dates", "gitlab:group/sub/app#1", "--due", "2026-12-30")
        self.assertEqual(code, 1)
        self.assertIn("did not stick", out["error"])
        self.assertIn("due is '2026-12-16', wanted '2026-12-30'", out["error"])

    def test_mutation_errors_are_reported(self):
        fake = FakeGlab(mutation={"data": {"workItemUpdate": {"errors": ["Due date must be after start date"], "workItem": None}}})
        code, out = glab_call(fake, "set-dates", "gitlab:group/sub/app#1", "--due", "2026-12-16")
        self.assertEqual(code, 1)
        self.assertIn("Due date must be after start date", out["error"])

    def test_bad_arguments(self):
        for argv, text in ((("--due", "tomorrow"), "YYYY-MM-DD"), ((), "needs --due or --start")):
            code, out = glab_call(FakeGlab(), "set-dates", "gitlab:group/sub/app#1", *argv, "--dry-run")
            self.assertEqual(code, 1)
            self.assertIn(text, out["error"])

    def test_github_has_no_dates(self):
        code, out = call("set-dates", "github:o/r#1", "--due", "2026-12-16", "--dry-run")
        self.assertEqual((code, out["error"]), (1, "github adapter has no issue dates"))

    def test_recorded_error_for_a_missing_work_item_has_the_shape_we_handle(self):
        err = fixture("mutation_nonexistent_id.json")
        self.assertIsNone(err["data"]["workItemUpdate"])
        self.assertIn("does not exist", err["errors"][0]["message"])


class GitHubFull(unittest.TestCase):
    def test_full_adds_body_and_milestone_only(self):
        raw = {**RAW, "body": "text", "milestone": {"title": "v1"}}
        with mock.patch.object(trk, "run", return_value=json.dumps([raw])) as r:
            code, out = call("list", "github:o/r", "--full", "--milestone", "v1")
        item = out["items"][0]
        self.assertEqual((item["body"], item["milestone"]), ("text", "v1"))
        self.assertNotIn("due", item)
        self.assertIn("--milestone", r.call_args[0][0])


if __name__ == "__main__":
    unittest.main()
