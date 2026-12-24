// Run: node --test test/dump.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

const task = (i, extra = {}) => ({ id: { primaryKey: 't' + i }, name: 'T' + i, containingProject: null, flagged: false, dueDate: null,
  deferDate: null, tags: [], estimatedMinutes: null, note: 'n' + i, taskStatus: 'Available', effectivelyCompleted: false, effectivelyDropped: false, ...extra });

function dump(tasks, args = {}) {
  const { dispatch } = loadCore({
    flattenedTasks: tasks, flattenedProjects: [], Perspective: { Custom: { all: [] } },
    Task: { Status: { Completed: 'Completed', Dropped: 'Dropped' } }, Project: { Status: { Active: 'Active' } },
  });
  return dispatch({ action: 'ofo-dump', ...args });
}
const many = (n) => Array.from({ length: n }, (_, i) => task(i));

test('no limit: all active tasks, past the old 500 cap, no truncated flag', () => {
  const r = dump([...many(600), task(9000, { taskStatus: 'Completed' })]);
  assert.equal(r.taskCount, 600);
  assert.equal(r.truncated, undefined);
  assert.equal(r.tasks[0].note, undefined);
});

test('--limit cuts the list and reports truncated and the total', () => {
  const r = dump(many(30), { limit: 10 });
  assert.equal(r.taskCount, 10);
  assert.equal(r.truncated, true);
  assert.equal(r.totalTasks, 30);
  assert.equal(dump(many(5), { limit: 10 }).truncated, undefined);
});

test('--notes includes each task note', () => {
  assert.equal(dump(many(2), { notes: true }).tasks[1].note, 'n1');
});

test('CLI: flags become the payload; a bad --limit is refused', () => {
  const ok = runCli(['dump', '--notes', '--limit', '25']).payload;
  assert.equal(ok.notes, true);
  assert.equal(ok.limit, 25);
  const bad = runCli(['dump', '--limit', 'x']);
  assert.equal(bad.payload, null);
  assert.match(bad.out, /--limit/);
});

test('project rows carry sequential, as ofo info does', () => {
  const proj = (i, sequential) => ({ id: { primaryKey: 'p' + i }, name: 'P' + i, parentFolder: null, flagged: false, dueDate: null,
    flattenedTasks: [], sequential, status: 'Active' });
  const { dispatch } = loadCore({
    flattenedTasks: [], flattenedProjects: [proj(1, true), proj(2, false)], Perspective: { Custom: { all: [] } },
    Task: { Status: { Completed: 'Completed', Dropped: 'Dropped' } }, Project: { Status: { Active: 'Active' } },
  });
  const r = dispatch({ action: 'ofo-dump' });
  assert.deepEqual(r.projects.map((p) => p.sequential), [true, false]);
});

test('--notes adds each project note to its row; without it no note', () => {
  const proj = (i, note) => ({ id: { primaryKey: 'p' + i }, name: 'P' + i, parentFolder: null, flagged: false, dueDate: null,
    flattenedTasks: [], sequential: false, status: 'Active', note });
  const mk = () => loadCore({
    flattenedTasks: [], flattenedProjects: [proj(1, 'Feedback: attache'), proj(2, '')], Perspective: { Custom: { all: [] } },
    Task: { Status: { Completed: 'Completed', Dropped: 'Dropped' } }, Project: { Status: { Active: 'Active' } },
  }).dispatch;
  const withN = mk()({ action: 'ofo-dump', notes: true });
  assert.deepEqual(withN.projects.map((p) => p.note), ['Feedback: attache', null]);
  assert.equal(mk()({ action: 'ofo-dump' }).projects[0].note, undefined);
});
