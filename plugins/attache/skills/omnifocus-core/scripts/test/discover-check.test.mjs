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
libs.foundationModelsUtils = loadLib('foundationModelsUtils');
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

// System Discovery on 2.50.0: the 1000-token 'report' cap cut a 4370-char answer before organizationalStyle.
test('the discovery schema asks for organizationalStyle first and caps every list', () => {
  const spec = d.discoverySpec();
  assert.equal(spec.properties[0].name, 'organizationalStyle');
  const caps = Object.fromEntries(spec.properties.filter((p) => p.schema.arrayOf).map((p) => [p.name, p.schema.maximumElements]));
  assert.deepEqual(caps, { folderInsights: 10, tagInsights: 10, recommendations: 5 });
});

test('the discovery answer is given more room than a report, and the prompt still fits the window', () => {
  const fmLib = loadLib('foundationModelsUtils');
  libs.foundationModelsUtils = fmLib;
  const room = fmLib.generationOptions('discovery').maximumResponseTokens;
  assert.ok(room > fmLib.generationOptions('report').maximumResponseTokens);
  // a full answer: style ~700 + 10 folders x 230 + 10 tags x 170 + 5 recommendations x 250 chars, at 3 chars/token (worst case)
  assert.ok(room >= (700 + 2300 + 1700 + 1250) / 3, 'room for a full answer');
  assert.ok(fmLib.promptCharBudget('discovery') / 3 + room + 800 <= fmLib.contextSize());
});

test('askDiscovery asks with the discovery answer size and budget', async () => {
  const seen = {};
  libs.foundationModelsUtils = {
    createSession: () => ({ respondWithSchema: async (prompt, schema, options) => { seen.tokens = options.maximumResponseTokens; return '{}'; } }),
    promptCharBudget: (k) => { seen.budgetKind = k; return 5000; },
    generationOptions: (k) => { seen.optionsKind = k; return { maximumResponseTokens: 2000 }; },
    toNumber: (x) => x, unwrapStringList: (x) => x,
  };
  d.getDiscoverySchema = () => ({});
  d.buildDiscoveryPrompt = () => 'p';
  await d.askDiscovery({});
  assert.deepEqual([seen.budgetKind, seen.optionsKind, seen.tokens], ['discovery', 'discovery', 2000]);
});
