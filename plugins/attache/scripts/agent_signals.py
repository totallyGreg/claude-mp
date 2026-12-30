"""Shared by spawn-worker and agent-watch: worker folders, terminal signals, notifications.

Protocol facts and fallbacks: terminal-guru signals-monitoring, references/agent_signals_guide.md.
"""

import base64
import fcntl
import os
import re
import shutil
import subprocess

SIGNAL_ID = "signal"  # the status record a worker's own signals use, beside Claude's root record


def project():
    """The lead's repository name, the same from every worktree; outside git, the directory name."""
    r = subprocess.run(["git", "rev-parse", "--git-common-dir"], capture_output=True, text=True)
    if r.returncode != 0:
        return os.path.basename(os.getcwd())
    common = os.path.realpath(r.stdout.strip())
    if os.path.basename(common) == ".git":
        common = os.path.dirname(common)
    return os.path.basename(common).removesuffix(".git")


def agents_dir(arg):
    if arg:
        return arg
    return os.environ.get("ATTACHE_AGENTS_DIR") or os.path.expanduser(
        "~/.claude/scratch/{}/agents".format(project()))


def watch_lock(root):
    """The agents folder's one-watcher lock: an open file to keep, or None when a watcher holds it.
    The system frees it when the watcher ends, however it ends."""
    os.makedirs(root, exist_ok=True)
    f = open(os.path.join(root, ".watch.lock"), "w")
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return f
    except OSError:
        f.close()
        return None


def clean(text, limit=300):
    """One line without control characters: a terminal drops a report that has any."""
    return " ".join(re.sub(r"[\x00-\x1f\x7f-\x9f]", " ", str(text)).split())[:limit]


def terminal():
    """The terminal of the nearest ancestor that has one. Claude's Bash tool and Monitor run without
    a controlling terminal (/dev/tty fails), but the claude process above them has the pane's."""
    if os.environ.get("ATTACHE_TTY"):
        return os.environ["ATTACHE_TTY"]
    pid = os.getpid()
    while pid > 1:
        r = subprocess.run(["ps", "-o", "tty=,ppid=", "-p", str(pid)], capture_output=True, text=True)
        fields = r.stdout.split()
        if len(fields) != 2:
            return None
        if fields[0].strip("?-"):
            return "/dev/" + fields[0]
        pid = int(fields[1])
    return None


def write_terminal(sequence):
    # tmux inside a Rex pane inherits REX_BLOCK, but tmux swallows the sequence: that is not Rex
    in_rex = os.environ.get("REX_BLOCK") and not os.environ.get("TMUX")
    tty = terminal() if in_rex else None
    if not tty:
        return False
    try:
        with open(tty, "a") as f:
            f.write(sequence)
        return True
    except OSError:
        return False


def status(state, msg, kind=None):
    """Program Status Protocol (OSC 7501): pairs joined by ':', msg in base64."""
    pairs = ["state=" + state, "id=" + SIGNAL_ID, "app=attache",
             "msg=" + base64.b64encode(clean(msg).encode()).decode()]
    if kind:
        pairs.append("kind=" + kind)
    return write_terminal("\033]7501;{}\033\\".format(":".join(pairs)))


def notify(title, body):
    """Tell the user: Rex (OSC 777), else terminal-notifier, else osascript. Returns the one used."""
    title, body = clean(title, 80).replace(";", ","), clean(body)
    if write_terminal("\033]777;notify;{};{}\a".format(title, body)):
        return "rex"
    # osascript: the text goes in as arguments, never into the script
    for argv in (["terminal-notifier", "-title", title, "-message", body, "-group", "attache-" + title],
                 ["osascript", "-e", "on run argv", "-e",
                  "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run",
                  title, body]):
        # installed is not enough: terminal-notifier exits 3 when macOS doesn't allow its notifications
        if shutil.which(argv[0]) and subprocess.run(argv, capture_output=True).returncode == 0:
            return argv[0]
    return None
