// Run: node --test test/approval.test.mjs  (needs no OmniFocus)
// A task may carry the approval tag (System Map reviewTag) only when its note opens with a usable decision block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './helpers/harness.mjs';

const BLOCK = 'Decision: Paint the porch blue?\n\nI recommend: Yes.\n\nWhat changes: The porch.\n\nRisk: Low; repaint it.\n\nTo answer: Complete = yes.\n\nFeedback:\n\nOutcome: a blue porch';
const tag = (id, name) => ({ id: { primaryKey: id }, name });
const REVIEW = tag('REV', 'Renamed ✅'), PLAIN = tag('PL', 'Plain');

function world({ note = '', tags = [], map = { conventions: { reviewTag: 'REV' } } } = {}) {
  const made = [];
  class Task {
    constructor(name) { this.name = name; this.id = { primaryKey: 'NEW' }; this.tags = []; this.note = ''; made.push(this); }
    addTag(t) { this.tags.push(t); }
    removeTag(t) { this.tags = this.tags.filter((x) => x !== t); }
    clearTags() { this.tags = []; }
    static byIdentifier(id) { return id === 'T1' ? t1 : null; }
  }
  const t1 = Object.assign(Object.create(Task.prototype), { name: 'old', id: { primaryKey: 'T1' }, note, tags: [...tags], children: [] });
  const all = [REVIEW, PLAIN];
  const core = loadCore({
    Task, inbox: {},
    Tag: { byIdentifier: (id) => all.find((t) => t.id.primaryKey === id) || null },
    flattenedTags: { byName: (n) => all.find((t) => t.name === n) || null },
    flattenedTasks: { byName: (n) => (map && n === 'Attache System Map' ? { note: JSON.stringify(map) } : null) },
  });
  return { ...core, t1, made };
}

for (const ref of ['REV', 'omnifocus:///tag/REV', 'Renamed ✅']) {
  test(`create with the approval tag as ${ref}: refused without a block, made with one`, () => {
    const w = world();
    const r = w.dispatch({ action: 'ofo-create', name: 'n', tags: [ref], note: 'Outcome: x', plainNote: true });
    assert.equal(r.success, false);
    assert.match(r.error, /^Renamed ✅ needs a decision block .*missing Decision:, I recommend:, What changes:, Risk:, To answer:, Feedback:/);
    assert.equal(w.made.length, 0);
    assert.equal(w.dispatch({ action: 'ofo-create', name: 'n', tags: [ref], note: BLOCK, plainNote: true }).success, true);
    assert.equal(w.made.length, 1);
  });
}

test('the block comes first, may be bold, and stays short; link addresses do not count', () => {
  const run = (note) => world().dispatch({ action: 'ofo-create', name: 'n', tags: ['REV'], note, plainNote: true });
  assert.match(run('Outcome: x\n\n' + BLOCK).error, /Decision: must be the first line/);
  assert.match(run(BLOCK.replace('The porch.', 'word '.repeat(130))).error, /has 1\d\d words \(at most 120\)/);
  assert.equal(run(BLOCK.replace(/^(Decision:)/, '**$1**')).success, true);
  assert.equal(run(BLOCK + ' word'.repeat(300)).success, true);
  assert.equal(run(BLOCK.replace('The porch.', '[p](https://e.com/x) '.repeat(90))).success, true);
});

test('adding the tag to a task reads its note; a refusal changes nothing', () => {
  const bad = world({ note: 'Outcome: x', tags: [PLAIN] });
  assert.equal(bad.dispatch({ action: 'ofo-tag', id: 'T1', add: ['REV'], remove: ['PL'] }).success, false);
  assert.deepEqual(bad.t1.tags, [PLAIN]);
  assert.equal(world({ note: BLOCK }).dispatch({ action: 'ofo-tag', id: 'T1', add: ['REV'] }).success, true);
  assert.equal(world({ note: 'x' }).dispatch({ action: 'ofo-tag', id: 'T1', add: ['REV'], note: BLOCK }).success, true);
  const set = world({ note: 'x', tags: [PLAIN] });
  assert.equal(set.dispatch({ action: 'ofo-update', id: 'T1', name: 'new', tags: ['REV'] }).success, false);
  assert.equal(set.t1.name, 'old');
});

test('a task that already has the tag, another tag, or no System Map is not checked', () => {
  assert.equal(world({ note: 'x', tags: [REVIEW] }).dispatch({ action: 'ofo-tag', id: 'T1', add: ['REV'] }).success, true);
  assert.equal(world({ note: 'x' }).dispatch({ action: 'ofo-tag', id: 'T1', add: ['PL'] }).success, true);
  assert.equal(world({ note: 'x', map: null }).dispatch({ action: 'ofo-tag', id: 'T1', add: ['REV'] }).success, true);
});

test('a batch refuses only the unready item', () => {
  const r = world().dispatch({ action: 'ofo-create-batch', items: [{ name: 'a', tags: ['REV'] }, { name: 'b', tags: ['PL'] }] });
  assert.equal(r.created, 1);
  assert.equal(r.failed, 1);
});
