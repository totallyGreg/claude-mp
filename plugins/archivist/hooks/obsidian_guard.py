#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
PreToolUse guard for Bash: stops destructive vault operations that permission rules can't
match reliably (a `*` in the middle of a rule spans one token, so argument order defeats it).

- obsidian delete, eval, dev:cdp           -> deny, except K-Plex API calls of an exact shape:
    obsidian vault=<config vault> eval code=JSON.stringify(window.kplexApi.v1.<read>({...}))
    or the documented async form (async()=>JSON.stringify(await window.kplexApi.v1.<m>({...})))().
    The argument must be plain data (keys, JSON strings, numbers, true/false/null, [], {}).
    Reads and previews defer to the normal permission flow; applyOntologyConfiguration asks.
- obsidian create ... overwrite            -> deny (use `vault-write apply`)
- obsidian create/append/prepend/property:set/property:remove/task <update>
    without an explicit path=              -> deny (a missing or mistyped target acts on
                                              whatever note is open in Obsidian)
    without vault=<config vault name>      -> deny. It must come before the subcommand: the CLI
      before the subcommand                   silently ignores a vault= after it and acts on the
                                              cwd's vault or the focused one (daily:* too)
    with path= outside the write zones     -> deny
- templater:create-from-template file=…   -> the same vault= rule, and file= zone-checked
- quickadd:run / quickadd:run-template     -> vars.path zone-checked when given, else ask
- any of these with vault="Obsidian Sandbox", or a vault in the user's full_access_vaults -> checked against that
    vault instead: every folder but the dot-folders is a zone (vault-write's --vault)
- whatever shows itself in Obsidian: open, daily, tab:open, search:open, …, an `open`/`newtab` flag, a
    vault that isn't open, macOS `open obsidian://…` -> ask, any subagent -> deny. It takes the user's focus
- obsidian move/rename/command/template:insert/history:restore/sync:restore,
  base:create, plugin and theme installs   -> ask (move/rename warn when Obsidian won't
                                              update links on its own: it would wait on a dialog)
- obsidian move/rename by an archivist role -> the source and destination are zone-checked against the
                                              role's zones (out of zone: deny; the source may instead be in move_source_zones); other callers get the
                                              ask above plus a warning when the destination is outside
- any command that writes ~/.config/archivist (the zone config), by any caller -> deny. It is user-only:
  an agent must not widen its own zones. Reads stay allowed (write_rules.py)
- any other command that writes into the vault or the Sandbox Vault (redirect, tee, cp/mv/rm, sed -i, find -delete, git
  checkout, a script that names the vault path) from a non-role caller -> ask (write_rules.py)
- obsidian read (path= or file=) or a shell reader (cat, head, grep, sed, < …) of a note in
  untrusted_zones, main session -> ask, subagents (payload has agent_id) -> deny (raw web clippings; write_rules.py). Missing key: no change

Archivist agents (agent_type archivist:archivist = curator, archivist:archivist-architect =
architect) get their role's zones (vault-write's role_zones) and a closed list in every vault Obsidian knows:
- allowed: obsidian, vault-write, and scripts inside this plugin (run directly, by python or uv run)
- anything else is denied if it runs from a working directory in the vault (the payload's cwd,
  then any `cd` in the command) or names a path into it, including redirection targets
- denied outright: $(…) and backticks, an ARCHIVIST_ROLE= or --role naming another role, and a
  shell variable the guard can't expand in a non-archivist command
