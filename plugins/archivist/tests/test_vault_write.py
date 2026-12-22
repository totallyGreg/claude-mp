"""End-to-end tests for bin/vault-write against a throwaway git-backed vault."""

import json
import os
import subprocess
import unicodedata
from pathlib import Path

import pytest

BIN = Path(__file__).resolve().parent.parent / "bin" / "vault-write"
NOTE = "Notes/a.md"
ORIGINAL = "---\ntitle: A\ndate modified: 2026-10-16T20:00Z\n---\n# A\n\n## One\nold one\n\n## Two\n```bash\n# not a heading\n```\nold two\n"


def git(root, *args):
    subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True)


@pytest.fixture
def vault(tmp_path, monkeypatch):
    root = tmp_path / "vault"
    (root / "Notes").mkdir(parents=True)
    (root / "Private").mkdir()
    (root / "500 ♽ Cycles").mkdir()
    (root / NOTE).write_text(ORIGINAL)
    (root / "Notes" / "Linked.md").write_text("x\n")
    git(root, "init", "-q")
    git(root, "config", "user.email", "t@example.com")
    git(root, "config", "user.name", "t")
    git(root, "config", "commit.gpgsign", "false")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "init")
    cfg = tmp_path / "local.md"
    # NFD zone spelling must still match the NFC folder name.
    cycles = unicodedata.normalize("NFD", "500 ♽ Cycles")
    cfg.write_text(
        f"<!-- comment -->\nvault_path: {root}\ncurator_write_zones: Notes/, {cycles}, Missing Zone\n"
    )
    monkeypatch.setenv("ARCHIVIST_LOCAL_MD", str(cfg))
    return root


def run(*args, stdin=None):
    p = subprocess.run([str(BIN), *args], input=stdin, capture_output=True, text=True, env=os.environ)
    return p.returncode, json.loads(p.stdout)


def staged(tmp_path, text, name="new.md"):
    f = tmp_path / name
    f.write_text(text)
    return str(f)


def base_of(note=NOTE):
    return run("stat", note)[1]["hash"]


def test_stat(vault):
    code, out = run("stat", NOTE)
    assert code == 0 and out["exists"] and out["in_zone"] and len(out["hash"]) == 64


def test_apply_requires_base_for_existing(vault, tmp_path):
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "# A\n"))
    assert code == 2 and "--base" in out["detail"]
    assert (vault / NOTE).read_text() == ORIGINAL


def test_apply_with_base_writes_and_verifies(vault, tmp_path):
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "# A\nnew\n"), "--base", base_of())
    assert code == 0, out
    assert (vault / NOTE).read_text() == "# A\nnew\n"
    assert out["hash_before"] and out["hash"] != out["hash_before"]
    assert "Missing Zone" in " ".join(out["warnings"])


def test_drift_refused(vault, tmp_path):
    base = base_of()
    (vault / NOTE).write_text(ORIGINAL.replace("old one", "user edit"))
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "# A\n"), "--base", base)
    assert code == 2 and "drift" in out["detail"]
    assert "user edit" in (vault / NOTE).read_text()


def test_linter_noise_is_not_drift(vault, tmp_path):
    stable = run("stat", NOTE)[1]["stable"]
    noisy = ORIGINAL.replace("2026-10-16T20:00Z", "2026-10-17T09:00Z").replace("# A\n", "# A   \n")
    (vault / NOTE).write_text(noisy)
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "# A\n"), "--base", stable)
    assert code == 0, out


def test_outside_zone_refused_but_force_allowed(vault, tmp_path):
    code, out = run("apply", "Private/p.md", "--from", staged(tmp_path, "# P\n"))
    assert code == 2 and "outside the curator write zones" in out["detail"]
    code, out = run("force", "Private/p.md", "--from", staged(tmp_path, "# P\n"))
    assert code == 0 and out["created"]


def test_unicode_zone_matches(vault, tmp_path):
    code, out = run("apply", "500 ♽ Cycles/day.md", "--from", staged(tmp_path, "# D\n"))
    assert code == 0, out


def test_path_escape_refused(vault, tmp_path):
    code, out = run("force", "../escape.md", "--from", staged(tmp_path, "x\n"))
    assert code == 2 and "outside the vault" in out["detail"]


def test_dataview_inline_code(vault, tmp_path):
    for n, ok in enumerate(("use `==>` here\n", "use `A ==> B` here\n", "focus: `= this.focus`\n",
               'done: `= default(this.x, "\u2013")`\n', "plain `code` here\n")):
        code, out = run("apply", f"Notes/n{n}.md", "--from", staged(tmp_path, ok))
        assert code == 0, ok
    code, out = run("apply", "Notes/nj.md", "--from", staged(tmp_path, "x `$= dv.pages()` y\n"))
    assert code == 3 and "DataviewJS" in out["errors"][0]


