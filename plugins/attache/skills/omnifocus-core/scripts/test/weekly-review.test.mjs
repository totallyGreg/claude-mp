// Run: node --test test/weekly-review.test.mjs  (after `npm run build:cli`)
// The weekly record: range, routine rule, project-not-also-task, drop rules, sorting, absent vs 0, rerun, body untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyClosedWeek, closedBlock, buildWeekRecord, weekRange, isoWeekOf, isoWeekRange, rangeBounds, mergeWeek, weekKeysOf } from '../build/weekly.js';
import { CONFIG, CONFIG_PATH, WEEK } from './journals-fixture.mjs';
import { writeWeek } from '../build/weekly-write.js';
import { sha256, stableSha } from '../build/note-write.js';

const at = (d, h = 9, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const task = (id, d, o = {}) => ({ id, name: o.name ?? 'Task ' + id, project: 'P', completionDate: at(d, o.h ?? 9), tags: o.tags ?? [], repeating: !!o.repeating });
const proj = (id, name, d, h = 9, tags = []) => ({ id, name, completionDate: at(d, h), tags });
const RANGE = { start: '2026-12-14', end: '2026-12-20', source: 'frontmatter' };

const NOTE = `---
title: 🗓 2026-W51
tags: [📓/week]
fileClass: journal
journal-end-date: 2026-12-20
journal-start-date: 2026-12-14
wins:
frictions: []
---
# 🗓 2026-W51

**\`= default(this.completed_count, "–")\`** tasks completed

## ✅ Projects completed

\`\`\`dataview
FLATTEN projects_completed AS pc
\`\`\`

## 📖 What happened
Hand-written, with trailing spaces   
and a final line without newline`;

test('range comes from journal-start-date..journal-end-date, quoted or not', () => {
  assert.deepEqual(weekRange(NOTE, '2026-W51'), { start: '2026-12-14', end: '2026-12-20', source: 'frontmatter' });
  const quoted = NOTE.replace('journal-end-date: 2026-12-20', 'journal-end-date: "2026-12-21"');
  assert.equal(weekRange(quoted, '2026-W51').end, '2026-12-21');
});

test('missing or broken dates fall back to the ISO week Monday..Sunday', () => {
  const none = NOTE.replace(/journal-(start|end)-date: .*\n/g, '');
  assert.deepEqual(weekRange(none, '2026-W51'), { start: '2026-12-14', end: '2026-12-20', source: 'iso-week' });
  const half = NOTE.replace(/journal-end-date: .*\n/, '');
  assert.equal(weekRange(half, '2026-W51').source, 'iso-week');
  assert.equal(weekRange(NOTE.replace('2026-12-14', 'soon'), '2026-W51').source, 'iso-week');
});

test('ISO week maths across year edges', () => {
  assert.equal(isoWeekOf('2026-12-22'), '2026-W52');
  assert.equal(isoWeekOf('2027-01-03'), '2026-W53');
  assert.equal(isoWeekOf('2024-12-30'), '2025-W01');
  assert.deepEqual(isoWeekRange('2026-W53'), { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(isoWeekRange('2025-W01'), { start: '2024-12-30', end: '2025-01-05' });
  assert.throws(() => isoWeekRange('2026-W54'), /not an ISO week/);
  assert.throws(() => isoWeekRange('2025-W53'), /not an ISO week/);
  assert.throws(() => isoWeekRange('nonsense'), /2026-W51/);
});

test('the window runs from local midnight of start to local midnight after end', () => {
  const { since, until } = rangeBounds(RANGE);
  assert.equal(since, new Date(2026, 11, 14).toISOString());
  assert.equal(until, new Date(2026, 11, 21).toISOString());
});

test('routine is excluded on tasks and projects; Maintain counts; a repeat rule alone counts', () => {
  const rec = buildWeekRecord('2026-W51', RANGE, {
    tasks: [task('a', 15), task('b', 15, { tags: ['Routine🔁'] }), task('c', 16, { tags: ['Maintain♾️'] }), task('d', 17, { repeating: true })],
    projects: [proj('p1', 'Real', 16), proj('p2', 'Chore', 16, 9, ['Routine🔁'])],
    droppedTasks: [{ id: 'x', name: 'x', dropDate: at(15), tags: ['Routine🔁'] }, { id: 'y', name: 'y', dropDate: at(15), tags: [] }],
    droppedProjects: [{ id: 'q', name: 'q', dropDate: at(15), tags: ['Routine🔁'] }, { id: 'r', name: 'r', dropDate: at(15), tags: [] }, { id: 's', name: 's', dropDate: at(16), tags: [] }],
  });
  assert.equal(rec.completed_count, 3);
  assert.deepEqual(rec.projects_completed, ['2026-12-16 · Real']);
  assert.equal(rec.dropped_count, 1);
  assert.equal(rec.projects_dropped_count, 2);
});

test('a completed project counts as a project, not also as a task', () => {
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [task('a', 15), task('p1', 16, { name: 'Real' })], projects: [proj('p1', 'Real', 16)] });
  assert.equal(rec.completed_count, 1);
  assert.deepEqual(rec.projects_completed, ['2026-12-16 · Real']);
});

test('projects sort by date then time; each project once', () => {
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [], projects: [proj('b', 'B', 18, 8), proj('a', 'A', 18, 17), proj('c', 'C', 14, 23), proj('b', 'B', 18, 8)] });
  assert.deepEqual(rec.projects_completed, ['2026-12-14 · C', '2026-12-18 · B', '2026-12-18 · A']);
});

