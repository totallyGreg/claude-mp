"""
Shell and file writes that bypass vault-write and obsidian, used by obsidian_guard.py and
vault_file_guard.py. Two rules, one mechanism (find what a command writes, test it against a Zone):

1. Zone config (`~/.config/archivist/`, or $ARCHIVIST_LOCAL_MD) is user-only. Any agent tool call that
   writes there is DENIED, because the zones it defines are the policy: an agent that can edit them can
   widen its own. Reads stay allowed. The user runs the command themselves with `!`.
2. Writes into any vault Obsidian knows by anything other than `obsidian` / `vault-write`: ASK for non-role callers.
   (Archivist roles are already denied for any non-archivist command touching the vault; see
   obsidian_guard.check_role_shell.) Reads stay allowed.

What counts as a write is a table per kind of command (below), not a parse of every program:
redirects, a destination argument, in-place editors, find's -delete/-exec, git checkout/restore,
and interpreters that mention the zone. Known gaps are listed in the README ("Known bypasses").
"""

import glob
import os
import re
import unicodedata
from pathlib import Path
from typing import Callable

import obsidian_guard as og

CONFIG_DENY = ("Archivist policy: the archivist zone config ({path}) is user-only, because it defines the write "
               "zones. Run the command yourself with ! (type `! <command>` in the prompt).")
CONFIG_ASK = ("This command mentions the archivist zone config (~/.config/archivist), which is user-only because "
              "it defines the write zones, and the guard can't tell that it only reads. Confirm, or run it yourself with !.")
PLUGIN_DENY = ("Archivist policy: the archivist plugin's own files ({path}) are user-only; "
               "update the plugin instead.")
VAULT_ASK = ("Writes into the vault should go through obsidian or vault-write (zones, snapshot, lint; "
             "`vault-write --help`: `--sandbox` for the Sandbox Vault); confirm this direct write.")

# --- what writes: one table per kind of command -------------------------------------------------

# The destination is the last positional argument, or the value of -t / --target-directory.
DEST_LAST = {"cp", "install", "ditto", "rsync", "scp"}
# Every positional argument is written, moved, removed or created.
ALL_ARGS = {"mv", "rm", "rmdir", "touch", "mkdir", "truncate", "unlink", "shred", "chmod", "chown",
            "chflags", "ln", "tee", "trash", "xattr"}
# Commands that write where an option says: option -> takes the next token (or `=value`).
OUTPUT_FLAGS = {"sort": {"-o", "--output"}, "curl": {"-o", "--output"}, "wget": {"-O", "--output-document"}}
# `sed -i`, `perl -i`, `perl -pi`, `awk -i inplace`: edit the named files in place.
INPLACE = {"sed", "perl", "awk", "gawk"}
# find actions that write or remove; -exec / -execdir / -ok write unless the command run is read-only.
FIND_WRITES = {"-delete", "-fprint", "-fprint0", "-fprintf", "-fls"}
FIND_EXEC = {"-exec", "-execdir", "-ok", "-okdir"}
# git subcommands that change files in the work tree.
GIT_WRITES = {"checkout", "restore", "reset", "clean", "switch", "stash", "apply", "am", "merge", "rebase",
              "pull", "cherry-pick", "revert", "mv", "rm"}
GIT_VALUE_OPTS = {"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"}
# Interpreters: the code is opaque, so naming the zone is the signal.
INTERPRETERS = re.compile(r"(ba|z)?sh|python[\d.]*|node|perl|ruby|osascript|uv|uvx|deno|bun|php|lua")
# Read-only commands: naming the zone is fine.
READ_ONLY = {"cat", "ls", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "wc", "stat", "file",
             "diff", "cmp", "bat", "jq", "yq", "cut", "tr", "test", "[", "echo", "printf", "pwd", "realpath",
             "readlink", "find", "sed", "awk", "gawk", "sort", "uniq", "du", "df", "ll", "tree", "fd", "md5",
             "shasum", "sha256sum", "xxd", "od", "strings", "which", "type", "git", "cd", "pushd"}
