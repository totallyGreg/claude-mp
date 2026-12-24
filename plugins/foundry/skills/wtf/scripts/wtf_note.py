#!/usr/bin/env python3
# /// script
# requires-python = ">=3.9"
# ///
"""wtf_note.py — subject resolution and structured note building for friction reports.

Run as `python3 -I wtf_note.py <command>`; pure stdlib, no network.

  resolve <name> <type>      print "<owner> · <component>"
  note [--subject S] --name N --type T --category C [--what W] [--expected E]
       [--impact I] [--fix F] [--source X]     print the OmniFocus note
  import <file>              print the task name (line 1), then the note
  feedback-project <owner> [--name]
                             stdin: `ofo dump --notes` JSON; print the id (or with --name the name) of the first
                             project whose note has a `Feedback: a, b` line naming <owner>, else the first with `*`
  find-ofo                   print the first executable bin/ofo of the installed attache plugin

Env: WTF_PLUGINS_JSON (installed_plugins.json path; default ~/.claude/plugins/installed_plugins.json)
     WTF_MARKETPLACES_JSON (known_marketplaces.json; default: beside installed_plugins.json)
"""
import json
import os
import re
import sys
from pathlib import Path

DOT = " · "


def _plugins_json():
    return Path(os.environ.get("WTF_PLUGINS_JSON")
                or Path.home() / ".claude/plugins/installed_plugins.json")


def _installs():
    """{plugin name: [installPath, ...]} from installed_plugins.json (empty on any problem)."""
    try:
        data = json.loads(_plugins_json().read_text())
        out = {}
        for key, entries in data["plugins"].items():
            paths = [Path(e["installPath"]) for e in entries if e.get("installPath")]
            out.setdefault(key.split("@")[0], []).extend(paths)
        return out
    except Exception:
        return {}


def find_ofo():
    """First executable bin/ofo among the attache installs (last entry wins), else ''."""
    for root in reversed(_installs().get("attache", [])):
        ofo = root / "bin" / "ofo"
        if ofo.is_file() and os.access(ofo, os.X_OK):
            return str(ofo)
    return ""


def _component_path(root, name):
    """Relative path of the first existing component candidate under root, else None."""
    cands = [Path("skills") / name, Path("agents") / f"{name}.md",
             Path("commands") / f"{name}.md", Path("bin") / name, Path("scripts") / name]
    cands += [p.relative_to(root) for p in root.glob(f"skills/*/scripts/{name}")]
    return next((c for c in cands if (root / c).exists()), None)


def _has_component(root, name):
    return _component_path(root, name) is not None


def subject_link(subject):
    """GitHub tree URL for a "<owner> · <component>" subject, or '' (never raises)."""
    try:
        owner, _, comp = subject.partition(DOT)
        pj = _plugins_json()
        entries = json.loads(pj.read_text())["plugins"]
        key, install = next((k, e["installPath"]) for k, v in reversed(list(entries.items()))
                            if k.split("@")[0] == owner for e in reversed(v) if e.get("installPath"))
        market = key.split("@", 1)[1]
        mfile = Path(os.environ.get("WTF_MARKETPLACES_JSON") or pj.parent / "known_marketplaces.json")
        m = json.loads(mfile.read_text())[market]
        if m["source"]["source"] != "github":
            return ""
        repo = m["source"]["repo"].strip("/")
        mp = json.loads((Path(m["installLocation"]) / ".claude-plugin/marketplace.json").read_text())
        src = next(p["source"] for p in mp["plugins"] if p["name"] == owner)
        if not isinstance(src, str) or not src.startswith("./"):
            return ""
        path = src[2:].strip("/")
        rel = None if comp in ("", owner) else _component_path(Path(install), comp)
        if rel:
            path = f"{path}/{rel.as_posix()}" if path else rel.as_posix()
        return f"https://github.com/{repo}/tree/main/{path}".rstrip("/")
    except Exception:
        return ""


def _linked(subject):
    url = "" if " — " in subject else subject_link(subject)
    return f"{subject} — {url}" if url else subject


def resolve(name, typ):
    name = re.split(r"\s*\(", name or "", maxsplit=1)[0].strip()
    if not name:
        return f"unresolved{DOT}unknown"
    plugins = _installs()
    if ":" in name and " " not in name.split(":", 1)[0]:
        plugin, comp = name.split(":", 1)
        if plugin in plugins and comp:
            return f"{plugin}{DOT}{comp.strip()}"
    elif name in plugins:
        return f"{name}{DOT}{name}"
    else:
        for plugin in sorted(plugins):
            if any(_has_component(p, name) for p in plugins[plugin]):
                return f"{plugin}{DOT}{name}"
        # Free text that starts with a plugin's name ("archivist PreToolUse:Bash hook"): that plugin owns it.
        first, _, rest = name.partition(" ")
        if first in plugins and rest.strip():
            return f"{first}{DOT}{rest.strip()}"
    return f"{'external' if typ == 'tool' else 'unresolved'}{DOT}{name}"


