// Run: node --test test/prompt-sizing.test.mjs  (needs no OmniFocus, no build: transpiles the TypeScript libraries in memory)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
const libSrc = (name) => join(analyst, 'scripts', 'src', 'attache', name + '.ts');
const resources = join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources');

// Stand-ins for the Omni Automation globals the libraries touch.
class FakeVersion {
  constructor(s) {
    this.parts = String(s).split('.').map(Number);
    if (this.parts.some(Number.isNaN)) throw new Error('not a version: ' + s);
  }
  atLeast(other) {
    for (let i = 0; i < Math.max(this.parts.length, other.parts.length); i++) {
      const a = this.parts[i] || 0, b = other.parts[i] || 0;
      if (a !== b) return a > b;
    }
    return true;
  }
}
class FakeGenerationOptions {}
function loadLib(name, device) {
  const js = ts.transpileModule(readFileSync(libSrc(name), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const PlugIn = { Library: class {} };
  const LanguageModel = { GenerationOptions: FakeGenerationOptions };
  return new Function('PlugIn', 'Version', 'Device', 'LanguageModel', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, device, LanguageModel);
}
const onMac = (osVersion) => ({ current: { operatingSystemVersion: new FakeVersion(osVersion) } });
const fm = (osVersion) => loadLib('foundationModelsUtils', onMac(osVersion));

test('contextSize: macOS 26 gets 4096', () => {
  assert.equal(fm('26.0').contextSize(), 4096);
  assert.equal(fm('26.4.1').contextSize(), 4096);
});

test('contextSize: macOS 27 and later get 8192', () => {
  assert.equal(fm('27.0').contextSize(), 8192);
  assert.equal(fm('27.2.1').contextSize(), 8192);
  assert.equal(fm('28.0').contextSize(), 8192);
});

test('contextSize: an unknown or unparseable version gets the safe 4096', () => {
  assert.equal(loadLib('foundationModelsUtils', undefined).contextSize(), 4096);
  assert.equal(loadLib('foundationModelsUtils', { current: {} }).contextSize(), 4096);
  const broken = { current: { operatingSystemVersion: { atLeast() { throw new Error('unparseable'); } } } };
  assert.equal(loadLib('foundationModelsUtils', broken).contextSize(), 4096);
  const unparseable = { get current() { throw new Error('no device'); } };
  assert.equal(loadLib('foundationModelsUtils', unparseable).contextSize(), 4096);
  assert.throws(() => new FakeVersion('not-a-version'), /not a version/, 'the fake rejects what it cannot parse, like Omni');
});

test('promptCharBudget leaves room for instructions and the answer in the window', () => {
  for (const [os, window] of [['26.0', 4096], ['27.2.1', 8192]]) {
    const lib = fm(os);
    for (const kind of ['question', 'coaching', 'priorities', 'analysis', 'review', 'report', 'discovery']) {
      const answer = lib.generationOptions(kind).maximumResponseTokens;
      const inputTokens = lib.promptCharBudget(kind) / 2.4;
      assert.ok(inputTokens + answer + 800 <= window, `${os} ${kind}: input ${inputTokens} + answer ${answer} + reserve 800 must fit ${window}`);
      assert.ok(inputTokens > 0, `${os} ${kind}: budget must stay positive`);
    }
  }
  assert.ok(fm('27.0').promptCharBudget('review') > fm('26.0').promptCharBudget('review'));
});

// Measured with `fm count-tokens` on 2026-12-21, macOS 27.2.1: the densest data (pretty-printed JSON of
// ids, names, metrics) is 2.4-2.9 characters per token; a full-budget project batch measured 2.51 with its
// template, and the schema plus fixed prompt text never took more than ~540 tokens.
test('promptCharBudget uses the measured 2.4 characters per token', () => {
  assert.equal(fm('27.2.1').promptCharBudget('report'), Math.floor((8192 - 800 - 1000) * 2.4));
  assert.equal(fm('26.0').promptCharBudget('report'), Math.floor((4096 - 800 - 1000) * 2.4));
  assert.equal(fm('27.2.1').promptCharBudget('review'), Math.floor((8192 - 800 - 800) * 2.4));
});

test('a prompt filling the budget at the measured worst density (2.38 chars/token) plus the measured reserve fits the window', () => {
  for (const [os, window] of [['26.0', 4096], ['27.2.1', 8192]]) {
    const lib = fm(os);
    const tokens = lib.promptCharBudget('report') / 2.38 + 540 + lib.generationOptions('report').maximumResponseTokens;
    assert.ok(tokens <= window, `${os}: ${Math.round(tokens)} tokens must fit ${window}`);
  }
});

test('an unknown answer size is an error, not a silent default', () => {
  assert.throws(() => fm('27.0').promptCharBudget('huge'), /Unknown answer size/);
  assert.throws(() => fm('27.0').generationOptions('huge'), /Unknown answer size/);
});

test('scaled tunes an 8K-window number to the window', () => {
  assert.equal(fm('27.0').scaled(10), 10);
  assert.equal(fm('26.0').scaled(10), 5);
  assert.equal(fm('26.0').scaled(1), 1);
});

const batcher = () => loadLib('hierarchicalBatcher', onMac('27.0'));
const folders = (n) => Array.from({ length: n }, (_, i) => ({
  name: 'Folder ' + i, depth: 1, health: 'ok', metrics: { active: i, stalled: 0, overdue: 0 }, subfolders: [], projects: [{ id: 'p' + i, name: 'Project ' + i }]
}));
const prompted = (batch) => JSON.stringify(batch.folders || batch.projects || batch.tasks, null, 2).length;

test('batches stay within the budget and a bigger window makes fewer batches', () => {
  const b = batcher();
  const small = fm('26.0').promptCharBudget('report');
  const big = fm('27.2.1').promptCharBudget('report');
  const data = { folders: folders(200) };
  const onSmall = b.batchByLevel(data, 'folders', small);
  const onBig = b.batchByLevel(data, 'folders', big);
  assert.ok(onSmall.length > onBig.length, `${onSmall.length} batches on 26 vs ${onBig.length} on 27`);
  for (const batch of onSmall) assert.ok(prompted(batch) <= small, 'a folder batch exceeds the macOS 26 budget');
  for (const batch of onBig) assert.ok(prompted(batch) <= big, 'a folder batch exceeds the macOS 27 budget');
  assert.equal(onSmall.reduce((n, x) => n + x.folders.length, 0), 200, 'no folder is lost');
});

test('task batches shrink to the budget and the note excerpt scales with it', () => {
  const b = batcher();
  const tasks = Array.from({ length: 15 }, (_, i) => ({ id: 't' + i, name: 'Task ' + i + ' ' + 'x'.repeat(400), tags: [], note: 'n'.repeat(1000) }));
  const data = { projects: [{ id: 'p', name: 'P', status: 'active', tasks }] };
  const small = fm('26.0').promptCharBudget('report');
  const big = fm('27.2.1').promptCharBudget('report');
  const [onSmall] = b.batchByLevel(data, 'complete', small).filter(x => x.level === 'task');
  const [onBig] = b.batchByLevel(data, 'complete', big).filter(x => x.level === 'task');
  assert.ok(prompted(onSmall) <= small);
  assert.ok(prompted(onBig) <= big);
  assert.ok(onSmall.tasks.length < onBig.tasks.length);
  assert.ok(onSmall.tasks[0].note.length < onBig.tasks[0].note.length);
  assert.equal(onSmall.totalTasks, 15);
});

test('batching without a budget is an error (no hidden hard-coded default)', () => {
  assert.throws(() => batcher().batchByLevel({ folders: folders(1) }, 'folders'), /charBudget is required/);
});

// ── No hard-coded token or character limits left in the AI actions ──
// Every limit on what is sent to, or asked of, the model comes from
// foundationModelsUtils (promptCharBudget, generationOptions, scaled).
const aiFiles = [
  ...readdirSync(resources).filter(f => f.endsWith('.js')).map(f => join(resources, f)),
  libSrc('hierarchicalBatcher'),
  libSrc('systemDiscovery'),
];
const forbidden = [
  [/maximumResponseTokens\s*=\s*\d/, 'a literal response-token limit'],
  [/\b[A-Z_]*(CHARS|BUDGET|TOKENS)[A-Z_]*\s*=\s*\d/, 'a literal character/token constant'],
  [/\.(slice|substring)\(\s*0\s*,\s*\d{2,}\s*\)/, 'a literal character cut-off'],
  [/\.length\s*[<>]=?\s*\d{3,}/, 'a literal length threshold'],
];
// Cuts that are not prompt limits. Keep this list short and give the reason.
const allowed = [
  ['weeklyReview.js', 'first.slice(0, 80)', 'display text in an alert, not sent to the model'],
  ['reviewAssist.js', 'raw.structureReason.trim().slice(0, 400)', 'trims the answer for display'],
  ['reviewAssist.js', 's.reason.trim().slice(0, 80)', 'trims the answer for display'],
  ['reviewAssist.js', 'ROW_LABEL_CHARS = 55', 'form row width, not sent to the model'],
  ['reviewAssist.js', 'TITLE_WRAP_CHARS = 100', 'alert title wrapping, not sent to the model'],
  ['weeklyReview.js', 'TITLE_WRAP_CHARS = 100', 'alert title wrapping, not sent to the model'],
  ['weeklyReview.js', 'd.reviewed.slice(0, 12)', 'display list in the report, not sent to the model'],
  ['analyzeSelected.js', 'MIN_NOTE_CHARS = 40', 'the least a note must say to be worth a model call, not a limit on what is sent'],
  ['systemDiscovery.ts', 'tags.slice(0, 10).forEach', 'markdown report length, not sent to the model'],
  ['reviewAssist.js', 'name.length > 120', 'sanity limit on a suggested task name in the answer'],
];

test('no hard-coded token or character limits remain in the AI actions', () => {
  const found = [];
  for (const file of aiFiles) {
    const text = readFileSync(file, 'utf-8');
    text.split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const [re, what] of forbidden) {
        if (!re.test(line)) continue;
        if (allowed.some(([f, snippet]) => file.endsWith(f) && line.includes(snippet))) continue;
        found.push(`${file.split('/').pop()}:${i + 1}: ${what}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(found, []);
});
