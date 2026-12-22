// Run: node --test test/hierarchy-report.test.mjs  (needs no OmniFocus, no build: transpiles the TypeScript libraries in memory)
// Project Health on 2.45.0 printed an all-zero 0/10 report when every AI batch threw. These pin: a failed batch is
// stated in the report (count + first error), no score is computed from nothing, and a selected folder is the default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
class FakeVersion { constructor(s) { this.s = s; } atLeast() { return true; } }
const libs = {};
const PlugIn = { Library: class {}, find: () => ({ library: (n) => libs[n] }) };
const sessions = [];
const modelBehaviour = { answer: () => '{}' };
const LanguageModel = {
  Schema: { fromJSON: (s) => s }, GenerationOptions: class {},
  Session: class { constructor() { this.n = sessions.push(this); this.prompts = []; } async respondWithSchema(prompt) { this.prompts.push(prompt); return modelBehaviour.answer(prompt, this); } },
};
function loadLib(name) {
  const js = ts.transpileModule(readFileSync(join(analyst, 'scripts', 'src', 'attache', name + '.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return new Function('PlugIn', 'Version', 'Device', 'LanguageModel', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, { current: { operatingSystemVersion: new FakeVersion('27') } }, LanguageModel);
}
for (const n of ['foundationModelsUtils', 'hierarchicalBatcher', 'hierarchyAnalysis']) libs[n] = loadLib(n);
const analysis = libs.hierarchyAnalysis;

const folder = (name, projects = 2) => ({ id: name, name, depth: 0, health: 'Good', metrics: { projectCount: projects, activeProjects: projects, totalTasks: 5 }, subfolders: [], projects: Array.from({ length: projects }, (_, i) => ({ id: name + i, name: 'P' + i, status: 'active', completed: false })) });
const parsed = { folders: [folder('Coding'), folder('Work')], projects: [] };
const folderParser = { aggregateMetrics: (fs) => ({ totalFolders: fs.length, totalProjects: fs.length * 2, totalTasks: 10, overallCompletionRate: 0 }) };

const FOLDER_ANSWER = { organizationalHealth: { score: '8', structure: 's', strengths: [{ text: 'clear' }], weaknesses: [{ text: 'deep' }] }, folderInsights: [], recommendations: [{ text: 'merge' }] };
const PROJECT_ANSWER = { flowAnalysis: { healthyFlowCount: '3', stalledCount: '1', summary: '' }, bottlenecks: [], priorityProjects: [] };

test('every batch gets its own session', async () => {
  sessions.length = 0;
  modelBehaviour.answer = (prompt) => JSON.stringify(/Project|project/.test(prompt.slice(0, 400)) && !/folder/i.test(prompt.slice(0, 120)) ? PROJECT_ANSWER : FOLDER_ANSWER);
  const run = await analysis.runBatches(parsed, 'folders-projects');
  assert.ok(run.batches.length >= 2, 'a folder batch and at least one project batch');
  assert.equal(sessions.length, run.batches.length);
  assert.ok(sessions.every((s) => s.prompts.length === 1), 'no session sees two prompts');
});

test('runBatches records the error text of a batch that throws, and keeps going', async () => {
  let call = 0;
  modelBehaviour.answer = () => { if (call++ === 0) throw new Error('Invalid schema specification: "properties" requires a name property'); return JSON.stringify(PROJECT_ANSWER); };
  const run = await analysis.runBatches(parsed, 'folders-projects');
  assert.match(run.results.folder[0].error, /requires a name property/);
  assert.ok(run.results.project.length >= 1 && !run.results.project[0].error, 'later batches still ran');
  assert.equal(run.results.folder[0].promptChars > 0, true);
  assert.deepEqual(analysis.failures(run.results), { total: run.batches.length, failed: 1, firstError: run.results.folder[0].error });
});

test('a model answer that is not JSON is reported as such, with its length', async () => {
  modelBehaviour.answer = () => '{"organizationalHealth": {"sco';
  const run = await analysis.runBatches({ folders: [folder('Coding')], projects: [] }, 'folders');
  assert.match(run.results.folder[0].error, /not valid JSON \(30 chars/);
});

test('answers are normalized: numeric text sums as a number, lists are plain strings', async () => {
  modelBehaviour.answer = () => JSON.stringify(FOLDER_ANSWER);
  const run = await analysis.runBatches({ folders: [folder('Coding')], projects: [] }, 'folders');
  const insights = analysis.aggregateInsights(run.results, { folders: [folder('Coding')] }, 'folders', folderParser);
  assert.equal(insights.organizationalHealth.score, 8);
  assert.deepEqual(insights.organizationalHealth.strengths, ['clear']);
  assert.equal(insights.gtdAlignmentScore, 8);
});

test('all batches failed: the report says so and prints no score', () => {
  const results = { folder: [{ error: 'boom: first' }], project: [{ error: 'boom: second' }], task: [] };
  const insights = analysis.aggregateInsights(results, parsed, 'folders-projects', folderParser);
  assert.equal(insights.gtdAlignmentScore, null);
  assert.equal(insights.organizationalHealth, undefined);
  assert.equal(insights.flowAndBottlenecks, undefined);
  const report = analysis.generateReport(insights, 'folders-projects', 'Coding Projects');
  assert.match(report, /AI unavailable: boom: first\*\* \(2 of 2 AI batches failed\)/);
  assert.match(report, /GTD Alignment Score:\*\* not available/);
  assert.doesNotMatch(report, /\/10/);
  assert.doesNotMatch(report, /Stalled Projects: 0/);
});

test('some batches failed: the report names the failures and covers only the answered ones', () => {
  const results = { folder: [{ analysis: { organizationalHealth: { score: 6, strengths: [], weaknesses: [] }, recommendations: [] } }], project: [{ error: 'timed out' }], task: [] };
  const insights = analysis.aggregateInsights(results, parsed, 'folders-projects', folderParser);
  assert.equal(insights.gtdAlignmentScore, 6, 'the failed project batch does not drag the score to 3');
  const report = analysis.generateReport(insights, 'folders-projects', 'X');
  assert.match(report, /AI unavailable: timed out\*\* \(1 of 2 AI batches failed\)/);
  assert.match(report, /Score:\*\* 6\/10|GTD Alignment Score:\*\* 6\/10/);
});

test('a report with no failures has no failure banner', () => {
  const results = { folder: [{ analysis: { organizationalHealth: { score: 6, strengths: [], weaknesses: [] }, recommendations: [] } }], project: [], task: [] };
  const report = analysis.generateReport(analysis.aggregateInsights(results, parsed, 'folders', folderParser), 'folders', 'X');
  assert.doesNotMatch(report, /batches failed/);
});

// ── default folder from the selection ──
const coding = { name: 'Coding' }, work = { name: 'Work' }, other = { name: 'Other' };
const known = [{ folder: coding }, { folder: work }];

test('a selected folder becomes the Starting Folder', () => {
  assert.equal(analysis.folderFromSelection({ folders: [coding], projects: [], tasks: [] }, known), coding);
});

test('a selected folder wins over a selected project in another folder', () => {
  assert.equal(analysis.folderFromSelection({ folders: [coding], projects: [{ parentFolder: work }], tasks: [] }, known), coding);
});

test('a selected project (or a task) gives its parent folder; nothing gives All Folders', () => {
  assert.equal(analysis.folderFromSelection({ folders: [], projects: [{ parentFolder: work }], tasks: [] }, known), work);
  assert.equal(analysis.folderFromSelection({ tasks: [{ containingProject: { parentFolder: coding } }] }, known), coding);
  assert.equal(analysis.folderFromSelection({ folders: [], projects: [], tasks: [] }, known), null);
  assert.equal(analysis.folderFromSelection({ folders: [other] }, known), null, 'a folder the form does not offer is ignored');
  assert.equal(analysis.folderFromSelection({ projects: [{ parentFolder: null }] }, known), null, 'a root-level project has no parent folder');
});

// ── recording model calls (ofo ai-check on actions that run their own code) ──
test('recordCalls logs prompt size, time and error of each call, and leaves sessions alone otherwise', async () => {
  const fm = libs.foundationModelsUtils;
  let n = 0;
  modelBehaviour.answer = () => { if (n++ === 1) throw new Error('Unknown schema definition'); return 'abcde'; };
  const plain = fm.createSession();
  assert.equal(typeof plain.prompts, 'object', 'outside recordCalls the session is the real one');
  const log = await fm.recordCalls(async () => {
    const s = fm.createSession();
    await s.respondWithSchema('x'.repeat(120), {}, {});
    await s.respondWithSchema('y'.repeat(30), {}, {});
  });
  assert.deepEqual(log.map((c) => [c.promptChars, c.ok, c.error, c.responseChars]), [[120, true, undefined, 5], [30, false, 'Unknown schema definition', undefined]]);
  assert.ok(log.every((c) => c.ms >= 0));
  assert.equal(typeof fm.createSession().prompts, 'object', 'recording is switched off afterwards');
});

test('recordCalls reports a throw that happened before any model call', async () => {
  const log = await libs.foundationModelsUtils.recordCalls(async () => { throw new Error('Project not found: zzz'); });
  assert.deepEqual(log.map((c) => [c.ok, c.error]), [[false, 'Project not found: zzz']]);
});