# In interpreter code: anything that could change a file (used for the config rule, where a bare mention is a read).
WRITE_WORDS = re.compile(r"write|['\"][wa]\+?b?['\"]|append|shutil|rename|replace|unlink|remove|"
                         r"copy|move|touch|chmod|truncate|symlink|link\(|mkdir|rmtree|system|exec|popen|subprocess|"
                         r"spawn|fs\.|File\.|FileUtils|Pathname|\btee\b|\bsed\b|\bcp\b|\bmv\b", re.I)
REDIRECT_OP = re.compile(r"&?>{1,2}[|&]?")  # >, >>, >|, >&, &> as shlex splits them
GLOB_CHARS = re.compile(r"[*?\[]")
MAX_SCRIPT_BYTES = 200_000


def _norm(p: Path | str) -> str:
    """APFS is case-insensitive and hands out NFD, so compare folded NFC."""
    return unicodedata.normalize("NFC", str(p)).casefold()


class Zone:
    """A set of protected paths, and the ways text can name them."""

    def __init__(self, paths: list[Path], extra_needles: tuple[str, ...] = (),
                 extra_patterns: tuple[str, ...] = ()):
        self.paths = list(dict.fromkeys(paths))
        needles = set(extra_needles)
        home = Path.home()
        for p in self.paths:
            needles.add(str(p))
            try:
                rel = p.relative_to(home).as_posix()
                needles.update((f"~/{rel}", f"$HOME/{rel}", f"${{HOME}}/{rel}"))
            except ValueError:
                pass
        self.needles = [_norm(n) for n in needles]
        self.patterns = [re.compile(r) for r in extra_patterns]  # matched against folded text

    def has(self, p: Path) -> bool:
        n = _norm(p)
        return any(n == _norm(z) or n.startswith(_norm(z).rstrip("/") + "/") for z in self.paths)

    def mentioned_in(self, text: str) -> bool:
        t = _norm(text)
        return any(n in t for n in self.needles) or any(r.search(t) for r in self.patterns)


def config_zone() -> Zone:
    """The archivist zone config: the default directory under ~/.config (and $XDG_CONFIG_HOME), and the
    file $ARCHIVIST_LOCAL_MD points at."""
    paths = [Path.home() / ".config" / "archivist"]
    if os.environ.get("XDG_CONFIG_HOME"):
        paths.append(Path(os.environ["XDG_CONFIG_HOME"]).expanduser() / "archivist")
    if os.environ.get("ARCHIVIST_LOCAL_MD"):
        paths.append(Path(os.environ["ARCHIVIST_LOCAL_MD"]).expanduser())
    paths = [p.resolve() for p in paths]
    # XDG_CONFIG_HOME alone names every app's config; only a same-line reference to archivist counts.
    return Zone(paths, extra_needles=(".config/archivist", "archivist/local.md"),
                extra_patterns=(r"xdg_config_home[^\n]{0,60}archivist",))


def plugin_zone() -> Zone:
    """The installed archivist plugin directory: the code the guard trusts, so agents can't change it."""
    return Zone([og.PLUGIN])


def vault_zone(roots: list[Path]) -> Zone:
    return Zone([p for root in roots for p in (root, root.resolve())])


# --- finding what a command writes ----------------------------------------------------------------

def resolve_targets(tok: str, cwd: Path) -> list[Path] | None:
    """The paths a word names, symlinks resolved: `~` and `$HOME` expanded, a glob matched against
    the disk. None when it holds a variable or substitution the guard can't expand."""
    e = og._expand(tok)
    if "$" in e or "`" in e:
        return None
    full = e if os.path.isabs(e) else str(cwd / e)
    try:
        if GLOB_CHARS.search(full):
            return [Path(m).resolve() for m in glob.glob(full)]
        return [Path(full).resolve()]
    except (OSError, RuntimeError, ValueError):
        return None


def positional(args: list[str]) -> list[str]:
    return [a for a in args if not a.startswith("-") and not og.REDIRECT.fullmatch(a)]


def redirect_targets(raw: list[str]) -> list[str]:
    """Targets of `>`, `>>`, `>|`, `&>` (not fd duplication like `2>&1`, nor `<`)."""
    out = []
    for i, t in enumerate(raw[:-1]):
        nxt = raw[i + 1]
        if REDIRECT_OP.fullmatch(t) and not nxt.isdigit() and nxt != "-":
            out.append(nxt)
    return out


