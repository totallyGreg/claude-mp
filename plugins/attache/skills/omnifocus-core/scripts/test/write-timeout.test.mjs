// Run: node --test test/write-timeout.test.mjs  (needs no OmniFocus: a stand-in osascript never answers)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { explainAppleScriptError, isWriteCall } from '../build/ofo-transport.js';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'build', 'ofo-cli.js');
const killed = { message: 'timed out', killed: true, signal: 'SIGTERM' };

function silent(args) {
  const dir = mkdtempSync(join(tmpdir(), 'ofo-slow-'));
  writeFileSync(join(dir, 'osascript'), '#!/bin/sh\nexec sleep 5\n');
  chmodSync(join(dir, 'osascript'), 0o755);
  writeFileSync(join(dir, 'pgrep'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(dir, 'pgrep'), 0o755);
  return spawnSync('node', [cli, ...args], { encoding: 'utf-8', input: '', env: { ...process.env, PATH: dir + ':' + process.env.PATH } });
}

test('a write timeout says the outcome is unknown and to search first', () => {
  const msg = explainAppleScriptError(killed, {}, 15_000, true);
  assert.match(msg, /no answer from OmniFocus within 15s/);
  assert.match(msg, /Outcome unknown: the write may still land when OmniFocus answers; run ofo search before retrying\./);
});

test('a read timeout keeps the old message', () => {
  const msg = explainAppleScriptError(killed, {}, 15_000, false);
  assert.ok(!/Outcome unknown/.test(msg));
  assert.ok(msg.includes('OFO_TRANSPORT=url'));
});

test('which calls are writes', () => {
  for (const v of ['create', 'update', 'move', 'complete', 'drop', 'delete', 'tag']) assert.ok(isWriteCall(v, []), v);
  assert.ok(isWriteCall('project', ['create']) && isWriteCall('project', ['update', 'x']));
  for (const v of ['search', 'info', 'dump', 'tagged', 'tags']) assert.ok(!isWriteCall(v, []), v);
  assert.ok(!isWriteCall('project', ['next', 'x']));
});

test('CLI: update that times out exits 75 with the outcome-unknown error', () => {
  const r = silent(['update', 'abc123', '--name', 'X', '--timeout', '0.3']);
  assert.equal(r.status, 75, r.stdout + r.stderr);
  assert.match(JSON.parse(r.stdout).error, /Outcome unknown/);
});

test('CLI: search that times out exits 1 with the old message', () => {
  const r = silent(['search', 'x', '--timeout', '0.3']);
  assert.equal(r.status, 1);
  assert.ok(!/Outcome unknown/.test(r.stdout));
  assert.match(JSON.parse(r.stdout).error, /no answer from OmniFocus/);
});

test('ofo help documents exit 75', () => {
  const r = spawnSync('node', [cli, 'help'], { encoding: 'utf-8' });
  assert.match(r.stdout, /75 a write/);
});
