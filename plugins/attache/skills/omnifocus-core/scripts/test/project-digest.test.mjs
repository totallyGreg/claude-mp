// Run: node --test test/project-digest.test.mjs  (needs no OmniFocus; run `npm run build` first)
// `ofo project digest`: what a reviewer needs to decide one project, from the three reads that cost three calls by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digestProject } from '../build/project-digest.js';

const NOW = '2027-01-01T12:00:00.000Z';
const ago = (days) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
const row = (id, idle, extra = {}) => ({ id, name: id, taskStatus: 'Available', flagged: false, dueDate: null, added: ago(idle + 5), modified: ago(idle), ...extra });
const fact = (id, extra = {}) => ({ id, name: id, parentId: null, state: 'open', tagIds: [], note: '', completionDate: null, completeWithLastAction: false, ...extra });
const info = { id: 'P', name: 'Proj', status: 'Active', parentFolder: 'Area', reviewInterval: { steps: 3, unit: 'months' }, lastReviewDate: ago(40), nextReviewDate: ago(2) };
const audit = { findings: [{ rule: 'group-done', id: 'g', name: 'g', problem: 'x' }], checked: 5, notChecked: ['n'] };
const build = (over = {}) => digestProject({
  info,
  rows: [row('g', 30), row('s1', 30, { taskStatus: 'Blocked' }), row('s2', 20), row('t3', 400), row('t4', 10)],
  facts: [fact('g'), fact('s1', { parentId: 'g' }), fact('s2', { parentId: 'g' }), fact('gone', { parentId: 'g', state: 'completed' }), fact('t3'), fact('t4')],
  audit, nowIso: NOW, ...over,
});

test('the next step is the first available task that is no group, in order; none is said, not left out', () => {
  assert.equal(build().next.id, 's2');
  const blocked = build({ rows: [row('a', 1, { taskStatus: 'Blocked' })], facts: [fact('a')] });
  assert.equal(blocked.next, null);
  assert.equal(blocked.noNext, true);
});

test('tasks untouched for a year are counted and the oldest named with their idle days', () => {
  const d = build();
  assert.equal(d.open, 5);
  assert.deepEqual([d.untouched.days, d.untouched.n], [365, 1]);
  assert.deepEqual(d.untouched.oldest.map((t) => [t.id, t.idleDays]), [['t3', 400]]);
  assert.equal(build({ staleDays: 25 }).untouched.n, 2); // s1 and t3; the group g is a heading
});

test('groups list their open steps and their own next step', () => {
  assert.deepEqual(build().groups, [{ id: 'g', name: 'g', open: 2, next: 's2' }]);
});

test('review facts: interval, days since the last review, days past due; a never-reviewed project says so', () => {
  const r = build().review;
  assert.deepEqual([r.interval, r.daysSinceReview, r.daysOverdue], ['3 months', 40, 2]);
  assert.equal(build({ info: { ...info, lastReviewDate: null } }).review.daysSinceReview, null);
});

test('the audit findings and what it could not check come along', () => {
  const d = build();
  assert.equal(d.findings.length, 1);
  assert.deepEqual(d.notChecked.includes('n'), true);
});

test('the task list is the oldest-idle first, capped, and says it was capped', () => {
  const rows = Array.from({ length: 60 }, (_, i) => row('x' + i, i));
  const d = build({ rows, facts: rows.map((r) => fact(r.id)), limit: 50 });
  assert.equal(d.tasks.length, 50);
  assert.equal(d.tasksTruncated, true);
  assert.equal(d.tasks[0].id, 'x59');
  assert.equal(build().tasksTruncated, false);
});

test('ofo project digest makes the three reads and changes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ofo-fake-'));
  const log = join(dir, 'actions.txt');
  const shim = join(dir, 'osascript');
  const answers = {
    'ofo-info': { success: true, project: info },
    'ofo-search': { success: true, tasks: [row('P', 0, { taskStatus: 'Blocked' }), row('a', 3)] },
    'ofo-project-facts': { success: true, project: { id: 'P', name: 'Proj', note: '' }, tasks: [fact('a')], linked: {}, similar: [], moveTagIds: [], reviewRole: false },
  };
  writeFileSync(shim, `#!/bin/sh\nfor a in ${Object.keys(answers).join(' ')}; do case "$2" in *"\\"$a\\""*|*"\\\\\\"$a\\\\\\""*) echo $a >> '${log}'; printf '%s' '${JSON.stringify(answers['ofo-info'])}' > /dev/null; cat '${join(dir, 'ans-')}'$a;; esac; done\n`);
  for (const [k, v] of Object.entries(answers)) writeFileSync(join(dir, 'ans-' + k), JSON.stringify(v));
  chmodSync(shim, 0o755);
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const out = execFileSync('node', [join(root, 'build', 'ofo-cli.js'), 'project', 'digest', 'P'], { encoding: 'utf-8', env: { ...process.env, PATH: dir + ':' + process.env.PATH } });
  const res = JSON.parse(out);
  assert.equal(res.success, true);
  assert.equal(res.project.id, 'P');
  assert.equal(res.next.id, 'a');
  assert.equal(res.open, 1); // the search also returns the project's own row: not a task
});

test('a project status read as an object string is plain text', () => {
  assert.equal(build({ info: { ...info, status: '[object Project.Status: OnHold]' } }).project.status, 'OnHold');
  assert.equal(build().project.status, 'Active');
});
