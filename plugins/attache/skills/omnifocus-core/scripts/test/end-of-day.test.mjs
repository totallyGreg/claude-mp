// Run: node --test test/end-of-day.test.mjs  (after `npm run build:cli`; pure functions, no OmniFocus, no vault)
// The end-of-day record: what the day closed, as frontmatter keys and an Evening Wind Down section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRecord, renderSection, mergeFrontmatter, sectionBounds, applySection, dayBounds, renderKeys, SECTION_HEADING } from '../build/eod.js';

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

const SECTION_EMPTY = [SECTION_HEADING, '', '> [!ai]- Summary', '> none yet', '', '### Closed today', 'none', '', '### Ran overnight', 'none', '', '### Needs you tomorrow', 'none', '', '### Usage', 'none', ''].join('\n');

test('empty day renders none everywhere with the summary placeholder', () => {
  assert.equal(renderSection(buildRecord('2026-12-20', { tasks: [] }), null), SECTION_EMPTY);
});

test('closed today groups by project with HH:MM bullets and omnifocus links', () => {
  const md = renderSection(buildRecord('2026-12-20', { tasks: [t('a1', 'Alpha', 9, 5, { name: 'Fix [the] thing' }), t('a2', 'Alpha', 10, 0), t('b1', 'Beta', 8, 0)] }), null);
  assert.ok(md.includes('### Closed today\n**Alpha (2)**\n- 09:05 · [Fix \\[the\\] thing](omnifocus:///task/a1)\n- 10:00 · [Task a2](omnifocus:///task/a2)\n\n**Beta (1)**\n- 08:00 · [Task b1](omnifocus:///task/b1)\n\n### Ran overnight'), md);
});

test('rerun keeps a human summary, human sections and unknown subsections; replaces Closed today', () => {
  const existing = [SECTION_HEADING, '', '> [!ai]- Summary · by: attache', '> Real summary.', '', '### Closed today', 'old stuff', '', '### Ran overnight', 'Backup ran at 3am', '', '### Needs you tomorrow', 'none', '', '### Usage', '12k tokens', '', '### My own heading', 'keep me', '---', ''].join('\n');
  const md = renderSection(buildRecord('2026-12-20', { tasks: [t('a1', 'Alpha', 9, 5)] }), existing);
  assert.ok(md.includes('> Real summary.') && !md.includes('none yet'));
  assert.ok(md.includes('Backup ran at 3am') && md.includes('12k tokens') && md.includes('### My own heading\nkeep me'));
  assert.ok(!md.includes('old stuff') && md.includes('**Alpha (1)**'));
  assert.ok(md.includes('### Needs you tomorrow\nnone'));
  assert.ok(md.trimEnd().endsWith('---'), 'the separator that closed the section stays');
  assert.equal(renderSection(buildRecord('2026-12-20', { tasks: [t('a1', 'Alpha', 9, 5)] }), md), md, 'idempotent');
});

test('a note with a summary callout of another shape still gets the placeholder only when no ai Summary exists', () => {
  const existing = [SECTION_HEADING, '---', '', ''].join('\n');
  const md = renderSection(buildRecord('2026-12-20', { tasks: [] }), existing);
  assert.ok(md.includes('> [!ai]- Summary\n> none yet'));
  assert.ok(md.trimEnd().endsWith('---') && !md.startsWith(SECTION_HEADING + '\n---'), 'template separator moves to the tail');
});

const NOTE = ['---', 'tags:', '- x', 'journal-date: 2026-12-20', 'frictions: []', 'wins: []', 'challenges: []', '---', '# T', '', SECTION_HEADING, '---', '', '# Summary', ''].join('\n');

test('frontmatter: replace in place, add missing, never duplicate, skip absent keys', () => {
  const rec = buildRecord('2026-12-20', { tasks: [t('a1', 'Alpha, "the" one: x', 9, 5), t('a2', 'Alpha, "the" one: x', 9, 6)] });
  const once = mergeFrontmatter(NOTE, rec);
  assert.ok(once.includes('wins:\n  - "Alpha, \\"the\\" one: x · 2 tasks"\ncompleted_count: 2\nchallenges: []'));
  assert.ok(once.includes('completed_count: 2'));
  assert.ok(!once.includes('projects_completed') && !once.includes('dropped_count'));
  assert.equal(once.split('wins:').length, 2);
  assert.equal(mergeFrontmatter(once, rec), once, 'twice → same');
  const longer = mergeFrontmatter(once, buildRecord('2026-12-20', { tasks: [t('a1', 'B', 9, 5)], projects: [], droppedTasks: [], droppedProjects: [] }));
  assert.equal(longer.split('wins:').length, 2);
  assert.ok(longer.includes('wins:\n  - "B · 1 task"\ncompleted_count: 1\nprojects_completed: []\ndropped_count: 0\nprojects_dropped_count: 0\nchallenges: []') && longer.includes('projects_completed: []') && longer.includes('dropped_count: 0'));
  assert.equal(longer.split('completed_count:').length, 2);
});

test('frontmatter: list values with commas survive as one entry each', () => {
  const lines = renderKeys(buildRecord('2026-12-20', { tasks: [t('a', 'A, B', 1, 0)], projects: [{ id: 'q', name: 'X, Y', completionDate: at(2, 0) }] }));
  assert.ok(lines.includes('  - "A, B · 1 task"') && lines.includes('  - "2026-12-20 · X, Y"'));
});

test('sections: bounds ignore code fences; applySection appends when missing', () => {
  const noSection = '---\na: 1\n---\n# T\n```\n## 🌒 Evening Wind Down\n```\n';
  assert.equal(sectionBounds(noSection, SECTION_HEADING), null);
  const sec = renderSection(buildRecord('2026-12-20', { tasks: [] }), null);
  const out = applySection(noSection, sec);
  assert.ok(out.endsWith('\n' + sec) && sectionBounds(out, SECTION_HEADING));
  assert.equal(applySection(out, renderSection(buildRecord('2026-12-20', { tasks: [] }), sec)), out);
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
