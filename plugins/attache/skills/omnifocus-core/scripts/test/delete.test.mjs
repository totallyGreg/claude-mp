// Run: node --test test/delete.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

const Task = { Status: { Completed: 'Completed', Dropped: 'Dropped', Available: 'Available' } };
const mk = (id, extra = {}) => ({ id: { primaryKey: id }, name: id, completed: false, taskStatus: 'Available', flattenedChildren: [], project: null, containingProject: null, ...extra });

function world({ tasks = {}, projects = {}, folders = {}, tags = {} } = {}) {
  const deleted = [];
  const by = (m) => ({ byIdentifier: (i) => m[i] || null });
  const core = loadCore({ Task: { ...Task, ...by(tasks) }, Project: by(projects), Folder: by(folders), Tag: by(tags), deleteObject: (o) => deleted.push(o.id.primaryKey) });
  return { dispatch: core.dispatch, deleted };
}

test('delete removes one task and reports it', () => {
  const t = mk('t');
  const w = world({ tasks: { t } });
  const r = w.dispatch({ action: 'ofo-delete', id: 't' });
  assert.equal(r.success, true);
  assert.deepEqual(r.task, { id: 't', name: 't', deleted: true, deletedSubtasks: 0 });
  assert.deepEqual(w.deleted, ['t']);
});

test('delete refuses projects, folders and tags, and deletes nothing', () => {
  const w = world({ projects: { p: mk('p') }, folders: { f: mk('f') }, tags: { g: mk('g') }, tasks: { r: mk('r', { project: {} }) } });
  for (const [id, word] of [['p', 'project'], ['f', 'folder'], ['g', 'tag'], ['r', 'project']]) {
    const r = w.dispatch({ action: 'ofo-delete', id });
    assert.equal(r.success, false);
    assert.match(r.error, new RegExp('Refusing to delete a ' + word));
  }
  assert.deepEqual(w.deleted, []);
});

test('delete: unknown id is an error', () => {
  assert.match(world().dispatch({ action: 'ofo-delete', id: 'x' }).error, /Task not found/);
});

test('delete refuses the last action of a complete-with-last-action project unless --force', () => {
  const t = mk('t');
  t.containingProject = { name: 'P', completedByChildren: true, flattenedTasks: [t, mk('done', { completed: true })] };
  const w = world({ tasks: { t } });
  const r = w.dispatch({ action: 'ofo-delete', id: 't' });
  assert.equal(r.success, false);
  assert.match(r.error, /--force/);
  assert.deepEqual(w.deleted, []);
  assert.equal(w.dispatch({ action: 'ofo-delete', id: 't', force: true }).success, true);
  assert.deepEqual(w.deleted, ['t']);
});

test('delete with another remaining action is allowed; subtasks are counted and do not count as remaining', () => {
  const kid = mk('kid');
  const t = mk('t', { flattenedChildren: [kid] });
  const other = mk('other');
  t.containingProject = { name: 'P', completedByChildren: true, flattenedTasks: [t, kid] };
  assert.equal(world({ tasks: { t } }).dispatch({ action: 'ofo-delete', id: 't' }).success, false);
  t.containingProject.flattenedTasks.push(other);
  const r = world({ tasks: { t } }).dispatch({ action: 'ofo-delete', id: 't' });
  assert.equal(r.success, true);
  assert.equal(r.task.deletedSubtasks, 1);
});

test('CLI: delete sends id and force; usage and unknown flags are refused', () => {
  assert.deepEqual({ ...runCli(['delete', 't1']).payload }, { action: 'ofo-delete', id: 't1', force: false });
  assert.equal(runCli(['delete', 't1', '--force']).payload.force, true);
  assert.equal(runCli(['delete']).payload, null);
  assert.equal(runCli(['delete', 't1', '--all']).payload, null);
});