test('absent sources stay absent; a real zero is 0', () => {
  const absent = buildWeekRecord('2026-W51', RANGE, { tasks: [] });
  assert.deepEqual(Object.keys(absent).filter((k) => k.endsWith('_count') || k === 'projects_completed'), ['completed_count']);
  const zero = buildWeekRecord('2026-W51', RANGE, { tasks: [], projects: [], droppedTasks: [], droppedProjects: [] });
  assert.equal(zero.dropped_count, 0);
  const merged = mergeWeek(NOTE, zero);
  assert.match(merged, /^completed_count: 0$/m);
  assert.match(merged, /^projects_dropped_count: 0$/m);
  assert.match(merged, /^projects_completed: \[\]$/m);
  const partial = mergeWeek(NOTE, absent);
  assert.doesNotMatch(partial, /dropped_count|projects_completed:/);
});

test('names with commas and quotes are written as quoted YAML list items', () => {
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [], projects: [proj('a', 'Plan, "big" trip: a\\b', 16)] });
  const out = mergeWeek(NOTE, rec);
  assert.ok(out.includes('  - "2026-12-16 · Plan, \\"big\\" trip: a\\\\b"'));
});

test('the body is untouched byte for byte, and only the four keys are added', () => {
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [task('a', 15)], projects: [proj('p', 'Real', 16)], droppedTasks: [], droppedProjects: [] });
  const out = mergeWeek(NOTE, rec);
  const split = (s) => { const i = s.indexOf('\n---\n', 4); return [s.slice(0, i), s.slice(i)]; };
  assert.equal(split(out)[1], split(NOTE)[1]);
  const added = split(out)[0].split('\n').filter((l) => !split(NOTE)[0].split('\n').includes(l));
  assert.deepEqual(added.map((l) => l.split(':')[0]).filter((l) => /^[a-z_]+$/.test(l)), ['completed_count', 'dropped_count', 'projects_dropped_count', 'projects_completed']);
});

test('existing keys are replaced in place, never appended twice', () => {
  const old = NOTE.replace('wins:\n', 'completed_count: 99\nprojects_completed:\n  - "old"\n  - "older"\nwins:\n');
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [task('a', 15)], projects: [proj('p', 'Real', 16)] });
  const out = mergeWeek(old, rec);
  assert.equal(out.match(/^completed_count:/gm).length, 1);
  assert.equal(out.match(/^projects_completed:/gm).length, 1);
  assert.match(out, /^completed_count: 1$/m);
  assert.ok(!out.includes('"old"'));
  assert.equal(mergeWeek(out, rec), out);
});

