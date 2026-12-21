// Run: node --test test/schema-spec.test.mjs  (needs no OmniFocus, no build: transpiles the TypeScript libraries in memory)
// Guards the two faults `ofo ai-check` found in 2.45/2.46 schemas (LanguageModel.Schema.fromJSON rejected them):
//   - an object schema with `properties` but no `name` ("Invalid schema specification: "properties" requires a name property")
//   - `arrayOf: {constant: …}`, which is a list of one literal string, not a list of free text
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
const libSrc = (name) => join(analyst, 'scripts', 'src', 'attache', name + '.ts');
const resources = join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources');

const captured = [];
const LanguageModel = { Schema: { fromJSON: (spec) => { captured.push(spec); return spec; } }, GenerationOptions: class {} };
const libs = {};
const PlugIn = { Library: class {}, find: () => ({ library: (n) => libs[n] }) };
class FakeVersion { constructor(s) { this.s = s; } atLeast() { return true; } }
function loadLib(name) {
  const js = ts.transpileModule(readFileSync(libSrc(name), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return new Function('PlugIn', 'Version', 'Device', 'LanguageModel', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, { current: { operatingSystemVersion: new FakeVersion('27') } }, LanguageModel);
}
for (const n of ['foundationModelsUtils', 'hierarchicalBatcher', 'systemDiscovery', 'aiSchemas']) libs[n] = loadLib(n);

/** Every fault in a schema spec, as "path: what". */
function faults(node, path = '$', out = []) {
  if (Array.isArray(node)) { node.forEach((x, i) => faults(x, `${path}[${i}]`, out)); return out; }
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node.properties) && !node.name) out.push(`${path}: properties without a name`);
  if (node.arrayOf && typeof node.arrayOf === 'object' && 'constant' in node.arrayOf) out.push(`${path}.arrayOf: constant (a list of one literal, not free text)`);
  for (const [k, v] of Object.entries(node)) faults(v, `${path}.${k}`, out);
  return out;
}

test('the checker catches both faults', () => {
  assert.equal(faults({ name: 'a', properties: [{ name: 'x', schema: { properties: [{ name: 'y' }] } }] }).length, 1);
  assert.equal(faults({ name: 'a', properties: [{ name: 'x', schema: { arrayOf: { constant: 'strength' } } }] }).length, 1);
  assert.equal(faults({ name: 'a', properties: [{ name: 'x', schema: { arrayOf: { name: 'i', properties: [{ name: 'text' }] } } }] }).length, 0);
});

test('hierarchy and discovery schemas built by the libraries have no faults', () => {
  const b = libs.hierarchicalBatcher;
  const specs = { folder: b.getSchemaForLevel('folder'), project: b.getSchemaForLevel('project'), task: b.getSchemaForLevel('task'), discovery: libs.systemDiscovery.getDiscoverySchema() };
  for (const [what, spec] of Object.entries(specs)) assert.deepEqual(faults(spec), [], what);
});

test('every action schema (aiSchemas.specs) has no faults, and there is one per AI action script', () => {
  const specs = libs.aiSchemas.specs();
  for (const [name, spec] of Object.entries(specs)) assert.deepEqual(faults(spec), [], name);
  assert.deepEqual(Object.keys(specs).sort(), ['analyzeSelected', 'dailyReview', 'hierarchyFolder', 'hierarchyProject', 'hierarchyTask', 'horizonsReview',
    'monthlyReview', 'processInbox', 'reviewAssist', 'systemDiscovery', 'weeklyReviewFacts', 'weeklyReviewPriorities']);
});

