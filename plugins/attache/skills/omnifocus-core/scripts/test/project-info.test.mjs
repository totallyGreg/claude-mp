// Run: node --test test/project-info.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './helpers/harness.mjs';

test('info <project> counts tasks by status and lists the dropped ones, not every child', () => {
  const t = (id, taskStatus) => ({ id: { primaryKey: id }, name: 'n' + id, taskStatus: '[object Task.Status: ' + taskStatus + ']' });
  const flattenedTasks = [t('1', 'Next'), t('2', 'Blocked'), t('3', 'Blocked'), t('4', 'Dropped'), t('5', 'Completed'), t('6', 'Dropped')];
  const p = { id: { primaryKey: 'p1' }, name: 'P', status: 'x', tags: [], note: '', flattenedTasks };
  const r = loadCore({ Project: { byIdentifier: () => p } }).dispatch({ action: 'ofo-info', id: 'p1', type: 'project' });
  assert.equal(r.project.taskCount, 6);
  assert.deepEqual(r.project.statusCounts, { Next: 1, Blocked: 2, Dropped: 2, Completed: 1 });
  assert.deepEqual(r.project.droppedTasks, [{ id: '4', name: 'n4' }, { id: '6', name: 'n6' }]);
  assert.equal('children' in r.project, false);
});
