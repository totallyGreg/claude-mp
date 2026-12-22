// The x-success/x-error URL for the Shortcut-backed plug-in actions must carry a path:
// OmniFocus rejects a bare "omnifocus:///" ("URL did not contain enough path components").
// Loads the built returnUrl library with a stubbed PlugIn; needs no OmniFocus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, '../../../attache-analyst');
const file = path.join(dir, 'scripts/build/Attache.omnifocusjs/Resources/returnUrl.js');

function load(documentStub) {
  const ctx = { PlugIn: { Library: class {} }, Version: class {}, document: documentStub };
  const lib = vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx);
  return lib;
}
const win = (perspective) => ({ windows: [{ perspective }] });
const hasPath = (u) => /^omnifocus:\/\/\/[^/].*/.test(u);

test('built-in perspective uses its name', () => {
  const u = load(win({ name: 'Flagged' })).forWindow();
  assert.equal(u, 'omnifocus:///perspective/Flagged');
});

test('custom perspective uses its identifier', () => {
  const u = load(win({ name: 'Attache', identifier: 'abc123' })).forWindow();
  assert.equal(u, 'omnifocus:///perspective/abc123');
});

test('names are percent-encoded', () => {
  assert.equal(load(win({ name: 'Due Soon' })).forWindow(), 'omnifocus:///perspective/Due%20Soon');
});

test('no window, no perspective, Search, or a throwing window fall back to Forecast', () => {
  const fb = 'omnifocus:///perspective/Forecast';
  assert.equal(load({ windows: [] }).forWindow(), fb);
  assert.equal(load(undefined).forWindow(), fb);
  assert.equal(load(win(null)).forWindow(), fb);
  assert.equal(load(win({ name: 'Search' })).forWindow(), fb);
  assert.equal(load({ get windows() { throw new Error('x'); } }).forWindow(), fb);
});

test('every result has a path after omnifocus:///', () => {
  for (const d of [win({ name: 'Inbox' }), win({ name: 'X', identifier: 'id' }), win(null), { windows: [] }, undefined]) {
    assert.ok(hasPath(load(d).forWindow()));
  }
});

test('both actions use the helper and never the bare URL', () => {
  for (const a of ['endOfDayRecord', 'weeklyRecord']) {
    const src = fs.readFileSync(path.join(dir, `assets/Attache.omnifocusjs/Resources/${a}.js`), 'utf8');
    assert.match(src, /library\("returnUrl"\)\.forWindow\(\)/);
    assert.doesNotMatch(src, /encodeURIComponent\("omnifocus:\/\/\/"\)/);
  }
});
