// Run: node --test test/action-hooks.test.mjs  (needs no OmniFocus: runs each action script's `aiCheck` hook against a fake one)
// Every AI action can be checked headless (`ofo ai-check <action>`), and none may report ok on a bad answer:
// the hook returns {summary, answer:{keys,chars}, problem}. A missing required key, an empty answer, an unparseable
// answer, or a model error is a problem; a good answer is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
class FakeVersion { constructor(s) { this.s = s; } atLeast() { return true; } }
const libs = {};
const calls = [];
const behaviour = { answers: {} };   // schema name -> object | string | Error
const PlugIn = {
  Library: class {}, Action: class { constructor(fn) { this.run = fn; } },
  find: () => ({ library: (n) => libs[n] }),
};
const LanguageModel = {
  Schema: { fromJSON: (s) => s }, GenerationOptions: class {},
  Session: class {
    async respondWithSchema(prompt, schema) {
      calls.push({ schema: schema.name, prompt });
      const a = behaviour.answers[schema.name];
      if (a instanceof Error) throw a;
      return typeof a === 'string' ? a : JSON.stringify(a);
    }
  },
};
function loadLib(name) {
  const js = ts.transpileModule(readFileSync(join(analyst, 'scripts', 'src', 'attache', name + '.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return new Function('PlugIn', 'Version', 'Device', 'LanguageModel', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, { current: { operatingSystemVersion: new FakeVersion('27') } }, LanguageModel);
}
for (const n of ['foundationModelsUtils', 'aiSchemas']) libs[n] = loadLib(n);
const noSpec = () => ({ name: 'unused', properties: [] });
libs.hierarchicalBatcher = { folderSpec: noSpec, projectSpec: noSpec, taskSpec: noSpec };
libs.systemDiscovery = { discoverySpec: noSpec };
libs.ofoCore = {};
libs.taskMetrics = { WAITING_PATTERNS: [], collectAllMetrics: () => ({ completedToday: [{ name: 'done', project: 'P' }], today: [{ name: 'due', project: 'P', flagged: true }], overdue: [], flagged: [], deferredToday: [], inbox: [] }) };

const task = (name) => ({ name, children: [], note: '', completed: false, dropped: false, taskStatus: 1, tags: [], flagged: false, project: null, containsSingletonActions: false });
const world = {
  PlugIn, Version: FakeVersion, Device: { current: { operatingSystemVersion: new FakeVersion('27') } }, LanguageModel,
  console, Alert: class {}, Form: class {}, Pasteboard: {}, Preferences: class { readString() { return null; } write() {} },
  Task: { Status: { Available: 1 } }, Tag: { Status: { Dropped: 9 } }, Project: { Status: { Active: 1, OnHold: 2 }, byIdentifier: (id) => (id === 'p1' ? { name: 'Proj', note: '', flattenedTasks: [task('call mum')], parentFolder: null, containsSingletonActions: false, sequential: false } : null) },
  flattenedTasks: [{ name: 'Attache System Map', note: JSON.stringify({ schemaVersion: 1, conventions: { waitingTag: 'Waiting' }, structure: { topLevelFolders: [{ name: 'Work', inferredType: 'area', projectCount: 3, activeProjectCount: 2 }] } }) }],
  flattenedProjects: [], inbox: [task('buy milk')], tags: [], folders: [],
};
function hook(actionName) {
  const src = readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', actionName + '.js'), 'utf-8');
  const names = Object.keys(world);
  const action = new Function(...names, 'const __a = ' + src.replace(/^;\(/m, '(') + '\n;return __a')(...names.map((k) => world[k]));
  assert.equal(typeof action.aiCheck, 'function', actionName + ' has an aiCheck hook');
  return action.aiCheck;
}

const GOOD = {
  'daily-review-schema': { completedCelebration: 'nice', topNextActions: [{ task: 'due', reason: 'now' }], systemHealth: 'manageable', workloadNote: 'ok' },
  'area-coaching': { health: 'healthy', observation: 'steady', recommendation: 'keep going' },
  'reflection-prompt': { question: 'Is this still true?' },
  'inbox-clarify': { action: 'drop', tags: [], reasoning: 'not actionable' },
  'task-fields-schema': { outcome: 'The report is with the board', doneWhen: 'Ann confirms she has it', next: 'Open the draft report' },
  'task-steps-schema': { steps: ['Find the number', 'Call'] },
  'waiting-insight-schema': { summary: 'two stale', notWaiting: [], chase: [0] },
  'weekly-priorities-schema': { priorities: ['Clear the inbox'] },
  'review-assist-schema': { summary: 'moving', structure: 'keep', suggestions: [] },
};
libs.ofoCore = { noteFields: () => ({}) };
const CASES = [
  { action: 'dailyReview', args: {}, schemas: ['daily-review-schema'] },
  { action: 'monthlyReview', args: {}, schemas: ['area-coaching'] },
  { action: 'horizonsReview', args: {}, schemas: ['reflection-prompt'] },
  { action: 'processInbox', args: {}, schemas: ['inbox-clarify'] },
  { action: 'analyzeSelected', args: { project: 'p1' }, schemas: ['task-fields-schema', 'task-steps-schema'] },
  { action: 'analyzeSelected', args: {}, schemas: ['task-fields-schema', 'task-steps-schema'], label: 'no project: the inbox' },
];

for (const c of CASES) {
  const label = c.action + (c.label ? ' (' + c.label + ')' : '');
  test(label + ': a good answer is no problem and shows the answer keys', async () => {
    calls.length = 0; behaviour.answers = GOOD;
    const out = await hook(c.action)(c.args);
    assert.ok(calls.length >= 1, 'it made a model call');
    assert.equal(out.problem ?? null, null, String(out.problem));
    assert.ok(out.answer.keys.length > 0 && out.answer.chars > 0);
    assert.ok(out.summary);
  });
  test(label + ': an empty or key-less answer is a problem', async () => {
    calls.length = 0; behaviour.answers = Object.fromEntries(c.schemas.map((s) => [s, {}]));
    const out = await hook(c.action)(c.args);
    assert.match(out.problem, /missing|empty/);
  });
  test(label + ': an unparseable answer or a model error is not reported as ok', async () => {
    behaviour.answers = Object.fromEntries(c.schemas.map((s) => [s, 'not json']));
    let out; try { out = await hook(c.action)(c.args); } catch (e) { out = { problem: String(e.message) }; }
    assert.ok(out.problem, 'a problem or a throw');
    behaviour.answers = Object.fromEntries(c.schemas.map((s) => [s, new Error('boom')]));
    await assert.rejects(() => hook(c.action)(c.args), /boom/);
  });
}

test('weeklyReview: a good run is no problem; a bad answer in either call is a problem that names the call', async () => {
  const old = new Date(Date.now() - 30 * 86400000).toISOString();
  libs.ofoCore = {
    listWaitingFor: () => ({ success: true, count: 1, tasks: [{ id: 'w', name: 'Parcel', project: 'P', note: '', modified: old }] }),
    listProjectsForReview: () => ({ success: true, projects: [] }),
    listRecentlyCompleted: () => ({ success: true, count: 0, tasks: [] }),
  };
  behaviour.answers = GOOD;
  const run = hook('weeklyReview');
  const ok = await run({});
  assert.equal(ok.problem ?? null, null, String(ok.problem));
  behaviour.answers = { ...GOOD, 'weekly-priorities-schema': 'not json' };
  const bad = await run({});
  assert.match(bad.problem, /priorities/);
  assert.equal(bad.problemCall, 2);
  behaviour.answers = { ...GOOD, 'waiting-insight-schema': {} };
  const empty = await run({});
  assert.match(empty.problem, /waiting.*(missing|empty)/);
  assert.equal(empty.problemCall, 1);
});

test('reviewAssist: an answer with no summary falls back to nothing and is a problem', async () => {
  behaviour.answers = GOOD;
  assert.equal((await hook('reviewAssist')({ project: 'p1' })).problem ?? null, null);
  behaviour.answers = { 'review-assist-schema': { structure: 'keep', suggestions: [] } };
  assert.match((await hook('reviewAssist')({ project: 'p1' })).problem, /missing.*summary/);
  behaviour.answers = { 'review-assist-schema': 'not json' };
  await assert.rejects(() => hook('reviewAssist')({ project: 'p1' }), /JSON/);
});
