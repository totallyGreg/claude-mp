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

test('project update --complete-with-last-action / --no-… send completeWithLastAction', () => {
  assert.equal(runCli(['project', 'update', 'p1', '--complete-with-last-action']).payload.completeWithLastAction, true);
  assert.equal(runCli(['project', 'update', 'p1', '--no-complete-with-last-action']).payload.completeWithLastAction, false);
});

test('updateProject sets completedByChildren and reports it; info shows it', () => {
  const p = { id: { primaryKey: 'p1' }, name: 'P', status: 'x', sequential: false, containsSingletonActions: false, completedByChildren: false,
    flattenedTasks: [], tags: [], note: '' };
  const { dispatch } = loadCore({ Project: { byIdentifier: () => p }, Folder: {} });
  const r = dispatch({ action: 'ofo-update-project', id: 'p1', completeWithLastAction: true });
  assert.equal(p.completedByChildren, true);
  assert.equal(r.project.completeWithLastAction, true);
  assert.equal(dispatch({ action: 'ofo-info', id: 'p1', type: 'project' }).project.completeWithLastAction, true);
});
