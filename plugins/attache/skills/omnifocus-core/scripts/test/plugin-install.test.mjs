// `ofo plugin-install --print` names the shipped bundle without opening anything (no OmniFocus needed).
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

test('plugin-install on a Mac with no Attache plug-in opens the Install dialog (new Mac)', () => {
  const home = mkdtempSync(join(tmpdir(), 'ofo-home-'));   // no Plug-Ins folder holds a bundle
  const r = spawnSync(ofo, ['plugin-install', '--print'], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.firstInstall, true);
  assert.equal(out.dryRun, true);
  assert.deepEqual(out.wouldRun, ['open', out.bundle]);
});

test('plugin-install rejects unknown flags', () => {
  const r = spawnSync(ofo, ['plugin-install', '--bogus'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
});
