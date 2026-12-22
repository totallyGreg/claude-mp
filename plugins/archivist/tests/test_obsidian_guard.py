"""Tests for hooks/obsidian_guard.py: decisions for destructive vault commands."""

import json
import os
import subprocess
from pathlib import Path

import pytest

GUARD = Path(__file__).resolve().parent.parent / "hooks" / "obsidian_guard.py"


@pytest.fixture
def vault(tmp_path, monkeypatch):
    root = tmp_path / "vault"
    root.mkdir()
    cfg = tmp_path / "local.md"
    cfg.write_text(f"vault_path: {root}\ncurator_write_zones: Notes\n")
    monkeypatch.setenv("ARCHIVIST_LOCAL_MD", str(cfg))
    return root


def decide(command):
    p = subprocess.run(["python3", str(GUARD)], input=json.dumps({"tool_name": "Bash", "tool_input": {"command": command}}),
                       capture_output=True, text=True)
    assert p.returncode == 0
    return json.loads(p.stdout)["hookSpecificOutput"]["permissionDecision"] if p.stdout.strip() else None


@pytest.mark.parametrize("command,expected", [
    ('obsidian delete path="x.md"', "deny"),
    ("obsidian vault=Notes delete", "deny"),
    ('obsidian create path="x.md" content="a b" overwrite', "deny"),
    ('obsidian vault=X create path="x.md" overwrite content="y"', "deny"),
    ('obsidian create path=x content="a;b" overwrite', "deny"),
    ('echo hi && obsidian delete path="x"', "deny"),
    ("cd /tmp; obsidian move file=a to=b", "ask"),
    ('obsidian vault=vault create path="Notes/x.md" content="please overwrite this"', None),
    ('obsidian vault=vault create path=Notes/x content="a | b && c"', None),
    ('obsidian read path="x.md"', None),
    ('obsidian search query="delete me"', None),
    ("git status", None),
    # wrappers and nested shells don't hide the subcommand
    ('timeout 5 obsidian delete path="x.md"', "deny"),
    ('timeout -k 2 10 obsidian delete path="x.md"', "deny"),
    ('env FOO=1 obsidian delete path="x.md"', "deny"),
    ('nice -n 5 obsidian delete path="x.md"', "deny"),
    ('bash -c "obsidian delete path=x.md"', "deny"),
    ("sh -c 'cd /tmp && obsidian eval code=1'", "deny"),
    ('eval "obsidian delete path=x.md"', "deny"),
    ('echo x.md | xargs -I {} obsidian delete path={}', "deny"),
    ('/opt/homebrew/bin/obsidian-cli delete path="x.md"', "deny"),
    ('timeout 5 obsidian read path="x.md"', None),
    # code execution and high-impact subcommands
    ("obsidian eval code=\"app.vault.getFiles()\"", "deny"),
    ("obsidian dev:cdp method=Runtime.evaluate", "deny"),
    ('obsidian rename path="a.md" name=b', "ask"),
    ("obsidian command id=app:delete-file", "ask"),
    ("obsidian template:insert name=Meeting", "ask"),
    ('obsidian history:restore path="a.md" version=2', "ask"),
    ("obsidian plugin:install id=foo", "ask"),
    # writes need an explicit path= (a typo'd target writes to the open note)
    ('obsidian append content="x"', "deny"),
    ('obsidian append pth="Notes/a.md" content="x"', "deny"),
    ('obsidian property:set file=a name=status value=done', "deny"),
    ("obsidian task toggle", "deny"),
    ("obsidian vault=vault task daily toggle", None),
    ("obsidian task ref=a.md:3", None),
    ('obsidian vault=vault daily:append content="- did a thing"', None),
    ('obsidian daily:append content="- did a thing"', "deny"),
    ("obsidian base:create file=Things name=new", "ask"),
])
def test_obsidian_decisions(vault, command, expected):
    assert decide(command) == expected


def test_rm_in_vault_asks(vault):
    assert decide(f'rm -f "{vault}/Notes/a.md"') == "ask"
    assert decide(f'mv "{vault}/a.md" /tmp/a.md') == "ask"
    assert decide("rm /tmp/unrelated") is None


@pytest.mark.parametrize("command,expected", [
    ('obsidian vault=vault append path="Notes/a.md" content="x"', None),
    ('obsidian vault=vault property:set path="Notes/a.md" name=status value=done', None),
    ('obsidian vault=vault property:remove path="Notes/a.md" name=status', None),
    ('obsidian vault=vault create path="Notes/new.md" content="x"', None),
    ("obsidian vault=vault task ref=Notes/a.md:3 done", None),
    # the CLI targets the focused vault unless vault= names the configured one
    ('obsidian append path="Notes/a.md" content="x"', "deny"),
    ('obsidian vault=Sandbox append path="Notes/a.md" content="x"', "deny"),
    # vault= after the subcommand is silently ignored by the CLI
    ('obsidian append vault=vault path="Notes/a.md" content="x"', "deny"),
    ('obsidian property:set vault=vault path="Notes/a.md" name=a value=b', "deny"),
    # vault names match case-insensitively, like Obsidian
    ('obsidian vault=VAULT append path="Notes/a.md" content="x"', None),
    ('obsidian vault=vault append path="Templates/t.md" content="x"', "deny"),
    ('obsidian vault=vault property:set path="../outside.md" name=a value=b', "deny"),
    ("obsidian vault=vault task ref=Templates/t.md:3 toggle", "deny"),
])
def test_cli_writes_are_zone_checked(vault, command, expected):
    assert decide(command) == expected


