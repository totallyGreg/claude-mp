// Run: node --test test/ai-check.test.mjs  (needs no OmniFocus; run `npm run build:cli` first for ../build/ai-check.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parseAiCheckArgs, verdict } from '../build/ai-check.js';
import { buildDispatchScript, buildAppleScript } from '../build/ofo-transport.js';

const here = dirname(fileURLToPath(import.meta.url));
const transpile = (path) => ts.transpileModule(readFileSync(path, 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

// ── ofoCore side: the job runs the shared library and records each batch ──
const coreJs = transpile(join(here, '..', 'src', 'ofo-core.ts'));
const loadCore = (globals) => new Function('g', 'const { PlugIn, Folder, flattenedFolders } = g;\n' + coreJs + '\nreturn { dispatch };')(globals);
function fakeOmni(analysis) {
  const libs = { hierarchyAnalysis: analysis, foundationModelsUtils: { contextSize: () => 4096 } };
  const plugin = { version: { versionString: '2.46.0' }, library: (n) => libs[n] };
  const folder = { name: 'Coding Projects' };
  return {
    PlugIn: { find: () => plugin },
    Folder: { byIdentifier: () => null },
    flattenedFolders: { byName: (n) => (n === 'Coding Projects' ? folder : null) },
    folder,
  };
}

test('ai-check runs the shared pipeline in ONE call and reports each batch, including the error text of one that threw', async () => {
  const seen = {};
  const analysis = {
    parseScope: (folder, depth, sub) => { Object.assign(seen, { folder, depth, sub }); return { folders: [] }; },
    runBatches: async (_parsed, _depth, onBatch) => {
      onBatch({ batch: { level: 'folder' }, promptChars: 900, ms: 5, analysis: { ok: 1 } }, 0, 2);
      onBatch({ batch: { level: 'project' }, promptChars: 4200, ms: 7, error: 'Exceeded model context window size' }, 1, 2);
      return { batches: [{}, {}], budget: 6000 };
    },
    summarizeAnalysis: (level) => level + ' summary',
  };
  const g = fakeOmni(analysis);
  const { dispatch } = loadCore(g);
  const done = await dispatch({ action: 'ofo-ai-check', target: 'analyzeHierarchy', folder: 'Coding Projects' });
  assert.equal(done.success, true);
  assert.equal(done.error, undefined);
  assert.deepEqual(seen, { folder: g.folder, depth: 'folders-projects', sub: true });
  assert.equal(done.window, 4096);
  assert.equal(done.promptCharBudget, 6000);
  assert.deepEqual(done.batches.map((b) => [b.level, b.promptChars, b.ok, b.error ?? b.summary]), [
    ['folder', 900, true, 'folder summary'],
    ['project', 4200, false, 'Exceeded model context window size'],
  ]);
  assert.equal(done.scope.folder, 'Coding Projects');
});

test('ai-check reports an unknown folder or depth as the error of the answer', async () => {
  const { dispatch } = loadCore(fakeOmni({}));
  assert.match((await dispatch({ action: 'ofo-ai-check', target: 'analyzeHierarchy', folder: 'Nope' })).error, /Folder not found: Nope/);
  assert.match((await dispatch({ action: 'ofo-ai-check', target: 'analyzeHierarchy', depth: 'deep' })).error, /Unknown depth: deep/);
});

test('ai-check names the supported actions for an unknown one', async () => {
  const { dispatch } = loadCore(fakeOmni({}));
  const r = await dispatch({ action: 'ofo-ai-check', target: 'nope' });
  assert.equal(r.success, false);
  assert.ok(r.supported.includes('analyzeHierarchy'));
});

// ── channel: a Promise answer must be awaited, and a long run needs a longer Apple Event timeout ──
test('the dispatch script returns a Promise for an async action and a plain string for the rest', async () => {
  const run = (dispatchResult) => new Function('PlugIn', 'return ' + buildDispatchScript('id', '{"action":"x"}'))(
    { find: () => ({ library: () => ({ dispatch: () => dispatchResult }) }) });
  assert.equal(run({ success: true }), '{"success":true}');
  assert.equal(await run(Promise.resolve({ success: true, n: 1 })), '{"success":true,"n":1}');
  assert.equal(await run(Promise.reject(new Error('boom'))), '{"success":false,"error":"Error: boom"}');
});

test('buildAppleScript wraps the call in a timeout only when asked', () => {
  assert.doesNotMatch(buildAppleScript('1'), /with timeout/);
  assert.match(buildAppleScript('1', 310000), /^with timeout of 310 seconds\n[\s\S]*end timeout$/);
});

// ── CLI side ──
test('parseAiCheckArgs reads action, folder, depth, timeout and the subfolder switch', () => {
  assert.deepEqual(parseAiCheckArgs(['analyzeHierarchy', '--folder', '🌊 Workflows', '--depth', 'folders', '--no-subfolders', '--timeout', '60']),
    { target: 'analyzeHierarchy', schemas: false, folder: '🌊 Workflows', depth: 'folders', includeSubfolders: false, timeoutMs: 60000 });
  assert.match(parseAiCheckArgs([]), /Usage/);
  assert.match(parseAiCheckArgs(['x', '--folder']), /needs a value/);
  assert.match(parseAiCheckArgs(['x', '--bogus']), /Unknown flag/);
});

test('verdict fails on a thrown batch, on no batches, and on a failed job', () => {
  const ok = { success: true, batches: [{ ok: true }] };
  assert.equal(verdict(ok).ok, true);
  const bad = verdict({ success: true, batches: [{ ok: true }, { ok: false, error: 'boom' }] });
  assert.deepEqual([bad.ok, bad.failedBatches, bad.firstError], [false, 1, 'boom']);
  assert.equal(verdict({ success: true, batches: [] }).ok, false);
  assert.equal(verdict({ success: true, error: 'Folder not found: X', batches: [] }).firstError, 'Folder not found: X');
});

test('frontmost: an unmeasured app is "not measured", never "unchanged"', async () => {
  const { frontmostReport, parseLsappinfoName } = await import('../build/ai-check.js');
  assert.deepEqual(frontmostReport('Ghostty', 'Ghostty'), { before: 'Ghostty', after: 'Ghostty', measured: true, unchanged: true });
  assert.equal(frontmostReport('Ghostty', 'OmniFocus').unchanged, false);
  assert.deepEqual(frontmostReport(null, null), { before: null, after: null, measured: false, unchanged: null });
  assert.equal(frontmostReport('Ghostty', null).unchanged, null);
  assert.equal(parseLsappinfoName('"UserNotificationCenter" ASN:0x0-0x5d3cd37: (in front) \n    bundleID=[ NULL ]'), 'UserNotificationCenter');
  assert.equal(parseLsappinfoName(''), null);
});

test('--schemas: parsed, runs aiSchemas in OmniFocus with no model call, and a rejected schema fails the verdict', async () => {
  assert.deepEqual(parseAiCheckArgs(['--schemas']), { target: '', schemas: true, includeSubfolders: true, timeoutMs: 60000 });
  const analysis = {};
  const aiSchemas = { compileAll: () => [{ name: 'dailyReview', ok: true }, { name: 'hierarchyFolder', ok: false, error: 'requires a name property' }], compileProbes: () => [{ name: 'type: integer', ok: true }] };
  const g = fakeOmni(analysis);
  const plugin = g.PlugIn.find();
  const lib = plugin.library;
  plugin.library = (n) => (n === 'aiSchemas' ? aiSchemas : lib(n));
  const r = await loadCore(g).dispatch({ action: 'ofo-ai-check', schemas: true });
  assert.equal(r.success, true);
  assert.equal(r.schemas.length, 2);
  assert.equal(r.probes[0].name, 'type: integer');
  const v = verdict(r);
  assert.deepEqual([v.ok, v.failedBatches, v.firstError], [false, 1, 'hierarchyFolder: requires a name property']);
  assert.equal(verdict({ success: true, schemas: [{ name: 'a', ok: true }] }).ok, true);
});

// ── action hooks (weeklyReview, reviewAssist, discoverSystem) ──
function omniWithAction(action, calls) {
  const g = fakeOmni({});
  const plugin = g.PlugIn.find();
  const lib = plugin.library;
  plugin.library = (n) => (n === 'foundationModelsUtils' ? { contextSize: () => 8192, recordCalls: async (run) => { try { await run(); } catch { /* recorded by the real one */ } return calls; } } : lib(n));
  plugin.action = (id) => (id === 'weeklyReview' ? action : null);
  return g;
}

test('a hook runner reports every recorded model call as a row, with the hook summary and the error text', async () => {
  const action = { aiCheck: async () => ({ summary: 'waiting: ok; priorities: failed' }) };
  const calls = [{ promptChars: 1500, ms: 900, ok: true }, { promptChars: 700, ms: 40, ok: false, error: 'Unknown schema definition' }];
  const r = await loadCore(omniWithAction(action, calls)).dispatch({ action: 'ofo-ai-check', target: 'weeklyReview' });
  assert.deepEqual(r.batches.map((b) => [b.n, b.level, b.promptChars, b.ok, b.error]), [[1, 'model-call', 1500, true, undefined], [2, 'model-call', 700, false, 'Unknown schema definition']]);
  assert.equal(r.summary, 'waiting: ok; priorities: failed');
  assert.equal(verdict(r).ok, false);
});

test('a hook runner passes project and depth to the hook and fails when no model call was made', async () => {
  const seen = [];
  const action = { aiCheck: async (a) => { seen.push(a); return { summary: 'project has no remaining tasks' }; } };
  const r = await loadCore(omniWithAction(action, [])).dispatch({ action: 'ofo-ai-check', target: 'weeklyReview', project: 'abc', depth: 'quick' });
  assert.deepEqual(seen, [{ project: 'abc', depth: 'quick' }]);
  assert.match(r.error, /made no model call \(project has no remaining tasks\)/);
});

test('a hook that reports a problem turns its last model call into a failed batch and shows what the answer held', async () => {
  const action = { aiCheck: async () => ({ summary: 'alignment undefined/10', answer: { keys: ['folderInsights'], chars: 812 }, problem: 'answer has no organizationalStyle' }) };
  const r = await loadCore(omniWithAction(action, [{ promptChars: 2735, ms: 24000, ok: true }])).dispatch({ action: 'ofo-ai-check', target: 'weeklyReview' });
  assert.deepEqual([r.batches[0].ok, r.batches[0].error], [false, 'answer has no organizationalStyle']);
  assert.deepEqual(r.answer, { keys: ['folderInsights'], chars: 812 });
  const v = verdict(r);
  assert.deepEqual([v.ok, v.failedBatches, v.firstError], [false, 1, 'answer has no organizationalStyle']);
});

test('a problem names the model call it belongs to, not always the last one', async () => {
  const action = { aiCheck: async () => ({ summary: 's', problem: 'priorities: missing priorities', problemCall: 1 }) };
  const calls = [{ promptChars: 10, ms: 1, ok: true }, { promptChars: 20, ms: 1, ok: true }];
  const r = await loadCore(omniWithAction(action, calls)).dispatch({ action: 'ofo-ai-check', target: 'weeklyReview' });
  assert.deepEqual(r.batches.map((b) => b.ok), [false, true]);
});

test('a plug-in without the hook says so, naming the install', async () => {
  const r = await loadCore(omniWithAction({}, [])).dispatch({ action: 'ofo-ai-check', target: 'weeklyReview' });
  assert.match(r.error, /no aiCheck hook.*ofo bundle install Attache/);
});

test('the supported actions are exactly the ones with a runner or hook', async () => {
  const r = await loadCore(fakeOmni({})).dispatch({ action: 'ofo-ai-check', target: 'x' });
  const hooked = ['weeklyReview', 'reviewAssist', 'discoverSystem', 'dailyReview', 'monthlyReview', 'horizonsReview', 'processInbox', 'analyzeSelected'];
  assert.deepEqual(r.supported, ['analyzeHierarchy', ...hooked]);
  for (const a of hooked) {
    const src = readFileSync(join(here, '..', '..', '..', 'attache-analyst', 'assets', 'Attache.omnifocusjs', 'Resources', a + '.js'), 'utf-8');
    assert.match(src, /action\.aiCheck = async function/, a);
  }
  assert.equal(parseAiCheckArgs(['reviewAssist', '--project', 'cm2zlWYx8Jb']).project, 'cm2zlWYx8Jb');
});
