// Run: node --test test/ai-check.test.mjs  (needs no OmniFocus; run `npm run build:cli` first for ../build/ai-check.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parseAiCheckArgs, pollJob, verdict } from '../build/ai-check.js';

const here = dirname(fileURLToPath(import.meta.url));
const transpile = (path) => ts.transpileModule(readFileSync(path, 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

// ── ofoCore side: the job runs the shared library and records each batch ──
const coreJs = transpile(join(here, '..', 'src', 'ofo-core.ts'));
const loadCore = (globals) => new Function('g', 'const { PlugIn, Folder, flattenedFolders } = g;\n' + coreJs + '\nreturn { dispatch };')(globals);
const flush = () => new Promise((r) => setTimeout(r, 0));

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

test('ai-check runs the shared pipeline and reports each batch, including the error text of one that threw', async () => {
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
  const started = dispatch({ action: 'ofo-ai-check', target: 'analyzeHierarchy', folder: 'Coding Projects' });
  assert.equal(started.success, true);
  assert.equal(started.state, 'running');
  await flush();
  const done = dispatch({ action: 'ofo-ai-check', jobId: started.jobId });
  assert.equal(done.state, 'done');
  assert.deepEqual(seen, { folder: g.folder, depth: 'folders-projects', sub: true });
  assert.equal(done.window, 4096);
  assert.equal(done.promptCharBudget, 6000);
  assert.deepEqual(done.batches.map((b) => [b.level, b.promptChars, b.ok, b.error ?? b.summary]), [
    ['folder', 900, true, 'folder summary'],
    ['project', 4200, false, 'Exceeded model context window size'],
  ]);
  assert.equal(done.scope.folder, 'Coding Projects');
});

test('ai-check fails the job, not the call, for an unknown folder or depth', async () => {
  const { dispatch } = loadCore(fakeOmni({}));
  const a = dispatch({ action: 'ofo-ai-check', target: 'analyzeHierarchy', folder: 'Nope' });
  const b = dispatch({ action: 'ofo-ai-check', target: 'analyzeHierarchy', depth: 'deep' });
  await flush();
  assert.match(dispatch({ action: 'ofo-ai-check', jobId: a.jobId }).error, /Folder not found: Nope/);
  assert.match(dispatch({ action: 'ofo-ai-check', jobId: b.jobId }).error, /Unknown depth: deep/);
});

test('ai-check names the supported actions for an unknown one', () => {
  const { dispatch } = loadCore(fakeOmni({}));
  const r = dispatch({ action: 'ofo-ai-check', target: 'nope' });
  assert.equal(r.success, false);
  assert.deepEqual(r.supported, ['analyzeHierarchy']);
});

// ── CLI side ──
test('parseAiCheckArgs reads action, folder, depth, timeout and the subfolder switch', () => {
  assert.deepEqual(parseAiCheckArgs(['analyzeHierarchy', '--folder', '🌊 Workflows', '--depth', 'folders', '--no-subfolders', '--timeout', '60']),
    { target: 'analyzeHierarchy', folder: '🌊 Workflows', depth: 'folders', includeSubfolders: false, timeoutMs: 60000 });
  assert.match(parseAiCheckArgs([]), /Usage/);
  assert.match(parseAiCheckArgs(['x', '--folder']), /needs a value/);
  assert.match(parseAiCheckArgs(['x', '--bogus']), /Unknown flag/);
});

test('pollJob polls until the job is done and gives up on timeout', () => {
  const steps = [{ success: true, jobId: 'j', state: 'running' }, { success: true, jobId: 'j', state: 'done', batches: [] }];
  let i = 0;
  const done = pollJob({ success: true, jobId: 'j', state: 'running' }, () => steps[i++], () => {}, () => 0, 1000);
  assert.equal(done.state, 'done');
  let t = 0;
  const stuck = pollJob({ success: true, jobId: 'j', state: 'running' }, () => ({ success: true, jobId: 'j', state: 'running' }), () => { t += 600; }, () => t, 1000);
  assert.equal(stuck.timedOut, true);
});

test('verdict fails on a thrown batch, on no batches, and on a failed job', () => {
  const ok = { success: true, state: 'done', batches: [{ ok: true }] };
  assert.equal(verdict(ok).ok, true);
  const bad = verdict({ success: true, state: 'done', batches: [{ ok: true }, { ok: false, error: 'boom' }] });
  assert.deepEqual([bad.ok, bad.failedBatches, bad.firstError], [false, 1, 'boom']);
  assert.equal(verdict({ success: true, state: 'done', batches: [] }).ok, false);
  assert.equal(verdict({ success: true, state: 'failed', error: 'Folder not found: X', batches: [] }).firstError, 'Folder not found: X');
});