def git_targets(args: list[str], cwd: Path) -> list[str]:
    """For a git command that rewrites the work tree: the directory it runs in (-C) and its path arguments."""
    i, where = 0, str(cwd)
    while i < len(args) and args[i].startswith("-"):
        if args[i] == "-C" and i + 1 < len(args):
            where = args[i + 1]
        i += 2 if args[i] in GIT_VALUE_OPTS else 1
    if i >= len(args) or args[i] not in GIT_WRITES:
        return []
    return [where, *positional(args[i + 1:])]


def find_starts(args: list[str]) -> list[str]:
    """find's start directories: the words before the first option or expression."""
    starts = []
    for a in args:
        if a.startswith("-") or a in ("(", "!"):
            break
        starts.append(a)
    return starts or ["."]


def command_targets(toks: list[str], cwd: Path) -> list[str]:
    """Words a known write command writes to (empty for commands that only read)."""
    prog, args = os.path.basename(toks[0]), toks[1:]
    if prog in DEST_LAST:
        for i, a in enumerate(args):
            if a in ("-t", "--target-directory") and i + 1 < len(args):
                return [args[i + 1]]
            if a.startswith("--target-directory="):
                return [a.split("=", 1)[1]]
        pos = positional(args)
        return pos[-1:]
    if prog in ALL_ARGS:
        return positional(args)
    if prog in OUTPUT_FLAGS:
        flags = OUTPUT_FLAGS[prog]
        return [args[i + 1] for i, a in enumerate(args[:-1]) if a in flags] + \
               [a.split("=", 1)[1] for a in args if "=" in a and a.split("=", 1)[0] in flags]
    if prog == "dd":
        return [a[3:] for a in args if a.startswith("of=")]
    if prog in INPLACE and any(re.fullmatch(r"-[a-zA-Z]*i\S*|--in-place\S*", a) or a == "inplace" for a in args):
        return positional(args)
    if prog == "find":
        if any(a in FIND_WRITES for a in args) or any(
                a in FIND_EXEC and (i + 1 >= len(args) or os.path.basename(args[i + 1]) not in READ_ONLY)
                for i, a in enumerate(args)):
            return find_starts(args)
        return []
    if prog == "git":
        return git_targets(args, cwd)
    return []


def script_text(toks: list[str], cwd: Path) -> str:
    """The script the command runs: an interpreter's script file, or the program itself when it is run
    by path (shebang). The code is where a path may be named."""
    if INTERPRETERS.fullmatch(os.path.basename(toks[0])):
        candidates = positional(toks[1:])[:3]  # `uv run script.py` puts the script third
    else:
        candidates = toks[:1]
    for t in candidates:
        p = cwd / og._expand(t)
        try:
            if p.is_file():
                return p.read_bytes()[:MAX_SCRIPT_BYTES].decode("utf-8", "replace")
        except OSError:
            pass
    return ""


HEREDOC_BODY = re.compile(r"<<-?\s*['\"]?(\w+)['\"]?[^\n]*\n(.*?)\n[ \t]*\1[ \t]*(?:\n|$)", re.S)