const V = { vault: 'Notes' };
function memoryIO(files) {
  const calls = [];
  return { calls, files, read: (n) => (n === CONFIG_PATH ? CONFIG : files[n] ?? null), apply(n, c, { base }) { if (sha256(files[n]) !== base && stableSha(files[n]) !== base) throw new Error('drift'); files[n] = c; calls.push(n); } };
}

test('write fails clearly when the week note is missing and --create is not given; nothing is made', () => {
  const io = memoryIO({}); let made = 0; io.createFromTemplate = () => { made++; };
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [] });
  assert.throws(() => writeWeek(io, rec, V), /weekly note .*2026-W51\.md does not exist in vault "Notes".*--create.*🗓 New Week/);
  assert.deepEqual(io.files, {});
  assert.equal(made, 0);
});

// the 🗓 New Week template as Templater leaves it: the Journals variables are still there, and there is no journal key or date field
const TPL = `---
aliases:
  - 🗓 {{date}}
tags:
  - 📓/week
fileClass: journal
Year: "[[{{date:YYYY}}]]"
Quarter: "[[{{date:YYYY[Q]Q}}]]"
Month: "[[{{date:YYYY-MM[|]MMMM}}]]"
journal-start-date: "{{start_date:YYYY-MM-DD}}"
journal-end-date: "{{end_date:YYYY-MM-DD}}"
focus:
wins: []
completed_count:
dropped_count:
projects_dropped_count:
projects_completed: []
---
# 🗓 {{date}}

body
`;
function createIO(tpl = TPL) {
  const io = memoryIO({}); io.templates = [];
  io.createFromTemplate = (n, t) => { io.templates.push(t); io.files[n] = tpl; };
  return io;
}

test('--create makes the note from the New Week template and sets the dates from the week, not today', () => {
  const io = createIO();
  const rec = buildWeekRecord('2026-W10', { ...isoWeekRange('2026-W10'), source: 'iso-week' }, { tasks: [task('a', 15)], projects: [], droppedTasks: [], droppedProjects: [] });
  const r = writeWeek(io, rec, { vault: 'Notes', create: true });
  const t = io.files[WEEK('2026-W10')];
  assert.equal(r.created, true);
  assert.deepEqual(io.templates, ['900 📐Templates/910 File Templates/🗓 New Week.md']);
  for (const line of ['journal: ☀️Periodic weekly', 'journal-date: 2026-03-02', 'journal-start-date: 2026-03-02', 'journal-end-date: 2026-03-08', 'Month: "[[2026-03|March]]"', 'Quarter: "[[2026Q1]]"', 'Year: "[[2026]]"', 'completed_count: 1']) assert.ok(t.includes(line + '\n'), line);
  assert.ok(!t.includes('2026-12-22') && t.includes('body\n'));
  assert.ok(t.endsWith('## ✅ Weekly Review\n\n### Closed this week\n- [Task a](omnifocus:///task/a)\n'));
  assert.equal(t.match(/^journal-date:/gm).length, 1);
});

test('--create names the note: an unrendered {{date}} in aliases and the heading becomes the week', () => {
  const io = createIO();
  writeWeek(io, buildWeekRecord('2026-W07', { ...isoWeekRange('2026-W07'), source: 'iso-week' }, { tasks: [] }), { vault: 'Notes', create: true });
  const t = io.files[WEEK('2026-W07')];
  assert.ok(t.includes('  - 🗓 2026-W07\n') && t.includes('# 🗓 2026-W07\n') && !t.includes('{{date}}'));
});

