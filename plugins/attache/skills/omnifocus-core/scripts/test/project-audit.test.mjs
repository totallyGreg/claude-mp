// Run: node --test test/project-audit.test.mjs  (needs no OmniFocus; run `npm run build` first)
// The rules of `ofo project audit`, from the misses the user had to catch, and the read that feeds them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditProject, awaitedLinks, duplicateSections, prLinks } from '../build/project-audit.js';
import { loadCore, runCli } from './helpers/harness.mjs';

const task = (id, extra = {}) => ({ id, name: id, parentId: null, state: 'open', tagIds: ['AGENT'], note: '', completionDate: null, completeWithLastAction: false, ...extra });
const facts = (tasks, extra = {}) => ({ project: { id: 'P', name: 'Proj', note: '' }, tasks, linked: {}, similar: [], moveTagIds: ['AGENT', 'REVIEW'], reviewRole: true, ...extra });
const rules = (r, rule) => r.findings.filter((f) => f.rule === rule).map((f) => f.id);
const link = (id) => `the task <omnifocus:///task/${id}>`;

test('a clean project: no findings, and the open tasks counted', () => {
  const r = auditProject(facts([task('a'), task('done', { state: 'completed' })]));
  assert.deepEqual(r.findings, []);
  assert.equal(r.checked, 1);
});

test('a group with every step closed: check its Done when, with no command to close it', () => {
  const r = auditProject(facts([task('g'), task('s1', { parentId: 'g', state: 'completed' }), task('s2', { parentId: 'g', state: 'dropped' })]));
  assert.deepEqual(rules(r, 'group-done'), ['g']);
  assert.match(r.findings[0].problem, /check its Done when/);
  assert.equal(r.findings[0].command, undefined);
});

test('a group with open steps must complete with its last action, unless it is only a heading', () => {
  const group = (id, extra) => [task(id, extra), task(id + 's', { parentId: id, name: extra.step || id + 's' })];
  const r = auditProject(facts([
    ...group('deliverable', { note: 'Outcome: x\n\nDone when: merged' }),
    ...group('approved', { step: 'Apply: the rule' }),
    ...group('heading', { note: 'Ideas kept, not scheduled.' }),
    ...group('closes', { note: 'Done when: x', completeWithLastAction: true }),
  ]));
  assert.deepEqual(rules(r, 'group-stays-open'), ['deliverable', 'approved']);
  assert.equal(r.findings[0].command, 'ofo update deliverable --complete-with-last-action');
  assert.match(r.notChecked.join(), /no Done when .*heading/);
});

test('a project Now older than the newest completion is stale; State is the old name of Now', () => {
  const run = (note) => auditProject(facts([task('d', { state: 'completed', completionDate: '2026-12-31T12:00:00Z' })], { project: { id: 'P', name: 'Proj', note } }));
  assert.deepEqual(rules(run('State: 2026-12-21. 13.6.0 shipped.'), 'stale-now'), ['P']);
  assert.deepEqual(rules(run('Now: 2026-12-31: shipped.'), 'stale-now'), []);
  assert.match(run('Outcome: x (2026-01-01)').notChecked.join(), /no dated Now/);
});

test('waits and next: only Now, Next and sentences that wait count; Source, Then and history do not', () => {
  const note = [
    `Outcome: x`,
    `Now: 2026-12-22. ${link('now')}`,
    `Next: do it. Then (Attache): ${link('inline-then')}`,
    `Response: this waits on ${link('waits')}. Also see ${link('other')}`,
    `Then: ${link('then')}`,
    `Source: ${link('source')}. Depends on: ${link('depends')}`,
    `Verify: run it on ${link('verify')}`,
  ].join('\n');
  assert.deepEqual(awaitedLinks(note).sort(), ['depends', 'now', 'waits']);
  assert.deepEqual(awaitedLinks(`Next action: ${link('old-label')}`), ['old-label']);
});

