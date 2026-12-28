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

// A schema node defines a value in exactly one way. Anything else is "Unknown schema definition" in OmniFocus
// (found by `ofo ai-check --schemas`, 2026-12-21: weeklyReview had {arrayOf: {name: 'x'}} and a `schema` inside an arrayOf node).
const DEFINITIONS = ['properties', 'type', 'anyOf', 'constant', 'arrayOf', 'referenceTo'];
// Typed values: this OmniFocus accepts `integer` (with minimum/maximum), and `string` (arrayOf string is in schemas that pass), and rejects `number` and `boolean` ("Unrecognized type").
const ACCEPTED_TYPES = ['integer', 'string'];

function nodeFaults(node, path, out) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) { out.push(`${path}: not a schema node`); return; }
  const defs = DEFINITIONS.filter((k) => k in node);
  if (defs.length !== 1) out.push(`${path}: ${defs.length} definitions [${defs}] (Unknown schema definition)`);
  if ('schema' in node) out.push(`${path}: "schema" belongs on a property, not on a schema node (Unknown schema definition)`);
  if ('type' in node && !ACCEPTED_TYPES.includes(node.type)) out.push(`${path}: type ${node.type} is not accepted (only ${ACCEPTED_TYPES})`);
  if ('properties' in node) {
    if (!node.name) out.push(`${path}: properties without a name`);
    (Array.isArray(node.properties) ? node.properties : []).forEach((prop, i) => {
      if (!prop || !prop.name) out.push(`${path}.properties[${i}]: property without a name`);
      else if ('schema' in prop) nodeFaults(prop.schema, `${path}.properties[${i}](${prop.name}).schema`, out);
    });
  }
  if ('arrayOf' in node) {
    if (node.arrayOf && typeof node.arrayOf === 'object' && 'constant' in node.arrayOf) out.push(`${path}.arrayOf: constant (a list of one literal, not free text)`);
    else nodeFaults(node.arrayOf, `${path}.arrayOf`, out);
  }
  if (Array.isArray(node.anyOf)) node.anyOf.forEach((alt, i) => nodeFaults(alt, `${path}.anyOf[${i}]`, out));
}

/** Every fault in a schema spec, as "path: what". */
function faults(spec) { const out = []; nodeFaults(spec, '$', out); return out; }

test('the checker catches the faults OmniFocus rejects', () => {
  assert.equal(faults({ name: 'a', properties: [{ name: 'x', schema: { arrayOf: { name: 'index', schema: { type: 'integer' } } } }] }).length > 0, true, 'schema inside an arrayOf node');
  assert.equal(faults({ name: 'a', properties: [{ name: 'x', schema: { arrayOf: { name: 'priority' } } }] }).length > 0, true, 'arrayOf with only a name');
  assert.equal(faults({ name: 'a', properties: [{ name: 'x', schema: { type: 'number' } }] }).length, 1);
  assert.equal(faults({ name: 'a', properties: [{ name: 'x', schema: { type: 'boolean' } }] }).length, 1);
  assert.deepEqual(faults({ name: 'a', properties: [{ name: 'x', schema: { type: 'integer', minimum: 1, maximum: 10 } }, { name: 'y', schema: { arrayOf: { type: 'integer' }, maximumElements: 3 } }] }), []);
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
    'monthlyReview', 'processInbox', 'reviewAssist', 'systemDiscovery', 'taskSteps', 'weeklyReviewPriorities', 'weeklyReviewWaiting']);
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
