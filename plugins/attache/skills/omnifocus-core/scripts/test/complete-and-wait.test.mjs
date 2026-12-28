// Run: node --test test/complete-and-wait.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

function world({ task = {}, failCreate = false } = {}) {
  const log = [];
  const waiting = { id: { primaryKey: 'tagW' }, name: 'Waiting' };
  const t = {
    id: { primaryKey: 't1' }, name: 'Email the plumber', completed: false, project: null, after: 'after-t1',
    containingProject: { name: 'House' }, markComplete() { log.push('complete'); }, ...task,
  };
  class Task {
    constructor(name, location) {
      if (failCreate) throw new Error('no room');
      log.push('create'); this.id = { primaryKey: 'new1' }; this.name = name; this.location = location; this.tags = []; this.containingProject = t.containingProject;
      world.made = this;
    }
    addTag(x) { this.tags.push(x.name); }
    static byIdentifier(i) { return i === 't1' ? t : null; }
  }
  world.made = null;
  const flattenedTags = { byName: (n) => (n === 'Waiting' ? waiting : null) };
  const core = loadCore({ Task, Tag: { byIdentifier: (i) => (i === 'tagW' ? waiting : null) }, flattenedTags });
  return { go: (a) => core.dispatch({ action: 'ofo-complete-and-wait', id: 't1', tag: 'tagW', ...a }), log };
}

test('creates the follow-up next to the task, tagged and linked back, then completes the task', () => {
  const w = world();
  const r = w.go({});
  assert.equal(r.success, true);
  assert.deepEqual(w.log, ['create', 'complete']);
  assert.deepEqual(r.task, { id: 't1', name: 'Email the plumber', completed: true });
  assert.deepEqual(r.followUp, { id: 'new1', name: 'Waiting on reply: Email the plumber', project: 'House' });
  assert.equal(world.made.location, 'after-t1');
  assert.deepEqual(world.made.tags, ['Waiting']);
  assert.match(world.made.note, /omnifocus:\/\/\/task\/t1/);
});

test('--await NAME names the follow-up', () => {
  assert.equal(world().go({ name: 'Plumber confirms Tuesday' }).followUp.name, 'Plumber confirms Tuesday');
});

test('nothing is completed when the follow-up cannot be made', () => {
  for (const [opts, args, why] of [
    [{}, { tag: 'nope' }, /Tag not found: nope/],
    [{}, { tag: undefined }, /tag/i],
    [{}, { id: 'x' }, /Task not found: x/],
    [{ task: { project: {} } }, {}, /project/],
    [{ task: { completed: true } }, {}, /already completed/],
    [{ failCreate: true }, {}, /no room/],
  ]) {
    const w = world(opts);
    const r = w.go(args);
    assert.equal(r.success, false);
    assert.match(r.error, why);
    assert.deepEqual(w.log, []);
  }
});

test('CLI: --await sends its own action, so an older plug-in refuses instead of completing without a follow-up', () => {
  // The @waiting role is swapped for the System Map's tag ID before the write, so send a plain tag here.
  const p = runCli(['complete', 't1', '--await', 'Reply', '--tag', 'tagW']).payload;
  assert.deepEqual({ ...p }, { action: 'ofo-complete-and-wait', id: 't1', tag: 'tagW', name: 'Reply' });
  assert.deepEqual({ ...runCli(['complete', 't1', '--await', '--tag', 'tagW']).payload }, { action: 'ofo-complete-and-wait', id: 't1', tag: 'tagW' });
  assert.deepEqual({ ...runCli(['complete', 't1']).payload }, { action: 'ofo-complete', id: 't1' });
});

test('CLI: an unknown option or --tag without --await completes nothing', () => {
  assert.equal(runCli(['complete', 't1', '--wat']).payload, null);
  assert.equal(runCli(['complete', 't1', '--tag', 'x']).payload, null);
});
