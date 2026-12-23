"""Shared constants and the untrusted-text cleaner for the enrich-tool scripts (stdlib only)."""

import re

KINDS = ["CLI", "App", "Library", "Service", "Plugin", "Agent/Skill", "Platform"]
CATEGORIES = [
    "AI/ML", "API/Integration", "Automation", "CI/CD", "Cloud/Infrastructure",
    "Collaboration/Productivity", "Database/Storage", "Developer Tools", "Editor/IDE",
    "Networking", "Observability", "Orchestration", "Security", "Other",
]
RECOMMENDED = ["Assess", "Trial", "Hold", "Reference"]  # never Use
FIT_OPEN = "<!-- enrich-tool:fit -->"
FIT_CLOSE = "<!-- /enrich-tool:fit -->"

CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]")
FENCE = re.compile(r"(```|~~~).*?(?:\1|$)", re.S)


def clean(text, cap=200):
    """Web-derived text made safe to store: one line, control chars gone, code fences, backticks,
    Templater/Dataview openers and `{{` defanged, capped at `cap` characters."""
    text = FENCE.sub(" ", str(text if text is not None else ""))
    text = CONTROL.sub(" ", text).replace("`", "")
    text = re.sub(r"<%", "< %", text)
    text = text.replace("{{", "{ {").replace("$=", "$ =")
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= cap else text[: cap - 1].rstrip() + "…"


def normalize_url(url):
    """Canonical form for duplicate search: no query/fragment, trailing slash or `.git`; host lowercased.
    "" when it is not a plain http(s) URL (nothing safe to put in a search query)."""
    url = str(url or "").strip()
    m = re.match(r"^(https?)://([^/?#\s]+)([^?#\s]*)", url, re.I)
    if not m or re.search(r"[\"'\\\[\]]", url):
        return ""
    path = re.sub(r"(\.git)?/*$", "", m.group(3))
    return f"{m.group(1).lower()}://{m.group(2).lower()}{path}"


def repo_key(url="", repo=""):
    """Lowercased `owner/name` for a note: its `repo` value, else parsed from a github.com url; "" if none."""
    cand = str(repo or "").strip()
    if not cand:
        m = re.match(r"^https://github\.com/([^/]+)/([^/]+)", normalize_url(url) + "/", re.I)
        cand = f"{m.group(1)}/{m.group(2)}" if m else ""
    return cand.lower() if re.match(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", cand) else ""
