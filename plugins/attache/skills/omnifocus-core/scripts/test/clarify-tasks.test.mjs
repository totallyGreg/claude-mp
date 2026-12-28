// Run: node --test test/clarify-steps.test.mjs  (needs no OmniFocus)
// Clarify Tasks: asks only for missing fields, saves only what is kept, adds only ticked steps; selectionEdits saves half-typed text first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { loadCore } from './helpers/harness.mjs';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
class FakeVersion { atLeast() { return true; } }
const PlugIn = { Library: class {}, Action: class { constructor(fn) { this.run = fn; } } };
const quiet = { log() {}, error() {} };
function lib(name) {
  const js = ts.transpileModule(readFileSync(join(analyst, 'scripts', 'src', 'attache', name + '.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return new Function('PlugIn', 'Version', 'console', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, quiet);
}
const MAP_NAME = /SYSTEM_MAP_TASK_NAME = ['"]([^'"]+)/.exec(readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', 'analyzeSelected.js'), 'utf-8'))[1];
const { noteFields } = loadCore();
const DRAFTS = { outcome: 'Guests have a date', doneWhen: 'Everyone has replied', next: 'Ask Sam which weekend suits' };
const NOTE = 'Sam turns forty in March and wants a small party at home.';
const READY = 'Outcome: a party happened\nDone when: Sam says thanks\nNext: pick a date';

/**
 * Run the action on one task. `forms` answers each form in order: a function of the pre-filled values, or null
 * to cancel. `press` is the button on the summary, `tick` picks from the offered steps (null cancels).
 */
async function clarify({ name = 'Plan party', note = '', drafts = DRAFTS, ai = true, forms = [], press = 'Done', steps = [], tick = [], children = [], tags = [], map = null, create = () => ({ success: true }), update = () => ({ success: true }) }) {
  const shown = [], asked = [], offered = [], made = [], saved = [], prompts = [];
  class Alert {
    constructor(t, m) { this.t = t; this.m = m; this.o = []; }
    addOption(o) { this.o.push(o); }
    async show() { shown.push({ title: this.t, text: this.m, options: this.o }); if (!this.o.length) return 0; const i = this.o.indexOf(press); assert.ok(i >= 0, press + ' offered'); return i; }
  }
  class Form {
    constructor() { this.f = []; }
    addField(f) { this.f.push(f); }
    async show(title, button) {
      const filled = Object.fromEntries(this.f.map((f) => [f.key, f.value]));
      asked.push({ title, button, filled });
      assert.ok(forms.length, 'unexpected form for ' + Object.keys(filled));
      const answer = forms.shift();
      return answer ? { values: { ...filled, ...answer(filled) } } : null;
    }
  }
  Form.Field = { String: class { constructor(key, label, value) { Object.assign(this, { key, label, value }); } } };
  const task = { id: { primaryKey: 't1' }, name, note, tags: tags.map(([id, n]) => ({ id: { primaryKey: id }, name: n })), children: children.map((n) => ({ name: n })), containingProject: null };
  const libs = {
    foundationModelsUtils: {
      isAvailable: () => ai, schema: (n) => n, generationOptions: () => ({}), promptCharBudget: () => 4000, unavailableLine: (e) => 'AI unavailable: ' + e.message,
      createSession: () => ({ async respondWithSchema(p, s) { prompts.push({ schema: s, text: p }); const a = s === 'taskSteps' ? steps : drafts; if (a instanceof Error) throw a; return JSON.stringify(s === 'taskSteps' ? { steps } : a); } }),
    },
    selectionEdits: { save: () => shown.push({ title: 'saved' }) },
    ofoCore: {
      noteFields, createTask: (a) => { made.push(a); return create(a); },
      updateTask: (a) => { saved.push(a); const r = update(a); if (r.success) task.note += (task.note ? '\n\n' : '') + a.noteSection + ': ' + a.noteText; return r; },
    },
    applyForm: { ...lib('applyForm'), confirmApply: async (p) => { offered.push(p); if (tick === null) throw new Error('cancelled'); return { cancelled: false, apply: Object.fromEntries(p.changes.map((c) => [c.key, tick.includes(c.label)])) }; } },
  };
  const src = readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', 'analyzeSelected.js'), 'utf-8');
  const world = { PlugIn, Version: FakeVersion, Alert, Form, console: quiet, flattenedTasks: map ? [{ name: MAP_NAME, note: JSON.stringify(map) }] : [], inbox: [] };
  const action = new Function(...Object.keys(world), 'const a = ' + src.replace(/^;\(/m, '(') + '\n;return a')(...Object.values(world));
  await action.run.call({ plugIn: { library: (n) => libs[n] } }, { tasks: [task] }, null);
  return { shown, asked, offered, made, saved, prompts, task, last: shown[shown.length - 1] };
}
const same = () => ({});

test('a complete task gets no form and no model call; old labels count', async () => {
  for (const note of [READY, 'Outcome: x\nDone when: y\nNext action: z', '**Outcome:** x\n**Done when:** y\n**Next:** z']) {
    const r = await clarify({ note, press: 'Done' });
    assert.deepEqual([r.asked.length, r.prompts.length, r.saved.length], [0, 0, 0], note);
    assert.match(r.last.text, /has every field/);
  }
});

test('only the missing fields are asked for, with drafts, and edits are what gets saved', async () => {
  const r = await clarify({ note: 'Outcome: Sam had a party at home in March.', forms: [() => ({ Next: 'Call Sam' })] });
  assert.deepEqual(r.asked[0].filled, { 'Done when': DRAFTS.doneWhen, Next: DRAFTS.next });
  assert.deepEqual(r.saved, [
    { id: 't1', noteSection: 'Done when', noteText: DRAFTS.doneWhen, create: true },
    { id: 't1', noteSection: 'Next', noteText: 'Call Sam', create: true },
  ]);
  assert.match(r.last.text, /added Done when, Next/);
  assert.equal(r.shown[0].title, 'saved', 'open edits are saved before anything is read');
});

test('a bare task is asked for its outcome first, and the drafts are made from the answer', async () => {
  const r = await clarify({ forms: [() => ({ Outcome: 'Sam had a party' }), same] });
  assert.deepEqual(r.asked.map((a) => Object.keys(a.filled)), [['Outcome'], ['Done when', 'Next']]);
  assert.equal(r.asked[0].filled.Outcome, '');
  assert.equal(r.prompts.length, 1);
  assert.match(r.prompts[0].text, /Sam had a party/);
  assert.deepEqual(r.saved.map((s) => s.noteSection), ['Outcome', 'Done when', 'Next']);
});

test('a bare task: leaving the question empty or cancelling saves nothing', async () => {
  for (const form of [same, null]) {
    const r = await clarify({ forms: [form] });
    assert.deepEqual([r.saved, r.prompts], [[], []]);
    assert.match(r.last.text, /skipped/);
  }
});

test('a task with a note gets one form; Cancel saves nothing and emptied fields are left out', async () => {
  const cancelled = await clarify({ note: NOTE, forms: [null] });
  assert.deepEqual(cancelled.saved, []);
  assert.match(cancelled.last.text, /nothing added/);
  const some = await clarify({ note: NOTE, forms: [() => ({ 'Done when': ' ', Next: '' })] });
  assert.deepEqual(some.saved.map((s) => s.noteSection), ['Outcome']);
});

test('drafts that only repeat the name or each other are dropped', async () => {
  const r = await clarify({ note: NOTE, drafts: { outcome: 'Plan party.', doneWhen: 'Guests came', next: 'guests came!' }, forms: [same] });
  assert.deepEqual(r.asked[0].filled, { Outcome: '', 'Done when': 'Guests came', Next: '' });
  const given = await clarify({ note: 'Outcome: Guests came', drafts: { ...DRAFTS, doneWhen: 'Guests came.' }, forms: [same] });
  assert.deepEqual(given.asked[0].filled, { 'Done when': '', Next: DRAFTS.next });
});

test('a decision is asked for its options, which are never drafted, and gets no steps', async () => {
  const r = await clarify({ name: 'Choose a venue', note: 'Outcome: the venue is booked', forms: [() => ({ Response: 'Home: free. Hall: 200.' })] });
  assert.deepEqual(r.asked[0].filled, { Response: '' });
  assert.equal(r.prompts.length, 0);
  assert.deepEqual(r.last.options, ['Done']);
});

test('without AI the forms still work, and a failed call is reported once', async () => {
  const off = await clarify({ ai: false, note: NOTE, forms: [() => ({ Outcome: 'Done by hand' })] });
  assert.deepEqual(off.saved.map((s) => s.noteText), ['Done by hand']);
  assert.deepEqual(off.last.options, ['Done']);
  const broken = await clarify({ note: NOTE, drafts: new Error('boom'), forms: [() => ({ Outcome: 'By hand' })] });
  assert.equal(broken.saved.length, 1);
  assert.match(broken.last.text, /AI unavailable: boom/);
});

test('a failed save is shown', async () => {
  const r = await clarify({ note: NOTE, forms: [same], update: () => ({ success: false, error: 'locked' }) });
  assert.match(r.last.text, /could not save Outcome\. locked/);
});

test('steps start unticked and only the ticked ones are added, in order, under the task', async () => {
  const r = await clarify({ note: READY, press: 'Suggest Steps…', steps: ['Pick a date', 'Invite people', 'Buy cake'], tick: ['Pick a date', 'Buy cake'] });
  assert.ok(r.offered[0].changes.every((c) => c.enabled === false));
  assert.deepEqual(r.made, [{ name: 'Pick a date', parent: 't1', tags: [] }, { name: 'Buy cake', parent: 't1', tags: [] }]);
  assert.match(r.last.text, /added 2 of 3 steps/);
});

test('steps are offered only for a task with an outcome and no sub-tasks', async () => {
  assert.deepEqual((await clarify({ note: READY })).last.options, ['Done', 'Suggest Steps…']);
  assert.deepEqual((await clarify({ note: READY, children: ['Invite'] })).last.options, ['Done']);
  assert.deepEqual((await clarify({ note: NOTE, forms: [null] })).last.options, ['Done']);
});

test("steps carry the parent's tags, except the System Map's role tags (stored by ID or by name)", async () => {
  const tags = [['h', 'Home'], ['a', 'AI Agent'], ['w', 'Waiting on']];
  const go = (map) => clarify({ note: READY, press: 'Suggest Steps…', steps: ['A'], tick: ['A'], tags, map });
  assert.deepEqual((await go({ schemaVersion: 99, conventions: { agentTag: 'a', waitingTag: 'Waiting on' } })).made[0].tags, ['h']);
  assert.deepEqual((await go(null)).made[0].tags, ['h', 'a', 'w'], 'no map: no roles are known, so all are copied');
});

test('blank and repeated steps are dropped, at most 7 are offered, and failures are reported', async () => {
  const many = Array.from({ length: 12 }, (_, i) => 'Step ' + i);
  const r = await clarify({ note: READY, press: 'Suggest Steps…', steps: [' ', 'Pick a date', 'pick a date', 4, ...many], tick: null });
  assert.deepEqual(r.offered[0].changes.map((c) => c.label).slice(0, 2), ['Pick a date', 'Step 0']);
  assert.equal(r.offered[0].changes.length, 7);
  assert.deepEqual(r.made, [], 'Cancel adds nothing');
  const broken = await clarify({ note: READY, press: 'Suggest Steps…', steps: new Error('boom') });
  assert.match(broken.last.text, /AI unavailable: boom/);
  const refused = await clarify({ note: READY, press: 'Suggest Steps…', steps: ['A'], tick: ['A'], create: () => ({ success: false, error: 'locked' }) });
  assert.match(refused.last.text, /added 0 of 1 steps[\s\S]*A: locked/);
});

test('noteFields: labels, continuation lines, qualified labels and empty sections', () => {
  assert.deepEqual(noteFields('intro\nOutcome: a\n  more\n\nState (draft): b\nNext:\nFoo: c'), { Outcome: 'a\n  more', Now: 'b', Next: 'Foo: c' });
  assert.deepEqual(noteFields('Outcome:\n\nSource: x'), { Outcome: '', Source: 'x' });
  assert.deepEqual(noteFields(null), {});
});

test('selectionEdits clears then restores the same items; without a main-list selection it does nothing', () => {
  const save = lib('selectionEdits').save, calls = [];
  const items = [{ id: 1 }, { id: 2 }];
  const win = (n) => ({ content: { selectedNodes: Array(n) }, selectObjects: (o) => calls.push(o) });
  assert.equal(save({ window: win(2), databaseObjects: items }), true);
  assert.deepEqual(calls, [[], items]);
  calls.length = 0;
  assert.equal(save({ window: win(0), databaseObjects: items }), false);
  assert.equal(save({ window: null, databaseObjects: items }), false);
  assert.equal(save({ window: { content: { selectedNodes: [1] }, selectObjects() { throw new Error('x'); } }, databaseObjects: items }), false);
  assert.deepEqual(calls, []);
});

test('every action that reads selected items saves open edits first', () => {
  for (const a of ['analyzeSelected', 'quickOrganize', 'reviewAssist']) {
    const src = readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', a + '.js'), 'utf-8');
    const body = src.slice(src.indexOf('new PlugIn.Action('));
    const at = body.search(/selectionEdits["']\)\.save\(selection\)/);
    assert.ok(at > 0, a);
    assert.ok(at < body.search(/selection\.(tasks|projects)|pickSelectedProject\(selection\)/), a + ' saves before reading');
  }
});