def test_dataviewjs_fence_not_linted(vault, tmp_path):
    code, out = run("apply", "Notes/nf.md", "--from", staged(tmp_path, "```dataviewjs\ndv.pages()\n```\n"))
    assert code == 0


def test_unclosed_fence_blocks(vault, tmp_path):
    code, out = run("apply", "Notes/n.md", "--from", staged(tmp_path, "```bash\necho hi\n"))
    assert code == 3 and "unclosed" in out["errors"][0]


@pytest.mark.parametrize("body", [
    "- Reports: Assessment - <company> - <date>\n",
    "</date> closes nothing\n",
])
def test_raw_placeholder_tag_blocks(vault, tmp_path, body):
    code, out = run("apply", "Notes/n.md", "--from", staged(tmp_path, body))
    assert code == 3 and "renders as an HTML tag" in out["errors"][0], out


@pytest.mark.parametrize("body", [
    "- Reports: `Assessment - <company> - <date>`\n",  # inline code
    "```\n<company>\n```\n",  # fence
    "    <company> in an indented code block\n",
    'line<br>break, <span class="x">styled</span>, <!-- comment -->\n',
    "<https://example.com> and <a@b.com> and <% tp.file.title %>\n",
    "a < b and c > d\n",
    '---\ntitle: "<company> report"\n---\nbody\n',  # frontmatter isn't rendered as HTML
])
def test_html_and_code_pass(vault, tmp_path, body):
    code, out = run("apply", "Notes/n.md", "--from", staged(tmp_path, body))
    assert code == 0, out


def test_preexisting_lint_errors_do_not_block(vault, tmp_path):
    (vault / NOTE).write_text(ORIGINAL + "\nlegacy `=bad`\n")
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "## One\nfixed one\n"), "--base", base_of(), "--section", "## One")
    assert code == 0, out


def test_unresolved_wikilink_warns_only(vault, tmp_path):
    code, out = run("apply", "Notes/n.md", "--from", staged(tmp_path, "[[Linked]] [[Nope]] `[[InCode]]`\n"))
    assert code == 0
    assert out["warnings"] == [w for w in out["warnings"] if "Nope" in w or "zone" in w]
    assert any("Nope" in w for w in out["warnings"])


def test_section_replace_ignores_hash_in_fence(vault, tmp_path):
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "## Two\nnew two\n"), "--base", base_of(), "--section", "## Two")
    assert code == 0, out
    text = (vault / NOTE).read_text()
    assert "new two" in text and "old two" not in text and "# not a heading" not in text
    assert "old one" in text


def test_section_must_start_with_heading(vault, tmp_path):
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "no heading\n"), "--base", base_of(), "--section", "## One")
    assert code == 2


def test_snapshot_commits_dirty_note(vault, tmp_path):
    (vault / NOTE).write_text(ORIGINAL + "uncommitted user text\n")
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "# A\n"), "--base", base_of())
    assert code == 0 and out["snapshot"] and "restore" in out
    shown = subprocess.run(["git", "-C", str(vault), "show", f"{out['snapshot']}:{NOTE}"], capture_output=True, text=True)
    assert "uncommitted user text" in shown.stdout
    # Only the target note was committed.
    files = subprocess.run(["git", "-C", str(vault), "show", "--name-only", "--format=", out["snapshot"]], capture_output=True, text=True)
    assert files.stdout.split() == [NOTE]


def test_no_git_refuses_apply(vault, tmp_path):
    subprocess.run(["rm", "-rf", str(vault / ".git")], check=True)
    code, out = run("apply", "Notes/n.md", "--from", staged(tmp_path, "x\n"))
    assert code == 0  # new note: nothing to snapshot
    code, out = run("apply", NOTE, "--from", staged(tmp_path, "x\n"), "--base", base_of())
    assert code == 2 and "not a git repository" in out["detail"]


def test_stdin_source(vault):
    code, out = run("apply", "Notes/s.md", "--from", "-", stdin="# S\n")
    assert code == 0 and (vault / "Notes/s.md").read_text() == "# S\n"


def test_check(vault, tmp_path):
    assert run("check", staged(tmp_path, "fine\n"))[0] == 0
    assert run("check", staged(tmp_path, "`$=x`\n"))[0] == 3
    assert run("check", staged(tmp_path, "`=x`\n"))[0] == 0


def test_config_suggests_real_folder_for_missing_zone(vault):
    code, out = run("config")
    assert code == 0
    assert out["curator_write_zones"][0] == "Notes"
    assert out["missing_zones"] == [{"zone": "Missing Zone", "did_you_mean": None}]
    (vault / "Missing ♽ Zone").mkdir()
    assert run("config")[1]["missing_zones"][0]["did_you_mean"] == "Missing ♽ Zone"


