#!/usr/bin/env python3
# /// script
# dependencies = [
#   "pytest>=7.0",
#   "pyyaml>=6.0.1",
# ]
# ///
"""Tests for resolve_remote_skill: github.com uses gh, other hosts only when glab knows them."""

import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))

import evaluate_skill
from evaluate_skill import resolve_remote_skill

GITLAB_URL = "https://gitlab.example.com/group/repo/-/tree/main/skills/my-skill?ref_type=heads"
GITHUB_URL = "https://github.com/user/repo/tree/dev/skills/my-skill"


class FakeRun:
    """Stub subprocess.run; records calls, fakes clone + sparse checkout."""

    def __init__(self, glab_auth_ok=True):
        self.glab_auth_ok = glab_auth_ok
        self.calls = []

    def __call__(self, cmd, **kwargs):
        self.calls.append(cmd)
        if cmd[:3] == ['glab', 'auth', 'status']:
            return subprocess.CompletedProcess(cmd, 0 if self.glab_auth_ok else 1, '', 'not logged in')
        if cmd[1:3] == ['repo', 'clone']:
            skill = Path(cmd[4]) / 'skills' / 'my-skill'
            skill.mkdir(parents=True)
            (skill / 'SKILL.md').write_text('---\nname: my-skill\n---\n')
        return subprocess.CompletedProcess(cmd, 0, '', '')


@pytest.fixture
def fake_run(monkeypatch):
    fake = FakeRun()
    monkeypatch.setattr(evaluate_skill.subprocess, 'run', fake)
    return fake


def test_github_uses_gh_without_asking_glab(fake_run):
    path = resolve_remote_skill(GITHUB_URL)
    clone = next(c for c in fake_run.calls if c[1:3] == ['repo', 'clone'])
    assert clone[0] == 'gh'
    assert clone[3] == 'user/repo'
    assert clone[clone.index('--branch') + 1] == 'dev'
    assert not any(c[0] == 'glab' for c in fake_run.calls)
    assert path.endswith('skills/my-skill')


def test_unknown_host_errors_with_login_hint(fake_run, capsys):
    fake_run.glab_auth_ok = False
    with pytest.raises(SystemExit) as exc:
        resolve_remote_skill(GITLAB_URL)
    assert exc.value.code == 1
    err = capsys.readouterr().err
    assert 'glab auth login --hostname gitlab.example.com' in err
    assert not any(c[1:3] == ['repo', 'clone'] for c in fake_run.calls)


def test_missing_glab_is_treated_as_unknown_host(monkeypatch, capsys):
    def raise_missing(cmd, **kwargs):
        raise FileNotFoundError(cmd[0])
    monkeypatch.setattr(evaluate_skill.subprocess, 'run', raise_missing)
    with pytest.raises(SystemExit) as exc:
        resolve_remote_skill(GITLAB_URL)
    assert exc.value.code == 1
    assert 'glab auth login' in capsys.readouterr().err


def test_host_known_to_glab_resolves_with_glab_clone(fake_run):
    path = resolve_remote_skill(GITLAB_URL)
    assert ['glab', 'auth', 'status', '--hostname', 'gitlab.example.com'] in fake_run.calls
    clone = next(c for c in fake_run.calls if c[1:3] == ['repo', 'clone'])
    assert clone[0] == 'glab'
    assert clone[3] == 'group/repo'
    assert clone[clone.index('--branch') + 1] == 'main'
    sparse = next(c for c in fake_run.calls if c[:2] == ['git', 'sparse-checkout'])
    assert sparse[-1] == 'skills/my-skill'
    assert path.endswith('skills/my-skill')


def test_malformed_gitlab_url_reports_expected_format(fake_run, capsys):
    with pytest.raises(SystemExit) as exc:
        resolve_remote_skill("https://gitlab.example.com/group/repo/blob/main/x")
    assert exc.value.code == 1
    err = capsys.readouterr().err
    assert 'Cannot parse GitLab URL' in err
    assert 'https://gitlab.example.com/group/repo/-/tree/branch/path/to/skill' in err
