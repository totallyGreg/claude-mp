// Run: node --test test/group-completion.test.mjs  (needs no OmniFocus; uses the built CLI)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

const task = (children, completedByChildren) => ({ id: { primaryKey: 't' }, name: 'G', children, completedByChildren, flagged: false, tags: [],
  sequential: false, containingProject: null });
const update = (t, value) => loadCore({ Task: { byIdentifier: () => t } }).dispatch({ action: 'ofo-update', id: 't', completeWithLastAction: value });

test('CLI: update --complete-with-last-action / --no-… send completeWithLastAction', () => {
  assert.equal(runCli(['update', 't', '--complete-with-last-action']).payload.completeWithLastAction, true);
  assert.equal(runCli(['update', 't', '--no-complete-with-last-action']).payload.completeWithLastAction, false);
});

test('a group is set to complete with its last action, and cleared again', () => {
  const t = task([{}], false);
  for (const value of [true, false]) {
    const r = update(t, value);
    assert.equal(r.success, true, r.error);
    assert.equal(t.completedByChildren, value);
    assert.equal(r.task.completeWithLastAction, value);
  }
});

test('refused on a task with no children, before anything is written', () => {
  const t = task([], false);
  const r = loadCore({ Task: { byIdentifier: () => t } }).dispatch({ action: 'ofo-update', id: 't', name: 'new', completeWithLastAction: true });
  assert.equal(r.success, false);
  assert.match(r.error, /no children/);
  assert.equal(t.completedByChildren, false);
  assert.equal(t.name, 'G');
});

test('Tracker is a note label', () => {
  assert.deepEqual(loadCore({}).noteFields('Outcome: x\nTracker: #12'), { Outcome: 'x', Tracker: '#12' });
});
