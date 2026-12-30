// Run: node --test src/shape.test.mjs  (after `npm run build:cli`; needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takeShapeFlags, shapeResult, helpFor, doneWhen, nextTask } from '../build/shape.js';

const tasks = [
  { id: 'P', name: 'Proj', taskStatus: 'Blocked', project: 'Proj', tags: [], flagged: false },
  { id: 'a', name: 'First', taskStatus: 'Next', project: 'Proj', tags: ['AI Agent 🤖'], flagged: true, note: 'Outcome: x\nDone when: merged;\n  tests pass\nState: y' },
  { id: 'b', name: 'Second', taskStatus: 'Available', project: 'Proj', tags: ['Your Review 👀'], flagged: false },
];

test('global output flags come out of argv; the rest stays in order', () => {
  const r = takeShapeFlags(['search', 'x', '--brief', '--project', 'P', '--only-status', 'Next,available', '--fields', 'id, name']);
  assert.deepEqual(r.rest, ['search', 'x', '--project', 'P']);
  assert.deepEqual(r.shape, { brief: true, onlyStatus: ['next', 'available'], fields: ['id', 'name'] });
  assert.equal(takeShapeFlags(['update', 'id', '--flagged']).shape, null);   // --flagged still writes
});

test('filters and fields apply to every list; count follows the filter', () => {
  const out = shapeResult({ success: true, count: 3, tasks }, { onlyFlagged: true, fields: ['id', 'name'] });
  assert.deepEqual(out, { success: true, count: 1, tasks: [{ id: 'a', name: 'First' }] });
  assert.deepEqual(shapeResult({ tasks }, { onlyTag: 'Your Review 👀', brief: true }).tasks, [{ id: 'b', name: 'Second', taskStatus: 'Available', project: 'Proj', flagged: false }]);
  assert.deepEqual(shapeResult({ project: { id: 'P', name: 'Proj', note: 'n' } }, { fields: ['id'] }), { project: { id: 'P' } });
});

test('verb help: one verb or subverb with its continuation lines', () => {
  const help = 'Commands:\n  info <id>    Details\n  project next <id>   Next task\n  project update <id> [--a|\n                    --b]\n  projects flagged    Flagged\n';
  assert.equal(helpFor(help, 'project', 'update'), '  project update <id> [--a|\n                    --b]');
  assert.equal(helpFor(help, 'project'), '  project next <id>   Next task\n  project update <id> [--a|\n                    --b]');
  assert.equal(helpFor(help, 'nope'), '');
});

test('doneWhen reads plain and bold labels, joins continuation lines, stops at the next label', () => {
  assert.deepEqual(doneWhen(tasks[1].note), ['merged; tests pass']);
  assert.deepEqual(doneWhen('**Done when:** it ships\n**State:** x'), ['it ships']);
  assert.deepEqual(doneWhen('no labels here'), []);
  assert.deepEqual(doneWhen(null), []);
});

test('nextTask skips the root task (by id, or by name when the id is unknown) and blocked tasks', () => {
  assert.equal(nextTask(tasks, 'P', 'Proj').id, 'a');
  assert.equal(nextTask(tasks, null, 'Proj').id, 'a');
  assert.deepEqual(nextTask(tasks, 'P', 'Proj').doneWhen, ['merged; tests pass']);
  assert.equal(nextTask([tasks[0]], 'P', 'Proj'), null);
});

test('--fields keeps children and parent on info when asked for by name; --brief leaves them out', () => {
  const r = { success: true, task: { id: '1', name: 'n', taskStatus: 'Available', children: [{ id: '2' }], parent: null } };
  assert.deepEqual(Object.keys(shapeResult(r, { fields: ['id', 'children', 'parent'] }).task), ['id', 'children', 'parent']);
  assert.equal('children' in shapeResult(r, { brief: true }).task, false);
});