- obsidian delete asks (to the trash); delete permanent is denied
Other callers (the user's own session) keep the rules above unchanged.

Wrappers (timeout, env, nice, nohup, command, exec, sudo, xargs, time) and `sh|bash|zsh -c`
are unwrapped before matching. Prints a hookSpecificOutput decision, or nothing to defer to
the normal permission flow.
"""

import json
import os
import re
import shutil
import shlex
import sys
import unicodedata
import importlib.util
from importlib.machinery import SourceFileLoader
from pathlib import Path, PurePosixPath

OPERATORS = {";", "&", "&&", "|", "||", "\n", "(", ")"}
OBSIDIAN = {"obsidian", "obsidian-cli"}
# The real Obsidian CLI binaries, trusted by realpath (a program merely named `obsidian` is not).
# Override on other machines with ARCHIVIST_OBSIDIAN_BINS (colon-separated paths); it replaces these.
OBSIDIAN_BINS = ("/opt/homebrew/bin/obsidian",
                 "~/Applications/Comm/Written/Obsidian.app/Contents/MacOS/obsidian",
                 "~/Applications/Comm/Written/Obsidian.app/Contents/MacOS/obsidian-cli",
                 "/Applications/Obsidian.app/Contents/MacOS/obsidian",
                 "/Applications/Obsidian.app/Contents/MacOS/obsidian-cli")
SHELLS = {"sh", "bash", "zsh"}
WRAPPERS = {"timeout", "env", "nice", "nohup", "command", "exec", "sudo", "xargs", "time"}
# Wrapper options that take a separate value (`nice -n 5`, `xargs -I {}`, `sudo -u bob`)
VALUE_OPTS = {"-n", "-I", "-L", "-P", "-d", "-s", "-E", "-u", "-g", "-k"}
DENY = {
    "delete": "obsidian delete is blocked by the archivist guard; delete notes yourself in Obsidian.",
    "eval": "obsidian eval runs arbitrary JavaScript in the vault and bypasses every write rule; it is blocked by the archivist guard.",
    "dev:cdp": "obsidian dev:cdp drives the app through DevTools and bypasses every write rule; it is blocked by the archivist guard.",
}
ASK = {
    "move": "obsidian move renames a note and rewrites links; confirm the move.",
    "rename": "obsidian rename renames a note and rewrites links; confirm the rename.",
    "command": "obsidian command runs an arbitrary Obsidian command (some delete or edit the open note); confirm.",
    "template:insert": "obsidian template:insert writes into whatever note is open in Obsidian; confirm.",
    "base:create": "obsidian base:create writes a new note where the base decides, outside the zone check; confirm.",
    "history:restore": "obsidian history:restore replaces a note with an older version; confirm.",
    "sync:restore": "obsidian sync:restore replaces a note with a Sync version; confirm.",
    "plugin:install": "Installing an Obsidian plugin runs third-party code in the vault; confirm.",
    "plugin:uninstall": "Uninstalling an Obsidian plugin removes its settings; confirm.",
    "theme:install": "Installing an Obsidian theme changes vault config; confirm.",
    "theme:uninstall": "Uninstalling an Obsidian theme changes vault config; confirm.",
}
# Subcommands that show something in Obsidian, and the flags that do so on another subcommand.
SHOWS = {"open", "daily", "tab:open", "search:open", "history:open", "sync:open", "reload", "restart",
         "devtools", "dev:mobile"}
SHOW_FLAGS = {"open", "newtab"}
OBSIDIAN_APP = {"obsidian", "obsidian.app", "md.obsidian"}  # `open -a` / `open -b`
FOCUS_ASK = ("this shows something in Obsidian and takes the user's focus. Reading and writing don't need it: use "
             "obsidian read / append / property:set, or `vault-write`; confirm only if the user asked to see it.")
FOCUS_DENY = ("Archivist policy: a subagent never opens anything in Obsidian; it takes the user's focus. Use obsidian "
              "read / append / property:set, or `vault-write` (`--sandbox` for the Sandbox Vault), and give the user a "
              "link to open.")
KPLEX_READS = {
    "capabilities", "status", "coverage", "ontology", "ontologyGuide", "search", "node", "neighbors",
    "evidence", "ontologyDocuments", "inspectOntologyOccurrences", "previewOntologyConfiguration",
}
KPLEX_ASK = {"applyOntologyConfiguration": "K-Plex applyOntologyConfiguration saves a previewed ontology "
             "change to K-Plex's settings; confirm the reviewed preview."}
_CALL = r"window\.kplexApi\.v1\.([A-Za-z]+)\((.*)\)"
KPLEX_SYNC = re.compile(rf"JSON\.stringify\({_CALL}\)", re.S)
KPLEX_ASYNC = re.compile(rf"\(async\(\)=>JSON\.stringify\(await {_CALL}\)\)\(\)", re.S)
# Plain data only: JSON strings, numbers, literals, punctuation, and bare keys (checked below)
DATA_TOKEN = re.compile(r'\s+|"(?:[^"\\\x00-\x1f]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"'
                        r"|-?\d+(?:\.\d+)?|true|false|null|[{}\[\],:]|[A-Za-z_][A-Za-z0-9_]*")
WRITES = {"create", "append", "prepend", "property:set", "property:remove"}
TEMPLATER_CREATE = "templater:create-from-template"
PLUGIN_WRITES = {TEMPLATER_CREATE, "quickadd:run", "quickadd:run-template"}
# The archivist's agents, by hook agent_type (Pi's guard.ts sends the same names).
ROLES = {"archivist:archivist": "curator", "archivist:archivist-architect": "architect"}
PLUGIN = Path(__file__).resolve().parent.parent
UV_VALUE_OPTS = {"--with", "--with-requirements", "--with-editable", "--python", "-p", "--project",
                 "--directory", "--from", "--index", "--extra", "--group", "--env-file"}
TASK_UPDATES = {"toggle", "done", "todo"}
DAILY_WRITES = {"daily:append", "daily:prepend"}


def load_vault_write():
    try:
        path = str(Path(__file__).resolve().parent.parent / "bin" / "vault-write")
        loader = SourceFileLoader("vault_write", path)
        spec = importlib.util.spec_from_loader("vault_write", loader)
        vw = importlib.util.module_from_spec(spec)
        loader.exec_module(vw)
        return vw, vw.load_config()
    except Exception:
        return None, None


def segments(command: str) -> list[list[str]]:
    """Split into simple commands, respecting quotes (an operator inside quotes stays literal)."""
    lex = shlex.shlex(command.replace("\n", " ; "), posix=True, punctuation_chars=True)
    lex.whitespace_split = True
    out, cur = [], []
    try:
        for tok in lex:
            if tok in OPERATORS or (tok and set(tok) <= set(";&|()")):  # an empty "" argument is not an operator
                out.append(cur)
                cur = []
            else:
                cur.append(tok)
    except ValueError:  # unbalanced quotes: fall back to whitespace tokens of the whole command
        return [command.split()]
    out.append(cur)
    return [c for c in out if c]


HEREDOC = re.compile(r"<<-?\s*(['\"])(\w+)\1")
# A heredoc fed to one of these is code, not text: keep its body so it is checked.
CODE_RUNNERS = re.compile(r"(ba|z)?sh|python3?(\.\d+)?|node|perl|ruby|osascript|uv|uvx|deno|bun")


def strip_quoted_heredocs(command: str) -> str:
    """Drop the bodies of quoted heredocs (<<'EOF'): the shell neither expands nor runs them, so
    note text with backticks or `rm` in it isn't mistaken for commands. A body fed to a shell or
    interpreter stays, because there it is code."""
    lines, out, i = command.split("\n"), [], 0
    while i < len(lines):
        line = lines[i]
        out.append(line)
        i += 1
        for m in HEREDOC.finditer(line):
            head = re.split(r"[;&|(]", line[: m.start()])[-1].split()
            head = unwrap(head)
            if head and CODE_RUNNERS.fullmatch(os.path.basename(head[0])):
                continue
            while i < len(lines) and lines[i].lstrip("\t") != m.group(2):
                i += 1
            i += 1  # the terminator line
    return "\n".join(out)


def unwrap(toks: list[str]) -> list[str]:
    """Strip leading VAR=value assignments and wrapper commands with their options."""
    while toks:
        if re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", toks[0]):
            toks = toks[1:]
            continue
        prog = os.path.basename(toks[0])
        if prog not in WRAPPERS:
            return toks
        toks = toks[1:]
        while toks and (toks[0].startswith("-") or re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", toks[0])):
            toks = toks[2:] if toks[0] in VALUE_OPTS else toks[1:]
        if prog == "timeout" and toks:  # the duration
            toks = toks[1:]
    return toks


def kv(args: list[str]) -> dict[str, str]:
    return dict(a.split("=", 1) for a in args if "=" in a)


def _vault_key(name: str) -> str:
    """Obsidian matches vault names case-insensitively; macOS may hand us NFD."""
    return unicodedata.normalize("NFC", name).casefold()


def vault_first(sub: str, vault: str | None, cfg) -> tuple[str, str] | None:
    """`vault` is the vault= given before the subcommand (the only place the CLI reads it)."""
    if cfg and _vault_key(vault or "") != _vault_key(cfg["root"].name):
        return "deny", (f"Archivist policy: start the command with obsidian vault=\"{cfg['root'].name}\" {sub} …. "
                        "Without it, or with vault= after the subcommand (which the CLI silently ignores), "
                        "it writes to the working directory's vault or whichever vault is focused in Obsidian.")
    return None


def vault_roots(vw, cfg, role: str | None) -> list[Path]:
    """The vaults a direct write is checked in. For a role, every vault Obsidian knows; for other callers the
    configured one and the Sandbox Vault, since another vault may be a folder they rightly work in (a repo)."""
    if not cfg:
        return []
    others = [v for v in vw.obsidian_vaults() if role or v.name == vw.SANDBOX]
    return list(dict.fromkeys([cfg["root"], *others]))


def config_for(vault: str | None, vw, cfg):
    """The config a call is checked against: the named vault's when the user opened it to agents (the Sandbox Vault,
    full_access_vaults), else the configured one's."""
    if cfg and vault:
        try:
            return vw.load_config(vault)
        except vw.Refused:
            pass  # not listed, or not a vault Obsidian knows: the usual vault= rule refuses it
    return cfg


