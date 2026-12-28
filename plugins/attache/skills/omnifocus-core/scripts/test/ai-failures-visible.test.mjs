// Run: node --test test/ai-failures-visible.test.mjs  (needs no OmniFocus)
// A failed model call must show in the action's own output (alert, form text or report) as
// "AI unavailable: <error>", with the non-AI facts still there. A working model shows no such line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
class FakeVersion { constructor(s) { this.s = s; } atLeast() { return true; } }
const libs = {};
const behaviour = { answers: {}, calls: [] };      // schema name -> object | Error
const out = [];                          // every alert / form text the action showed
const prefsStore = {};
const formResult = { value: null };      // what Form.show resolves to (null = the user cancels)
const PlugIn = { Library: class {}, Action: class { constructor(fn) { this.run = fn; } }, all: [], find: () => ({ library: (n) => libs[n] }) };
const LanguageModel = {
  Schema: { fromJSON: (s) => s }, GenerationOptions: class {},
  Session: class {
    async respondWithSchema(prompt, schema) {
      behaviour.calls.push(schema.name);
      const a = behaviour.answers[schema.name];
      if (a instanceof Error) throw a;
      return JSON.stringify(a);
    }
  },
};
class Alert {
  constructor(title, message) { this.title = title; this.message = message; this.options = []; }
  addOption(o) { this.options.push(o); }
  async show() {
    if (process.env.DBG && /Error/.test(this.title)) console.log(this.title, this.message);
    out.push(this.title + '\n' + this.message);
    const i = this.options.findIndex((o) => /^(Done|OK)$/.test(o));
    return i >= 0 ? i : 0;
  }
}
class Form {
  addField() {}
  async show(title) { out.push(title); return formResult.value; }
}
Form.Field = { String: class {}, Option: class {}, Checkbox: class {}, Date: class {} };
const noop = () => ({});
const dev = { current: { operatingSystemVersion: new FakeVersion('27') } };
function loadLib(name) {
  const js = ts.transpileModule(readFileSync(join(analyst, 'scripts', 'src', 'attache', name + '.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return new Function('PlugIn', 'Version', 'Device', 'LanguageModel', 'Alert', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, dev, LanguageModel, Alert);
}
for (const n of ['foundationModelsUtils', 'aiSchemas']) libs[n] = loadLib(n);
libs.hierarchicalBatcher = { folderSpec: noop, projectSpec: noop, taskSpec: noop };
const callModel = async () => { await libs.foundationModelsUtils.createSession().respondWithSchema('p', { name: 'discovery' }); return {}; };
libs.systemDiscovery = Object.assign(loadLib('systemDiscovery'), {   // the real summary and report; only the discovery and the model call are stubbed
  discoverSystem: () => ({ discoveryMode: 'rules', gtdHealth: { overallScore: 6, phases: {} }, structure: { totalFolders: 2, topLevelFolders: [] }, projects: { active: 1, total: 2 }, tags: { totalTags: 3 } }),
  enhanceWithAI: async (m) => { await callModel(); return m; }, discoverWithAI: callModel, mergeAIInsights: (m) => m,
});
libs.preferencesManager = { hasPreferences: () => false, read: () => null, write: () => {} };
libs.taskMetrics = { WAITING_PATTERNS: [], collectAllMetrics: () => ({ completedToday: [{ name: 'done', project: 'P' }], today: [{ name: 'due', project: 'P', flagged: true }], overdue: [], flagged: [], deferredToday: [], inbox: [] }) };
libs.exportUtils = {};
libs.selectionEdits = { save: () => false };
libs.applyForm = {};
libs.ofoCore = {
  listWaitingFor: () => ({ success: true, count: 1, tasks: [{ id: 'w', name: 'Parcel', project: 'P', note: '', modified: new Date(Date.now() - 30 * 86400000).toISOString() }] }),
  listProjectsForReview: () => ({ success: true, projects: [] }),
  listRecentlyCompleted: () => ({ success: true, count: 0, tasks: [] }),
  findDuplicates: () => ({ success: true, groups: [] }), findSimilar: () => ({ success: true, tasks: [] }),
  completeTask: () => ({ success: true }), updateTask: () => ({ success: true }), noteFields: () => ({}),
};

const task = (name, extra = {}) => ({ name, note: '', completed: false, dropped: false, taskStatus: 1, tags: [], flagged: false, project: null, containsSingletonActions: false, hasChildren: false, children: [], id: { primaryKey: name }, ...extra });
const project = { id: { primaryKey: 'p1' }, name: 'Proj', note: '', flattenedTasks: [task('call mum')], parentFolder: null, containsSingletonActions: false, sequential: false, status: 1, task: task('Proj'), reviewInterval: null };
const waitingTask = task('Review Waiting For');
const prioritizeTask = task('Prioritize the week');
const routine = (leaf) => ({ id: { primaryKey: 'r1' }, name: 'Weekly Review', status: 1, repetitionRule: {}, flattenedTasks: [], containsSingletonActions: false, parentFolder: null, task: task('Weekly Review', { hasChildren: true, children: [leaf], id: { primaryKey: 'r1t' } }), markComplete() {} });
const sysMap = { name: 'Attache System Map', note: JSON.stringify({ schemaVersion: 1, conventions: { waitingTag: 'Waiting' }, structure: { topLevelFolders: [{ name: 'Work', inferredType: 'area', projectCount: 3, activeProjectCount: 2 }] } }) };
class Preferences { readString(k) { return prefsStore[k] ?? null; } write(k, v) { prefsStore[k] = v; } }
const world = {
  PlugIn, Version: FakeVersion, Device: dev, LanguageModel, console: { error(...a) { if (process.env.DBG) console.log(...a); }, log() {} }, Alert, Form, Preferences,
  Pasteboard: { general: {} }, URL: { fromString: () => ({ open() {} }) },
  Task: { Status: { Available: 1, Next: 1, Overdue: 7, Completed: 5, Dropped: 6 } }, Tag: { Status: { Dropped: 9 } }, Folder: { Status: { Dropped: 9 } },
  Project: { Status: { Active: 1, OnHold: 2, Done: 3, Dropped: 4 }, byIdentifier: (id) => (id === 'p1' ? project : null) },
  Perspective: { BuiltIn: {}, Custom: { all: [] } },
  flattenedTasks: [sysMap], flattenedProjects: [], inbox: [task('buy milk')], tags: [], folders: [],
};
function load(name) {
  const src = readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', name + '.js'), 'utf-8');
  const names = Object.keys(world);
  return new Function(...names, 'const __a = ' + src.replace(/^;\(/m, '(') + '\n;return __a')(...names.map((k) => world[k]));
}
async function run(name, selection = {}) {
  out.length = 0;
  await load(name).run.call({ plugIn: { library: (n) => libs[n] } }, selection, null);
  return out.join('\n=====\n');
}
const BAD = new Error('boom');
const ERR = { 'daily-review-schema': BAD, 'area-coaching': BAD, 'reflection-prompt': BAD, 'inbox-clarify': BAD, 'task-fields-schema': BAD, 'review-assist-schema': BAD, 'waiting-insight-schema': BAD, 'weekly-priorities-schema': BAD, discovery: BAD };
const GOOD = {
  'daily-review-schema': { completedCelebration: 'nice', topNextActions: [{ task: 'due', reason: 'now' }], systemHealth: 'manageable', workloadNote: 'ok' },
  'area-coaching': { health: 'healthy', observation: 'steady', recommendation: 'keep going' },
  'reflection-prompt': { question: 'Is this still true?' },
  'inbox-clarify': { action: 'drop', tags: [], reasoning: 'not actionable' },
  'task-fields-schema': { outcome: 'The report is with the board', doneWhen: 'Ann confirms she has it', next: 'Open the draft report' },
  'review-assist-schema': { summary: 'moving', structure: 'keep', suggestions: [] },
  'waiting-insight-schema': { summary: 'two stale', notWaiting: [], chase: [0] },
  'weekly-priorities-schema': { priorities: ['Clear the inbox'] },
  discovery: {},
};
const LINE = /AI unavailable: boom/;

test('the shared helper turns a model error into one line', () => {
  const fm = libs.foundationModelsUtils;
  assert.equal(fm.unavailableLine(new Error('boom')), 'AI unavailable: boom');
  assert.equal(fm.unavailableLine('plain'), 'AI unavailable: plain');
  assert.equal(fm.unavailableLine(null), 'AI unavailable: unknown error');
});

const CASES = [
  ['dailyReview', async () => run('dailyReview'), /done|1 done/, /nice/],
  ['monthlyReview', async () => run('monthlyReview'), /Work/, /keep going/],
  ['horizonsReview', async () => run('horizonsReview'), /Purpose|Goals|Vision/, /Is this still true/],
  ['processInbox', async () => run('processInbox'), /buy milk/, /not actionable/],
  ['analyzeSelected', async () => run('analyzeSelected', { tasks: [task('write report', { note: 'The board wants the roof report before its January meeting.' })] }), null, null],
  ['reviewAssist', async () => run('reviewAssist', { projects: [project] }), /1 remaining/, /moving/],
  ['discoverSystem', async () => { formResult.value = { values: { depth: 'quick', useAI: true, output: 'alert' } }; try { return await run('discoverSystem'); } finally { formResult.value = null; } }, /GTD Health Score: 6\/10/, null],
  ['systemSetup', async () => { formResult.value = { values: { depth: 'quick', useAI: true, refresh: true } }; try { return await run('systemSetup'); } finally { formResult.value = null; } }, /GTD Health Score: 6\/10/, null],
];
for (const [name, go, fact, control] of CASES) {
  test(name + ': a failed model call shows "AI unavailable: <error>" and keeps the facts', async () => {
    behaviour.answers = ERR;
    const text = await go();
    assert.match(text, LINE, text);
    if (fact) assert.match(text, fact, 'the non-AI facts are still shown');
  });
  test(name + ': a working model shows no such line', async () => {
    behaviour.answers = GOOD;
    const text = await go();
    assert.doesNotMatch(text, /AI unavailable/);
    if (control) assert.match(text, control, 'the model answer reached the output');
  });
}

async function weekly(leaf, answers, then, cache = null) {
  for (const k of Object.keys(prefsStore)) delete prefsStore[k];
  behaviour.calls = [];
  if (cache) prefsStore.weeklyReview_cache = JSON.stringify({ routineId: 'r1', startedAt: new Date().toISOString(), ...cache });
  world.flattenedProjects.length = 0; world.flattenedProjects.push(routine(leaf));
  prefsStore.weeklyReview_projectId = 'r1';
  world.Project.byIdentifier = (id) => (id === 'r1' ? world.flattenedProjects[0] : id === 'p1' ? project : null);
  behaviour.answers = answers;
  formResult.value = then;
  try { return await run('weeklyReview'); } finally { formResult.value = null; world.flattenedProjects.length = 0; }
}
test('weeklyReview: a failed waiting insight shows in the waiting step, facts kept', async () => {
  const text = await weekly(waitingTask, ERR, null);
  assert.match(text, LINE, text);
  assert.match(text, /untouched over 14 days/);
});
test('weeklyReview: failed priorities show in the priorities step', async () => {
  assert.match(await weekly(prioritizeTask, ERR, null), LINE);
});
test('weeklyReview: failed priorities show in the report at Finish', async () => {
  const text = await weekly(waitingTask, { ...GOOD, 'waiting-insight-schema': { summary: 'x', notWaiting: [], chase: [] }, 'weekly-priorities-schema': BAD }, { values: { next: 'finish' } });
  assert.match(text.split('=====').find((x) => /— REPORT/.test(x)), LINE, text);
  assert.match(text, /PAST WEEK/);
});
test('weeklyReview: a working model shows no such line', async () => {
  const text = await weekly(waitingTask, GOOD, { values: { next: 'finish' } });
  assert.doesNotMatch(text, /AI unavailable/);
  assert.match(text, /Clear the inbox/);
});

// A failed AI step is retried on the next open; a cached success is reused.
const cached = () => JSON.parse(prefsStore.weeklyReview_cache);
const FAILED_WAITING = { waiting: null, aiFailures: { waiting: 'AI unavailable: old' } };
const FAILED_PRIORITIES = { priorities: [], aiFailures: { priorities: 'AI unavailable: old' } };
test('weeklyReview: a cached waiting failure is asked again; success is stored and the failure cleared', async () => {
  const text = await weekly(waitingTask, GOOD, null, FAILED_WAITING);
  assert.deepEqual(behaviour.calls, ['waiting-insight-schema']);
  assert.equal(cached().waiting.summary, 'two stale');
  assert.equal(cached().aiFailures.waiting, undefined);
  assert.doesNotMatch(text, /AI unavailable/);
});
test('weeklyReview: a cached waiting success is not asked again', async () => {
  const text = await weekly(waitingTask, ERR, null, { waiting: { summary: 'kept answer', notWaiting: [], chase: [] } });
  assert.deepEqual(behaviour.calls, []);
  assert.doesNotMatch(text, /AI unavailable/);
});
test('weeklyReview: cached priorities failure is asked again; success is stored and the failure cleared', async () => {
  const text = await weekly(prioritizeTask, GOOD, null, FAILED_PRIORITIES);
  assert.deepEqual(behaviour.calls, ['weekly-priorities-schema']);
  assert.deepEqual(cached().priorities, ['Clear the inbox']);
  assert.equal(cached().aiFailures.priorities, undefined);
  assert.doesNotMatch(text, /AI unavailable/);
});
test('weeklyReview: cached priorities success is not asked again', async () => {
  await weekly(prioritizeTask, ERR, null, { priorities: ['kept'] });
  assert.deepEqual(behaviour.calls, []);
});
test('weeklyReview: a retry that fails again still shows the new line, asked once in this open', async () => {
  const text = await weekly(waitingTask, ERR, null, FAILED_WAITING);
  assert.match(text, LINE);
  assert.deepEqual(behaviour.calls, ['waiting-insight-schema']);
  assert.match(cached().aiFailures.waiting, /boom/);
});
