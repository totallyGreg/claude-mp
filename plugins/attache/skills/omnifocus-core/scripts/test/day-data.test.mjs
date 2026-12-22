// Run: node --test test/day-data.test.mjs  (no OmniFocus: transpiles ofo-core.ts in memory against fake globals)
// ofo completed --since/--until/--projects and ofo dropped read the day's data; these pin the selection rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ofo-core.ts');
const js = ts.transpileModule(readFileSync(src, 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

const D = (s) => new Date(s);
const task = (o) => ({ id: { primaryKey: o.id }, name: o.name ?? o.id, taskStatus: o.status ?? 'Completed', completionDate: o.done ?? null, dropDate: o.drop ?? null,
  containingProject: o.project ? { name: o.project, id: { primaryKey: o.pid ?? o.project }, tags: (o.ptags ?? []).map((name) => ({ name })) } : null, project: o.root ?? null, tags: (o.tags ?? []).map((name) => ({ name })), repetitionRule: o.repeat ? { ruleString: 'FREQ=DAILY' } : null });
const proj = (o) => ({ id: { primaryKey: o.id }, name: o.name, completionDate: o.done ?? null, dropDate: o.drop ?? null, parentFolder: o.folder ? { name: o.folder } : null, tags: (o.tags ?? []).map((name) => ({ name })) });

function load(tasks, projects) {
  const env = {
    flattenedTasks: { forEach: (f) => tasks.forEach(f) },
    flattenedProjects: { forEach: (f) => projects.forEach(f) },
    Task: { Status: { Completed: 'Completed', Dropped: 'Dropped' } },
    Project: { Status: { Active: 'Active', Done: 'Done', Dropped: 'Dropped' }, byIdentifier: (id) => projects.find((p) => p.id.primaryKey === id) ?? null },
  };
  return new Function(...Object.keys(env), js + '\n;return { dispatch };')(...Object.values(env)).dispatch;
}

const DAY = { sinceDate: '2026-12-20T05:00:00.000Z', untilDate: '2026-12-21T05:00:00.000Z' };
const tasks = [
  task({ id: 't1', name: 'in', project: 'P', done: D('2026-12-20T17:00:00Z'), tags: ['x'] }),
  task({ id: 't2', name: 'before', project: 'P', done: D('2026-12-20T04:59:00Z') }),
  task({ id: 't3', name: 'at until', project: 'P', done: D('2026-12-21T05:00:00Z') }),
  task({ id: 't4', name: 'repeater', project: 'P', done: D('2026-12-20T18:00:00Z'), repeat: true }),
  task({ id: 'root', name: 'P', done: D('2026-12-20T19:00:00Z'), root: { name: 'P' } }),
  task({ id: 't5', name: 'inbox', done: D('2026-12-20T20:00:00Z') }),
  task({ id: 'd1', name: 'dropped direct', project: 'P', status: 'Dropped', drop: D('2026-12-20T21:00:00Z') }),
  task({ id: 'd2', name: 'dropped via project', project: 'P', status: 'Dropped', drop: null }),
  task({ id: 'd3', name: 'dropped other day', project: 'P', status: 'Dropped', drop: D('2026-12-19T12:00:00Z') }),
];
const projects = [
  proj({ id: 'p1', name: 'Done P', done: D('2026-12-20T22:00:00Z'), folder: 'F', tags: ['Routine🔁'] }),
  proj({ id: 'p2', name: 'Done yesterday', done: D('2026-12-19T22:00:00Z') }),
  proj({ id: 'p3', name: 'Dropped P', drop: D('2026-12-20T10:00:00Z') }),
  proj({ id: 'p4', name: 'Dropped later', drop: D('2026-12-22T10:00:00Z') }),
];

test('completed honours until (exclusive), carries repeating, skips project root tasks', () => {
  const r = load(tasks, projects)({ action: 'ofo-list-recently-completed', ...DAY });
  assert.deepEqual(r.tasks.map((t) => t.id), ['t1', 't4', 't5']);
  assert.equal(r.tasks.find((t) => t.id === 't4').repeating, true);
  assert.equal(r.tasks.find((t) => t.id === 't1').repeating, false);
  assert.equal(r.projects, undefined, 'projects only on request');
});

test('completed --projects lists the projects completed in the window', () => {
  const r = load(tasks, projects)({ action: 'ofo-list-recently-completed', includeProjects: true, ...DAY });
  assert.deepEqual(r.projects, [{ id: 'p1', name: 'Done P', completionDate: '2026-12-20T22:00:00.000Z', folder: 'F', tags: ['Routine🔁'] }]);
});

test('without untilDate the window is open-ended (existing behaviour)', () => {
  const r = load(tasks, projects)({ action: 'ofo-list-recently-completed', sinceDate: DAY.sinceDate });
  assert.ok(r.tasks.some((t) => t.id === 't3'));
});

test('dropped lists tasks with their own drop date and projects dropped in the window', () => {
  const r = load(tasks, projects)({ action: 'ofo-list-dropped', ...DAY });
  assert.deepEqual(r.tasks.map((t) => t.id), ['d1']);
  assert.deepEqual(r.tasks[0], { id: 'd1', name: 'dropped direct', project: 'P', dropDate: '2026-12-20T21:00:00.000Z', tags: [], repeating: false, projectTags: [] });
  assert.deepEqual(r.projects.map((p) => p.id), ['p3']);
});

test('a completed or dropped copy of a repeating project carries its live project\'s tags; non-copies and orphans do not', () => {
  const ps = [
    proj({ id: 'live', name: 'Begin the day', tags: ['Routine🔁', 'Maintain♾️'] }),
    proj({ id: 'live.535', name: 'Begin the day', done: D('2026-12-20T08:00:00Z'), tags: ['Maintain♾️'] }),
    proj({ id: 'tax', name: 'Taxes', tags: ['Maintain♾️'] }),
    proj({ id: 'tax.7', name: 'Taxes', done: D('2026-12-20T09:00:00Z'), tags: ['Maintain♾️'] }),
    proj({ id: 'gone.3', name: 'Orphan', done: D('2026-12-20T10:00:00Z') }),
    proj({ id: 'plain', name: 'Plain', done: D('2026-12-20T11:00:00Z') }),
    proj({ id: 'live.536', name: 'Begin the day', drop: D('2026-12-20T12:00:00Z') }),
  ];
  const d = load([], ps);
  const done = Object.fromEntries(d({ action: 'ofo-list-recently-completed', includeProjects: true, ...DAY }).projects.map((p) => [p.id, p]));
  assert.deepEqual(done['live.535'].liveTags, ['Routine🔁', 'Maintain♾️']);
  assert.deepEqual(done['tax.7'].liveTags, ['Maintain♾️']);
  assert.equal('liveTags' in done['gone.3'], false);
  assert.equal('liveTags' in done['plain'], false);
  assert.deepEqual(d({ action: 'ofo-list-dropped', ...DAY }).projects[0].liveTags, ['Routine🔁', 'Maintain♾️']);
});

test('a task carries its project\'s tags and its live project\'s tags as projectTags; inbox tasks carry none', () => {
  const ts = [
    task({ id: 'a', project: 'Weekly Review', pid: 'wr', ptags: ['Routine🔁'], done: D('2026-12-20T10:00:00Z') }),
    task({ id: 'b', project: 'Begin the day', pid: 'live.535', ptags: ['Maintain♾️'], done: D('2026-12-20T11:00:00Z') }),
    task({ id: 'c', project: 'Taxes', pid: 'tax', ptags: [], done: D('2026-12-20T12:00:00Z') }),
    task({ id: 'd', done: D('2026-12-20T13:00:00Z') }),
    task({ id: 'e', project: 'Begin the day', pid: 'live.536', ptags: [], status: 'Dropped', drop: D('2026-12-20T14:00:00Z') }),
  ];
  const ps = [proj({ id: 'live', name: 'Begin the day', tags: ['Routine🔁'] })];
  const d = load(ts, ps);
  const by = Object.fromEntries(d({ action: 'ofo-list-recently-completed', ...DAY }).tasks.map((t) => [t.id, t]));
  assert.deepEqual(by.a.projectTags, ['Routine🔁']);
  assert.deepEqual(by.b.projectTags, ['Maintain♾️', 'Routine🔁']);
  assert.deepEqual(by.c.projectTags, []);
  assert.equal('projectTags' in by.d, false);
  assert.deepEqual(d({ action: 'ofo-list-dropped', ...DAY }).tasks[0].projectTags, ['Routine🔁']);
});
