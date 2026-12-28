#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Make this Mac's oMLX and Pi match a tier spec; one spec serves every Mac.

    apply_tiers.py [--check] [--spec FILE] [--host NAME]

The spec (default ~/.config/local-inference/tiers.toml, tracked with yadm) says
which model backs each tier and with which settings. A `[host.<name>]` table is
merged over the rest on the Mac whose local hostname (`scutil --get
LocalHostName`), lowercased, is <name>.

    [models."Qwen4-35B-A3B-oQ4e-mtp"]
    label = "Qwen4-35B-A3B oQ4e+MTP"                # Pi's name: "<tier> — <label>"
    settings = { mtp_enabled = true }               # only these keys are managed

    [tiers.fast]
    model = "Qwen4-35B-A3B-oQ4e-mtp"
    pi = true                                       # list it in Pi's models.json
    settings = { enable_thinking = false, max_context_window = 65536, max_tokens = 4096 }

    [launch]                                        # `omlx launch claude` slots, by tier
    opus = "deep"
    sonnet = "code"
    haiku = "fast"
    pi_model = "Qwen4-35B-A3B-oQ4e-mtp"

    [pi]
    default = "code"                                # Pi's defaultModel, by tier

    [server.cache]                                  # oMLX server settings, nested as in
    hot_cache_only = true                           # ~/.omlx/settings.json; "~/" is expanded

    [host.ds5.models."Qwen4-35B-A3B-oQ4e-mtp".settings]
    qwen4_ple_ssd_offload = true

What it changes, through oMLX's admin API (the server keeps running):
- a profile named after each tier, on the tier's model, with exactly the spec's
  settings, exposed as `<model>:<tier>`; a profile with a tier's name on any
  other model is deleted, so `:decide` and `:fast` stay unique;
