// Run: node --test test/review-load.test.mjs  (needs no OmniFocus; run `npm run build` first)
// `ofo projects review --load`: how many reviews fall in each coming week, given the current intervals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewLoad } from '../build/review-load.js';
import { runCli } from './helpers/harness.mjs';

// Local noon, so the week a date falls in does not depend on the machine's zone.
const day = (ymd) => new Date(ymd + 'T12:00:00').toISOString();
const NOW = day('2027-01-01'); // a Friday; its week starts Monday 2026-12-28
const row = (id, next, steps, unit, status = '[object Project.Status: Active]') =>
  ({ id, name: id, status, reviewInterval: steps ? { steps, unit } : null, nextReviewDate: day(next) });
const ns = (r) => r.weeks.map((w) => w.n);

test('overdue projects are counted apart, in the first week, not in the week they were due', () => {
  const r = reviewLoad([row('a', '2026-12-18', 3, 'months'), row('b', '2027-01-04', 1, 'weeks')], NOW, 3);
  assert.equal(r.overdue, 1);
  assert.deepEqual(r.weeks.map((w) => w.week), ['2026-12-28', '2027-01-04', '2027-01-11']);
  assert.equal(r.weeks[0].n, 1); // the overdue one, reviewed this week
  assert.equal(r.weeks[1].n, 1);
});

test('a weekly interval lands in every week; a three-monthly one once, in the week it falls due', () => {
  const r = reviewLoad([row('w', '2027-01-05', 1, 'weeks'), row('q', '2027-01-20', 3, 'months')], NOW, 4);
  assert.deepEqual(ns(r), [0, 1, 1, 2]);
});

test('an interval repeats from the due date; months and years are calendar steps', () => {
  const r = reviewLoad([row('m', '2027-01-05', 2, 'weeks'), row('y', '2027-01-06', 1, 'years')], NOW, 5);
  assert.deepEqual(ns(r), [0, 2, 0, 1, 0]);
});

test('steady load per week is the sum of 7 days over each interval; on hold is split out', () => {
  const r = reviewLoad([row('w', '2027-01-05', 1, 'weeks'), row('q', '2027-01-20', 3, 'months', '[object Project.Status: OnHold]'), row('y', '2028-01-01', 1, 'years')], NOW, 2);
  assert.equal(r.steadyPerWeek, Math.round((1 + 7 / 91.3125 + 7 / 365.25) * 10) / 10);
  assert.equal(r.onHold, 1);
  assert.equal(r.projects, 3);
});

test('a project with no interval is counted once and named, and leaves the steady load alone', () => {
  const r = reviewLoad([row('n', '2027-01-05', 0, null), row('w', '2027-01-05', 1, 'weeks')], NOW, 2);
  assert.deepEqual(ns(r), [0, 2]);
  assert.equal(r.steadyPerWeek, 1);
  assert.deepEqual(r.noInterval, ['n']);
});

test('ofo projects review --load reads every project due by the far future in one call and shapes it', () => {
  const answer = { success: true, count: 1, total: 1, truncated: false, projects: [row('a', '2027-01-05', 1, 'weeks')] };
  const { payload, out, code } = runCli(['projects', 'review', '--load', '--weeks', '2'], answer);
  assert.equal(code, 0, out);
  assert.equal(payload.action, 'ofo-list-projects-for-review');
  assert.ok(new Date(payload.beforeDate).getFullYear() >= new Date().getFullYear() + 5);
  const res = JSON.parse(out);
  assert.equal(res.weeks.length, 2);
  assert.equal(res.projects, 1);
  assert.equal(res.truncated, false);
});