def test_config_discovers_daily_notes(vault):
    obs = vault / ".obsidian"
    (obs / "plugins" / "periodic-notes").mkdir(parents=True)
    assert run("config")[1]["daily_notes"] is None
    (obs / "core-plugins.json").write_text('{"daily-notes": true}')
    (obs / "daily-notes.json").write_text('{"folder": "500 ♽ Cycles", "format": ""}')
    daily = run("config")[1]["daily_notes"]
    assert (daily["source"], daily["folder"], daily["format"], daily["exists"], daily["in_zone"]) == (
        "daily-notes", "500 ♽ Cycles", "YYYY-MM-DD", True, True)
    assert daily["today"].startswith("500 ♽ Cycles/") and daily["today"].endswith(".md")
    # Periodic Notes wins when it is enabled.
    (obs / "community-plugins.json").write_text('["periodic-notes"]')
    (obs / "plugins" / "periodic-notes" / "data.json").write_text('{"daily": {"enabled": true, "folder": "Private", "format": "YYYY/MM-DD"}}')
    daily = run("config")[1]["daily_notes"]
    assert (daily["source"], daily["folder"], daily["format"], daily["in_zone"]) == ("periodic-notes", "Private", "YYYY/MM-DD", False)


def test_config_location_order(vault, tmp_path, monkeypatch):
    cfg = Path(os.environ["ARCHIVIST_LOCAL_MD"])
    monkeypatch.delenv("ARCHIVIST_LOCAL_MD")
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "xdg"))
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    code, out = run("config")  # no user config: refused (a pre-2.0 .local.md is never read)
    assert code == 2 and out["error"] == "refused" and "no archivist config" in out["detail"]
    user = tmp_path / "xdg" / "archivist" / "local.md"
    user.parent.mkdir(parents=True)
    user.write_text(cfg.read_text())
    code, out = run("config")
    assert code == 0 and out["config"] == str(user)


def test_config_reports_vault_name(vault):
    code, out = run("config")
    assert code == 0 and out["vault_name"] == "vault"


def test_canvas_must_be_valid_json(vault):
    code, out = run("apply", "Notes/map.canvas", "--from", "-", stdin='{"nodes": [], "edges": []')
    assert code == 3 and "not valid JSON" in out["errors"][0]
    code, out = run("apply", "Notes/map.canvas", "--from", "-", stdin='{"nodes": [{"text": "```"}], "edges": []}')
    assert code == 0, out  # a fence inside canvas JSON isn't a markdown lint error


def _journals(obs, folder):
    (obs / "plugins" / "journals").mkdir(parents=True, exist_ok=True)
    (obs / "plugins" / "journals" / "data.json").write_text(json.dumps({"journals": {
        "Daily": {"write": {"type": "day"}, "nameTemplate": "{{date}}", "dateFormat": "YYYY-MM-DD", "folder": folder},
        "Meeting": {"write": {"type": "day"}, "nameTemplate": "{{date}} {{index}}", "dateFormat": "YYYY-MM-DD", "folder": "Notes/M"}}}))


def test_daily_notes_follow_the_evidence(vault):
    """A stale Periodic Notes folder loses to a Journals year template that matches real notes."""
    import datetime
    obs = vault / ".obsidian"
    (obs / "plugins" / "periodic-notes").mkdir(parents=True)
    (obs / "community-plugins.json").write_text('["periodic-notes", "journals"]')
    (obs / "plugins" / "periodic-notes" / "data.json").write_text('{"daily": {"enabled": true, "folder": "Notes/Days/2019"}}')
    _journals(obs, "Notes/Days/{{date:YYYY}}")
    old = datetime.date.today() - datetime.timedelta(days=40)  # outside 14 days: the one-year fallback decides
    (vault / "Notes" / "Days" / f"{old:%Y}").mkdir(parents=True)
    (vault / "Notes" / "Days" / f"{old:%Y}" / f"{old:%Y-%m-%d}.md").write_text("x\n")
    daily = run("config")[1]["daily_notes"]
    today = datetime.date.today()
    assert daily["source"] == "journals:Daily"
    assert daily["today"] == f"Notes/Days/{today:%Y}/{today:%Y-%m-%d}.md"
    assert daily["disagree"][0]["source"] == "periodic-notes"  # the indexed Meeting journal isn't a candidate


