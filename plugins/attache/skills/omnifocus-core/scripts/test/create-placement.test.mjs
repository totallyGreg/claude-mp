// Run: node --test test/create-placement.test.mjs  (needs no OmniFocus; uses the built CLI)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

/** A project P holding a, b and a group g with children; new Task() inserts at the location it gets. */
function world() {
  const lists = { inbox: [], P: [], g: [] };
  const spot = (key, at) => ({ key, at });
  const all = {};
  const holder = (key) => ({ get beginning() { return spot(key, () => 0); }, get ending() { return spot(key, () => lists[key].length); } });
  const make = (id, key, extra = {}) => {
    const t = {
      id: { primaryKey: id }, name: id, completed: false, effectivelyCompleted: false, effectivelyDropped: false,
      get before() { return spot(key, () => lists[key].indexOf(t)); }, get after() { return spot(key, () => lists[key].indexOf(t) + 1); },
      ...extra,
    };
    all[id] = t;
    return t;
  };
  const root = Object.assign(make('root', 'none', { project: {} }), holder('P'), { get children() { return lists.P; } });
  const P = { id: { primaryKey: 'P' }, name: 'P', status: 'Active', parentFolder: null, task: root };
  const put = (id, key, extra) => { const t = make(id, key, { containingProject: P, parent: root, ...extra }); lists[key].push(t); return t; };
  put('a', 'P'); put('b', 'P');
  const g = put('g', 'P', { ...holder('g'), get children() { return lists.g; } });
  Object.defineProperty(g, 'beginning', { get: () => spot('g', () => 0) });
  Object.defineProperty(g, 'ending', { get: () => spot('g', () => lists.g.length) });
  put('g1', 'g', { parent: g });
  lists.inbox.push(make('i1', 'inbox', { parent: null, containingProject: null }));
  function Task(name, loc) {
    const t = make(name, loc.key, { containingProject: loc.key === 'inbox' ? null : P, parent: loc.key === 'g' ? g : root });
    lists[loc.key].splice(loc.at(), 0, t);
    return t;
  }
  Task.byIdentifier = (i) => all[i] || null;
  Task.Status = { Completed: 'Completed', Dropped: 'Dropped' };
  const inbox = Object.assign(lists.inbox, { beginning: spot('inbox', () => 0), ending: spot('inbox', () => lists.inbox.length) });
  const core = loadCore({ Task, inbox, flattenedProjects: [P], flattenedTags: { byName: () => null }, Tag: { byIdentifier: () => null },
    Project: { byIdentifier: (i) => (i === 'P' ? P : null), Status: { Done: 'Done', Dropped: 'Dropped' } }, Folder: { Status: { Dropped: 'Dropped' } } });
  return (a) => core.dispatch({ action: 'ofo-create', name: 'new', ...a });
}
const order = (r) => r.order.map((t) => t.id);

for (const [label, args, want] of [
  ['--top in a project', { project: 'P', top: true }, ['new', 'a', 'b', 'g']],
  ['--bottom in a project', { project: 'P', bottom: true }, ['a', 'b', 'g', 'new']],
  ['--top under a parent', { parent: 'g', top: true }, ['new', 'g1']],
  ['--top in the inbox', { top: true }, ['new', 'i1']],
  ['--before an anchor', { before: 'b' }, ['a', 'new', 'b', 'g']],
  ['--after an anchor', { after: 'a' }, ['a', 'new', 'b', 'g']],
  ['--before an anchor in a group', { before: 'g1' }, ['new', 'g1']],
]) {
  test('create ' + label, () => {
    const r = world()(args);
    assert.equal(r.success, true, r.error);
    assert.deepEqual(order(r), want);
  });
}

test('create without a placement flag stays last and returns no order', () => {
  const go = world();
  const r = go({ project: 'P' });
  assert.equal(r.success, true);
  assert.equal('order' in r, false);
  assert.deepEqual(order(go({ name: 'probe', project: 'P', bottom: true })), ['a', 'b', 'g', 'new', 'probe']);
});

test('create refuses bad placements and makes nothing', () => {
  for (const [args, why] of [
    [{ top: true, bottom: true }, /only one of/],
    [{ before: 'a', project: 'P' }, /cannot be combined/],
    [{ after: 'nope' }, /Anchor task not found/],
    [{ before: 'root' }, /project root/],
  ]) {
    const go = world();
    const r = go(args);
    assert.equal(r.success, false, String(why));
    assert.match(r.error, why);
    assert.deepEqual(order(go({ name: 'probe', project: 'P', bottom: true })), ['a', 'b', 'g', 'probe']);
  }
});

const OK = { success: true, task: { id: 'n1', name: 'x' }, order: [{ id: 'n1', name: 'x' }] };
for (const [flags, key, value] of [
  [['--top'], 'top', true], [['--bottom'], 'bottom', true],
  [['--before', 'omnifocus:///task/abc'], 'before', 'abc'], [['--after', 'abc'], 'after', 'abc'],
]) {
  test('CLI: create ' + flags[0] + ' is sent', () => {
    const r = runCli(['create', '--name', 'x', ...flags], OK);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.payload[key], value);
  });
}

test('CLI: a placement flag answered without order says the Attache bundle is out of date', () => {
  const r = runCli(['create', '--name', 'x', '--top'], { success: true, task: { id: 'n1', name: 'x' } });
  assert.equal(r.code, 1);
  const out = JSON.parse(r.out);
  assert.equal(out.task.id, 'n1');
  assert.match(out.error, /Created n1.*Attache bundle in OmniFocus is out of date.*ofo bundle install Attache/s);
});

test('CLI: no placement flag, no order, no complaint', () => {
  const r = runCli(['create', '--name', 'x'], { success: true, task: { id: 'n1', name: 'x' } });
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /out of date/);
});

test('CLI: bad placement flags send nothing', () => {
  for (const [args, why] of [
    [['--top', '--bottom'], /only one of/],
    [['--before', 'a', '--project', 'P'], /cannot be combined/],
    [['--after'], /--after needs a value/],
  ]) {
    const r = runCli(['create', '--name', 'x', ...args]);
    assert.equal(r.code, 1);
    assert.equal(r.payload, null);
    assert.match(r.out, why);
  }
});