def takes_focus(sub: str, args: list[str], vault: str | None, vw) -> bool:
    """Would this `obsidian` call show something, or open a vault that is closed (Obsidian focuses it)?"""
    if sub in SHOWS or SHOW_FLAGS & set(args):
        return True
    return bool(vault and vw) and any(_vault_key(root.name) == _vault_key(vault) and not is_open
                                      for root, is_open in vw.obsidian_vaults().items())


def zone_check(sub: str, target: str, vw, cfg, role: str | None) -> tuple[str, str] | None:
    """Is vault path `target` inside the caller's zones? A role gets its own zones (vault-write's
    role_zones); without a role, the union of all zones."""
    if vw is None:
        return "ask", f"obsidian {sub} writes to {target}, but no archivist config was found to check write zones; confirm."
    try:
        _, rel = vw.resolve_note(cfg, target)
    except Exception as e:
        return "deny", f"Archivist policy: {e}"
    zones = vw.role_zones(cfg, role) if role else cfg["zones"]
    if not vw.in_zone(rel, zones):
        whose = f"the {role}'s write zones" if role else "the configured write zones"
        return "deny", f"Archivist policy: {rel} is outside {whose} ({', '.join(zones) or 'none'})."
    return None


def check_write(sub: str, args: list[str], vault: str | None, vw, cfg, role: str | None = None) -> tuple[str, str] | None:
    params = kv(args)
    if sub == "task" and not (TASK_UPDATES & set(args) or "status" in params):
        return None  # a read
    if d := vault_first(sub, vault, cfg):
        return d
    if sub in DAILY_WRITES or (sub == "task" and "daily" in args):
        return None  # the daily note: Obsidian resolves the path
    target = params.get("path", "")
    if sub == "task" and not target:
        target = params.get("ref", "").rsplit(":", 1)[0]
    if not target:
        return "deny", (f"Archivist policy: obsidian {sub} needs an explicit path= (exact vault path). "
                        "Without it, or with a mistyped parameter, the CLI writes to whatever note is open in Obsidian.")
    return zone_check(sub, target, vw, cfg, role)


