// Run: node --test test/discover-check.test.mjs  (needs no OmniFocus: transpiles the TypeScript library in memory)
// `ofo ai-check discoverSystem` on 2.49.0 passed with "alignment undefined/10, 0 strengths, 0 suggestions": the model
// answered without organizationalStyle and the runner counted the wrong list. These pin: such an answer is a problem,
// the hook states what the answer held, and the merged folder insights are counted where mergeAIInsights puts them.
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
function loadLib(name) {
  const js = ts.transpileModule(readFileSync(join(analyst, 'scripts', 'src', 'attache', name + '.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return new Function('PlugIn', 'Version', 'Device', 'LanguageModel', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, { current: { operatingSystemVersion: new FakeVersion('27') } }, { Schema: { fromJSON: (s) => s }, GenerationOptions: class {} });
}
libs.systemDiscovery = loadLib('systemDiscovery');
const d = libs.systemDiscovery;

const STYLE = { description: 'areas', gtdAlignment: 7, strengths: ['clear'], suggestions: ['prune'] };

test('an answer without organizationalStyle is a problem that names the keys it had', () => {
  const problem = d.answerProblem({ folderInsights: [{ folderName: 'A' }], recommendations: [] });
  assert.match(problem, /no organizationalStyle/);
  assert.match(problem, /folderInsights, recommendations/);
});

test('an answer with no insights at all, or an empty organizationalStyle, is a problem', () => {
  assert.match(d.answerProblem({}), /no organizationalStyle/);
  assert.match(d.answerProblem({ organizationalStyle: {} }), /gtdAlignment/);
  assert.match(d.answerProblem(null), /no answer/);
});

test('a full answer is not a problem', () => {
  assert.equal(d.answerProblem({ organizationalStyle: STYLE, folderInsights: [] }), null);
});

test('merged folder insights are counted on the folders they were copied onto', () => {
  const map = { structure: { topLevelFolders: [{ name: 'A' }, { name: 'B' }] }, tags: { categories: {} } };
  const merged = d.mergeAIInsights(map, { folderInsights: [{ folderName: 'A', inferredType: 'area', confidence: 'high' }], organizationalStyle: STYLE });
  assert.equal(d.countMergedFolders(merged), 1);
  assert.equal(d.countMergedFolders({ structure: { topLevelFolders: [{ name: 'A' }] } }), 0);
});
