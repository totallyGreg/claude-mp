#!/usr/bin/env python3
"""Export OmniFocus reference docs from the installed app bundle (read-only, no OmniFocus call).

Writes references/installed/{api,change-logs,help-chapters,shortcuts-actions}.md, each headed by the
app version and build, plus omnifocus.d.ts (full TypeScript signatures from `ofo api`, which asks the
running OmniFocus 4.9+ through the Attache plug-in; the one part that needs OmniFocus running).
Prints a per-file line diff against the previous export; silent if unchanged.
"""
import argparse, difflib, html, json, plistlib, re, subprocess, sys
from pathlib import Path

BUNDLE_ID = "com.omnigroup.OmniFocus4"
FRAMEWORKS = ["OmniJS", "OmniFocusModel", "OODataTypes", "OmniStyle", "OmniFocusUI"]
DEFAULT_OUT = Path(__file__).resolve().parent.parent / "references" / "installed"


def find_app() -> Path:
    out = subprocess.run(["mdfind", f"kMDItemCFBundleIdentifier == '{BUNDLE_ID}'"],
                         capture_output=True, text=True, check=True).stdout.split("\n")
    apps = [Path(p) for p in out if p.endswith(".app")]
    if not apps:
        sys.exit(f"OmniFocus ({BUNDLE_ID}) not found via mdfind")
    return apps[0]


def load_strings(path: Path) -> dict:
    return plistlib.loads(subprocess.run(["plutil", "-convert", "xml1", "-o", "-", str(path)],
                                         capture_output=True, check=True).stdout)


OFO = Path(__file__).resolve().parent / "ofo"


def declarations_dts(header_line: str) -> str:
    """Full API signatures from `ofo api`; raises RuntimeError with the reason when unavailable."""
    r = subprocess.run([str(OFO), "api"], capture_output=True, text=True)
    if r.returncode != 0 or not r.stdout.strip():
        raise RuntimeError((r.stdout or r.stderr).strip()[:300] or "ofo api returned nothing")
    # OmniFocus stamps "// Generated on <time>" on every call; drop it so a rerun is byte-identical.
    body = "".join(l for l in r.stdout.splitlines(keepends=True) if not l.startswith("// Generated on "))
    return header_line + "\n" + body


def clean(text: str) -> str:
    return " ".join(text.split())


def api_md(contents: Path, header: str) -> str:
    out = [header, "# OmniFocus Omni Automation API (installed app)", "",
           "Source: `*-Interfaces.strings` in the app bundle. Class and member names with descriptions;",
           "the bundle has no signatures. For argument and return types see `omnifocus.d.ts` in this folder",
           "(or run `ofo api [filter]`). Constructors appear under `<Class>Constructor`; `OJS` prefixes are internal names.", ""]
    files = {fw: next(contents.glob(f"Frameworks/{fw}.framework/Versions/A/Resources/{fw}-Interfaces.strings"), None)
             for fw in FRAMEWORKS}
    files["OmniFocus"] = contents / "Resources/OmniFocus-Interfaces.strings"
    for fw, path in files.items():
        if not path or not path.exists():
            continue
        data = load_strings(path)
        classes: dict[str, dict[str, str]] = {}
        for key in sorted(data):
            cls, _, member = key.partition(".")
            classes.setdefault(cls, {})[member] = clean(data[key])
        out += [f"## {fw}", ""]
        for cls, members in classes.items():
            out += [f"### {cls}", ""]
            if members.get(""):
                out += [members[""], ""]
            out += [f"- `{m}`" + (f": {d}" if d else "") for m, d in members.items() if m]
            out.append("")
    return "\n".join(out)


def changelogs_md(contents: Path, header: str) -> str:
    out = [header, "# Omni Automation change logs (installed app)", ""]
    for fw in ["OmniJS", "OmniFocusModel", "OmniStyle"]:
        for p in contents.glob(f"Frameworks/{fw}.framework/Versions/A/Resources/OJSReleaseNotes.md"):
            out += [f"## {fw}", "", p.read_text().strip(), ""]
    return "\n".join(out)


def help_md(contents: Path, header: str) -> str:
    out = [header, "# OmniFocus manual chapters (installed app)", "",
           f"Folder: `Contents/Resources/en.lproj/OmniFocus Help/` (inside the app bundle).", "",
           "| File | Title |", "|---|---|"]
    for p in sorted((contents / "Resources/en.lproj/OmniFocus Help").glob("*.html")):
        m = re.search(r"<title>(.*?)</title>", p.read_text(errors="replace"), re.S)
        out.append(f"| {p.name} | {clean(html.unescape(m.group(1))) if m else ''} |")
    return "\n".join(out) + "\n"


def shortcuts_md(contents: Path, header: str) -> str:
    rows = {}
    for p in sorted(contents.rglob("extract.actionsdata")):
        for ident, a in json.loads(p.read_text()).get("actions", {}).items():
            params = ", ".join(q["name"] + ("?" if q.get("isOptional") else "") for q in a.get("parameters", []))
            title = a.get("title", {}).get("key", ident)
            bg = "no" if a.get("openAppWhenRun") else "yes"
            rows[ident] = f"| {ident} | {title} | {params or '-'} | {bg} |"
    out = [header, "# Shortcuts / App Intents actions (installed app)", "",
           "`?` marks an optional parameter. Background = runs without bringing OmniFocus forward.", "",
           "| Action | Title | Parameters | Runs in background |", "|---|---|---|---|"]
    return "\n".join(out + [rows[k] for k in sorted(rows)]) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--app", type=Path, help="OmniFocus.app path (default: found via mdfind)")
    args = ap.parse_args()
    app = args.app or find_app()
    contents = app / "Contents"
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    version, build = info["CFBundleShortVersionString"], info["CFBundleVersion"]
    header = f"<!-- Generated by scripts/export_installed_reference.py from OmniFocus {version} (build {build}). Do not edit; rerun `mise run attache:of-reference`. -->\n\n**OmniFocus {version}, build {build}**\n"
    outputs = {"api.md": api_md(contents, header), "change-logs.md": changelogs_md(contents, header),
               "help-chapters.md": help_md(contents, header), "shortcuts-actions.md": shortcuts_md(contents, header)}
    dts_error = None
    try:
        outputs["omnifocus.d.ts"] = declarations_dts(
            f"// Generated by scripts/export_installed_reference.py from OmniFocus {version} (build {build}) via `ofo api`. Do not edit; rerun `mise run attache:of-reference`.")
    except RuntimeError as e:
        dts_error = str(e)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, text in outputs.items():
        text = text.rstrip("\n") + "\n"
        path = args.out / name
        old = path.read_text() if path.exists() else None
        if old == text:
            continue
        if old is None:
            print(f"{name}: new ({len(text.splitlines())} lines)")
        else:
            d = list(difflib.unified_diff(old.splitlines(), text.splitlines(), lineterm="", n=0))
            add = sum(1 for l in d if l.startswith("+") and not l.startswith("+++"))
            rem = sum(1 for l in d if l.startswith("-") and not l.startswith("---"))
            print(f"{name}: +{add} -{rem}")
            for l in [l for l in d if l[0] in "+-" and l[:3] not in ("+++", "---")][:15]:
                print("  " + l[:140])
        path.write_text(text)
    if dts_error:
        sys.exit(f"omnifocus.d.ts not updated (kept the previous file): {dts_error}\n"
                 "Needs OmniFocus 4.9+ running with the current Attache plug-in installed (`ofo stats` shows plug-in staleness).")


if __name__ == "__main__":
    main()