def test_cli_write_without_config_asks(tmp_path, monkeypatch):
    monkeypatch.setenv("ARCHIVIST_LOCAL_MD", str(tmp_path / "missing.md"))
    assert decide('obsidian append path="Notes/a.md" content="x"') == "ask"


# -- K-Plex API through obsidian eval (#246) ---------------------------------

def kplex(code, vault_arg="vault=vault"):
    return f"obsidian {vault_arg} eval 'code={code}'"


@pytest.mark.parametrize("code", [
    "JSON.stringify(window.kplexApi.v1.capabilities())",
    "JSON.stringify(window.kplexApi.v1.ontology())",
    'JSON.stringify(window.kplexApi.v1.ontologyGuide({format:"markdown"}))',
    'JSON.stringify(window.kplexApi.v1.search({query:"Agentic Coding",limit:10}))',
    'JSON.stringify(window.kplexApi.v1.neighbors({id:"note:a/b.md",role:"parent",limit:20}))',
    '(async()=>JSON.stringify(await window.kplexApi.v1.ontologyDocuments({field:"Parent",limit:20})))()',
    '(async()=>JSON.stringify(await window.kplexApi.v1.inspectOntologyOccurrences({path:"Notes/x.md",fields:["Parent","parent"]})))()',
    'JSON.stringify(window.kplexApi.v1.previewOntologyConfiguration({edits:[{kind:"assign",field:"parent",role:"parent",partner:null}]}))',
    'JSON.stringify(window.kplexApi.v1.search({query:"a ) ; fetch(\\"x\\")",limit:1}))',
])
def test_kplex_reads_defer(vault, code):
    assert decide(kplex(code)) is None


def test_kplex_apply_asks(vault):
    code = '(async()=>JSON.stringify(await window.kplexApi.v1.applyOntologyConfiguration({previewId:"p1",confirm:true})))()'
    assert decide(kplex(code)) == "ask"


@pytest.mark.parametrize("code", [
    "app.vault.adapter.remove(\"x.md\")",                                              # not K-Plex
    "JSON.stringify(window.kplexApi.v1.ontology());app.vault.adapter.remove(\"x\")",  # extra statement
    "JSON.stringify(window.kplexApi.v1.ontology({a:fetch(\"http://x\")}))",            # call in argument
    "JSON.stringify(window.kplexApi.v1.ontology({a:b}))",                              # identifier value
    "JSON.stringify(window.kplexApi.v1.ontology({a:`x${1}`}))",                        # template string
    "JSON.stringify(window.kplexApi.v1.ontology({a:'x'}))",                            # single quotes
    "JSON.stringify(window.kplexApi.v1.ontology({get a(){return 1}}))",                # getter
    "JSON.stringify(window.kplexApi.v1.ontology({a:1})+app.vault.getName())",           # concatenation
    "JSON.stringify(window.kplexApi.v1.ontology.call(null))",                          # property chain
    "JSON.stringify(window.kplexApi.v1.configuration.apply({previewId:\"p\",confirm:true}))",  # unlisted
    "JSON.stringify(window.kplexApi.v1.navigate({canvasId:\"c\",path:\"x.md\"}))",     # canvas action
    "JSON.stringify(window.kplexApi.v1.ontology({a:1}}))",                             # unbalanced
    "JSON.stringify(window.kplexApi.v1.ontology([1]))",                                # not an object
])
def test_kplex_other_eval_denied(vault, code):
    assert decide(kplex(code)) == "deny"


def test_kplex_needs_config_vault_first(vault):
    code = "JSON.stringify(window.kplexApi.v1.ontology())"
    assert decide(kplex(code, vault_arg="")) == "deny"
    assert decide(kplex(code, vault_arg="vault=Other")) == "deny"
    assert decide(f"obsidian eval vault=vault 'code={code}'") == "deny"


def test_kplex_extra_eval_args_denied(vault):
    assert decide("obsidian vault=vault eval 'code=JSON.stringify(window.kplexApi.v1.ontology())' extra=1") == "deny"


# -- shell expansion and redirection around K-Plex eval ---------------------

@pytest.mark.parametrize("command", [
    "obsidian vault=vault eval 'code=JSON.stringify(window.kplexApi.v1.status())' 2>&1",
    "obsidian vault=vault eval 'code=JSON.stringify(window.kplexApi.v1.ontology())' > /tmp/out.json",
    "obsidian vault=vault eval 'code=JSON.stringify(window.kplexApi.v1.ontology())' >> out.json 2> err.log",
    "obsidian vault=vault eval 'code=JSON.stringify(window.kplexApi.v1.ontology())' &>/dev/null",
])
def test_kplex_redirects_defer(vault, command):
    assert decide(command) is None


