// Run: node --test test/note-runs.test.mjs  (needs no OmniFocus, no build: transpiles src/ofo-core.ts in memory)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ofo-core.ts'), 'utf-8');
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
const { noteToRuns } = new Function(js + '\nreturn { noteToRuns };')();
const plain = (runs) => runs.map(r => r.text).join('');

test('a note without template labels is plain (null)', () => {
  assert.equal(noteToRuns('Just a thought.\nsee State: not at line start'), null);
  assert.equal(noteToRuns(''), null);
});

test('labels are bold and fields are separated by a blank line', () => {
  const runs = noteToRuns('Outcome: Ship it\nState: in review\nDone when: merged');
  assert.deepEqual(runs.filter(r => r.bold).map(r => r.text), ['Outcome:', 'State:', 'Done when:']);
  assert.equal(plain(runs), 'Outcome: Ship it\n\nState: in review\n\nDone when: merged');
});

test('existing blank lines do not double; continuation lines stay with their field', () => {
  const runs = noteToRuns('Outcome: A\n\n\nLog:\n- one\n- two\n');
  assert.equal(plain(runs), 'Outcome: A\n\nLog:\n- one\n- two');
});

test('bare URLs become links, trailing punctuation stays outside, markdown links stay plain', () => {
  const runs = noteToRuns('Source: https://example.com/a. See [PR](https://example.com/pr) and omnifocus:///task/abc123');
  assert.deepEqual(runs.filter(r => r.link).map(r => r.link), ['https://example.com/a', 'omnifocus:///task/abc123']);
  assert.equal(plain(runs), 'Source: https://example.com/a. See [PR](https://example.com/pr) and omnifocus:///task/abc123');
});

test('text before the first label is kept as its own plain field', () => {
  const runs = noteToRuns('Intro line\nOutcome: X');
  assert.equal(plain(runs), 'Intro line\n\nOutcome: X');
  assert.deepEqual(runs.filter(r => r.bold).map(r => r.text), ['Outcome:']);
});

test('every template label is recognised', () => {
  for (const l of ['Outcome', 'State', 'Response', 'Next action', 'Then', 'Verify', 'Done when', 'Not in scope', 'Source', 'Log']) {
    assert.deepEqual(noteToRuns(`${l}: x`).filter(r => r.bold).map(r => r.text), [`${l}:`]);
  }
});