def scan(command: str, cwd: Path, zone: Zone, depth: int = 0, strict: bool = False,
         plugin_ok: bool = False) -> list[tuple[str, str]]:
    """What `command` does to `zone`: (kind, text) findings.
    write      a redirect or a known write command's destination is in the zone (text: the word)
    mention    an interpreter's code, or its cwd, names the zone (text: the code)
    unresolved a write destination holds a variable the guard can't expand
    unknown    (strict) a program outside every table names the zone: can't tell read from write
    `plugin_ok` exempts the plugin's own trusted programs (og.TRUSTED_FILES, by realpath), the sanctioned path."""
    out: list[tuple[str, str]] = []
    command = og.strip_quoted_heredocs(command)
    bodies = "\n".join(m.group(2) for m in HEREDOC_BODY.finditer(command))
    for raw in og.segments(command):
        toks = og.unwrap(raw)
        if not toks:
            continue
        prog = os.path.basename(toks[0])
        if prog in og.SHELLS and "-c" in toks[1:-1] and depth < 3:
            out += scan(toks[toks.index("-c") + 1], cwd, zone, depth + 1, strict, plugin_ok)
            continue
        if prog == "eval" and depth < 3:
            out += scan(" ".join(toks[1:]), cwd, zone, depth + 1, strict, plugin_ok)
            continue
        if prog in ("cd", "pushd"):
            moved = resolve_targets(toks[1] if len(toks) > 1 else "~", cwd)
            cwd = moved[0] if moved else cwd
            continue
        if og.trusted_obsidian(toks[0], cwd):
            continue
        if plugin_ok and og.plugin_program(toks, cwd):
            continue
        words = redirect_targets(raw) + command_targets(toks, cwd)
        for w in words:
            paths = resolve_targets(w, cwd)
            if paths is None:
                out.append(("unresolved", w))
            elif any(zone.has(p) for p in paths):
                out.append(("write", w))
        if INTERPRETERS.fullmatch(prog) or (os.sep in toks[0] and (cwd / og._expand(toks[0])).is_file()):
            blob = "\n".join([" ".join(raw), bodies, script_text(toks, cwd)])
            if zone.mentioned_in(blob) or zone.has(cwd):
                out.append(("mention", blob))
        elif strict and prog not in READ_ONLY and prog not in DEST_LAST | ALL_ARGS | INPLACE | OUTPUT_FLAGS.keys() | {"dd"}:
            if any(zone.mentioned_in(t) or any(zone.has(p) for p in (resolve_targets(t, cwd) or [])) for t in raw):
                out.append(("unknown", " ".join(raw)))
    return out


# --- decisions ------------------------------------------------------------------------------------

def config_decision(command: str, cwd: Path) -> tuple[str, str] | None:
    """DENY any write to the zone config; ASK when the command names it and the guard can't tell it
    only reads (fail closed). Reads stay allowed."""
    zone = config_zone()
    findings = scan(command, cwd, zone, strict=True, plugin_ok=True)
    for kind, text in findings:
        if kind == "write":
            return "deny", CONFIG_DENY.format(path=text)
        if kind == "mention" and WRITE_WORDS.search(text):
            return "deny", CONFIG_DENY.format(path="named in the script")
    mentions = zone.mentioned_in(command)
    if mentions and any(k in ("unresolved", "unknown", "mention") for k, _ in findings):
        return "ask", CONFIG_ASK
    return None


def plugin_decision(command: str, cwd: Path) -> tuple[str, str] | None:
    """DENY any write into the plugin directory. Reads stay allowed."""
    zone = plugin_zone()
    for kind, text in scan(command, cwd, zone, plugin_ok=True):
        if kind == "write":
            return "deny", PLUGIN_DENY.format(path=text)
        if kind == "mention" and WRITE_WORDS.search(text):
            return "deny", PLUGIN_DENY.format(path="named in the script")
    return None


def vault_decision(command: str, cwd: Path, roots: list[Path]) -> tuple[str, str] | None:
    """ASK when a non-role caller writes into a vault by a route other than obsidian / vault-write."""
    findings = scan(command, cwd, vault_zone(roots), plugin_ok=True)
    if any(kind in ("write", "mention") for kind, _ in findings):
        return "ask", VAULT_ASK
    return None


# --- untrusted zones: ask before an agent reads raw web clippings --------------------------------

UNTRUSTED_ASK = ("Inbox content is untrusted web content (possible prompt injection); read only via "
                 "triage-clips' tool-less models, or confirm")
UNTRUSTED_DENY = ("Inbox content is untrusted web content (possible prompt injection); subagents never read raw "
                  "clippings. Use triage-clips' constrained output, or ask the main session.")
# Programs that print a file's content (best effort). Listing names (ls, find without -exec) is not a read.
READERS = {"cat", "head", "tail", "less", "more", "bat", "sed", "awk", "gawk", "grep", "egrep", "fgrep", "rg",
           "nl", "tac", "strings", "xxd", "od", "cut", "sort", "uniq", "jq", "base64"}


def for_caller(decision: tuple[str, str] | None, agent_id: str | None) -> tuple[str, str] | None:
    """The untrusted-read and focus asks become a deny for any subagent (only a subagent's hook payload carries
    agent_id; a main session started with --agent carries agent_type too, so that can't tell them apart);
    the main session keeps the ask. Other decisions pass through."""
    if agent_id and decision == ("ask", UNTRUSTED_ASK):
        return "deny", UNTRUSTED_DENY
    if agent_id and decision == ("ask", og.FOCUS_ASK):
        return "deny", og.FOCUS_DENY
    return decision


