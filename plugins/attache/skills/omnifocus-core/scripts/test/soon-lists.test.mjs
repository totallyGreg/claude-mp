// Run: node --test test/soon-lists.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

const H = 3600000;
const at = (hours) => new Date(Date.now() + hours * H);
const task = (id, deferDate, extra = {}) => ({ id: { primaryKey: id }, name: id, tags: [], flagged: false, completed: false, deferDate,
  taskStatus: 'Available', repetitionRule: null, containingProject: null, effectivelyCompleted: false, effectivelyDropped: false, ...extra });
const Task = { Status: { Completed: 'Completed', Dropped: 'Dropped', Available: 'Available' } };

test('list deferred-soon: active tasks deferred from now to N days ahead, soonest first', () => {
  const tasks = [task('late', at(48)), task('past', at(-5)), task('none', null), task('far', at(24 * 10)),
    task('soon', at(2)), task('done', at(3), { taskStatus: 'Completed' }), task('gone', at(4), { effectivelyDropped: true })];
  const { dispatch } = loadCore({ flattenedTasks: tasks, inbox: [], Task });
  const r = dispatch({ action: 'ofo-list', filter: 'deferred-soon', days: 3 });
  assert.deepEqual(r.tasks.map((t) => t.id), ['soon', 'late']);
  assert.equal(dispatch({ action: 'ofo-list', filter: 'deferred-soon', days: 30 }).count, 3);
});

test('list deferred-soon CLI: default 7 days, N parsed, bad N refused', () => {
  assert.equal(runCli(['list', 'deferred-soon']).payload.days, 7);
  assert.equal(runCli(['list', 'deferred-soon', '3']).payload.days, 3);
  const bad = runCli(['list', 'deferred-soon', 'x']);
  assert.equal(bad.payload, null);
  assert.match(bad.out, /deferred-soon/);
});

test('projects on-hold: only projects whose own status is OnHold', () => {
  const proj = (id, status, folder) => ({ id: { primaryKey: id }, name: id, status, parentFolder: folder ? { name: folder } : null });
  const { dispatch } = loadCore({
    Project: { Status: { OnHold: 'OnHold', Active: 'Active' } },
    flattenedProjects: [proj('a', 'OnHold', 'F'), proj('b', 'Active'), proj('c', 'OnHold')],
  });
  const r = dispatch({ action: 'ofo-list-on-hold-projects' });
  assert.deepEqual(r.projects, [{ id: 'a', name: 'a', folder: 'F' }, { id: 'c', name: 'c', folder: null }]);
  assert.equal(r.count, 2);
});

test('CLI: projects on-hold sends its action', () => {
  assert.equal(runCli(['projects', 'on-hold']).payload.action, 'ofo-list-on-hold-projects');
});