- the listed keys of each model's settings (other keys are left alone);
- `claude_code.{opus,sonnet,haiku}_model` and `integrations.pi_model`;
- each `[server]` setting: compared with ~/.omlx/settings.json, sent to
  `/admin/api/global-settings` under its last key (oMLX's field name), and
  checked again, so a key oMLX ignores is reported, not silently skipped.
And in ~/.pi/agent: the `omlx` provider's `models` list in models.json (the
provider's baseUrl, apiKey and other providers are kept; a missing provider or
file is created, its key a command that reads this Mac's oMLX settings) and
settings.json's defaultModel.

--check changes nothing: it prints what differs and exits 1 if anything does.
Prints one line per item: ok, create, update or delete. Exit 2 on a bad spec
or an unreachable server.
"""

import argparse
import http.cookiejar
import json
import os
import socket
import subprocess
import sys
import tomllib
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

URL = "http://127.0.0.1:8000"
SPEC = Path.home() / ".config/local-inference/tiers.toml"
PI_DIR = Path(os.environ.get("PI_CODING_AGENT_DIR", Path.home() / ".pi/agent"))
OMLX_DIR = Path(os.environ.get("OMLX_BASE_PATH", Path.home() / ".omlx"))
LAUNCH_KEYS = {"opus": "opus_model", "sonnet": "sonnet_model", "haiku": "haiku_model"}
# Pi's omlx provider, created when missing. The key is a command that reads this Mac's
# oMLX settings, so models.json holds no secret and needs no per-Mac edit.
OMLX_PROVIDER = {
    "baseUrl": URL + "/v1",
    "api": "openai-completions",
    "apiKey": "!python3 -c \"import json,os;print(json.load(open(os.path.expanduser('~/.omlx/settings.json')))['auth']['api_key'])\"",
    "authHeader": True,
}


def merge(base: dict, over: dict) -> dict:
    out = dict(base)
    for k, v in over.items():
        out[k] = merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load_spec(path: Path, host: str) -> dict:
    spec = tomllib.loads(path.read_text())
    hosts = spec.pop("host", {})
    spec = merge(spec, hosts.get(host, {}))
    for tier, t in spec.get("tiers", {}).items():
        if t.get("model") not in spec.get("models", {}):
            raise ValueError(f"tier {tier}: model {t.get('model')!r} has no [models] entry")
    for slot in [*LAUNCH_KEYS, "default"]:
        tier = spec.get("launch", {}).get(slot) or (spec.get("pi", {}).get(slot) if slot == "default" else None)
        if tier and tier not in spec["tiers"]:
            raise ValueError(f"{slot} names tier {tier!r}, which the spec doesn't define")
    return spec


class Admin:
    def __init__(self):
        key = json.loads((OMLX_DIR / "settings.json").read_text())["auth"]["api_key"]
        self.http = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.call("POST", "/admin/api/login", {"api_key": key})

    def call(self, method: str, path: str, body=None, timeout: float = 30):
        req = urllib.request.Request(URL + path, method=method,
                                     data=None if body is None else json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json"})
        with self.http.open(req, timeout=timeout) as r:
            return json.loads(r.read() or b"null")

    def profiles(self, m: str) -> dict:
        """The model's profiles by name; none for served entries without profiles (e.g. MarkItDown)."""
        try:
            return {p["name"]: p for p in self.call("GET", model_path(m) + "/profiles").get("profiles", [])}
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return {}
            raise


def model_path(m: str) -> str:
    return "/admin/api/models/" + urllib.parse.quote(m, safe="")


class Run:
    def __init__(self, check: bool):
        self.check, self.drift = check, False

    def item(self, action: str, what: str, do=None):
        print(f"{action:7s}{what}")
        if action != "ok":
            self.drift = True
            if not self.check and do:
                do()


def leaves(d: dict, prefix: str = ""):
    for k, v in d.items():
        if isinstance(v, dict):
            yield from leaves(v, f"{prefix}{k}.")
        else:
            yield prefix + k, v


def expand(v):
    if isinstance(v, list):
        return [expand(x) for x in v]
    return os.path.expanduser(v) if isinstance(v, str) and v.startswith("~/") else v


def stored(path: str):
    cur = json.loads((OMLX_DIR / "settings.json").read_text())
    for part in path.split("."):
        cur = cur.get(part) if isinstance(cur, dict) else None
    return cur


def server(spec: dict, run: Run, api: "Admin") -> None:
    want = {p: expand(v) for p, v in leaves(spec.get("server", {}))}
    diff = {p: v for p, v in want.items() if stored(p) != v}
    if not diff:
        run.item("ok", f"omlx server settings ({len(want)})")
        return

    def apply():
        # A model_dirs change rescans every model folder; the first scan of ~/Documents
        # waits on macOS's privacy prompt for oMLX (tiers.md § Applying the mapping).
        api.call("POST", "/admin/api/global-settings", {p.rsplit(".", 1)[-1]: v for p, v in diff.items()},
                 timeout=600)
        if left := [p for p, v in diff.items() if stored(p) != v]:
            raise ValueError(f"oMLX didn't take {left}; check the key names against ~/.omlx/settings.json")
    run.item("update", f"omlx server settings {diff}", apply)


def omlx(spec: dict, run: Run) -> None:
    api = Admin()
    server(spec, run, api)
    served = {m["id"] for m in api.call("GET", "/admin/api/models").get("models", [])}
    tiers = spec["tiers"]
    for m in {t["model"] for t in tiers.values()} - served:
        raise ValueError(f"oMLX doesn't serve {m}; is it in a model directory?")

    for m, ms in spec["models"].items():
        want = ms.get("settings", {})
        if not want:
            continue
        have = api.call("GET", "/admin/api/models").get("models", [])
        have = next((x.get("settings", {}) for x in have if x["id"] == m), {})
        diff = {k: v for k, v in want.items() if have.get(k) != v}
        run.item("update" if diff else "ok", f"model {m} settings {diff or ''}".rstrip(),
                 lambda m=m, diff=diff: api.call("PUT", model_path(m) + "/settings", diff))

    for m in sorted(served):
        for n in api.profiles(m):
            if n in tiers and tiers[n]["model"] != m:
                run.item("delete", f"profile {m}:{n} (tier is on {tiers[n]['model']})",
                         lambda m=m, n=n: api.call("DELETE", f"{model_path(m)}/profiles/{n}"))

    for tier, t in tiers.items():
        m, want = t["model"], t.get("settings", {})
        have = api.profiles(m).get(tier)
        body = {"name": tier, "display_name": tier, "api_name": tier, "source_template": tier,
                "expose_as_model": True, "settings": want}
        if have is None:
            run.item("create", f"profile {m}:{tier}",
                     lambda m=m, body=body: api.call("POST", model_path(m) + "/profiles", body))
        elif have.get("settings") != want or not have.get("expose_as_model") or have.get("api_name") != tier:
            changed = sorted(k for k in {*want, *have.get("settings", {})}
                             if want.get(k) != have.get("settings", {}).get(k))
            run.item("update", f"profile {m}:{tier} {changed}",
                     lambda m=m, tier=tier, body=body: api.call("PUT", f"{model_path(m)}/profiles/{tier}", body))
        else:
            run.item("ok", f"profile {m}:{tier}")

    launch = spec.get("launch", {})
    gs = api.call("GET", "/admin/api/global-settings")
    want = {f"claude_code_{LAUNCH_KEYS[s]}": f"{tiers[t]['model']}:{t}" for s, t in launch.items() if s in LAUNCH_KEYS}
    have = {f"claude_code_{k}": gs.get("claude_code", {}).get(k) for k in LAUNCH_KEYS.values()}
    if "pi_model" in launch:
        want["integrations_pi_model"] = launch["pi_model"]
        have["integrations_pi_model"] = gs.get("integrations", {}).get("pi_model")
    diff = {k: v for k, v in want.items() if have.get(k) != v}
    run.item("update" if diff else "ok", f"omlx launch defaults {diff or ''}".rstrip(),
             lambda: api.call("POST", "/admin/api/global-settings", diff))


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    tmp.replace(path)


def pi(spec: dict, run: Run) -> None:
    tiers, labels = spec["tiers"], {m: s.get("label", m) for m, s in spec["models"].items()}
    path = PI_DIR / "models.json"
    doc = json.loads(path.read_text()) if path.exists() else {}
    providers = doc.setdefault("providers", {})
    if "omlx" not in providers:
        providers["omlx"] = dict(OMLX_PROVIDER)
        run.item("create", f"pi omlx provider in {path}")
    want = [{
        "id": f"{t['model']}:{tier}",
        "name": f"{tier} — {labels[t['model']]}",
        "reasoning": bool(t["settings"].get("enable_thinking", False)),
        "input": ["text"],
        "contextWindow": t["settings"]["max_context_window"],
        "maxTokens": t["settings"]["max_tokens"],
        "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0},
    } for tier, t in tiers.items() if t.get("pi")]
    have = providers["omlx"].get("models")
    if have == want:
        run.item("ok", f"pi models.json ({len(want)} omlx models)")
    else:
        providers["omlx"]["models"] = want
        run.item("update", f"pi models.json: {[m['id'] for m in want]}", lambda: write_json(path, doc))

    tier = spec.get("pi", {}).get("default")
    if tier:
        path = PI_DIR / "settings.json"
        s = json.loads(path.read_text()) if path.exists() else {}
        want_id = f"{tiers[tier]['model']}:{tier}"
        if s.get("defaultModel") == want_id and s.get("defaultProvider") == "omlx":
            run.item("ok", f"pi defaultModel {want_id}")
        else:
            old = s.get("defaultModel")
            s.update(defaultModel=want_id, defaultProvider="omlx")
            run.item("update", f"pi defaultModel {old} -> {want_id}", lambda: write_json(path, s))


def this_mac() -> str:
    """The Mac's own name. gethostname() can be one the network assigned, which changes with the network."""
    r = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True, text=True)
    return (r.stdout.strip() or socket.gethostname().split(".")[0]).lower()


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--check", action="store_true", help="change nothing; exit 1 if anything differs")
    p.add_argument("--spec", type=Path, default=SPEC)
    p.add_argument("--host", default=this_mac(),
                   help="which [host.<name>] table to merge (default: this Mac's local hostname)")
    a = p.parse_args()
    try:
        spec = load_spec(a.spec, a.host)
        print(f"spec {a.spec} host {a.host}{' (check only)' if a.check else ''}")
        run = Run(a.check)
        omlx(spec, run)
        pi(spec, run)
    except (OSError, ValueError, KeyError, tomllib.TOMLDecodeError) as e:
        print(f"apply_tiers: {e}", file=sys.stderr)
        return 2
    return 1 if run.drift and a.check else 0


if __name__ == "__main__":
    sys.exit(main())