test('--create: a week across a year edge takes the Monday\'s month and year (2026-W53 / 2027-W01 boundary)', () => {
  const io = createIO();
  const rec = buildWeekRecord('2026-W53', { ...isoWeekRange('2026-W53'), source: 'iso-week' }, { tasks: [] });
  writeWeek(io, rec, { vault: 'Notes', create: true });
  const t = io.files[WEEK('2026-W53')];
  for (const line of ['journal-start-date: 2026-12-28', 'journal-end-date: 2027-01-03', 'Month: "[[2026-12|December]]"', 'Quarter: "[[2026Q4]]"', 'Year: "[[2026]]"']) assert.ok(t.includes(line + '\n'), line);
  const io2 = createIO();
  writeWeek(io2, buildWeekRecord('2027-W01', { ...isoWeekRange('2027-W01'), source: 'iso-week' }, { tasks: [] }), { vault: 'Notes', create: true });
  const u = io2.files[WEEK('2027-W01')];
  assert.ok(u.includes('journal-start-date: 2027-01-04\n') && u.includes('Month: "[[2027-01|January]]"') && u.includes('Quarter: "[[2027Q1]]"') && u.includes('Year: "[[2027]]"'));
});

test('--create fills date keys the template lacks, and a rerun neither recreates nor writes', () => {
  const io = createIO(TPL.replace(/journal-(start|end)-date: .*\n/g, ''));
  const rec = buildWeekRecord('2026-W51', { ...isoWeekRange('2026-W51'), source: 'iso-week' }, { tasks: [task('a', 15)], projects: [], droppedTasks: [], droppedProjects: [] });
  assert.equal(writeWeek(io, rec, { vault: 'Notes', create: true }).created, true);
  const t = io.files[WEEK('2026-W51')];
  assert.ok(t.includes('journal-date: 2026-12-14\n') && t.includes('journal-end-date: 2026-12-20\n'));
  const again = writeWeek(io, rec, { vault: 'Notes', create: true });
  assert.deepEqual(again, { note: WEEK('2026-W51'), created: false, wrote: [] });
  assert.equal(io.templates.length, 1);
  assert.equal(io.files[WEEK('2026-W51')], t);
  assert.equal(io.calls.length, 1);
});

test('--create on an existing note leaves its dates alone', () => {
  const io = createIO(); io.files[WEEK('2026-W51')] = NOTE;
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [] });
  writeWeek(io, rec, { vault: 'Notes', create: true });
  assert.ok(io.files[WEEK('2026-W51')].includes('journal-start-date: 2026-12-14\n'));
  assert.equal(io.templates.length, 0);
});

test('--create fails clearly when the template produced no note', () => {
  const io = memoryIO({}); io.createFromTemplate = () => {};
  assert.throws(() => writeWeek(io, buildWeekRecord('2026-W51', RANGE, { tasks: [] }), { vault: 'Notes', create: true }), /🗓 New Week template did not produce the note/);
});

test('write twice: one copy of each key; the second run writes nothing', () => {
  const io = memoryIO({ [WEEK('2026-W51')]: NOTE });
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [task('a', 15)], projects: [proj('p', 'Real', 16)], droppedTasks: [], droppedProjects: [] });
  assert.deepEqual(writeWeek(io, rec, V).wrote, ['frontmatter', 'Closed this week']);
  const after = io.files[WEEK('2026-W51')];
  assert.deepEqual(writeWeek(io, rec, V).wrote, []);
  assert.equal(io.files[WEEK('2026-W51')], after);
  assert.equal(io.calls.length, 1);
  assert.equal(weekKeysOf(after), 'completed_count: 1\ndropped_count: 0\nprojects_dropped_count: 0\nprojects_completed:\n  - "2026-12-16 · Real"');
});

test('weekly: a date-modified bump after the read lands in one write; a real drift is retried once from the fresh text', () => {
  const stamped = NOTE.replace('---\n', '---\ndate modified: 2026-12-14T08:00:00+01:00\n');
  const path = WEEK('2026-W51');
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [task('a', 15)], projects: [], droppedTasks: [], droppedProjects: [] });
  const io = memoryIO({ [path]: stamped });
  const read = io.read; let first = true;
  io.read = (n) => { const t = read(n); if (first && n === path) { first = false; io.files[n] = io.files[n].replace(/date modified:.*/, 'date modified: 2026-12-14T23:00:00+01:00'); } return t; };
  assert.deepEqual(writeWeek(io, rec, V).wrote, ['frontmatter', 'Closed this week']);
  assert.equal(io.calls.length, 1);
  const io2 = memoryIO({ [path]: NOTE }); const apply = io2.apply; let n = 0;
  io2.apply = (p, c, o) => { if (n++ === 0) io2.files[p] += 'human edit\n'; try { apply(p, c, o); } catch { throw new Error('vault-write apply failed: drift: changed since --base'); } };
  assert.deepEqual(writeWeek(io2, rec, V).wrote, ['frontmatter', 'Closed this week']);
  assert.ok(io2.files[path].includes('human edit') && /^completed_count: 1$/m.test(io2.files[path]));
});

