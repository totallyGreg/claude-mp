// Run: node --test test/status-filters.test.mjs  (needs no OmniFocus)
// A remaining task is Available, Next, Blocked, DueSoon or Overdue: comparing with Available alone hides the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './helpers/harness.mjs';
import { shapeResult } from '../build/shape.js';

const REMAINING = ['Available', 'Next', 'Blocked', 'DueSoon', 'Overdue'];
const ACTIONABLE = ['Available', 'Next', 'DueSoon', 'Overdue'];
const ENDED = ['Completed', 'Dropped'];
const S = Object.fromEntries([...REMAINING, ...ENDED].map((s) => [s, s]));

const task = (status, extra = {}) => ({
  id: { primaryKey: status }, name: status, taskStatus: status, flagged: true, completed: status === 'Completed',
  effectivelyCompleted: false, effectivelyDropped: false, tags: [], dueDate: null, project: null, containingProject: null, ...extra,
});
const project = (name, statuses) => ({ id: { primaryKey: name }, name, status: 'Active', parentFolder: null, modified: null,
  nextReviewDate: null, flattenedTasks: statuses.map((s) => task(s)) });

function world({ tasks = [...REMAINING, ...ENDED].map((s) => task(s)), projects = [], rules = null } = {}) {
  return loadCore({
    Task: { Status: S }, Project: { Status: { Active: 'Active', OnHold: 'OnHold', Done: 'Done', Dropped: 'Dropped' } },
    Folder: { Status: { Dropped: 'Dropped' } }, PlugIn: { find: () => null },
    inbox: tasks, flattenedTasks: tasks, flattenedProjects: projects,
    Perspective: { Custom: { byName: () => ({ name: 'p', id: { primaryKey: 'p' }, archivedFilterRules: rules, archivedTopLevelFilterAggregation: 'all' }) } },
  });
}
const names = (list) => list.map((t) => t.name);

for (const filter of ['flagged', 'inbox']) {
  test(`list ${filter}: every remaining status, no completed or dropped`, () => {
    assert.deepEqual(names(world().dispatch({ action: 'ofo-list', filter }).tasks), REMAINING);
  });
}

test('health: inbox and flagged hold every remaining status', () => {
  const r = world().dispatch({ action: 'ofo-health' });
  assert.deepEqual(names(r.inbox.tasks), REMAINING);
  assert.deepEqual(names(r.flagged.tasks), REMAINING);
});

test('stats: inbox and flagged count every remaining status', () => {
  const r = world().dispatch({ action: 'ofo-stats' });
  assert.equal(r.inbox, 5);
  assert.equal(r.flagged, 5);
});

test('a project root task is left out of flagged: list, stats and health', () => {
  const w = world({ tasks: [task('Available'), task('Next', { project: {} })] });
  assert.deepEqual(names(w.dispatch({ action: 'ofo-list', filter: 'flagged' }).tasks), ['Available']);
  assert.equal(w.dispatch({ action: 'ofo-stats' }).flagged, 1);
  assert.deepEqual(names(w.dispatch({ action: 'ofo-health' }).flagged.tasks), ['Available']);
});

const PROJECTS = [...REMAINING.map((s) => project(s, [s])), project('ended', ENDED)];

test('projects stalled: only a project with no actionable task', () => {
  const r = world({ projects: PROJECTS }).dispatch({ action: 'ofo-stalled' });
  assert.deepEqual(names(r.projects), ['Blocked', 'ended']);
});

test('a stalled perspective: remaining tasks but none actionable', () => {
  const r = world({ projects: PROJECTS, rules: [{ projectHasNoAvailableActions: true }] }).dispatch({ action: 'ofo-perspective', name: 'p' });
  assert.deepEqual(names(r.items), ['Blocked']);
  assert.equal(r.items[0].remainingTasks, 1);
});

test('the stalled rule inside a task perspective uses actionable too', () => {
  const tasks = ACTIONABLE.concat('Blocked').map((s) => task('Blocked', { name: s, containingProject: project(s, [s]) }));
  // actionHasAllOfTags [] matches every task and keeps the evaluation per task.
  const r = world({ tasks, rules: [{ actionHasProjectWithStatus: 'stalled' }, { actionHasAllOfTags: [] }] })
    .dispatch({ action: 'ofo-perspective', name: 'p' });
  assert.deepEqual(names(r.items), ['Blocked']);
});

test('--brief keeps flagged', () => {
  const r = shapeResult({ tasks: [{ id: 'a', name: 'n', flagged: true, note: 'x' }] }, { brief: true });
  assert.deepEqual(r.tasks[0], { id: 'a', name: 'n', flagged: true });
});

test('perspective: nested groups as OmniFocus stores them are applied; disabled rules and comments are not', () => {
  const tag = (id) => ({ id: { primaryKey: id }, name: id });
  const proj = (status) => ({ status, id: { primaryKey: 'x' }, name: 'x', parentFolder: null });
  const tasks = [task('Available', { name: 'keep', containingProject: proj('Active') }),
    task('Available', { name: 'hidden', tags: [tag('T')], containingProject: proj('Active') }),
    task('Available', { name: 'held', containingProject: proj('OnHold') }),
    task('Available', { name: 'dropped', containingProject: proj('Dropped') })];
  const rules = [{ comment: 'why' }, { disabledRule: { actionAvailability: 'dropped' } },
    { aggregateRules: [{ actionHasProjectWithStatus: 'remaining' }, { actionHasProjectWithStatus: 'completed' }], aggregateType: 'any' },
    { aggregateRules: [{ actionHasAnyOfTags: ['T'] }], aggregateType: 'none' }];
  const r = world({ tasks, rules }).dispatch({ action: 'ofo-perspective', name: 'p' });
  assert.deepEqual(names(r.items), ['keep', 'held']);
  assert.equal(r.items[0].taskStatus, 'Available');
  assert.equal(r.unsupportedRules, undefined);
});