test('a task waiting on a closed or vanished task is named; one waiting on an open task is not', () => {
  const r = auditProject(facts(
    [task('a', { note: `Now: blocked on ${link('X')}` }), task('b', { note: `Next: ${link('GONE')}` }), task('c', { note: `Next: ${link('Y')}` })],
    { linked: { X: { name: 'Ship it', state: 'completed' }, GONE: null, Y: { name: 'y', state: 'open' } } }));
  assert.deepEqual(rules(r, 'waits-on-closed'), ['a', 'b']);
  assert.match(r.findings[0].problem, /"Ship it" \(X\), which is completed/);
});

test('doubled sections are found under either name; background after --- has its own', () => {
  assert.deepEqual(duplicateSections('Source: a\n\nState: 1\n\nNow: 2\n\nSource: b'), ['Now', 'Source']);
  assert.deepEqual(duplicateSections('Outcome: a\n\n--- Background from the approval ---\nOutcome: b'), []);
});

test('whose-move tags: exactly one on a leaf; untagged ones share one finding; a project Attache does not manage gets none', () => {
  const none = { tagIds: [] }, two = { tagIds: ['AGENT', 'REVIEW'] };
  const managed = auditProject(facts([task('a'), task('a2'), task('a3'), task('b', two), task('c', none), task('d', none), task('g', none), task('s', { parentId: 'g' })]));
  assert.deepEqual(rules(managed, 'whose-move'), ['b', 'P']);
  assert.match(managed.findings.find((f) => f.id === 'P').problem, /^2 task\(s\).*c \(c\); d \(d\)/);
  const other = auditProject(facts([task('a'), task('b', none), task('c', none)]));
  assert.deepEqual(rules(other, 'whose-move'), []);
  assert.match(other.notChecked.join(), /not to manage/);
  assert.match(auditProject(facts([task('a')], { moveTagIds: [], reviewRole: false })).notChecked.join(), /no whose-move tags.*no reviewTag/);
});

test('approvals without a block and similar names are passed on', () => {
  const r = auditProject(facts([task('a', { approvalProblem: 'missing Decision:' }), task('b'), task('c')], { similar: [['b', 'c', 0.6]] }));
  assert.deepEqual(rules(r, 'approval-block'), ['a']);
  assert.deepEqual(rules(r, 'similar'), ['b']);
});

test('pull requests: skipped unless asked, unknown is not clean, a citation in Source is no finding', () => {
  const PR = 'https://github.com/o/r/pull/1';
  const f = facts([task('a', { note: `Now: merge ${PR}` }), task('b', { note: `Source: found in ${PR}` })]);
  assert.deepEqual(prLinks(f.tasks[1].note), []);
  assert.match(auditProject(f).notChecked.join(), /1 open task\(s\): run with --prs/);
  assert.deepEqual(rules(auditProject(f, { prStates: { [PR]: 'MERGED' } }), 'pr-merged'), ['a']);
  assert.match(auditProject(f, { prStates: { [PR]: null } }).notChecked.join(), /unknown \(gh\).*pull\/1 on a/);
});

