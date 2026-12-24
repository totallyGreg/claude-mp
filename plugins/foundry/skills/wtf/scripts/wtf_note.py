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

Env: WTF_PLUGINS_JSON (installed_plugins.json path; default ~/.claude/plugins/installed_plugins.json)
"""
import json
import os
import re
import sys
from pathlib import Path

DOT = " · "


def _installs():
    """{plugin name: [installPath, ...]} from installed_plugins.json (empty on any problem)."""
    path = os.environ.get("WTF_PLUGINS_JSON") or str(
        Path.home() / ".claude/plugins/installed_plugins.json")
    try:
        data = json.loads(Path(path).read_text())
        out = {}
        for key, entries in data["plugins"].items():
            paths = [Path(e["installPath"]) for e in entries if e.get("installPath")]
            out.setdefault(key.split("@")[0], []).extend(paths)
        return out
    except Exception:
        return {}


def _has_component(root, name):
    cands = [root / "skills" / name, root / "agents" / f"{name}.md",
             root / "commands" / f"{name}.md", root / "bin" / name, root / "scripts" / name]
    cands += list(root.glob(f"skills/*/scripts/{name}"))
    return any(c.exists() for c in cands)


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
    subject = fm.get("subject") or resolve(name, typ)
    src = [fm.get("machine"), fm.get("project"),
           f"session {fm['session']}" if fm.get("session") else None, fm.get("date")]
    out = note(subject, typ, fm.get("category", "other"), what, sec.get("expected"),
               sec.get("impact"), sec.get("fix"), ", ".join(s for s in src if s))
    return title + "\n" + out


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "resolve":
        print(resolve(argv[2], argv[3] if len(argv) > 3 else ""))
    elif cmd == "import":
        print(import_note(argv[2]))
    elif cmd == "note":
        opts = {}
        it = iter(argv[2:])
        for k in it:
            opts[k.lstrip("-")] = next(it, "")
        subject = opts.get("subject") or resolve(opts.get("name", ""), opts.get("type", ""))
        print(note(subject, opts.get("type", "unknown"), opts.get("category", "other"),
                   opts.get("what"), opts.get("expected"), opts.get("impact"),
                   opts.get("fix"), opts.get("source")))
    else:
        print(__doc__, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