// --- Closed this week (the body) ---

const REC = (closed) => ({ closed });
const LINKS = '### Closed this week\n- [A](omnifocus:///task/a)\n- [B](omnifocus:///task/b)';

test('closed block: links in completion order, routine work out, "]" escaped, none when empty', () => {
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [task('b', 16, { name: 'Later [x] done' }), task('a', 15, { name: 'First' }), task('r', 15, { name: 'Rt', tags: ['Routine🔁'] })] });
  assert.deepEqual(closedBlock(rec), ['### Closed this week', '- [First](omnifocus:///task/a)', '- [Later \\[x\\] done](omnifocus:///task/b)']);
  assert.deepEqual(closedBlock(REC([])), ['### Closed this week', 'none']);
});

test('a note without the section gets it appended; a rerun changes nothing', () => {
  const once = applyClosedWeek('# W\n\ntext\n', REC([{ id: 'a', name: 'A' }]));
  assert.equal(once, '# W\n\ntext\n\n## ✅ Weekly Review\n\n### Closed this week\n- [A](omnifocus:///task/a)\n');
  assert.equal(applyClosedWeek(once, REC([{ id: 'a', name: 'A' }])), once);
});

test('only our subsection is replaced: human text and subsections in the section and after it stay', () => {
  const note = '# W\n\n## ✅ Weekly Review\n\nMy intro\n\n### Closed this week\n- [old](omnifocus:///task/o)\n\n### Reflections\nmine\n\n## Next\nafter\n';
  const rec = REC([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  const out = applyClosedWeek(note, rec);
  assert.equal(out, '# W\n\n## ✅ Weekly Review\n\nMy intro\n\n' + LINKS + '\n\n### Reflections\nmine\n\n## Next\nafter\n');
  assert.equal(applyClosedWeek(out, rec), out);
});

test('a section without our subsection gets it at its end, before the next heading', () => {
  const note = '## ✅ Weekly Review\n\n### Reflections\nmine\n\n## Next\nafter\n';
  const out = applyClosedWeek(note, REC([{ id: 'a', name: 'A' }]));
  assert.equal(out, '## ✅ Weekly Review\n\n### Reflections\nmine\n\n### Closed this week\n- [A](omnifocus:///task/a)\n\n## Next\nafter\n');
  assert.equal(applyClosedWeek(out, REC([{ id: 'a', name: 'A' }])), out);
});

test('a heading inside a code fence is not the section; a duplicated subsection is refused', () => {
  const fenced = '```\n## ✅ Weekly Review\n```\n';
  assert.ok(applyClosedWeek(fenced, REC([])).endsWith('\n## ✅ Weekly Review\n\n### Closed this week\nnone\n'));
  assert.throws(() => applyClosedWeek('## ✅ Weekly Review\n### Closed this week\nx\n### Closed this week\ny\n', REC([])), /more than once/);
});

test('writeWeek: the body is written and a rerun writes nothing', () => {
  const io = memoryIO({ [WEEK('2026-W51')]: NOTE });
  const rec = buildWeekRecord('2026-W51', RANGE, { tasks: [task('a', 15)] });
  writeWeek(io, rec, V);
  assert.ok(io.files[WEEK('2026-W51')].includes('## ✅ Weekly Review\n\n### Closed this week\n- [Task a](omnifocus:///task/a)'));
  assert.deepEqual(writeWeek(io, rec, V).wrote, []);
});
