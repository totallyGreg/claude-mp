// Run: node --test test/tag-refs.test.mjs  (needs no OmniFocus)
// Tag arguments take an ID, an omnifocus:///tag/ link or a name; an unknown tag is an error, never a skip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './helpers/harness.mjs';

function world() {
  const made = [];
  const tagA = { id: { primaryKey: 'TAGID1' }, name: 'Feedback🔊', remainingTasks: [], tasks: [] };
  const byId = { TAGID1: tagA };
  const byNameMap = { 'Feedback🔊': tagA };
  const existing = { id: { primaryKey: 'T1' }, name: 'T1', tags: [], addTag(g) { this.tags.push(g); }, removeTag(g) { this.tags = this.tags.filter((x) => x !== g); } };
  class FakeTask {
    constructor(name) { this.name = name; this.id = { primaryKey: 'new' }; this.tags = []; this.containingProject = null; made.push(this); }
    addTag(g) { this.tags.push(g); }
  }
  FakeTask.byIdentifier = (i) => (i === 'T1' ? existing : null);
  FakeTask.Status = { Completed: 'Completed', Dropped: 'Dropped' };
  const tagged = { id: { primaryKey: 'X' }, name: 'X', taskStatus: 'Available', tags: [tagA], flattenedTasks: [], containingProject: null, children: [] };
  tagA.tasks = [tagged]; tagA.remainingTasks = [tagged];
  const core = loadCore({
    Task: FakeTask, Tag: { byIdentifier: (i) => byId[i] || null }, flattenedTags: { byName: (n) => byNameMap[n] || null },
    inbox: { ending: {} }, Project: { byIdentifier: () => null }, Folder: { byIdentifier: () => null },
  });
  return { dispatch: core.dispatch, made, tagA, existing };
}

for (const [label, ref] of [['ID', 'TAGID1'], ['link', 'omnifocus:///tag/TAGID1'], ['name', 'Feedback🔊']]) {
  test(`create --tags by ${label}`, () => {
    const w = world();
    const r = w.dispatch({ action: 'ofo-create', name: 'n', tags: [ref] });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.deepEqual(w.made[0].tags, [w.tagA]);
  });
  test(`tag --add by ${label}`, () => {
    const w = world();
    const r = w.dispatch({ action: 'ofo-tag', id: 'T1', add: [ref] });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.deepEqual(w.existing.tags, [w.tagA]);
  });
}

test('create with an unknown tag creates nothing and names the ref', () => {
  const w = world();
  const r = w.dispatch({ action: 'ofo-create', name: 'n', tags: ['TAGID1', 'nope'] });
  assert.equal(r.success, false);
  assert.match(r.error, /Tag not found: nope/);
  assert.equal(w.made.length, 0);
});

test('tag --add / --remove with an unknown tag is an error and changes nothing', () => {
  const w = world();
  for (const args of [{ add: ['TAGID1', 'nope'] }, { remove: ['nope'] }]) {
    const r = w.dispatch({ action: 'ofo-tag', id: 'T1', ...args });
    assert.equal(r.success, false);
    assert.match(r.error, /Tag not found: nope/);
  }
  assert.deepEqual(w.existing.tags, []);
});

test('list tagged by ID, link and name; unknown is an error', () => {
  const w = world();
  for (const ref of ['TAGID1', 'omnifocus:///tag/TAGID1', 'Feedback🔊']) {
    const r = w.dispatch({ action: 'ofo-tagged', tag: ref });
    assert.equal(r.success, true, ref + JSON.stringify(r));
  }
  assert.match(w.dispatch({ action: 'ofo-tagged', tag: 'nope' }).error, /Tag not found: nope/);
});
