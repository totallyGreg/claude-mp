// Run: node --test test/system-map-roles.test.mjs  (needs no OmniFocus: a stand-in osascript answers by script content)
// Tag roles: code says @feedback, the System Map (conventions.feedbackTag) holds the user's tag ID.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeUserSet, applySet, expandRoles } from '../build/system-map.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Run the built ofo; `answers` = {map, set, discover, oldNote, write}. Returns what each OmniFocus call received. */
function run(args, { map = null, tags = {}, discover = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ofo-map-'));
  const log = join(dir, 'log.json');
  const shim = join(dir, 'osascript');
  const cfg = { map, tags, discover };
  writeFileSync(shim, `#!/usr/bin/env node
const fs = require('fs');
const cfg = ${JSON.stringify(cfg)};
const js = process.argv[3];
const seen = fs.existsSync('${log}') ? JSON.parse(fs.readFileSync('${log}', 'utf-8')) : [];
seen.push(js); fs.writeFileSync('${log}', JSON.stringify(seen));
let a;
if (js.includes('var args =')) a = { success: true };
else if (js.includes('discoverSystem')) a = { success: true, map: cfg.discover.map, oldNote: cfg.discover.oldNote };
else if (js.includes('const refs =')) a = { success: true, note: cfg.map === null ? null : JSON.stringify(cfg.map), tags: cfg.tags };
else if (js.includes('task.note = ')) a = { success: true, taskId: 'TASK1' };
else a = cfg.map === null ? { success: false, error: 'missing' } : { success: true, note: JSON.stringify(cfg.map), roleNames: {}, taskId: 'TASK1' };
process.stdout.write(JSON.stringify(a));
`);
  chmodSync(shim, 0o755);
  let out = '', code = 0;
  try {
    out = execFileSync('node', [join(root, 'build', 'ofo-cli.js'), ...args], {
      encoding: 'utf-8', env: { ...process.env, PATH: dir + ':' + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) { out = String(e.stdout || '') + String(e.stderr || ''); code = e.status; }
  let calls = [];
  try { calls = JSON.parse(readFileSync(log, 'utf-8')).map((s) => s.replace(/\\"/g, '"').replace(/\\\\/g, '\\')); } catch { /* none */ }
  const dispatched = calls.filter((c) => c.includes('var args ='))
    .map((c) => JSON.parse(/var args = (\{.*?\});\n/s.exec(c)[1]));
  const written = calls.filter((c) => c.includes('task.note = ')).map((c) => JSON.parse(JSON.parse(/task\.note = (".*");\n/.exec(c)[1])));
  return { out, code, calls, dispatched, written };
}

const MAP = { schemaVersion: 1, conventions: { feedbackTag: 'IDFB', waitingTag: 'IDW' } };

test('@feedback in list tagged resolves to the System Map ID', () => {
  const r = run(['list', 'tagged', '@feedback'], { map: MAP });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.dispatched.at(-1).tag, 'IDFB');
});

test('@role resolves in create --tags and update --add-tag; names and IDs pass through', () => {
  const c = run(['create', '--name', 'n', '--tags', '@feedback,Plain'], { map: MAP });
  assert.deepEqual(c.dispatched.at(-1).tags, ['IDFB', 'Plain']);
  const u = run(['update', 'T1', '--add-tag', '@waiting', '--remove-tag', 'omnifocus:///tag/X'], { map: MAP });
  assert.deepEqual(u.dispatched.at(-1).add, ['IDW']);
  assert.deepEqual(u.dispatched.at(-1).remove, ['omnifocus:///tag/X']);
});

test('the map is read once per run, and not at all without a role', () => {
  const two = run(['create', '--name', 'n', '--tags', '@feedback,@waiting'], { map: MAP });
  assert.equal(two.calls.filter((c) => !c.includes('var args =')).length, 1);
  const none = run(['create', '--name', 'n', '--tags', 'Plain'], { map: MAP });
  assert.equal(none.calls.length, 1);
});

test('an unset role is an error naming the --set command; nothing is sent', () => {
  const r = run(['list', 'tagged', '@agent'], { map: MAP });
  assert.equal(r.code, 1);
  assert.match(r.out, /System Map has no agentTag; run: ofo system-map --set agentTag=<tag id, link or name>/);
  assert.equal(r.dispatched.length, 0);
});

test('an unknown role is an error', () => {
  const r = run(['list', 'tagged', '@nope'], { map: MAP });
  assert.equal(r.code, 1);
  assert.match(r.out, /Unknown tag role @nope/);
});

test('--set resolves a name to its ID and stores it, keeping the rest', () => {
  const r = run(['system-map', '--set', 'feedbackTag=Feedback🔊'], { map: { ...MAP, tags: { categories: {} } }, tags: { feedbackTag: { id: 'ID9', name: 'Feedback🔊' } } });
  assert.equal(r.code, 0, r.out);
  const m = r.written.at(-1);
  assert.equal(m.conventions.feedbackTag, 'ID9');
  assert.equal(m.conventions.waitingTag, 'IDW');
  assert.deepEqual(m.conventions.userSet, ['feedbackTag']);
  assert.deepEqual(m.tags, { categories: {} });
});

test('--set with an unknown tag, an unknown key or no map writes nothing', () => {
  const a = run(['system-map', '--set', 'feedbackTag=nope'], { map: MAP, tags: { feedbackTag: null } });
  assert.equal(a.code, 1); assert.match(a.out, /Tag not found: nope/); assert.equal(a.written.length, 0);
  const b = run(['system-map', '--set', 'colorTag=x'], { map: MAP });
  assert.equal(b.code, 1); assert.match(b.out, /Unknown System Map key: colorTag/);
  const c = run(['system-map', '--set', 'feedbackTag=x'], { map: null, tags: { feedbackTag: { id: 'I', name: 'x' } } });
  assert.equal(c.code, 1); assert.match(c.out, /run: ofo system-map --refresh/); assert.equal(c.written.length, 0);
});

test('--refresh keeps the keys the user set and takes the rest from discovery', () => {
  const old = { conventions: { feedbackTag: 'KEEP', waitingTag: 'OLD', userSet: ['feedbackTag'] } };
  const fresh = { schemaVersion: 1, conventions: { feedbackTag: null, waitingTag: 'DISCOVERED', somedayTag: 'S' } };
  const r = run(['system-map', '--refresh'], { discover: { map: fresh, oldNote: JSON.stringify(old) } });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.written.at(-1).conventions, { feedbackTag: 'KEEP', waitingTag: 'DISCOVERED', somedayTag: 'S', userSet: ['feedbackTag'] });
});

test('mergeUserSet, applySet and expandRoles as functions', () => {
  assert.deepEqual(mergeUserSet(null, { a: 1 }), { a: 1 });
  assert.deepEqual(mergeUserSet({ conventions: { x: 1 } }, { conventions: { x: 2 } }), { conventions: { x: 2 } });
  assert.deepEqual(applySet({ conventions: { userSet: ['a'] } }, { b: 'B' }).conventions, { b: 'B', userSet: ['a', 'b'] });
  assert.deepEqual(expandRoles(['@review', 'N'], { reviewTag: 'R' }), ['R', 'N']);
});
