"""Command files: valid frontmatter, and no command writes through osascript or the removed weekly-note script."""

import re
from pathlib import Path

import pytest

COMMANDS = Path(__file__).resolve().parent.parent / "commands"


def frontmatter(path):
    text = path.read_text()
    m = re.match(r"---\n(.*?)\n---\n", text, re.S)
    assert m, f"{path.name}: no frontmatter on line 1"
    fields = {}
    for line in m.group(1).splitlines():
        key, _, value = line.partition(":")
        fields[key.strip()] = value.strip()
    return fields


def test_end_of_day_command_exists_with_frontmatter():
    path = COMMANDS / "ofo-end-of-day.md"
    assert path.exists()
    fields = frontmatter(path)
    assert fields["description"]
    assert fields["argument-hint"]
    assert fields["allowed-tools"]


@pytest.mark.parametrize("path", sorted(COMMANDS.glob("*.md")), ids=lambda p: p.name)
def test_command_has_description_and_tools(path):
    fields = frontmatter(path)
    assert fields.get("description")
    assert fields.get("allowed-tools")


@pytest.mark.parametrize("name", ["ofo-end-of-day.md", "ofo-weekly-review.md"])
def test_no_osascript_or_weekly_note_script(name):
    text = (COMMANDS / name).read_text()
    assert "update-weekly-note" not in text
    assert "weekly-review-collect" not in text
    assert "Bash(osascript" not in text
    assert "osascript -" not in text


def test_no_command_references_removed_scripts():
    for path in COMMANDS.glob("*.md"):
        text = path.read_text()
        assert "update-weekly-note.js" not in text, path.name
        assert "weekly-review-collect" not in text, path.name


@pytest.mark.parametrize("step", [
    "Reflect on the Past Week", "Get Clear", "Get Current", "Get Creative", "Brain Dump",
    "Rainy Day Dream Away", "Waiting on", "Stalled", "Clear Review Perspective", "Update Weekly Plan",
])
def test_weekly_command_has_no_hard_coded_step_names(step):
    text = (COMMANDS / "ofo-weekly-review.md").read_text()
    assert step not in text
