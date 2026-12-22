// Run: node --test test/answer-problem.test.mjs  (needs no OmniFocus)
// aiSchemas.answerProblem(name, answer): what is wrong with a parsed model answer, judged by the schema's required keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
const js = ts.transpileModule(readFileSync(join(analyst, 'scripts', 'src', 'attache', 'aiSchemas.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
const s = new Function('PlugIn', 'Version', 'LanguageModel', 'const lib = ' + js + '\n;return lib')({ Library: class {}, find: () => ({ library: () => { const spec = () => ({ name: 'x', properties: [] }); return { folderSpec: spec, projectSpec: spec, taskSpec: spec, discoverySpec: spec }; } }) }, class { }, {});

test('a complete answer is not a problem', () => {
  assert.equal(s.answerProblem('monthlyReview', { health: 'healthy', observation: 'o', recommendation: 'r' }), null);
});
test('required keys that are missing are named, with the keys the answer had', () => {
  assert.match(s.answerProblem('monthlyReview', { health: 'healthy' }), /missing observation, recommendation \(keys: health\)/);
  assert.match(s.answerProblem('monthlyReview', { health: 'h', observation: null, recommendation: 'r' }), /missing observation/);
});
test('optional keys may be absent', () => {
  assert.equal(s.answerProblem('processInbox', { action: 'drop', tags: ['a'], reasoning: 'r' }), null);
});
test('an answer whose required values are all empty is a problem', () => {
  assert.match(s.answerProblem('weeklyReviewPriorities', { priorities: [] }), /empty/);
  assert.match(s.answerProblem('monthlyReview', { health: ' ', observation: '', recommendation: '' }), /empty/);
});
test('no answer, a non-object, or an unknown schema name', () => {
  assert.match(s.answerProblem('monthlyReview', null), /no answer/);
  assert.match(s.answerProblem('monthlyReview', 'text'), /no answer/);
  assert.throws(() => s.answerProblem('nope', {}), /No schema named nope/);
});
test('outcome packs summary, the answer shape and the problem', () => {
  const o = s.outcome('monthlyReview', { health: 'h' }, 'one area');
  assert.deepEqual(o.answer, { keys: ['health'], chars: JSON.stringify({ health: 'h' }).length });
  assert.equal(o.summary, 'one area');
  assert.match(o.problem, /missing/);
  assert.equal(s.outcome('monthlyReview', { health: 'h', observation: 'o', recommendation: 'r' }, 'x').problem, null);
});