def check_plugin_write(sub: str, args: list[str], vault: str | None, vw, cfg, role: str | None) -> tuple[str, str] | None:
    """Writes registered by Templater and QuickAdd: zone-check the target when the command names it."""
    if d := vault_first(sub, vault, cfg):
        return d
    params = kv(args)
    if sub == TEMPLATER_CREATE:
        if not params.get("file"):
            return "deny", f"Archivist policy: obsidian {sub} needs file= (the new note's vault path)."
        return zone_check(sub, params["file"], vw, cfg, role)
    try:  # QuickAdd: a choice like logEntries is told its target in vars.path
        target = json.loads(params.get("vars", "{}")).get("path")
    except (json.JSONDecodeError, AttributeError):
        target = None
    if isinstance(target, str) and target:
        return zone_check(sub, target, vw, cfg, role)
    return "ask", (f"obsidian {sub} writes wherever the QuickAdd choice or template decides, which the guard "
                   "can't zone-check; confirm. (Pass the target as vars.path to have it checked.)")


def links_auto_update(cfg) -> bool:
    """Settings → Files and links → Automatically update internal links. Obsidian leaves the key
    out of app.json until it's switched on, so a missing key means off."""
    try:
        return json.loads((cfg["root"] / ".obsidian" / "app.json").read_text()).get("alwaysUpdateLinks") is True
    except (OSError, ValueError, TypeError, KeyError):
        return False


def plain_data(arg: str) -> bool:
    """True when `arg` is empty or a JS literal of plain data: no calls, no identifiers as values."""
    tokens, pos = [], 0
    while pos < len(arg):
        m = DATA_TOKEN.match(arg, pos)
        if not m:
            return False
        if not m.group().isspace():
            tokens.append(m.group())
        pos = m.end()
    depth = 0
    for i, t in enumerate(tokens):
        if t in "{[":
            depth += 1
        elif t in "}]":
            depth -= 1
            if depth < 0:
                return False
        elif re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", t) and t not in ("true", "false", "null"):
            # a bare identifier is only allowed as an object key: `{key:` or `,key:`
            if not (0 < i < len(tokens) - 1 and tokens[i - 1] in "{," and tokens[i + 1] == ":"):
                return False
    return depth == 0 and (not tokens or tokens[0] == "{")


REDIRECT = re.compile(r"[<>&]*[<>][<>&]*")  # >, >>, <, >&, &>, 2> once split by shlex


