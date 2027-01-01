// Run: node --test test/end-of-day.test.mjs  (after `npm run build:cli`; pure functions, no OmniFocus, no vault)
// The end-of-day record: what the day closed, and how names are written as literal markdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRecord, dayBounds } from '../build/eod.js';
import { renderClosed, renderKeys } from '../build/eod-preview.js';

const at = (h, m, day = 20) => new Date(2026, 11, day, h, m).toISOString();
const t = (id, project, h, m, extra = {}) => ({ id, name: 'Task ' + id, project, completionDate: at(h, m), tags: [], repeating: false, ...extra });

const DATA = {
  tasks: [
    t('a1', 'Alpha', 9, 5), t('a2', 'Alpha', 10, 0), t('b1', 'Beta', 8, 0),
    t('i1', null, 23, 1),
    t('r1', 'Alpha', 7, 0, { tags: ['Routine🔁'] }),
    t('m1', 'Alpha', 7, 15, { tags: ['Maintain♾️'] }),
    t('r2', 'Alpha', 7, 30, { repeating: true }),
    t('p1', 'Done Project', 12, 0),
  ],
  projects: [{ id: 'p1', name: 'Done Project', completionDate: at(12, 0) }, { id: 'p0', name: 'Earlier, with comma', completionDate: at(6, 30), repeating: true, tags: ['Maintain♾️'] }, { id: 'pr', name: 'Routine project', completionDate: at(13, 0), tags: ['Routine🔁'] }],
  droppedTasks: [
    { id: 'd1', name: 'x', project: 'Alpha', dropDate: at(9, 0), tags: [], repeating: false },
    { id: 'd2', name: 'y', project: 'Alpha', dropDate: at(9, 1), tags: ['Routine🔁'], repeating: false },
    { id: 'd3', name: 'z', project: 'Alpha', dropDate: at(9, 2), tags: [], repeating: true },
  ],
  droppedProjects: [{ id: 'dp', name: 'Gone', dropDate: at(9, 0), tags: ['Maintain♾️'] }, { id: 'dr', name: 'Gone routine', dropDate: at(9, 0), tags: ['Routine🔁'] }],
};

test('dayBounds is local midnight to next local midnight', () => {
  const b = dayBounds('2026-12-20');
  assert.equal(b.since, new Date(2026, 11, 20).toISOString());
  assert.equal(b.until, new Date(2026, 11, 21).toISOString());
});

test('record: Routine🔁 tasks and projects are excluded; Maintain♾️ and repeating-untagged count; a completed project is not also a task', () => {
  const r = buildRecord('2026-12-20', DATA);
  assert.equal(r.completed_count, 6); // a1 a2 b1 i1 r2 (repeating, untagged) m1 (Maintain♾️); r1 is Routine🔁; p1 is the project
  assert.deepEqual(r.wins, ['Alpha · 4 tasks', 'Beta · 1 task', 'Inbox · 1 task']);
  assert.deepEqual(r.projects_completed, ['2026-12-20 · Earlier, with comma', '2026-12-20 · Done Project'], 'repeating project tagged Maintain♾️ is listed; Routine🔁 project is not');
  assert.equal(r.dropped_count, 2); // d1, d3 (repeating untagged counts); d2 is Routine🔁
  assert.equal(r.projects_dropped_count, 1); // Maintain♾️ project counts, Routine🔁 does not
  assert.deepEqual(r.closed.map((c) => c.time), ['07:15', '07:30', '08:00', '09:05', '10:00', '23:01']);
  assert.deepEqual(r.closed[2], { time: '08:00', project: 'Beta', task: 'Task b1', id: 'b1' });
});

test('wins order by count desc, then name', () => {
  const r = buildRecord('2026-12-20', { tasks: [t('1', 'Zed', 1, 0), t('2', 'Amy', 1, 1), t('3', 'Zed', 1, 2), t('4', 'Bob', 1, 3)] });
  assert.deepEqual(r.wins, ['Zed · 2 tasks', 'Amy · 1 task', 'Bob · 1 task']);
});

test('unavailable sources leave keys absent; a real zero is 0', () => {
  const r = buildRecord('2026-12-20', { tasks: [] });
  assert.equal(r.completed_count, 0);
  assert.deepEqual(r.wins, []);
  assert.ok(!('projects_completed' in r) && !('dropped_count' in r) && !('projects_dropped_count' in r));
  const z = buildRecord('2026-12-20', { tasks: [], projects: [], droppedTasks: [], droppedProjects: [] });
  assert.deepEqual(z.projects_completed, []);
  assert.equal(z.dropped_count, 0);
  assert.equal(z.projects_dropped_count, 0);
});








test('frontmatter: list values with commas survive as one entry each', () => {
  const lines = renderKeys(buildRecord('2026-12-20', { tasks: [t('a', 'A, B', 1, 0)], projects: [{ id: 'q', name: 'X, Y', completionDate: at(2, 0) }] }));
  assert.ok(lines.includes('  - "A, B · 1 task"') && lines.includes('  - "2026-12-20 · X, Y"'));
});


test('a repeating project without the routine tag is listed', () => {
  const r = buildRecord('2026-12-20', { tasks: [], projects: [{ id: 'q', name: 'Quarterly review', completionDate: at(9, 0), repeating: true }] });
  assert.deepEqual(r.projects_completed, ['2026-12-20 · Quarterly review']);
});