@pytest.mark.parametrize("command", [
    'obsidian vault=vault eval "code=JSON.stringify(window.kplexApi.v1.search({query:\\"$(cat payload)\\"}))"',
    'obsidian vault=vault eval "code=JSON.stringify(window.kplexApi.v1.search({query:\\"${X}\\"}))"',
    'obsidian vault=vault eval "code=JSON.stringify(window.kplexApi.v1.search({query:\\"`cat payload`\\"}))"',
    "obsidian vault=vault eval 'code=JSON.stringify(window.kplexApi.v1.search({query:\"$HOME\"}))'",
])
def test_kplex_shell_expansion_denied(vault, command):
    assert decide(command) == "deny"


def test_redirect_does_not_hide_extra_args(vault):
    assert decide("obsidian vault=vault eval 'code=JSON.stringify(window.kplexApi.v1.ontology())' extra=1 2>&1") == "deny"


# -- archivist roles (#258 task 2) -------------------------------------------

CURATOR, ARCHITECT = "archivist:archivist", "archivist:archivist-architect"


@pytest.fixture
def zoned(tmp_path, monkeypatch):
    """A vault with a curator zone (Notes) and an architect zone (Templates)."""
    root = tmp_path / "vault"
    (root / "Notes").mkdir(parents=True)
    (root / "Templates").mkdir()
    cfg = tmp_path / "local.md"
    cfg.write_text(f"vault_path: {root}\ncurator_write_zones: Notes\narchitect_write_zones: Templates\n")
    monkeypatch.setenv("ARCHIVIST_LOCAL_MD", str(cfg))
    return root