def strip_redirects(args: list[str]) -> list[str]:
    """Drop shell redirections (`2>&1`, `> out.json`): they change where output goes, not the call."""
    out, i = [], 0
    while i < len(args):
        if REDIRECT.fullmatch(args[i]):
            if out and out[-1].isdigit():  # the fd number of `2>&1`
                out.pop()
            i += 2  # the operator and its target
            continue
        out.append(args[i])
        i += 1
    return out


def check_kplex(args: list[str], vault: str | None, cfg) -> tuple[str, str] | None:
    """`obsidian eval` is denied unless it is one K-Plex API call of an exact shape."""
    args = strip_redirects(args)
    code = args[0][len("code="):] if len(args) == 1 and args[0].startswith("code=") else None
    if code and ("$" in code or "`" in code):
        # The guard sees the text before the shell expands it: `$(…)`, `${…}` or backticks inside a
        # double-quoted code= would be replaced by arbitrary text that then runs as JavaScript.
        return "deny", ("Archivist policy: K-Plex eval code must not contain $ or backticks; the shell "
                        "would expand them after this check. Single-quote the code= argument.")
    m = code and (KPLEX_SYNC.fullmatch(code) or KPLEX_ASYNC.fullmatch(code))
    method = m.group(1) if m else None
    if not m or not plain_data(m.group(2)) or (method not in KPLEX_READS and method not in KPLEX_ASK):
        return "deny", DENY["eval"] + " Only single K-Plex API calls of the documented shape are allowed (see kplex-ontology.md)."
    if cfg and _vault_key(vault or "") != _vault_key(cfg["root"].name):
        return "deny", (f"Archivist policy: start K-Plex calls with obsidian vault=\"{cfg['root'].name}\" eval …, "
                        "so they reach the configured vault.")
    if method in KPLEX_ASK:
        return "ask", KPLEX_ASK[method]
    return None


def moved_paths(sub: str, params: dict[str, str]) -> list[str]:
    """[source, destination] vault paths of an `obsidian move` (path=, to=) or `rename` (path=, name=);
    [] when a part is missing (a file=<name> link can't be zone-checked)."""
    path = params.get("path", "").lstrip("/")
    if sub == "move" and path and params.get("to"):
        to = params["to"].strip("/")
        return [path, to if to.endswith(".md") else (PurePosixPath(to) / os.path.basename(path)).as_posix()]
    if sub == "rename" and path and params.get("name"):
        name = params["name"] if os.path.splitext(params["name"])[1] else params["name"] + os.path.splitext(path)[1]
        return [path, Path(path).with_name(name).as_posix()]
    return []


def is_move_source(path: str, vw, cfg, role: str) -> bool:
    try:
        return vw.move_source_ok(cfg, vw.resolve_note(cfg, path)[1], role)
    except Exception:
        return False  # zone_check reports it


def move_zone_problem(sub: str, args: list[str], vw, cfg, role: str | None) -> str | None:
    """Why a move or rename leaves the write zones, or None. A role needs both ends spelled out and
    inside its zones; for other callers the answer only becomes a warning on the ask."""
    paths = moved_paths(sub, kv(args))
    if not paths:
        return (f"Archivist policy: obsidian {sub} needs path= and {'to=' if sub == 'move' else 'name='} so the "
                "zones can be checked (a file= name can't be)." if role else None)
    if vw is None:
        return None
    for n, p in enumerate(paths):
        if n == 0 and role and cfg.get("move_sources") and is_move_source(p, vw, cfg, role):
            continue  # a move-source zone may be left, never written into
        d = zone_check(sub, p, vw, cfg, role)
        if d and d[0] == "deny":
            return d[1]
    return None


