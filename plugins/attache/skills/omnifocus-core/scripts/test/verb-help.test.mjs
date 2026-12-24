// Run: node --test test/verb-help.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'build', 'ofo-cli.js');
const help = (...a) => execFileSync('node', [cli, ...a], { encoding: 'utf-8' });
const bare = (...a) => spawnSync('node', [cli, ...a], { encoding: 'utf-8', input: '' });

test('create --help: the entry and the Create options block', () => {
  const t = help('create', '--help');
  assert.match(t, /create --name/);
  assert.match(t, /Create options:/);
  assert.match(t, /--parent <id\|url>/);
  assert.ok(!/Update options:/.test(t));
});

test('update --help: the entry and the Update options block, with --unflag', () => {
  const t = help('update', '--help');
  assert.match(t, /Update options:/);
  assert.match(t, /--unflag/);
  assert.ok(!/Create options:/.test(t));
});

test('move --help prints the move entry', () => {
  assert.match(help('move', '--help'), /--before <id> \| --after <id>/);
});

for (const [verb, marker] of [['update', 'Update options:'], ['move', 'Reorder tasks'], ['create', 'Create options:']]) {
  test(`ofo ${verb} with no args prints the help on stderr and exits non-zero`, () => {
    const r = bare(verb);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Usage: ofo /);
    assert.ok(r.stderr.includes(marker), r.stderr);
  });
}

test('the update usage line lists --unflag', () => {
  assert.match(bare('update').stderr, /\[--flagged\|--unflag\]/);
});
