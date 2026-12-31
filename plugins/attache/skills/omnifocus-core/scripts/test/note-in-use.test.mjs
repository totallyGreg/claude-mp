// Run: node --test test/note-in-use.test.mjs  (uses the built CLI for the payload tests)
// ofo must not rewrite a note the user may be typing in: a selected item, or an open approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

const REVIEW = { id: { primaryKey: 'REV' }, name: 'My Approval ✅' }, AGENT = { id: { primaryKey: 'AG' }, name: 'Agent' };
const BLOCK = 'Decision: Paint?\n\nI recommend: Yes.\n\nWhat changes: The porch.\n\nRisk: Low.\n\nTo answer: Complete = yes.\n\nFeedback:';

function world({ selected = [], tags = [], completed = false, dropDate = null, doc } = {}) {
  const item = (id) => ({
    name: 'old', id: { primaryKey: id }, note: 'mine', tags: [...tags], children: [], completed, dropDate,
    addTag(t) { this.tags.push(t); }, removeTag(t) { this.tags = this.tags.filter((x) => x !== t); }, clearTags() { this.tags = []; },
  });
  const t1 = item('T1'), p1 = item('P1'), all = [REVIEW, AGENT];
  const core = loadCore({
    Task: { byIdentifier: (id) => (id === 'T1' ? t1 : null) }, Project: { byIdentifier: (id) => (id === 'P1' ? p1 : null) },
    Tag: { byIdentifier: (id) => all.find((t) => t.id.primaryKey === id) || null }, flattenedTags: { byName: () => null },
    flattenedTasks: { byName: () => ({ note: '{"conventions":{"reviewTag":"REV"}}' }) },
    document: doc || { windows: [{ selection: { databaseObjects: [] } }, { selection: { databaseObjects: selected.map((id) => ({ id: { primaryKey: id } })) } }] },
  });
  const run = (args, id = 'T1') => core.dispatch({ action: id === 'P1' ? 'ofo-update-project' : 'ofo-update', id, plainNote: true, ...args });
  return { ...core, t1, p1, run };
}

test('a selected task or project keeps its note, whichever way it is written', () => {
  for (const id of ['T1', 'P1']) {
    for (const change of [{ note: 'new' }, { noteAppend: 'more' }, { noteSection: 'Now', noteText: 'x' }]) {
      const w = world({ selected: [id] });
      const r = w.run({ name: 'renamed', ...change }, id);
      assert.equal(r.success, false);
      assert.match(r.error, /is selected in OmniFocus.*Nothing was changed.*--force/);
      const it = id === 'T1' ? w.t1 : w.p1;
      assert.deepEqual([it.note, it.name], ['mine', 'old']);
    }
  }
});

test('other changes to a selected task, other tasks, and --force go through', () => {
  assert.equal(world({ selected: ['T1'] }).run({ name: 'n' }).success, true);
  assert.equal(world({ selected: ['T2'] }).run({ note: 'new' }).success, true);
  const w = world({ selected: ['T1'], tags: [REVIEW] });
  assert.equal(w.run({ note: 'new', force: true }).success, true);
  assert.equal(w.t1.note, 'new');
});

test('an unreadable window does not block writing', () => {
  assert.equal(world({ doc: { get windows() { throw new Error('none'); } } }).run({ note: 'new' }).success, true);
});

test('an open approval keeps its note; an answered one, or one going back to an agent, does not', () => {
  assert.match(world({ tags: [REVIEW] }).run({ note: BLOCK }).error, /open approval/);
  assert.equal(world({ tags: [REVIEW], completed: true }).run({ noteAppend: 'x' }).success, true);
  assert.equal(world({ tags: [REVIEW], dropDate: new Date() }).run({ noteAppend: 'x' }).success, true);
  assert.equal(world({ tags: [REVIEW] }).run({ note: 'Outcome: x', tags: ['AG'] }).success, true);
  assert.equal(world().run({ note: BLOCK, tags: ['REV'] }).success, true);
});

test('swapping tags with a note checks the note before any tag changes', () => {
  const w = world({ selected: ['T1'], tags: [REVIEW] });
  assert.equal(w.dispatch({ action: 'ofo-tag', id: 'T1', add: ['AG'], remove: ['REV'], writesNote: true }).success, false);
  assert.deepEqual(w.t1.tags, [REVIEW]);
  assert.equal(world({ tags: [REVIEW] }).dispatch({ action: 'ofo-tag', id: 'T1', add: ['AG'], remove: ['REV'], writesNote: true }).success, true);
  assert.equal(world({ tags: [REVIEW] }).dispatch({ action: 'ofo-tag', id: 'T1', add: ['AG'], writesNote: true }).success, false);
});

test('the CLI passes --force, and a checked tag swap lets its own note through', () => {
  assert.equal(runCli(['update', 'T1', '--note', 'x', '--force']).payload.force, true);
  assert.equal(runCli(['update', 'T1', '--note', 'x']).payload.force, undefined);
  assert.equal(runCli(['project', 'update', 'P1', '--note', 'x', '--force']).payload.force, true);
  const after = runCli(['update', 'T1', '--note', 'x', '--add-tag', 'REV']).payload;
  assert.deepEqual([after.note, after.force], ['x', true]);
});