def check_obsidian(rest: list[str], vw, cfg, role: str | None = None) -> tuple[str, str] | None:
    i = next((k for k, t in enumerate(rest) if "=" not in t), None)  # skip vault=… style options
    sub, args = (rest[i], rest[i + 1:]) if i is not None else ("", [])
    vault = kv(rest[:i] if i is not None else rest).get("vault")
    if sub == "eval":
        return check_kplex(args, kv(rest[:i]).get("vault"), cfg)
    if sub == "delete" and role:
        if "permanent" in args:
            return "deny", "Archivist policy: obsidian delete permanent skips Obsidian's trash; delete to the trash instead."
        return "ask", "obsidian delete moves a note to Obsidian's trash; confirm the delete."
    cfg = config_for(vault, vw, cfg)
    if sub in DENY:
        return "deny", DENY[sub]
    if sub == "create" and "overwrite" in args:
        return "deny", "obsidian create … overwrite is blocked by the archivist guard; use `vault-write apply --base <hash>`."
    if takes_focus(sub, args, vault, vw):
        return "ask", FOCUS_ASK
    if sub == "read" and cfg:
        from write_rules import untrusted_cli_read  # lazy: write_rules imports this module
        return untrusted_cli_read(kv(args), cfg)
    if sub in ("move", "rename") and cfg:
        problem = move_zone_problem(sub, args, vw, cfg, role)
        if problem and role:
            return "deny", problem
        warning = f" Warning: {problem}" if problem else ""
        if not links_auto_update(cfg):
            return "ask", (ASK[sub] + warning + " Settings → Files and links → Automatically update internal links is off, so "
                           "Obsidian will ask about link updates in a dialog and the command waits until someone answers.")
        return "ask", ASK[sub] + warning
    if sub in ASK:
        return "ask", ASK[sub]
    if sub in WRITES or sub in DAILY_WRITES or sub == "task":
        return check_write(sub, args, vault, vw, cfg, role)
    if sub in PLUGIN_WRITES:
        return check_plugin_write(sub, args, vault, vw, cfg, role)
    return None


def cli_targets(rest: list[str], vw, cfg) -> list[str]:
    """Vault paths an allowed `obsidian` call writes, moves or deletes, for the ledger
    (`vault-write audit`). Paths a QuickAdd choice picks itself aren't known and aren't listed."""
    i = next((k for k, t in enumerate(rest) if "=" not in t), None)
    if i is None or not cfg:
        return []
    sub, args = rest[i], rest[i + 1:]
    params = kv(args)
    path = params.get("path", "").lstrip("/")
    if sub in DAILY_WRITES or (sub == "task" and "daily" in args):
        today = (vw.daily_notes(cfg["root"]) or {}).get("today")
        return [today] if today else []
    if sub in WRITES or sub == "task" or sub == "delete":
        return [path or params.get("ref", "").rsplit(":", 1)[0]]
    if sub == TEMPLATER_CREATE:
        return [params.get("file", "").lstrip("/")]
    if sub in ("quickadd:run", "quickadd:run-template"):
        try:
            target = json.loads(params.get("vars", "{}")).get("path")
        except (json.JSONDecodeError, AttributeError):
            target = None
        return [target.lstrip("/")] if isinstance(target, str) and target else []
    if sub in ("move", "rename"):
        return moved_paths(sub, params)
    return []


def record_cli_writes(targets: list[tuple[Path, str]], vw) -> None:
    for root, rel in dict.fromkeys(t for t in targets if t[1]):
        vw.record(root, {"via": "obsidian", "path": vw.nfc(rel)})


def _inside(p: Path, root: Path) -> bool:
    return p == root or root in p.parents


def _expand(tok: str) -> str:
    """The plugin root is known even when the hook's environment doesn't carry it."""
    for var in ("${CLAUDE_PLUGIN_ROOT}", "$CLAUDE_PLUGIN_ROOT"):
        tok = tok.replace(var, str(PLUGIN))
    return os.path.expanduser(os.path.expandvars(tok))


# The only plugin code the guard trusts, exact files by realpath. Everything else in the plugin
# directory is untrusted (and write-protected, see write_rules.plugin_decision).
TRUSTED_FILES = ("bin/vault-write",
                 "skills/vault-architect/scripts/analyze_vault.py",
                 "skills/vault-architect/scripts/validate_frontmatter.py",
                 "skills/vault-curator/scripts/check_collection_health.py",
                 "skills/vault-curator/scripts/check_merge_preserved.py",
                 "skills/vault-curator/scripts/check_stale_names.py",
                 "skills/vault-curator/scripts/detect_schema_drift.py",
                 "skills/vault-curator/scripts/extract_section_to_meeting.py",
                 "skills/vault-curator/scripts/find_related.py",
                 "skills/vault-curator/scripts/find_similar_notes.py",
                 "skills/vault-curator/scripts/generate_canvas.py",
                 "skills/vault-curator/scripts/merge_notes.py",
                 "skills/vault-curator/scripts/noise_counts.py",
                 "skills/vault-curator/scripts/redirect_links.py",
                 "skills/vault-curator/scripts/suggest_properties.py")