def test_render_moment():
    import datetime
    import importlib.machinery
    import importlib.util
    loader = importlib.machinery.SourceFileLoader("vw", str(BIN))
    vw = importlib.util.module_from_spec(importlib.util.spec_from_loader("vw", loader))
    loader.exec_module(vw)
    d = datetime.date(2026, 10, 3)
    assert vw.render_moment("YYYY-MM-DD", d) == "2026-10-03"
    assert vw.render_moment("dddd MMMM Do, YYYY", d) == "Saturday October 3rd, 2026"
    assert vw.render_moment("YYYY-[W]WW", d) == "2026-W40"
    assert vw._render_template("Days/{{date:YYYY}}/{{Date}}", "YYYY-MM-DD", d) == "Days/2026/2026-10-03"


def test_profile_drift(vault):
    import datetime
    obs = vault / ".obsidian"
    (obs / "plugins" / "dataview").mkdir(parents=True)
    (obs / "plugins" / "dataview" / "manifest.json").write_text('{"name": "Dataview"}')
    (obs / "plugins" / "waypoint").mkdir(parents=True)
    (obs / "community-plugins.json").write_text('["dataview", "waypoint"]')
    (vault / "Templates").mkdir()
    (vault / "Templates" / "Meeting.md").write_text("x\n")
    (vault / "Templates" / "Book.md").write_text("x\n")
    (obs / "templates.json").write_text('{"folder": "Templates"}')
    assert run("config")[1]["profile_drift"] is None  # no profile yet
    old = (datetime.date.today() - datetime.timedelta(days=45)).isoformat()
    (vault / "_vault-profile.md").write_text(
        f"---\nlast_updated: {old}\n---\n# Vault Profile\n## Installed Plugins\n- Dataview\n"
        "## Directory Trust Levels\n| Notes | personal |\n| 500 Cycles | personal |\n| Templates | infrastructure |\n"
        "## Template Inventory\nMeeting\n")
    drift = run("config")[1]["profile_drift"]
    assert drift["age_days"] == 45 and drift["stale"] is True
    assert drift["new_folders"] == ["Private"]  # "500 Cycles" in prose matches the "500 ♽ Cycles" folder
    assert drift["new_plugins"] == ["waypoint"]  # Dataview matched by manifest name
    assert drift["new_templates"] == ["Book"]
    assert drift["drifted"] is True


@pytest.mark.parametrize("front,needle", [
    ('implemented by: "[[Obsidian]]", "[[Claude Code]]"', "text after a quoted value"),
    ('related:\n  - "[[A]]", "[[B]]"', "text after a quoted value"),
    ("title: Plan: phase two", "contains ': '"),
    ("tags:\n\t- x", "tab"),
    ('pillars: "[[Solo.io]]\ntitle: x', "not closed on its line"),  # unclosed quote
    ('client: "\n"', "not closed on its line"),  # quoted value continued on the next line
    ("related:\n  - '[[A]]", "not closed on its line"),
    ("slack: [Slack](https://example.com)", "closing bracket"),
    ("hexcolor: %%logo primary color%%", "can't start with %"),
    ("handle: @someone", "can't start with @"),
    ("attendees: - Event Attendees", "list item on the key's line"),
])
def test_invalid_frontmatter_blocks(vault, tmp_path, front, needle):
    code, out = run("apply", "Notes/fm.md", "--from", staged(tmp_path, f"---\n{front}\n---\nbody\n"))
    assert code == 3 and needle in out["errors"][0], out


def test_unclosed_frontmatter_blocks(vault, tmp_path):
    code, out = run("apply", "Notes/fm.md", "--from", staged(tmp_path, "---\ntitle: x\nbody\n"))
    assert code == 3 and "no closing ---" in out["errors"][0]


@pytest.mark.parametrize("front", [
    'implemented by:\n  - "[[Obsidian]]"\n  - "[[Claude Code]]"',
    'implemented by: ["[[Obsidian]]", "[[Claude Code]]"]',
    'url: https://example.com/a:b',
    'time: "10:30"\nstarted: 10:30',
    "quote: 'it''s fine' # comment",
    'Week: "[[<% tp.date.now("YYYY-[W]WW") %>]]"',  # Templater: valid only after rendering
    "summary: >\n  Long text: with a colon",
    'dates:\n  - "{ date }": "[[2026-11-09]]"',  # quoted mapping key in a list (weekly notes)
    '"quoted key": value',
    'up: [[Parent]]',  # unquoted wikilink: a nested list to YAML, but it parses
    'tags: [a, "b c"] # comment',
    'map: {a: 1, b: "[x]"}',
    'hexcolor: "%%logo%%"',
    'note: 50% done',
    'history:\n  - {{tp_date}}: assess',  # mapping key; Obsidian reads it
    'cover: [https://x.com/a.png?market=us&angle=5]',
])
def test_valid_frontmatter_passes(vault, tmp_path, front):
    code, out = run("apply", "Notes/fm.md", "--from", staged(tmp_path, f"---\n{front}\n---\nbody\n"))
    assert code == 0, out


