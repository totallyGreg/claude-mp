// Run: node --test test/project-update.test.mjs  (needs no OmniFocus; uses the built CLI)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

test('project update --note-append sends noteAppend, not note', () => {
  const { payload } = runCli(['project', 'update', 'p1', '--note-append', 'more']);
  assert.equal(payload.action, 'ofo-update-project');
  assert.equal(payload.noteAppend, 'more');
  assert.equal(payload.note, undefined);
});

test('updateProject appends to the existing note (plain)', () => {
  const p = { id: { primaryKey: 'p1' }, name: 'P', note: 'first', status: 'x', sequential: false, containsSingletonActions: false };
  const { dispatch } = loadCore({ Project: { byIdentifier: () => p }, Folder: {} });
  const r = dispatch({ action: 'ofo-update-project', id: 'p1', noteAppend: 'second', plainNote: true });
  assert.equal(r.success, true);
  assert.equal(p.note, 'first\nsecond');
});