test('no action script builds a schema inline: all go through aiSchemas, where ai-check --schemas can reach them', () => {
  for (const f of readdirSync(resources).filter((n) => n.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(join(resources, f), 'utf-8'), /Schema\.fromJSON\(/, f);
  }
  for (const n of ['hierarchicalBatcher', 'systemDiscovery']) {
    const src = readFileSync(libSrc(n), 'utf-8');
    assert.equal((src.match(/Schema\.fromJSON\(/g) || []).length, n === 'hierarchicalBatcher' ? 3 : 1, n + ' compiles only the spec function it exposes');
  }
});

test('every schemaed action script names a schema aiSchemas has', () => {
  const names = Object.keys(libs.aiSchemas.specs());
  for (const f of readdirSync(resources).filter((n) => n.endsWith('.js'))) {
    for (const m of readFileSync(join(resources, f), 'utf-8').matchAll(/fmUtils\.schema\('([^']+)'\)/g)) assert.ok(names.includes(m[1]), f + ': ' + m[1]);
  }
});

test('reviewAssist and aiSchemas list the same structures', () => {
  const m = /const STRUCTURE_KINDS = (\[[^\]]+\])/.exec(readFileSync(join(resources, 'reviewAssist.js'), 'utf-8'));
  assert.deepEqual(libs.aiSchemas.REVIEW_STRUCTURE_KINDS, JSON.parse(m[1].replace(/'/g, '"')));
});

test('compileAll and compileProbes report fromJSON errors by name instead of throwing', () => {
  const real = LanguageModel.Schema.fromJSON;
  LanguageModel.Schema.fromJSON = (spec) => { if (spec.name === 'dailyReview-bad' || JSON.stringify(spec).includes('"type":"number"')) throw new Error('Invalid schema specification: "properties" requires a name property'); return spec; };
  try {
    const probes = libs.aiSchemas.compileProbes();
    assert.deepEqual(probes.filter((p) => !p.ok).map((p) => p.name), ['type: number']);
    assert.match(probes.find((p) => !p.ok).error, /requires a name/);
    assert.ok(libs.aiSchemas.compileAll().every((r) => r.ok));
    LanguageModel.Schema.fromJSON = () => { throw new Error('rejected'); };
    assert.ok(libs.aiSchemas.compileAll().every((r) => !r.ok && r.error === 'rejected'));
  } finally { LanguageModel.Schema.fromJSON = real; }
});

// ── answers: lists come back as [{text}], numbers and booleans as text ──
test('unwrapStringList, toNumber and toBool', () => {
  const fm = libs.foundationModelsUtils;
  assert.deepEqual(fm.unwrapStringList([{ text: 'a' }, 'b', { text: ' ' }, { other: 1 }, null]), ['a', 'b']);
  assert.deepEqual(fm.unwrapStringList(undefined), []);
  assert.equal(fm.toNumber('7', 0), 7);
  assert.equal(fm.toNumber('n/a', 3), 3);
  assert.equal(fm.toBool('false'), false);
  assert.equal(fm.toBool('True'), true);
});

test('normalizeAnalysis makes a folder answer summable and its lists plain strings', () => {
  const a = libs.hierarchicalBatcher.normalizeAnalysis('folder', {
    organizationalHealth: { score: '7', strengths: [{ text: 'clear' }], weaknesses: [] },
    recommendations: [{ text: 'merge' }],
  });
  assert.equal(0 + a.organizationalHealth.score, 7, 'a string score would concatenate to "07"');
  assert.deepEqual(a.organizationalHealth.strengths, ['clear']);
  assert.deepEqual(a.recommendations, ['merge']);
  const p = libs.hierarchicalBatcher.normalizeAnalysis('project', { flowAnalysis: { healthyFlowCount: '3', stalledCount: '1' }, bottlenecks: [{ daysStalled: '12' }] });
  assert.deepEqual([p.flowAnalysis.healthyFlowCount + p.flowAnalysis.stalledCount, p.bottlenecks[0].daysStalled], [4, 12]);
  const t = libs.hierarchicalBatcher.normalizeAnalysis('task', { workloadAssessment: { isOverloaded: 'false' } });
  assert.equal(t.workloadAssessment.isOverloaded, false, 'the string "false" is truthy');
});