def test_preexisting_frontmatter_error_does_not_block(vault, tmp_path):
    (vault / "Notes" / "old.md").write_text('---\nx: "a", "b"\n---\nbody\n')
    base = run("stat", "Notes/old.md")[1]["hash"]
    code, out = run("apply", "Notes/old.md", "--from", staged(tmp_path, '---\nx: "a", "b"\n---\nbody edited\n'), "--base", base)
    assert code == 0, out


# ---------- roles (#258) ----------

@pytest.fixture
def roles_vault(vault, tmp_path, monkeypatch):
    """The fixture vault plus an architect zone and an output zone."""
    (vault / "Templates").mkdir()
    (vault / "Generated").mkdir()
    cfg = Path(os.environ["ARCHIVIST_LOCAL_MD"])
    cfg.write_text(cfg.read_text() + "architect_write_zones: Templates\ndesignated_output_zones: Generated\n")
    monkeypatch.delenv("ARCHIVIST_ROLE", raising=False)
    return vault


def test_curator_refused_in_architect_zone(roles_vault, tmp_path):
    code, out = run("apply", "Templates/t.md", "--from", staged(tmp_path, "# T\n"))
    assert code == 2 and "outside the curator write zones" in out["detail"] and "zone for: architect" in out["detail"]
    assert not (roles_vault / "Templates" / "t.md").exists()


def test_architect_writes_architect_and_content_zones(roles_vault, tmp_path):
    code, out = run("apply", "Templates/t.md", "--from", staged(tmp_path, "# T\n"), "--role", "architect")
    assert code == 0 and out["role"] == "architect"
    code, out = run("apply", "Notes/folder.md", "--from", staged(tmp_path, "# F\n"), "--role", "architect")
    assert code == 0  # folder notes live in content zones (#175)


def test_curator_writes_output_zone(roles_vault, tmp_path):
    code, out = run("apply", "Generated/g.md", "--from", staged(tmp_path, "# G\n"))
    assert code == 0 and out["role"] == "curator"


def test_role_from_environment(roles_vault, tmp_path, monkeypatch):
    monkeypatch.setenv("ARCHIVIST_ROLE", "architect")
    code, out = run("apply", "Templates/t.md", "--from", staged(tmp_path, "# T\n"))
    assert code == 0 and out["role"] == "architect"


def test_unknown_role_refused(roles_vault, tmp_path, monkeypatch):
    monkeypatch.setenv("ARCHIVIST_ROLE", "admin")
    code, out = run("apply", "Notes/n.md", "--from", staged(tmp_path, "# N\n"))
    assert code == 2 and "unknown role" in out["detail"]


def test_stat_and_config_report_roles(roles_vault):
    assert run("stat", "Templates/t.md")[1]["roles"] == ["architect"]
    assert run("stat", NOTE)[1]["roles"] == ["curator", "architect"]
    roles = run("config")[1]["roles"]
    assert "Templates" not in roles["curator"] and "Generated" in roles["curator"]
    assert "Templates" in roles["architect"]


def test_merged_from_refuses_reworded_merge(vault, tmp_path):
    (vault / "Notes" / "b.md").write_text("# B\n- runs multiple AI services\n")
    merged = ORIGINAL + "\n## From B\n- runs multiple LLM services\n"
    code, out = run("apply", NOTE, "--from", staged(tmp_path, merged), "--base", base_of(),
                    "--merged-from", NOTE, "Notes/b.md")
    assert code == 2 and "merge drops source text" in out["detail"] and "AI services" in out["detail"]
    assert (vault / NOTE).read_text() == ORIGINAL


def test_merged_from_accepts_faithful_merge(vault, tmp_path):
    (vault / "Notes" / "b.md").write_text("# B\n- runs multiple AI services\n")
    merged = ORIGINAL + "\n## From B\n- runs multiple AI services\n"
    code, out = run("apply", NOTE, "--from", staged(tmp_path, merged), "--base", base_of(),
                    "--merged-from", NOTE, "Notes/b.md")
    assert code == 0, out


# ---------- date modified follows the vault's Linter rule (#258) ----------

LINTER = {"ruleConfigs": {"yaml-timestamp": {"enabled": True, "date-modified": True, "date-modified-key": "date modified",
                                              "format": "YYYY-MM-DDTHH:mm[Z]", "convert-to-utc": True}},
          "foldersToIgnore": ["Notes/Ignored"], "filesToIgnore": []}
STAMP = r"date modified: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z\n"


@pytest.fixture
def linted_vault(vault):
    d = vault / ".obsidian" / "plugins" / "obsidian-linter"
    d.mkdir(parents=True)
    (d / "data.json").write_text(json.dumps(LINTER))
    return vault