def untrusted_zone(cfg) -> Zone | None:
    """The config's untrusted_zones as absolute paths; None when the key is missing or empty."""
    names = (cfg or {}).get("untrusted") or []
    return Zone([p for z in names for p in (cfg["root"] / z, (cfg["root"] / z).resolve())]) if names else None


def read_targets(raw: list[str], toks: list[str]) -> list[str]:
    """Words a segment reads content from: a reader's file arguments (not its output redirect),
    `find … -exec <reader>`'s start directories, and any `<` input redirect."""
    prog, args = os.path.basename(toks[0]), toks[1:]
    words = [raw[i + 1] for i, t in enumerate(raw[:-1]) if t in ("<", "0<")]
    if prog in READERS:
        written = set(redirect_targets(raw))
        words += [a for a in positional(args) if a not in written]
    elif prog == "find" and any(a in FIND_EXEC and i + 1 < len(args) and os.path.basename(args[i + 1]) in READERS
                                for i, a in enumerate(args)):
        words += find_starts(args)
    return words


def reads_zone(command: str, cwd: Path, zone: Zone, depth: int = 0) -> bool:
    """Does `command` print the content of a file inside `zone`? Follows `cd`, `sh -c` and `eval`."""
    for raw in og.segments(og.strip_quoted_heredocs(command)):
        toks = og.unwrap(raw)
        if not toks:
            continue
        prog = os.path.basename(toks[0])
        if prog in og.SHELLS and "-c" in toks[1:-1] and depth < 3:
            if reads_zone(toks[toks.index("-c") + 1], cwd, zone, depth + 1):
                return True
            continue
        if prog == "eval" and depth < 3:
            if reads_zone(" ".join(toks[1:]), cwd, zone, depth + 1):
                return True
            continue
        if prog in ("cd", "pushd"):
            moved = resolve_targets(toks[1] if len(toks) > 1 else "~", cwd)
            cwd = moved[0] if moved else cwd
            continue
        for w in read_targets(raw, toks):
            if any(zone.has(p) for p in resolve_targets(w, cwd) or []):
                return True
    return False


def untrusted_read_decision(command: str, cwd: Path, cfg) -> tuple[str, str] | None:
    """ASK when a shell command reads a note inside an untrusted zone (any caller)."""
    zone = untrusted_zone(cfg)
    return ("ask", UNTRUSTED_ASK) if zone and reads_zone(command, cwd, zone) else None


def untrusted_cli_read(params: dict[str, str], cfg) -> tuple[str, str] | None:
    """ASK for `obsidian read` of a note in an untrusted zone: path= exactly, file= by note name
    (Obsidian resolves it like a wikilink, so any same-named file in the zone counts)."""
    zone = untrusted_zone(cfg)
    if not zone:
        return None
    root = cfg["root"]
    if params.get("path"):
        return ("ask", UNTRUSTED_ASK) if zone.has((root / params["path"].lstrip("/")).resolve()) else None
    name = params.get("file")
    if not name:
        return None
    if "/" in name and any(zone.has((root / n.lstrip("/")).resolve()) for n in (name, name + ".md")):
        return "ask", UNTRUSTED_ASK
    key = _norm(os.path.basename(name))
    for d in zone.paths:
        files = [d] if d.is_file() else d.rglob("*") if d.is_dir() else []
        if any(_norm(f.name) == key or _norm(f.stem) == key for f in files):
            return "ask", UNTRUSTED_ASK
    return None


def untrusted_file_decision(target: str, cfg) -> tuple[str, str] | None:
    """ASK for the Read tool (or Grep on a path) inside an untrusted zone (symlinks resolved)."""
    zone = untrusted_zone(cfg)
    return ("ask", UNTRUSTED_ASK) if zone and zone.has(Path(og._expand(target)).resolve()) else None


def file_decision(target: str) -> tuple[str, str] | None:
    """DENY a Write/Edit/NotebookEdit of the zone config or the plugin directory (symlinks resolved)."""
    p = Path(og._expand(target)).resolve()
    if config_zone().has(p):
        return "deny", CONFIG_DENY.format(path=target)
    if plugin_zone().has(p):
        return "deny", PLUGIN_DENY.format(path=target)
    return None