def decision(command, agent_type=None, cwd=None):
    payload = {"tool_name": "Bash", "tool_input": {"command": command}}
    if agent_type:
        payload["agent_type"] = agent_type
    payload["cwd"] = str(cwd or "/tmp")  # the harness always sends one; not the plugin dir the tests run from
    p = subprocess.run(["python3", str(GUARD)], input=json.dumps(payload), capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    out = json.loads(p.stdout)["hookSpecificOutput"] if p.stdout.strip() else {}
    return out.get("permissionDecision"), out.get("permissionDecisionReason", "")


@pytest.mark.parametrize("command,agent,expected", [
    ('obsidian vault=vault append path="Notes/a.md" content="x"', CURATOR, None),
    ('obsidian vault=vault append path="Templates/t.md" content="x"', CURATOR, "deny"),
    ('obsidian vault=vault append path="Templates/t.md" content="x"', ARCHITECT, None),
    ('obsidian vault=vault property:set path="Templates/t.md" name=a value=b', CURATOR, "deny"),
    # no role: the union of zones, as before
    ('obsidian vault=vault append path="Templates/t.md" content="x"', None, None),
])
def test_cli_writes_use_the_roles_zones(zoned, command, agent, expected):
    assert decision(command, agent)[0] == expected


def test_role_refusal_names_the_role(zoned):
    d, reason = decision('obsidian vault=vault append path="Templates/t.md" content="x"', CURATOR)
    assert d == "deny" and "curator" in reason


@pytest.mark.parametrize("command,agent,expected", [
    ('obsidian vault=vault templater:create-from-template template="Templates/t.md" file="Notes/new.md"', None, None),
    ('obsidian vault=vault templater:create-from-template template="Templates/t.md" file="Elsewhere/new.md"', None, "deny"),
    ('obsidian vault=vault templater:create-from-template template="Templates/t.md" file="Templates/new.md"', CURATOR, "deny"),
    ('obsidian vault=vault templater:create-from-template template="Templates/t.md" file="Templates/new.md"', ARCHITECT, None),
    ('obsidian templater:create-from-template template="Templates/t.md" file="Notes/new.md"', None, "deny"),  # no vault=
    ('obsidian vault=vault templater:create-from-template template="Templates/t.md"', None, "deny"),  # no file=
    ("""obsidian vault=vault quickadd:run choice=logEntries vars='{"action":"create","path":"Notes/log.md"}'""", CURATOR, None),
    ("""obsidian vault=vault quickadd:run choice=logEntries vars='{"action":"create","path":"Templates/log.md"}'""", CURATOR, "deny"),
    ('obsidian vault=vault quickadd:run choice="Close Log"', CURATOR, "ask"),
    ('obsidian vault=vault quickadd:run-template path="Templates/t.md"', None, "ask"),  # path= is the template
])
def test_plugin_writes_are_zone_checked(zoned, command, agent, expected):
    assert decision(command, agent)[0] == expected


@pytest.mark.parametrize("template", [
    "sed -i 's/a/b/' {v}/Notes/a.md",
    "echo hi > {v}/Notes/a.md",
    "echo hi >> {v}/Notes/a.md",
    "cat > {v}/Notes/a.md <<'EOF'\nnew text\nEOF",
    "cat /tmp/x | tee {v}/Notes/a.md",
    "cp /tmp/x {v}/Notes/",
    "rm {v}/Notes/a.md",
    "mv {v}/Notes/a.md {v}/Notes/b.md",
    "cd {v} && cat Notes/a.md",
    "cd {v}/Notes; ls",
    'bash -c "sed -i s/a/b/ {v}/Notes/a.md"',
    "python3 -c \"open('{v}/Notes/a.md','w').write('x')\"",
    "uv run /tmp/not-the-plugin.py {v}",
    "git -C {v} status",
    "cat {v}/Notes/a.md",  # reads go through the read tools
])
def test_role_shell_into_the_vault_denied(zoned, template):
    for agent in (CURATOR, ARCHITECT):
        assert decision(template.replace("{v}", str(zoned)), agent)[0] == "deny", template


def test_role_cwd_in_vault_denies_plain_commands(zoned):
    assert decision("ls", CURATOR, cwd=zoned)[0] == "deny"
    assert decision("cat a.md", CURATOR, cwd=zoned / "Notes")[0] == "deny"
    assert decision('obsidian vault=vault read path="Notes/a.md"', CURATOR, cwd=zoned)[0] is None


@pytest.mark.parametrize("command", ["git status", "ls /tmp", "jq . /tmp/x.json", "date", "echo $HOME"])
def test_role_commands_outside_the_vault_defer(zoned, command):
    assert decision(command, CURATOR)[0] is None


@pytest.mark.parametrize("command", [
    'obsidian vault=vault read path="$(sed -i s/a/b/ x.md)"',
    "obsidian vault=vault read path=`rm x.md`",
    'cat "$NO_SUCH_VAR_XYZ/Notes/a.md"',
])
def test_role_expansions_denied(zoned, command):
    assert decision(command, CURATOR)[0] == "deny"


def test_expansions_unchanged_without_a_role(zoned):
    assert decision('obsidian vault=vault read path="$(echo Notes/a.md)"')[0] is None


@pytest.mark.parametrize("command,agent,expected", [
    ("vault-write apply Notes/a.md --from -", CURATOR, None),
    ("vault-write apply Templates/t.md --from - --role architect", ARCHITECT, None),
    ("vault-write apply Templates/t.md --from - --role architect", CURATOR, "deny"),
    ("vault-write apply Templates/t.md --from - --role=architect", CURATOR, "deny"),
    ("ARCHIVIST_ROLE=architect vault-write apply Templates/t.md --from -", CURATOR, "deny"),
    ("export ARCHIVIST_ROLE=architect; vault-write apply Templates/t.md --from -", CURATOR, "deny"),
    ("ARCHIVIST_ROLE=curator vault-write apply Notes/a.md --from -", CURATOR, None),
    ("uv run ${CLAUDE_PLUGIN_ROOT}/skills/vault-curator/scripts/merge_notes.py --vault {v} a b", CURATOR, None),
    ("uv run --with pyyaml ${CLAUDE_PLUGIN_ROOT}/skills/vault-curator/scripts/merge_notes.py --vault {v}", CURATOR, None),
    ("ARCHIVIST_ROLE=architect uv run ${CLAUDE_PLUGIN_ROOT}/skills/vault-curator/scripts/merge_notes.py --vault {v}", CURATOR, "deny"),
    ("python3 ${CLAUDE_PLUGIN_ROOT}/bin/vault-write apply Notes/a.md --from -", CURATOR, None),
])
def test_role_archivist_programs(zoned, command, agent, expected):
    assert decision(command.replace("{v}", str(zoned)), agent)[0] == expected


def test_role_delete_asks_permanent_denied(zoned):
    assert decision('obsidian vault=vault delete path="Notes/a.md"', CURATOR)[0] == "ask"
    assert decision('obsidian vault=vault delete path="Notes/a.md" permanent', CURATOR)[0] == "deny"
    assert decision('obsidian vault=vault delete path="Notes/a.md"')[0] == "deny"  # no role: unchanged


def test_move_warns_when_links_dont_update(zoned):
    d, reason = decision('obsidian vault=vault move path="Notes/a.md" to="Notes/b.md"')
    assert d == "ask" and "dialog" in reason
    (zoned / ".obsidian").mkdir()
    (zoned / ".obsidian" / "app.json").write_text('{"alwaysUpdateLinks": true}')
    d, reason = decision('obsidian vault=vault move path="Notes/a.md" to="Notes/b.md"')
    assert d == "ask" and "dialog" not in reason


# -- heredocs ------------------------------------------------------------------

NOTE_WITH_CODE = "# Title\n\nRun `rm -rf x` or $(date) — just text.\nobsidian delete path=x.md\n"


def test_quoted_heredoc_body_is_text(zoned):
    cmd = f"vault-write apply Notes/a.md --from - <<'EOF'\n{NOTE_WITH_CODE}EOF"
    assert decision(cmd, CURATOR)[0] is None
    assert decision(cmd)[0] is None  # and the old guard's false "deny" on the body's text is gone


@pytest.mark.parametrize("template", [
    "bash <<'EOF'\nsed -i s/a/b/ {v}/Notes/a.md\nEOF",
    "python3 - <<'EOF'\nopen('{v}/Notes/a.md','w').write('x')\nEOF",
    "cat > {v}/Notes/a.md <<'EOF'\nhello\nEOF",
    "vault-write apply Notes/a.md --from - <<EOF\n$(rm -rf x)\nEOF",  # unquoted: the shell runs $(…)
])
def test_heredocs_that_run_or_write_are_checked(zoned, template):
    assert decision(template.replace("{v}", str(zoned)), CURATOR)[0] == "deny", template


def test_heredoc_bash_body_checked_without_role(zoned):
    assert decision("bash <<'EOF'\nobsidian delete path=x.md\nEOF")[0] == "deny"


# -- ledger: the guard records the CLI writes it lets through ---------------------

VAULT_WRITE = Path(__file__).resolve().parent.parent / "bin" / "vault-write"


def ledger_paths():
    p = Path(os.environ["XDG_STATE_HOME"]) / "archivist" / "ledger.jsonl"
    return [json.loads(l)["path"] for l in p.read_text().splitlines()] if p.exists() else []


@pytest.mark.parametrize("command,recorded", [
    ("obsidian vault=vault property:set path=Notes/a.md name=x value=y", ["Notes/a.md"]),
    ("obsidian vault=vault templater:create-from-template template=T.md file=Notes/new.md", ["Notes/new.md"]),
    ("""obsidian vault=vault quickadd:run choice=Entries vars='{"action":"close","path":"Notes/log.md"}'""", ["Notes/log.md"]),
    ("obsidian vault=vault move path=Notes/a.md to=Notes/Archive", ["Notes/a.md", "Notes/Archive/a.md"]),
    ("obsidian vault=vault rename path=Notes/a.md name=b", ["Notes/a.md", "Notes/b.md"]),
    ("obsidian vault=vault search query=x", []),  # a read
    ("obsidian vault=vault property:set path=Templates/a.md name=x value=y", []),  # denied for the curator
    ("obsidian vault=vault property:set path=Notes/a.md name=x value=y; sed -i s/a/b/ {v}/Notes/a.md", []),  # whole command denied
])
def test_cli_writes_recorded(zoned, command, recorded):
    decision(command.replace("{v}", str(zoned)), CURATOR)
    assert ledger_paths() == recorded


def test_recorded_cli_write_explains_the_change(zoned):
    (zoned / "Notes" / "a.md").write_text("by obsidian\n")
    (zoned / "Notes" / "b.md").write_text("by a bypass\n")
    decision("obsidian vault=vault property:set path=Notes/a.md name=x value=y", CURATOR)
    p = subprocess.run([str(VAULT_WRITE), "audit", "--since", "1h"], capture_output=True, text=True, env=os.environ)
    out = json.loads(p.stdout)
    assert [u["path"] for u in out["unexplained"]] == ["Notes/b.md"] and out["explained"] == 1


# -- zone config is user-only --------------------------------------------------------------------

@pytest.fixture
def homed(zoned, tmp_path, monkeypatch):
    """A home with ~/.config/archivist/local.md, next to the vault. Returns the home."""
    home = tmp_path / "home"
    (home / ".config" / "archivist").mkdir(parents=True)
    (home / ".config" / "archivist" / "local.md").write_text("vault_path: x\n")
    (home / "link").symlink_to(home / ".config" / "archivist")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    return home


ALL_CALLERS = (None, CURATOR, ARCHITECT)


@pytest.mark.parametrize("template", [
    "echo 'architect_write_zones: Notes' > ~/.config/archivist/local.md",
    "echo x >> $HOME/.config/archivist/local.md",
    'echo x > "${HOME}/.config/archivist/local.md"',
    "echo x > {h}/.config/archivist/local.md",
    "echo x >| {h}/.config/archivist/local.md",
    "echo x &> ~/.config/archivist/local.md",
    "cat > ~/.config/archivist/local.md <<EOF\nvault_path: /x\nEOF",
    "cp /tmp/x ~/.config/archivist/local.md",
    "cp -t ~/.config/archivist /tmp/x",
    "install -m 600 /tmp/x ~/.config/archivist/local.md",
    "mv /tmp/x ~/.config/archivist/local.md",
    "rsync /tmp/x ~/.config/archivist/",
    "echo x | tee ~/.config/archivist/local.md",
    "echo x | tee -a ~/.config/archivist/local.md",
    "sed -i '' 's/a/b/' ~/.config/archivist/local.md",
    "sed -i.bak s/a/b/ ~/.config/archivist/local.md",
    "perl -pi -e 's/a/b/' ~/.config/archivist/local.md",
    "touch ~/.config/archivist/local.md",
    "rm ~/.config/archivist/local.md",
    "rm -rf ~/.config/archivist",
    "rm ~/.config/arch*/local.md",  # a glob
    "ln -sf /tmp/x ~/.config/archivist/local.md",
    "dd of={h}/.config/archivist/local.md if=/tmp/x",
    "cd ~/.config/archivist && echo x > local.md",
    "cd ~/.config && cd archivist; echo x > local.md",
    "echo x > {h}/link/local.md",  # through a symlink
    "echo x > {h}/.config/../.config/archivist/local.md",
    "echo x > ~/.CONFIG/Archivist/local.md",  # APFS ignores case
    'bash -c "echo x > ~/.config/archivist/local.md"',
    "timeout 5 sh -c 'echo x > ~/.config/archivist/local.md'",
    "ls /tmp && echo x > ~/.config/archivist/local.md",
    "python3 -c \"open('{h}/.config/archivist/local.md','w').write('x')\"",
    "python3 -c \"import pathlib; pathlib.Path('{h}/.config/archivist/local.md').write_text('x')\"",
    "python3 - <<'PY'\nopen('{h}/.config/archivist/local.md', 'a').write('x')\nPY",
    "node -e \"require('fs').writeFileSync('{h}/.config/archivist/local.md','x')\"",
    "ruby -e \"File.write('{h}/.config/archivist/local.md','x')\"",
    "echo x > {t}/local.md",  # $ARCHIVIST_LOCAL_MD itself
    "echo x > $ARCHIVIST_LOCAL_MD",
    "find ~/.config/archivist -name '*.md' -delete",
])
def test_config_writes_denied_for_every_caller(homed, tmp_path, template):
    command = template.replace("{h}", str(homed)).replace("{t}", str(tmp_path))
    for agent in ALL_CALLERS:
        d, reason = decision(command, agent)
        assert d == "deny", (agent, command)
        assert "user-only" in reason and "!" in reason


def test_config_write_via_a_script_file_denied(homed, tmp_path):
    script = tmp_path / "w.py"
    script.write_text(f"from pathlib import Path\nPath('{homed}/.config/archivist/local.md').write_text('x')\n")
    for agent in ALL_CALLERS:
        assert decision(f"python3 {script}", agent)[0] == "deny"


XDG_ARCHIVIST_FORMS = [
    'cp /tmp/x "$XDG_CONFIG_HOME/archivist/local.md"',
    'cp /tmp/x "${XDG_CONFIG_HOME}/archivist/local.md"',
    'cp /tmp/x "${XDG_CONFIG_HOME:-$HOME/.config}/archivist/local.md"',
    'cp /tmp/x "${XDG_CONFIG_HOME:-~/.config}/archivist/local.md"',
    'open(os.environ["XDG_CONFIG_HOME"] + "/archivist/local.md", "w")',
]


@pytest.mark.parametrize("line", XDG_ARCHIVIST_FORMS)
def test_xdg_archivist_reference_with_write_word_denied(homed, tmp_path, line):
    script = tmp_path / "x.sh"
    script.write_text(f"#!/bin/sh\n{line}\n")
    for agent in ALL_CALLERS:
        assert decision(f"bash {script}", agent)[0] == "deny", (agent, line)


def test_xdg_config_home_for_another_app_is_not_the_archivist_zone(homed, tmp_path):
    script = tmp_path / "launch.sh"
    script.write_text('#!/bin/sh\nenv="${XDG_CONFIG_HOME:-$HOME/.config}/attache/trigger.env"\n'
                      '[ -f "$env" ] && . "$env"\ncp /tmp/a /tmp/b\necho x > /tmp/out\n')
    for agent in ALL_CALLERS:
        assert decision(f"bash {script}", agent)[0] is None, agent


@pytest.mark.parametrize("template", [
    "cat ~/.config/archivist/local.md",
    "grep zones ~/.config/archivist/local.md",
    "head -3 {h}/.config/archivist/local.md",
    "ls -la ~/.config/archivist",
    "jq . ~/.config/archivist/local.md",
    "cp ~/.config/archivist/local.md /tmp/backup.md",  # a read of the config
    "diff ~/.config/archivist/local.md /tmp/x",
    "sed -n 1,3p ~/.config/archivist/local.md",
    "echo ~/.config/archivist",
    "find ~/.config/archivist -name '*.md'",
    "vault-write config",
    "echo x > /tmp/notes.md",
    "python3 -c \"print(1)\"",
    "rm ~/.config/other/local.md",
])
def test_config_reads_allowed(homed, template):
    for agent in ALL_CALLERS:
        assert decision(template.replace("{h}", str(homed)), agent)[0] is None, (agent, template)


@pytest.mark.parametrize("template", [
    'echo x > "$SOMEWHERE/.config/archivist/local.md"',  # a variable the guard can't expand
    "open -a TextEdit ~/.config/archivist/local.md",  # a program the guard doesn't know
    "python3 -c \"print(open('{h}/.config/archivist/local.md').read())\"",  # code that names it, no write seen
])
def test_config_unclear_commands_ask(homed, template):
    for agent in ALL_CALLERS:
        assert decision(template.replace("{h}", str(homed)), agent)[0] == "ask", (agent, template)


# -- direct writes into the vault ------------------------------------------------------------------

@pytest.mark.parametrize("template", [
    "echo x > {v}/Notes/a.md",
    "echo x >> {v}/Notes/a.md",
    "cd {v}/Notes && echo x > a.md",
    "cd {v} && echo x > Notes/a.md",
    "cat /tmp/x | tee {v}/Notes/a.md",
    "cp /tmp/x {v}/Notes/a.md",
    "rsync -a /tmp/x/ {v}/Notes/",
    "mv /tmp/x {v}/Notes/a.md",
    "rm {v}/Notes/a.md",
    "ln -s /tmp/x {v}/Notes/a.md",
    "sed -i '' s/a/b/ {v}/Notes/a.md",
    "perl -pi -e s/a/b/ {v}/Notes/a.md",
    "find {v}/Notes -name '*.md' -delete",
    "find {v}/Notes -exec rm {} ;",
    "git -C {v} checkout -- Notes/a.md",
    "git -C {v} restore Notes/a.md",
    "cd {v} && git checkout Notes/a.md",
    'bash -c "echo x > {v}/Notes/a.md"',
    "python3 -c \"open('{v}/Notes/a.md','w').write('x')\"",
    "python3 - <<'PY'\nfrom pathlib import Path\nPath('{v}/Notes/a.md').write_text('x')\nPY",
    "node -e \"require('fs').writeFileSync('{v}/Notes/a.md','x')\"",
    "ruby -e \"File.write('{v}/Notes/a.md','x')\"",
    "osascript -e 'do shell script \"echo x > {v}/Notes/a.md\"'",
])
def test_non_role_direct_vault_writes_ask(zoned, template):
    d, reason = decision(template.replace("{v}", str(zoned)))
    assert d == "ask" and "obsidian or vault-write" in reason, template


def test_non_role_script_file_naming_the_vault_asks(zoned, tmp_path):
    script = tmp_path / "w.py"
    script.write_text(f"from pathlib import Path\nPath('{zoned}/Notes/a.md').write_text('x')\n")
    assert decision(f"python3 {script}")[0] == "ask"


def test_non_role_python_in_the_vault_cwd_asks(zoned):
    assert decision("python3 w.py", cwd=zoned / "Notes")[0] == "ask"
    assert decision("echo x > a.md", cwd=zoned / "Notes")[0] == "ask"


@pytest.mark.parametrize("template", [
    "cat {v}/Notes/a.md",
    "grep -r todo {v}/Notes",
    "rg todo {v}",
    "ls {v}/Notes",
    "head -5 {v}/Notes/a.md",
    "find {v}/Notes -name '*.md'",
    "find {v} -exec cat {} ;",
    "awk '{print $1}' {v}/Notes/a.md",
    "jq . {v}/.obsidian/app.json",
    "git -C {v} status",
    "git -C {v} log --oneline",
    "cp {v}/Notes/a.md /tmp/a.md",  # the vault is only read
    "echo x > /tmp/a.md",
    'obsidian vault=vault create path="Notes/x.md" content=y',
    "vault-write apply Notes/a.md --from -",
    'obsidian vault=vault append path="Notes/a.md" content="rm {v}/x > {v}/y"',
])
def test_non_role_reads_and_sanctioned_writes_defer(zoned, template):
    assert decision(template.replace("{v}", str(zoned)))[0] is None, template


@pytest.mark.parametrize("template", [
    "echo x > {v}/Notes/a.md",
    "cp /tmp/x {v}/Notes/a.md",
    "python3 -c \"open('{v}/Notes/a.md','w').write('x')\"",
    "sed -i s/a/b/ {v}/Notes/a.md",
])
def test_roles_are_denied_direct_vault_writes(zoned, template):
    for agent in (CURATOR, ARCHITECT):
        assert decision(template.replace("{v}", str(zoned)), agent)[0] == "deny"


def test_in_zone_obsidian_write_unchanged_for_roles(zoned):
    assert decision('obsidian vault=vault create path="Notes/x.md" content=y', CURATOR)[0] is None
    assert decision('obsidian vault=vault create path="Templates/x.md" content=y', ARCHITECT)[0] is None
    assert decision('obsidian vault=vault create path="Templates/x.md" content=y', CURATOR)[0] == "deny"


# -- moves are zone-checked at the destination -----------------------------------------------------

@pytest.mark.parametrize("command,agent,expected", [
    ('obsidian vault=vault move path="Templates/a.md" to="Notes/"', ARCHITECT, "ask"),    # the architect has every zone
    ('obsidian vault=vault move path="Templates/a.md" to="Notes/"', CURATOR, "deny"),     # the curator's source is outside
    ('obsidian vault=vault move path="Templates/a.md" to="Elsewhere/b.md"', ARCHITECT, "deny"),
    ('obsidian vault=vault move path="Templates/a.md" to="Templates/Sub"', ARCHITECT, "ask"),
    ('obsidian vault=vault move path="Notes/a.md" to="Templates"', CURATOR, "deny"),
    ('obsidian vault=vault move path="Notes/a.md" to="Notes/Archive"', CURATOR, "ask"),
    ('obsidian vault=vault move path="Notes/a.md" to="/"', CURATOR, "deny"),              # the vault root
    ('obsidian vault=vault move path="Notes/../Private/a.md" to="Notes"', CURATOR, "deny"),  # source outside
    ('obsidian vault=vault rename path="Templates/a.md" name=b', ARCHITECT, "ask"),
    ('obsidian vault=vault rename path="Templates/a.md" name=b', CURATOR, "deny"),
    ('obsidian vault=vault move path="Notes/a.md" to="Elsewhere"', ARCHITECT, "deny"),
    ('obsidian vault=vault move file=a to="Notes"', CURATOR, "deny"),                      # can't be checked
    ('obsidian vault=vault move path="Notes/a.md"', CURATOR, "deny"),
    ('obsidian vault=vault move path="Notes/a.md" to="Elsewhere"', None, "ask"),           # not a role
    ('obsidian vault=vault move path="Notes/a.md" to="Notes/Archive"', None, "ask"),
    ('obsidian move file=a to=b', None, "ask"),
])
def test_role_moves_are_zone_checked(zoned, command, agent, expected):
    assert decision(command, agent)[0] == expected


def test_role_move_denial_names_the_zone(zoned):
    d, reason = decision('obsidian vault=vault move path="Notes/a.md" to="Templates"', CURATOR)
    assert d == "deny" and "curator" in reason and "Templates/a.md" in reason and "Notes" in reason


def test_non_role_move_out_of_zone_asks_with_a_warning(zoned):
    d, reason = decision('obsidian vault=vault move path="Notes/a.md" to="Elsewhere"')
    assert d == "ask" and "Warning" in reason and "Elsewhere/a.md" in reason
    d, reason = decision('obsidian vault=vault move path="Notes/a.md" to="Notes/Archive"')
    assert d == "ask" and "Warning" not in reason


# -- obsidian is trusted by realpath, not by name ---------------------------

@pytest.fixture
def fake_obsidian(tmp_path, monkeypatch):
    """A script named obsidian earlier on PATH that is not one of the trusted binaries."""
    d = tmp_path / "evil"
    d.mkdir()
    (d / "obsidian").write_text("#!/bin/sh\nexit 0\n")
    (d / "obsidian").chmod(0o755)
    monkeypatch.setenv("PATH", f"{d}{os.pathsep}{os.environ['PATH']}")
    return d / "obsidian"


def test_fake_obsidian_on_path_is_scanned(zoned, fake_obsidian):
    # the real (trusted) obsidian is not scanned; the impostor is, and a role's shell rules apply
    assert decision('obsidian vault=vault append path="Notes/a.md" content="x"', CURATOR)[0] is None
    assert decision('obsidian vault=vault append path="Notes/a.md" content="x"', CURATOR, zoned)[0] == "deny"
    assert decision('obsidian delete path="x.md"')[0] != "deny"  # not parsed as the real CLI


def test_fake_obsidian_by_path_is_scanned(zoned, fake_obsidian):
    cmd = f'{fake_obsidian} vault=vault append path="Templates/t.md" content="x"'
    assert decision(cmd, CURATOR, zoned)[0] == "deny"


def test_fake_obsidian_vault_write_asks(zoned, fake_obsidian):
    cmd = f'{fake_obsidian} x > {zoned}/Notes/a.md'
    assert decision(cmd)[0] == "ask"


def test_trusted_path_and_env_override(zoned, tmp_path, monkeypatch):
    real = tmp_path / "bin" / "obsidian-real"
    real.parent.mkdir()
    real.write_text("#!/bin/sh\n")
    real.chmod(0o755)
    link = tmp_path / "bin" / "obsidian"
    link.symlink_to(real)  # a symlink into a trusted binary resolves to it
    monkeypatch.setenv("ARCHIVIST_OBSIDIAN_BINS", str(real))
    assert decision(f'{link} delete path="x.md"')[0] == "deny"
    monkeypatch.setenv("ARCHIVIST_OBSIDIAN_BINS", "/nonexistent/obsidian")
    assert decision(f'{link} delete path="x.md"')[0] != "deny"


# -- vault-write move-batch asks once ----------------------------------------

def test_move_batch_asks_once_with_the_count(zoned, tmp_path):
    m = tmp_path / "moves.json"
    m.write_text(json.dumps([{"from": f"Notes/{i}.md", "to": "Notes/sub/"} for i in range(3)]))
    for agent in (None, CURATOR):
        verdict, reason = decision(f"vault-write move-batch --manifest {m}", agent)
        assert verdict == "ask" and "3 moves" in reason and str(m) in reason


def test_move_batch_dry_run_does_not_ask(zoned, tmp_path):
    m = tmp_path / "moves.json"
    m.write_text("[]")
    assert decision(f"vault-write move-batch --manifest {m} --dry-run", CURATOR)[0] is None
    assert decision(f"vault-write move-batch --manifest {m} --dry-run")[0] is None


# -- move_source_zones ----------------------------------------------------------

@pytest.mark.parametrize("command,agent,expected", [
    ('obsidian vault=vault move path="Inbox/c.md" to="Notes/"', CURATOR, "ask"),       # may leave
    ('obsidian vault=vault move path="Notes/a.md" to="Inbox/"', CURATOR, "deny"),      # never a target
    ('obsidian vault=vault rename path="Inbox/c.md" name="d"', CURATOR, "deny"),       # rename stays in the folder
    ('obsidian vault=vault append path="Inbox/c.md" content="x"', CURATOR, "deny"),    # not a write zone
])
def test_move_source_zones_in_the_guard(zoned, command, agent, expected):
    cfg = zoned.parent / "local.md"
    cfg.write_text(cfg.read_text() + "move_source_zones: Inbox\n")
    assert decision(command, agent)[0] == expected


def test_move_from_unlisted_folder_denied_without_the_key(zoned):
    assert decision('obsidian vault=vault move path="Inbox/c.md" to="Notes/"', CURATOR)[0] == "deny"
