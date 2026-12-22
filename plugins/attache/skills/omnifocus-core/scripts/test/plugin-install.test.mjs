// `ofo plugin-install --print` names the shipped bundle without opening anything (no OmniFocus needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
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

test('plugin-install rejects unknown flags', () => {
  const r = spawnSync(ofo, ['plugin-install', '--bogus'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
});