def test_write_stamps_date_modified(linted_vault, tmp_path):
    import re
    code, out = run("apply", NOTE, "--from", staged(tmp_path, ORIGINAL.replace("old one", "new one")), "--base", base_of())
    assert code == 0
    text = (linted_vault / NOTE).read_text()
    assert re.search(STAMP, text) and "2026-10-16T20:00Z" not in text and "new one" in text


def test_no_stamp_without_key_ignored_folder_or_linter(linted_vault, vault, tmp_path):
    run("apply", "Notes/plain.md", "--from", staged(tmp_path, "---\ntitle: P\n---\n# P\n"))
    assert "date modified" not in (vault / "Notes/plain.md").read_text()
    (vault / "Notes/Ignored").mkdir()
    run("apply", "Notes/Ignored/i.md", "--from", staged(tmp_path, "---\ndate modified: 2020-01-01T00:00Z\n---\n# I\n"))
    assert "2020-01-01T00:00Z" in (vault / "Notes/Ignored/i.md").read_text()


def test_no_stamp_when_vault_has_no_linter(vault, tmp_path):
    code, _ = run("apply", NOTE, "--from", staged(tmp_path, ORIGINAL.replace("old one", "new one")), "--base", base_of())
    assert code == 0 and "2026-10-16T20:00Z" in (vault / NOTE).read_text()


def test_unknown_linter_format_warns_and_keeps_value(linted_vault, tmp_path):
    cfg = json.loads(json.dumps(LINTER))
    cfg["ruleConfigs"]["yaml-timestamp"]["format"] = "dddd, MMMM Do YYYY"
    (linted_vault / ".obsidian/plugins/obsidian-linter/data.json").write_text(json.dumps(cfg))
    code, out = run("apply", NOTE, "--from", staged(tmp_path, ORIGINAL.replace("old one", "new one")), "--base", base_of())
    assert code == 0 and any("not updated" in w for w in out["warnings"])
    assert "2026-10-16T20:00Z" in (linted_vault / NOTE).read_text()


# -- ledger and audit ------------------------------------------------------------

def backdate(root, days=2):
    old = __import__("time").time() - days * 86400
    for p in root.rglob("*"):
        if p.is_file() and ".git" not in p.parts:
            os.utime(p, (old, old))


def audit(since="1d"):
    code, out = run("audit", "--since", since)
    assert code == 0, out
    return out


def ledger_lines():
    p = Path(os.environ["XDG_STATE_HOME"]) / "archivist" / "ledger.jsonl"
    return [json.loads(l) for l in p.read_text().splitlines()] if p.exists() else []


def test_audit_clean_before_any_change(vault):
    backdate(vault)
    out = audit()
    assert out["clean"] and out["explained"] == 0 and out["unexplained"] == []


def test_vault_write_is_recorded_and_explained(vault, tmp_path):
    backdate(vault)
    code, w = run("apply", NOTE, "--base", base_of(), "--from", staged(tmp_path, ORIGINAL.replace("old one", "new one")))
    assert code == 0, w
    [entry] = ledger_lines()
    assert entry["via"] == "vault-write" and entry["path"] == NOTE and entry["hash"] == w["hash"]
    assert entry["role"] == "curator" and entry["vault"] == str(vault.resolve())
    out = audit()
    assert out["clean"] and out["explained"] == 1


def test_direct_write_shows_up(vault):
    backdate(vault)
    (vault / NOTE).write_text(ORIGINAL + "bypass\n")
    (vault / "Notes" / "new.md").write_text("made by sed or a heredoc\n")
    out = audit()
    assert not out["clean"]
    assert {u["path"]: u["reason"] for u in out["unexplained"]} == {NOTE: "no ledger entry", "Notes/new.md": "no ledger entry"}


def test_edit_after_vault_write_shows_up(vault, tmp_path):
    backdate(vault)
    assert run("apply", NOTE, "--base", base_of(), "--from", staged(tmp_path, ORIGINAL + "x\n"))[0] == 0
    (vault / NOTE).write_text(ORIGINAL + "x\nthen a direct edit\n")
    [u] = audit()["unexplained"]
    assert u == {**u, "path": NOTE, "reason": "changed after vault-write wrote it"}


def test_linter_restamp_after_vault_write_is_explained(vault, tmp_path):
    backdate(vault)
    assert run("apply", NOTE, "--base", base_of(), "--from", staged(tmp_path, ORIGINAL + "x\n"))[0] == 0
    text = (vault / NOTE).read_text()
    stamped = "\n".join("date modified: 2030-01-01T00:00Z" if l.startswith("date modified:") else l
                        for l in text.split("\n"))
    (vault / NOTE).write_text(stamped)
    assert audit()["clean"]