def plugin_program(toks: list[str], cwd: Path) -> str | None:
    """The trusted archivist program this segment runs (TRUSTED_FILES, by realpath), directly, by python,
    or by `uv run`. A bare `vault-write` is looked up on PATH, so a copy earlier on PATH is not trusted.
    None for anything else, including any other file inside the plugin."""
    args, prog = toks, os.path.basename(toks[0])
    if prog in ("uv", "uvx"):
        args = args[1:]
        if args[:1] == ["run"]:
            args = args[1:]
        while args and args[0].startswith("-"):
            args = args[2:] if args[0] in UV_VALUE_OPTS else args[1:]
    elif re.fullmatch(r"python3?(\.\d+)?", prog):
        args = args[1:]
        while args and args[0].startswith("-"):
            if args[0] in ("-c", "-m"):
                return None  # code given on the command line, not a plugin file
            args = args[1:]
    if not args:
        return None
    word = _expand(args[0])
    if args is toks and "/" not in word:
        found = shutil.which(word)
        p = Path(found) if found else None
    else:
        p = cwd / word
    try:
        real = os.path.realpath(p) if p else None
    except (OSError, ValueError):
        return None
    trusted = {os.path.realpath(PLUGIN / rel) for rel in TRUSTED_FILES}
    return real if real in trusted else None


def trusted_obsidian(tok: str, cwd: Path) -> bool:
    """True when `tok` (a program word) is the real Obsidian CLI: named obsidian and, by realpath,
    one of OBSIDIAN_BINS (or ARCHIVIST_OBSIDIAN_BINS). A bare name is looked up on PATH, so a fake
    `obsidian` earlier on PATH is not trusted. Never executes anything."""
    if os.path.basename(tok).lower() not in OBSIDIAN:
        return False
    word = _expand(tok)
    if "/" in word:
        found = str(cwd / word)
    else:
        found = shutil.which(word)
    if not found:
        return False
    try:
        real = os.path.realpath(found)
        env = os.environ.get("ARCHIVIST_OBSIDIAN_BINS")
        bins = [b for b in env.split(os.pathsep) if b] if env is not None else OBSIDIAN_BINS
        return real in {os.path.realpath(os.path.expanduser(b)) for b in bins}
    except (OSError, ValueError):
        return False


def move_batch_decision(toks: list[str], cwd: Path) -> tuple[str, str] | None:
    """`vault-write move-batch` moves many notes under one snapshot: ask once, not per move.
    A --dry-run changes nothing and passes."""
    real = plugin_program(toks, cwd)
    if not real or not real.endswith(os.path.join("bin", "vault-write")) or "move-batch" not in toks or "--dry-run" in toks:
        return None
    path, count = None, "an unknown number of"
    for i, t in enumerate(toks):
        if t == "--manifest" and i + 1 < len(toks):
            path = toks[i + 1]
        elif t.startswith("--manifest="):
            path = t.split("=", 1)[1]
    if path:
        try:
            count = str(len(json.loads((cwd / _expand(path)).read_text(encoding="utf-8"))))
        except (OSError, ValueError, TypeError):
            pass
    return "ask", (f"vault-write move-batch moves {count} moves from the manifest {path or '(none given)'} "
                   "under one snapshot and rewrites links; confirm once. Use --dry-run to preview.")


def check_role_flag(toks: list[str], role: str) -> tuple[str, str] | None:
    """A role can't run vault-write as another role."""
    for i, t in enumerate(toks):
        val = toks[i + 1] if t == "--role" and i + 1 < len(toks) else t[len("--role="):] if t.startswith("--role=") else None
        if val is not None and val != role:
            return "deny", f"Archivist policy: the {role} can't run vault-write as --role {val}."
    return None


def check_role_shell(toks: list[str], role: str, cwd: Path, roots: list[Path]) -> tuple[str, str] | None:
    """For an archivist role, a command that isn't obsidian, vault-write or an archivist script
    may not touch the vault: not from a working directory inside it, not with a path into it."""
    deny = ("deny", f"Archivist policy: the {role} works on the vault only through `obsidian` and `vault-write` "
            "(and the archivist's scripts), so Obsidian can track every change. Read notes with your read/grep/find "
            "tools; write with `vault-write`; move, rename and set properties with `obsidian`. The Sandbox Vault is no "
            "exception: `vault-write apply --sandbox`, `obsidian vault=\"Obsidian Sandbox\" …`. For another vault: `--vault NAME`.")
    if any(_inside(cwd, root) for root in roots):
        return deny
    # The vault's path inside a longer argument (code for -c, a --flag=… value). A path the code builds
    # at run time can't be seen here; vault-write audit (task 4) is what catches that.
    if any(str(root) in t for t in toks for root in roots):
        return deny
    for tok in toks:  # the program too: a script inside the vault is a path into it
        for part in (tok, tok.split("=", 1)[1] if "=" in tok else None):
            if not part or REDIRECT.fullmatch(part):
                continue
            expanded = _expand(part)
            if "$" in expanded:
                return "deny", (f"Archivist policy: the {role} can't run `{toks[0]}` with a shell variable the guard "
                                f"can't expand ({part}); it might point into the vault. Use the literal path.")
            try:
                target = (cwd / expanded).resolve()
                if any(_inside(target, root) for root in roots):
                    return deny
            except (OSError, RuntimeError, ValueError):
                continue
    return None


