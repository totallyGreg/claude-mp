// check-bundle.sh must fail when the bundle's code changes but manifest.json's version doesn't
// (OmniFocus reloads a plug-in only when the version changes). Runs in a throwaway git repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../../../attache-analyst/scripts/check-bundle.sh');
const realBundle = path.resolve(here, '../../../attache-analyst/scripts/build/Attache.omnifocusjs');

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};

function fixture() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-version-'));
  const bundle = path.join(repo, 'build', 'Attache.omnifocusjs');
  fs.mkdirSync(path.dirname(bundle), { recursive: true });
  fs.cpSync(realBundle, bundle, { recursive: true });
  git(repo, 'init', '-q');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  const check = (env = {}) => spawnSync('bash', [script], {
    encoding: 'utf8',
    env: { ...process.env, CHECK_BUNDLE_VERSION_ONLY: '1', CHECK_BUNDLE_DIR: bundle, CHECK_BUNDLE_BASE: 'HEAD', ...env },
  });
  return { repo, bundle, check };
}

const probe = (bundle) => fs.appendFileSync(path.join(bundle, 'Resources', 'whatNow.js'), '\n// probe\n');
const bump = (bundle) => {
  const m = path.join(bundle, 'manifest.json');
  fs.writeFileSync(m, fs.readFileSync(m, 'utf8').replace(/"version": "[^"]*"/, '"version": "999.0.0"'));
};

test('code change without a manifest bump fails, naming manifest.json', () => {
  const f = fixture();
  probe(f.bundle);
  const r = f.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /manifest\.json/);
  assert.match(r.stderr, /raise the version/i);
});

test('code change with a manifest bump passes', () => {
  const f = fixture();
  probe(f.bundle);
  bump(f.bundle);
  const r = f.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('no code change passes', () => {
  const r = fixture().check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('docs-only change outside the bundle passes', () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.repo, 'README.md'), 'docs\n');
  const r = f.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a missing base ref skips with a warning instead of failing', () => {
  const f = fixture();
  probe(f.bundle);
  const r = f.check({ CHECK_BUNDLE_BASE: 'origin/nope' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /skip/i);
});

// Pre-commit hook path: CHECK_BUNDLE_STAGED=1 compares the staged bundle with HEAD.
test('hook path: staged code change without a staged bump fails', () => {
  const f = fixture();
  probe(f.bundle);
  git(f.repo, 'add', '-A');
  const r = f.check({ CHECK_BUNDLE_STAGED: '1' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /manifest\.json/);
});

test('hook path: staged code change with a staged bump passes', () => {
  const f = fixture();
  probe(f.bundle);
  bump(f.bundle);
  git(f.repo, 'add', '-A');
  const r = f.check({ CHECK_BUNDLE_STAGED: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('hook path: a bump left unstaged does not count', () => {
  const f = fixture();
  probe(f.bundle);
  git(f.repo, 'add', '-A');
  bump(f.bundle);
  const r = f.check({ CHECK_BUNDLE_STAGED: '1' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
});