def test_uncommitted_delete_shows_up(vault):
    backdate(vault)
    (vault / "Notes" / "Linked.md").unlink()
    out = audit()
    assert out["deleted_unexplained"] == ["Notes/Linked.md"] and not out["clean"]


def test_dot_folders_and_old_changes_ignored(vault):
    backdate(vault)
    (vault / ".obsidian").mkdir()
    (vault / ".obsidian" / "workspace.json").write_text("{}")
    assert audit()["clean"]
    (vault / NOTE).write_text("changed\n")
    later = __import__("datetime").datetime.now().replace(microsecond=0) + __import__("datetime").timedelta(minutes=1)
    assert audit(later.isoformat())["clean"]  # the change is before --since


def test_audit_rejects_bad_since(vault):
    code, out = run("audit", "--since", "yesterday-ish")
    assert code == 2 and "--since" in out["detail"]


# -- move-batch -------------------------------------------------------------

def manifest(tmp_path, moves):
    f = tmp_path / "moves.json"
    f.write_text(json.dumps(moves))
    return str(f)


def commits(root):
    return subprocess.run(["git", "-C", str(root), "log", "--oneline"], capture_output=True, text=True).stdout.splitlines()


@pytest.fixture
def linked(vault):
    (vault / "Notes" / "b.md").write_text(
        "see [[a]], [[a|the alias]], [[Notes/a#One]], ![[a]], [[Linked]]\n`[[a]]`\n```\n[[a]]\n```\n[[Other]]\n")
    (vault / "Private" / "c.md").write_text("private link [[a]]\n")
    git(vault, "add", "-A")
    git(vault, "commit", "-qm", "links")
    return vault


def test_move_batch_dry_run_changes_nothing(linked, tmp_path):
    before = commits(linked)
    m = manifest(tmp_path, [{"from": "Notes/a.md", "to": "Notes/sub/"}])
    code, out = run("move-batch", "--manifest", m, "--dry-run")
    assert code == 0 and out["dry_run"] and out["moves"][0]["to"] == "Notes/sub/a.md" and out["moves"][0]["verdict"] == "ok"
    assert (linked / NOTE).exists() and not (linked / "Notes" / "sub").exists() and commits(linked) == before


def test_move_batch_moves_rewrites_links_and_snapshots(linked, tmp_path):
    (linked / "Notes" / "a.md").write_text(ORIGINAL + "\nself [[a]]\n")  # uncommitted edit, must be in the snapshot
    m = manifest(tmp_path, [{"from": "Notes/a.md", "to": "Notes/Renamed.md"},
                            {"from": "Notes/Linked.md", "to": "500 ♽ Cycles/"}])
    code, out = run("move-batch", "--manifest", m)
    assert code == 0, out
    assert out["count"] == 2 and out["snapshot"]
    assert not (linked / "Notes" / "a.md").exists() and (linked / "Notes" / "Renamed.md").exists()
    assert (linked / "500 ♽ Cycles" / "Linked.md").exists() and not (linked / "Notes" / "Linked.md").exists()
    b = (linked / "Notes" / "b.md").read_text()
    assert b == ("see [[Renamed]], [[Renamed|the alias]], [[Notes/Renamed#One]], ![[Renamed]], [[Linked]]\n"
                 "`[[a]]`\n```\n[[a]]\n```\n[[Other]]\n")
    assert "self [[Renamed]]" in (linked / "Notes" / "Renamed.md").read_text()
    assert (linked / "Private" / "c.md").read_text() == "private link [[a]]\n"  # outside the zones: untouched, reported
    assert out["links_skipped_outside_zone"] == ["Private/c.md"]
    assert "snapshot 2 notes" in commits(linked)[0]
    show = subprocess.run(["git", "-C", str(linked), "show", f"{out['snapshot']}:Notes/a.md"], capture_output=True, text=True)
    assert "uncommitted edit" not in show.stdout and "self [[a]]" in show.stdout  # the pre-move text, committed
    audit = run("audit", "--since", "1h")[1]  # fixture-made files have no entry; the moves and rewrites do
    unexplained = {u["path"] for u in audit["unexplained"]}
    assert not unexplained & {"Notes/Renamed.md", "Notes/b.md", "500 ♽ Cycles/Linked.md"}, audit
    assert not audit["deleted_unexplained"], audit


def test_move_batch_zone_violation_rejected_before_any_change(linked, tmp_path):
    before = commits(linked)
    m = manifest(tmp_path, [{"from": "Notes/a.md", "to": "Notes/sub/"}, {"from": "Notes/Linked.md", "to": "Private/"},
                            {"from": "Private/c.md", "to": "Notes/"}])
    code, out = run("move-batch", "--manifest", m)
    assert code == 2 and "nothing was moved" in out["detail"]
    verdicts = [r["verdict"] for r in out["moves"]]
    assert verdicts[0] == "ok" and "destination is outside" in verdicts[1] and "source is outside" in verdicts[2]
    assert (linked / NOTE).exists() and (linked / "Private" / "c.md").exists() and commits(linked) == before