def check(command: str, vw, cfg, depth: int = 0, role: str | None = None, cwd: Path | None = None,
          writes: list[tuple[Path, str]] | None = None) -> tuple[str, str] | None:
    """The decision for `command`; `writes` collects the vault paths its `obsidian` calls write."""
    root = cfg["root"] if cfg else None
    cwd = cwd or Path.cwd()
    if depth == 0:  # the whole command, before it is unwrapped; write_rules unwraps it itself
        from write_rules import config_decision, plugin_decision  # lazy: write_rules imports this module
        if decision := config_decision(command, cwd) or plugin_decision(command, cwd):
            return decision
    command = strip_quoted_heredocs(command)
    # Command substitution runs a command the guard can't see whole. Checked on the text, because
    # shlex splits an unquoted `$(` into separate tokens.
    if role and root and ("$(" in command or "`" in command):
        return "deny", (f"Archivist policy: the {role} can't use $(…) or backticks; the guard can't check "
                        "the command they run. Run it as its own command (note text in a quoted <<'EOF' heredoc is fine).")
    for raw in segments(command):
        toks = unwrap(raw)
        if role and root:
            for t in raw:  # an inline or exported ARCHIVIST_ROLE would change vault-write's role
                if t.startswith("ARCHIVIST_ROLE=") and t.split("=", 1)[1] not in ("", role):
                    return "deny", f"Archivist policy: the {role} can't set {t}."
        if not toks:
            continue
        prog = os.path.basename(toks[0])
        if prog in SHELLS and "-c" in toks[1:-1] and depth < 3:
            decision = check(toks[toks.index("-c") + 1], vw, cfg, depth + 1, role, cwd, writes)
        elif (mb := move_batch_decision(toks, cwd)):
            decision = (role and root and check_role_flag(toks, role)) or mb
        elif prog == "eval" and depth < 3:
            decision = check(" ".join(toks[1:]), vw, cfg, depth + 1, role, cwd, writes)
        elif trusted_obsidian(toks[0], cwd):
            decision = check_obsidian(toks[1:], vw, cfg, role)
            if writes is not None and not (decision and decision[0] == "deny"):
                vault = kv([t for t in toks[1:2] if "=" in t]).get("vault")
                target_cfg = config_for(vault, vw, cfg)
                writes += [(target_cfg["root"], t) for t in cli_targets(toks[1:], vw, target_cfg)] if cfg else []
        elif prog == "open" and any(t.lower().startswith("obsidian:") or t.lower() in OBSIDIAN_APP for t in toks[1:]):
            decision = ("ask", FOCUS_ASK)
        elif role and root and prog in ("cd", "pushd"):
            target = toks[1] if len(toks) > 1 else "~"
            cwd = (cwd / _expand(target)).resolve()  # later segments run there
            decision = None
        elif role and root and plugin_program(toks, cwd):
            decision = check_role_flag(toks, role)
        elif role and root:
            decision = check_role_shell(toks, role, cwd, vault_roots(vw, cfg, role))
        else:
            decision = None
        if decision:
            return decision
    if depth == 0 and root:
        from write_rules import untrusted_read_decision, vault_decision
        if decision := untrusted_read_decision(command, cwd, cfg):
            return decision
        if not role:  # roles are held to obsidian / vault-write by check_role_shell
            return vault_decision(command, cwd, vault_roots(vw, cfg, role))
    return None


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    command = (payload.get("tool_input") or {}).get("command") or ""
    role = ROLES.get(payload.get("agent_type") or "")
    vw, cfg = load_vault_write()
    cwd = Path(payload["cwd"]).expanduser().resolve() if payload.get("cwd") else None
    writes: list[tuple[Path, str]] = []
    decision = check(command, vw, cfg, role=role, cwd=cwd, writes=writes)
    if decision:
        from write_rules import for_caller  # lazy: write_rules imports this module
        decision = for_caller(decision, payload.get("agent_id"))
    if cfg and writes and not (decision and decision[0] == "deny"):
        record_cli_writes(writes, vw)  # an "ask" the user declines leaves an entry; the audit errs lenient there
    if decision:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision[0],
            "permissionDecisionReason": decision[1],
        }}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
