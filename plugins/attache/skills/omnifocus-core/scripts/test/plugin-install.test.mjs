// `ofo bundle install Attache` opens the shipped bundle and nothing else; --print names it without opening (no OmniFocus needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ofo = join(dirname(fileURLToPath(import.meta.url)), '..', 'ofo');

test('plugin-install --open --print reports the shipped bundle and does not open it', () => {
  const r = spawnSync(ofo, ['plugin-install', '--open', '--print'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, true);
  assert.equal(out.dryRun, true);
  assert.equal(out.source, 'shipped');
  assert.match(out.bundle, /attache-analyst\/scripts\/build\/Attache\.omnifocusjs$/);
  assert.ok(existsSync(out.bundle));
  assert.deepEqual(out.wouldRun, ['open', out.bundle]);
});

test('bundle install Attache only opens the bundle: OmniFocus shows Install or Replace; no folder is read', () => {
  const home = mkdtempSync(join(tmpdir(), 'ofo-home-'));   // no Plug-Ins folder at all
  const r = spawnSync(ofo, ['bundle', 'install', 'Attache', '--print'], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dryRun, true);
  assert.deepEqual(out.wouldRun, ['open', out.bundle]);
  assert.equal(out.pluginsDir, undefined);
  assert.equal(out.steps, undefined);
});

test('--target belongs to --dev-swap only', () => {
  const r = spawnSync(ofo, ['bundle', 'install', 'Attache', '--target', '/tmp'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /--dev-swap/);
});

test('plugin-install rejects unknown flags', () => {
  const r = spawnSync(ofo, ['plugin-install', '--bogus'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
});

test('bundle install with no name lists the shipped bundles; an unknown name fails and lists them', () => {
  const list = spawnSync(ofo, ['bundle', 'install'], { encoding: 'utf8' });
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(JSON.parse(list.stdout).bundles, ['Attache']);
  const bad = spawnSync(ofo, ['bundle', 'install', 'Nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout + bad.stderr, /ofo ships: Attache/);
});

test('the name is case-insensitive and may carry .omnifocusjs; old names still install Attache', () => {
  for (const args of [['bundle', 'install', 'attache.omnifocusjs', '--print'], ['plugin', 'install', '--print'], ['plugin-install', '--print']]) {
    const r = spawnSync(ofo, args, { encoding: 'utf8' });
    assert.equal(r.status, 0, args.join(' ') + ' ' + r.stderr);
    assert.match(JSON.parse(r.stdout).bundle, /Attache\.omnifocusjs$/);
  }
});