@pytest.mark.parametrize("moves,msg", [
    ([{"from": "Notes/nope.md", "to": "Notes/x.md"}], "source does not exist"),
    ([{"from": "Notes/a.md", "to": "Notes/Linked.md"}], "destination already exists"),
    ([{"from": "Notes/a.md", "to": "Notes/x.md"}, {"from": "Notes/Linked.md", "to": "Notes/x.md"}], "duplicate destination"),
    ([{"from": "Notes/a.md", "to": "Notes/x.md"}, {"from": "Notes/a.md", "to": "Notes/y.md"}], "duplicate source"),
])
def test_move_batch_validation(vault, tmp_path, moves, msg):
    code, out = run("move-batch", "--manifest", manifest(tmp_path, moves))
    assert code == 2 and any(msg in r["verdict"] for r in out["moves"])
    assert (vault / NOTE).exists() and (vault / "Notes" / "Linked.md").exists()


def test_move_batch_rolls_back_on_mid_batch_failure(linked, tmp_path):
    if os.geteuid() == 0:
        pytest.skip("root ignores directory permissions")
    ro = linked / "Notes" / "ro"
    ro.mkdir()
    (ro / ".keep").write_text("")
    git(linked, "add", "-A")
    git(linked, "commit", "-qm", "ro")
    ro.chmod(0o555)
    try:
        m = manifest(tmp_path, [{"from": "Notes/a.md", "to": "Notes/fresh/Renamed.md"},
                                {"from": "Notes/Linked.md", "to": "Notes/ro/"}])
        code, out = run("move-batch", "--manifest", m)
    finally:
        ro.chmod(0o755)
    assert code == 2 and "rolled back" in out["detail"], out
    assert (linked / NOTE).read_text() == ORIGINAL and (linked / "Notes" / "Linked.md").exists()
    assert not (linked / "Notes" / "fresh").exists() and not (linked / "Notes" / "Renamed.md").exists()
    assert "[[a]]" in (linked / "Notes" / "b.md").read_text()


# -- move_source_zones ----------------------------------------------------------

@pytest.fixture
def inbox(linked, tmp_path, monkeypatch):
    (linked / "Inbox").mkdir()
    (linked / "Inbox" / "clip.md").write_text("a clip\n[[a]]\n")
    (linked / "Notes" / "ref.md").write_text("see [[clip]] and [[Inbox/clip]]\n")
    git(linked, "add", "-A")
    git(linked, "commit", "-qm", "inbox")
    cfg = tmp_path / "local.md"
    cfg.write_text(cfg.read_text() + "move_source_zones: Inbox\n")
    return linked


def test_move_source_zone_batch_succeeds_and_rewrites_links(inbox, tmp_path):
    m = manifest(tmp_path, [{"from": "Inbox/clip.md", "to": "Notes/clip2.md"}])
    code, out = run("move-batch", "--manifest", m, "--dry-run")
    assert code == 0 and "source in move-source zone" in out["moves"][0]["verdict"]
    code, out = run("move-batch", "--manifest", m)
    assert code == 0, out
    assert (inbox / "Notes" / "clip2.md").exists() and not (inbox / "Inbox" / "clip.md").exists()
    assert (inbox / "Notes" / "ref.md").read_text() == "see [[clip2]] and [[Notes/clip2]]\n"


def test_content_write_into_move_source_zone_refused(inbox, tmp_path):
    src = staged(tmp_path, "---\n---\nx\n", "x.md")
    code, out = run("apply", "Inbox/clip.md", "--from", src)
    assert code == 2


def test_move_into_move_source_zone_refused(inbox, tmp_path):
    m = manifest(tmp_path, [{"from": "Notes/Linked.md", "to": "Inbox/"}])
    code, out = run("move-batch", "--manifest", m)
    assert code == 2 and "destination is outside" in out["moves"][0]["verdict"]
    assert (inbox / "Notes" / "Linked.md").exists()


def test_move_source_zone_missing_key_keeps_old_behaviour(linked, tmp_path):
    (linked / "Private" / "d.md").write_text("d\n")
    code, out = run("move-batch", "--manifest", manifest(tmp_path, [{"from": "Private/d.md", "to": "Notes/"}]))
    assert code == 2 and "source is outside" in out["moves"][0]["verdict"]


def test_config_shows_move_source_zones(inbox):
    assert run("config")[1]["move_source_zones"] == ["Inbox"]
