// Run: node --test test/task-info.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './helpers/harness.mjs';

const mk = (id, name, extra = {}) => ({ id: { primaryKey: id }, name, tags: [], flagged: false, completed: false, taskStatus: 'Available',
  children: [], parent: null, containingProject: null, repetitionRule: null, ...extra });

function info(task, tasks) {
  const { dispatch } = loadCore({ Task: { byIdentifier: (i) => tasks[i] }, Project: {} });
  return dispatch({ action: 'ofo-info', id: task }).task;
}

test('info <task> lists children and the enclosing action group', () => {
  const group = mk('g', 'Group');
  const kid = mk('k', 'Kid', { parent: group });
  group.children = [kid];
  const t = info('k', { g: group, k: kid });
  assert.deepEqual(t.parent, { id: 'g', name: 'Group' });
  assert.deepEqual(t.children, []);
  const g = info('g', { g: group, k: kid });
  assert.deepEqual(g.children, [{ id: 'k', name: 'Kid', taskStatus: 'Available' }]);
  assert.equal(g.parent, null);
});

test('a top-level task has parent null, even when OmniFocus answers the project root task', () => {
  const root = mk('r', 'Proj');
  const t = mk('t', 'Top', { parent: root, containingProject: { name: 'Proj', task: root } });
  assert.equal(info('t', { t }).parent, null);
});