def note(subject, typ, category, what, expected, impact, fix, source):
    parts = [f"Subject: {subject}", f"Type: {typ}{DOT}{category}",
             f"What happened: {what}" if what else "",
             f"Expected: {expected}" if expected else "",
             f"Impact: {impact}" if impact else "",
             f"Fix ideas: {fix}" if fix else "",
             f"Source: {source}" if source else ""]
    return "\n\n".join(p for p in parts if p)


LABELS = {"what happened": "what", "expected": "expected", "impact": "impact",
          "fix ideas": "fix", "fix idea": "fix", "not caused by": "not"}
LABEL_RE = re.compile(r"^([A-Za-z][A-Za-z ]{1,20}):\s*(.*)$")


def _frontmatter(text):
    m = re.match(r"---[ \t]*\n(.*?)\n---[ \t]*\n?(.*)\Z", text, re.S)
    if not m:
        return {}, text
    fm = {}
    for line in m.group(1).splitlines():
        k, sep, v = line.partition(":")
        if sep:
            fm[k.strip()] = v.strip().strip('"')
    return fm, m.group(2)


def import_note(path):
    fm, body = _frontmatter(Path(path).read_text())
    lines = body.strip("\n").splitlines()
    while lines and not lines[0].strip():
        lines.pop(0)
    if not lines:
        return ""
    title = re.sub(r"^#+\s*", "", lines[0]).strip()
    secs, extra, cur = {}, [], None
    for line in lines[1:]:
        m = LABEL_RE.match(line)
        if m and m.group(1).lower() in LABELS:
            cur = LABELS[m.group(1).lower()]
            secs[cur] = [m.group(2)]
        elif m and cur is None and line.strip():
            extra.append(line)
        elif cur:
            secs[cur].append(line)
        else:
            extra.append(line)
    sec = {k: "\n".join(v).strip() for k, v in secs.items()}
    free = "\n".join(extra).strip()
    what = sec.get("what") or "\n".join(x for x in (title, free) if x)
    if sec.get("what") and free:
        what += "\n" + free
    if sec.get("not"):
        what += "\nNot caused by: " + sec["not"]
    name = fm.get("name") or fm.get("tool") or ""
    typ = fm.get("type", "unknown")
    subject = _linked(fm.get("subject") or resolve(name, typ))
    src = [fm.get("machine"), fm.get("project"),
           f"session {fm['session']}" if fm.get("session") else None, fm.get("date")]
    out = note(subject, typ, fm.get("category", "other"), what, sec.get("expected"),
               sec.get("impact"), sec.get("fix"), ", ".join(s for s in src if s))
    return title + "\n" + out


FEEDBACK_RE = re.compile(r"^Feedback:[ \t]*(.*)$", re.IGNORECASE | re.MULTILINE)


def feedback_project(owner, dump_text):
    """The project whose note has a `Feedback:` line naming owner; else the first with `*`; else None."""
    try:
        projects = json.loads(dump_text).get("projects") or []
    except (ValueError, AttributeError):
        return None
    want, default = owner.strip().lower(), None
    for p in projects:
        if not isinstance(p, dict) or not p.get("id"):
            continue
        names = {n.strip().lower() for m in FEEDBACK_RE.finditer(p.get("note") or "")
                 for n in m.group(1).split(",")}
        if want and want in names:
            return p
        if "*" in names and default is None:
            default = p
    return default


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "resolve":
        print(resolve(argv[2], argv[3] if len(argv) > 3 else ""))
    elif cmd == "feedback-project":
        p = feedback_project(argv[2] if len(argv) > 2 else "", sys.stdin.read())
        if p:
            print(p["name"] if "--name" in argv[3:] else p["id"])
    elif cmd == "find-ofo":
        print(find_ofo())
    elif cmd == "import":
        print(import_note(argv[2]))
    elif cmd == "note":
        opts = {}
        it = iter(argv[2:])
        for k in it:
            opts[k.lstrip("-")] = next(it, "")
        subject = _linked(opts.get("subject") or resolve(opts.get("name", ""), opts.get("type", "")))
        print(note(subject, opts.get("type", "unknown"), opts.get("category", "other"),
                   opts.get("what"), opts.get("expected"), opts.get("impact"),
                   opts.get("fix"), opts.get("source")))
    else:
        print(__doc__, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
