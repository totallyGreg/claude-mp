// Run: node --test test/tag-links.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './helpers/harness.mjs';

const answer = { success: true, tags: [{ id: 'A1', name: 'Travel🚀 ', children: [{ id: 'b-2_x', name: 'Amazon', children: [] }] }] };

test('tags --check-links reports renamed and missing links with file and line, and skips dot folders', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ofo-links-'));
  mkdirSync(join(dir, '.trash')); mkdirSync(join(dir, 'sub'));
  const old = '[Finance💸](omnifocus:///tag/b-2_x)';
  writeFileSync(join(dir, '.trash', 'x.md'), old);
  writeFileSync(join(dir, 'ok.md'), '[TAG: Travel🚀](omnifocus:///tag/A1) and [Travel🚀](omnifocus:///tag/A1)');
  writeFileSync(join(dir, 'sub', 'n.md'), `first\n${old}\n[Gone](omnifocus:///tag/ZZ)`);
  const r = runCli(['tags', '--check-links', dir], answer);
  assert.equal(r.code, 0, r.out);
  const file = join(dir, 'sub', 'n.md');
  assert.deepEqual(JSON.parse(r.out), { success: true, files: 2, links: 4,
    renamed: [{ file, line: 2, id: 'b-2_x', text: 'Finance💸', name: 'Amazon' }], missing: [{ file, line: 3, id: 'ZZ', text: 'Gone' }] });
});

test('a missing path or argument is an error', () => {
  assert.equal(runCli(['tags', '--check-links'], answer).code, 1);
  assert.equal(runCli(['tags', '--check-links', '/no/such/path'], answer).code, 1);
});
