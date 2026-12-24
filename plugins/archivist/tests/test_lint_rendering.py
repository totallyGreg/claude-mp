"""Rendering-trap lint in vault-write: indented callout lines, unbalanced backticks, Templater opener."""

import importlib.machinery
import importlib.util
from pathlib import Path

PATH = str(Path(__file__).resolve().parent.parent / "bin" / "vault-write")
loader = importlib.machinery.SourceFileLoader("vault_write_lint", PATH)
vw = importlib.util.module_from_spec(importlib.util.spec_from_loader("vault_write_lint", loader))
loader.exec_module(vw)

OPEN = "<" + "%"
BT = "`"
NOTE = "700 Notes/Tools/Tool.md"
TEMPLATE = "900 📐Templates/910 File Templates/New Tool.md"
BROKEN = (
    "> [!warning]- Known issues\n"
    "> - First issue\n"
    f">     - Defang {BT}{BT}x {BT}={BT} {OPEN} y{BT}{BT} before it reaches the note\n"
    "> - Last issue\n"
)
CLEAN = "> [!warning]- Known issues\n> - First issue\n> - Second issue\n>   - nested item\n"


def lint(text, rel=NOTE):
    return vw.lint(text, None, "Tool", rel)


def test_broken_callout_is_refused_naming_each_rule():
    errors, _ = lint(BROKEN)
    joined = "\n".join(errors)
    assert "indented 4+ spaces" in joined and "`> - `" in joined      # rule 1
    assert "unbalanced backticks" in joined                           # rule 2
    assert "Templater opener" in joined                               # rule 3
    assert all(e.startswith("line 3:") for e in errors)


def test_clean_callout_passes():
    assert lint(CLEAN) == ([], [])


def test_tab_after_quote_marker_is_an_error():
    errors, _ = lint("> [!note]\n>\t- item\n")
    assert any("indented 4+ spaces" in e for e in errors)


def test_odd_backticks_error_balanced_pass():
    assert any("unbalanced backticks" in e for e in lint(f"a {BT}b and c\n")[0])
    assert lint(f"a {BT}b{BT} and {BT}{BT}c{BT}{BT}\n") == ([], [])


def test_template_note_may_hold_the_templater_opener():
    assert lint(f"title: {OPEN} tp.file.title %>\n", TEMPLATE) == ([], [])
    assert any("Templater opener" in e for e in lint(f"{OPEN} tp.x %>\n")[0])


def test_inline_dataview_is_a_warning_only_outside_templates():
    text = f"Rating {BT}= this.rating{BT}\n"
    errors, warnings = lint(text)
    assert errors == [] and any("Dataview query" in w for w in warnings)
    assert lint(text, TEMPLATE) == ([], [])


def test_fences_and_frontmatter_are_skipped():
    fenced = f"```\n>     - x {BT} {OPEN}\n```\n"
    assert lint(fenced) == ([], [])
    assert lint(f"---\ntitle: {OPEN} x\n---\nbody\n") == ([], [])


def test_old_note_with_a_finding_still_passes_when_edited_elsewhere():
    old = BROKEN + "\nplain\n"
    new = BROKEN + "\nplain, edited\n"
    assert vw.introduced(old, new, None, "Tool", NOTE) == ([], [])
    worse = new + f"\n{OPEN} again %>\n"
    errors, _ = vw.introduced(old, worse, None, "Tool", NOTE)
    assert len(errors) == 1 and "Templater opener" in errors[0]