test('ofo-project-facts reads the tree once: closed tasks, parents, linked states, similar pairs; changes nothing', () => {
  const Status = { Completed: 'Completed', Dropped: 'Dropped', Next: 'Next' };
  const byId = {};
  const t = (id, name, parent, extra = {}) => (byId[id] = Object.freeze({ id: { primaryKey: id }, name, parent, taskStatus: 'Next', tags: [], note: '', completionDate: null, completedByChildren: false, ...extra }));
  const root = t('P', 'Proj', null);
  const all = [
    t('g', 'Ship the release notes', root),
    t('s', 'Ship the release notes today', byId.g, { note: 'Next: see <omnifocus:///task/done> and <omnifocus:///task/nope.>' }),
    t('done', 'Old step', byId.g, { taskStatus: 'Completed', note: 'private', completionDate: new Date('2026-12-31T12:00:00Z') }),
    t('d', 'Ship release notes', root),
  ];
  const p = { id: { primaryKey: 'P' }, name: 'Proj', note: '', task: root, flattenedTasks: all, parentFolder: null };
  const r = loadCore({
    Task: { Status, byIdentifier: (id) => byId[id] || null },
    Project: { byIdentifier: (id) => (id === 'P' ? p : null) },
    flattenedTasks: { byName: () => ({ note: JSON.stringify({ conventions: { agentTag: 'AG', reviewTag: 'RV' } }) }) },
  }).dispatch({ action: 'ofo-project-facts', id: 'P' });
  assert.equal(r.success, true);
  assert.deepEqual([r.moveTagIds, r.reviewRole], [['AG', 'RV'], true]);
  assert.deepEqual(r.tasks.map((x) => [x.id, x.parentId, x.state]), [['g', null, 'open'], ['s', 'g', 'open'], ['done', 'g', 'completed'], ['d', null, 'open']]);
  assert.equal(r.tasks[2].note, '');
  assert.deepEqual(r.linked, { done: { name: 'Old step', state: 'completed' }, nope: null });
  assert.deepEqual(r.similar.map(([a, b]) => a + b), ['gd', 'sd']);
});

test('ofo project audit sends one read, and passes the shaping flags', () => {
  const answer = { success: true, ...facts([task('a', { approvalProblem: 'x', tagIds: [] })]) };
  const { payload, out, code } = runCli(['project', 'audit', 'omnifocus:///project/P', '--fields', 'rule,id'], answer);
  assert.equal(code, 0, out);
  assert.equal(payload.action, 'ofo-project-facts');
  assert.equal(payload.id, 'P');
  const res = JSON.parse(out);
  assert.ok(res.findings.some((f) => f.rule === 'approval-block'));
  assert.ok(res.findings.every((f) => !('problem' in f)));
});

test('similar: names that differ in one distinguishing word, or as a Decide and its Apply, are no duplicates', () => {
  const named = (id, name) => task(id, { name });
  const pairs = (tasks, similar) => rules(auditProject(facts(tasks, { similar })), 'similar');
  // Real misses: Monthly Review's Morning and Evening Ritual; the tool notes' Completed and Templates; an approval and its Apply step.
  assert.deepEqual(pairs([named('m', 'Evaluate Morning Ritual'), named('e', 'Evaluate Evening Ritual')], [['m', 'e', 0.67]]), []);
  assert.deepEqual(pairs([named('c', 'com.Salzke.CompletedTaskReport'), named('t', 'com.Salzke.Templates')], [['c', 't', 0.5]]), []);
  assert.deepEqual(pairs([named('d', "Decide: save the lab's leftover files"), named('a', "Apply: save the lab's leftover files")], [['d', 'a', 0.8]]), []);
  assert.deepEqual(pairs([named('v1', 'Ship release v1'), named('v2', 'Ship release v2')], [['v1', 'v2', 0.67]]), []);
  // True matches stay: an inserted word, a reordered name, a one-letter typo in one word.
  assert.deepEqual(pairs([named('a', 'Ship release notes'), named('b', 'Ship the release notes')], [['a', 'b', 0.75]]), ['a']);
  assert.deepEqual(pairs([named('a', 'Fix the login bug'), named('b', 'Fix the logon bug')], [['a', 'b', 0.75]]), ['a']);
  assert.deepEqual(pairs([named('a', 'Write the spec'), named('b', 'Write the spec')], [['a', 'b', 1]]), ['a']);
});

test('similar: a Decide: approval and its Apply: step are a pair by design, whatever the wording', () => {
  const named = (id, name) => task(id, { name });
  const f = facts([named('d', "Decide: save the lab's leftover files on a side branch?"), named('a', 'Apply: save the leftover lab files on a side branch')], { similar: [['d', 'a', 0.7]] });
  assert.deepEqual(rules(auditProject(f), 'similar'), []);
  const two = facts([named('a', 'Apply: rename the tag'), named('b', 'Apply: rename the tags')], { similar: [['a', 'b', 0.8]] });
  assert.deepEqual(rules(auditProject(two), 'similar'), ['a']);
});