test('--exclude-tag overrides the default and can repeat', () => {
  const data = { tasks: [t('a', 'P', 1, 0, { tags: ['Routine🔁'] }), t('b', 'P', 1, 1, { tags: ['Maintain♾️'] }), t('c', 'P', 1, 2, { tags: ['Chore'] })] };
  assert.equal(buildRecord('2026-12-20', data).completed_count, 2);
  assert.equal(buildRecord('2026-12-20', data, ['Maintain♾️', 'Chore']).completed_count, 1);
});

test('record: a completed or dropped project copy is routine when its live project is tagged Routine🔁', () => {
  const data = {
    tasks: [],
    projects: [
      { id: 'fsENgFL5Oic.535', name: 'Begin the day', completionDate: at(8, 0), tags: ['Maintain♾️'], liveTags: ['Routine🔁', 'Maintain♾️'] },
      { id: 'tax.12', name: 'Taxes', completionDate: at(9, 0), tags: ['Maintain♾️'], liveTags: ['Maintain♾️'] },
      { id: 'solo', name: 'Solo', completionDate: at(10, 0), tags: [] },
    ],
    droppedTasks: [],
    droppedProjects: [
      { id: 'fsENgFL5Oic.536', name: 'Begin the day', dropDate: at(8, 0), tags: [], liveTags: ['Routine🔁'] },
      { id: 'tax.13', name: 'Taxes', dropDate: at(9, 0), tags: [], liveTags: [] },
    ],
  };
  const r = buildRecord('2026-12-20', data);
  assert.deepEqual(r.projects_completed, ['2026-12-20 · Taxes', '2026-12-20 · Solo']);
  assert.equal(r.projects_dropped_count, 1);
});

test('record: tasks inside a routine project (or a copy of one) are left out; inside an untagged project they count', () => {
  const data = { tasks: [
    t('x1', 'Begin the day', 8, 0, { projectTags: ['Routine🔁'] }),
    t('x2', 'Begin the day', 8, 5, { projectTags: ['Maintain♾️', 'Routine🔁'] }),
    t('x3', 'Taxes', 9, 0, { projectTags: ['Maintain♾️'] }),
    t('x4', 'Taxes', 9, 5, { projectTags: [] }),
  ] };
  const r = buildRecord('2026-12-20', data);
  assert.equal(r.completed_count, 2);
  assert.deepEqual(r.wins, ['Taxes · 2 tasks']);
  assert.deepEqual(r.closed.map((c) => c.id), ['x3', 'x4']);
});

// --- markdown-sensitive names ---
const NASTY = [
  'S85 step 3: abctl abs <METHOD> <path>', 'fix [x] and [[link]]', 'a|b|c', '#tag first', 'see #42 and a#b', '*bold* and **more** _it_ snake_case',
  'C:\\dir\\', 'trailing slash \\', 'price $5 and $10', 'a ~~b~~ ==c== %%d%%', 'R&amp;D &#35; & more', 'it`s odd <X>', 'run `<keep>` and <drop> <a href="x">',
  '<https://example.com> auto', '1 < 2 > 0', '![img](x) [^1]', '`=evil()` code', 'tab\there   spaces',
];
const nastyRec = (names) => buildRecord('2026-12-20', { tasks: names.map((n, i) => t('n' + i, n, 9, i, { name: n })), projects: [], droppedTasks: [], droppedProjects: [] });

test('the backfill form: <…> spans in a name are wrapped in backticks', () => {
  const sec = renderClosed(nastyRec(['S85 step 3: abctl abs <METHOD> <path>']));
  assert.ok(sec.includes('[S85 step 3: abctl abs `<METHOD>` `<path>`](omnifocus:///task/n0)'), sec);
});


test('no name is read as markup: escapes cover [ ] | # * _ $ ~ = % & \\ ` <', () => {
  const sec = renderClosed(nastyRec(['a [x] b|c #d *e* f_ $g ~~h~~ ==i== %%j%% &amp; k\\ `l']));
  const line = sec.split('\n').find((l) => l.startsWith('- '));
  assert.ok(line.includes('a \\[x\\] b\\|c \\#d \\*e\\* f\\_ \\$g \\~\\~h\\~\\~ \\=\\=i\\=\\= \\%\\%j\\%\\% \\&amp; k\\\\ &#96;l'), line);
  assert.ok(renderClosed(nastyRec(['snake_case_name v1.2_x'])).includes('[snake_case_name v1.2_x]'));
});

test('project group headings and YAML strings take the same names', () => {
  const rec = buildRecord('2026-12-20', { tasks: [t('p', '<P> *x*', 9, 0, { name: 't' })], projects: [{ id: 'pp', name: 'Proj "q" \\ <Z>', completionDate: at(10, 0) }], droppedTasks: [], droppedProjects: [] });
  const sec = renderClosed(rec);
  assert.ok(sec.includes('**`<P>` \\*x\\* (1)**'), sec);
  const keys = renderKeys(rec);
  assert.ok(keys.includes('  - "<P> *x* · 1 task"') && keys.includes('  - "2026-12-20 · Proj \\"q\\" \\\\ <Z>"'), keys);
});

const hasVWc = spawnSync('vault-write', ['--help']).status === 0;
test('every nasty name passes the real vault-write lint (check), as a bullet and as a heading', { skip: !hasVWc }, () => {
  const root = mkdtempSync(join(tmpdir(), 'eod-lint-'));
  for (const name of NASTY) {
    const rec = nastyRec([name]);
    const f = join(root, 'n.md');
    writeFileSync(f, '---\nwins: []\n---\n# T\n\n' + renderClosed(rec));
    const r = spawnSync('vault-write', ['check', f], { encoding: 'utf-8' });
    assert.equal(r.status, 0, name + ' -> ' + r.stdout);
  }
});
