// Run: node --test test/note-runs.test.mjs  (needs no OmniFocus, no build: transpiles src/ofo-core.ts in memory)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ofo-core.ts'), 'utf-8');
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
const { noteToRuns, applyNote, breakRich } = new Function(js + '\nreturn { noteToRuns, applyNote, breakRich: function () { runsToText = function () { throw new Error("boom"); }; } };')();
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

test('bare URLs become links, trailing punctuation stays outside, markdown links show their text', () => {
  const runs = noteToRuns('Source: https://example.com/a. See [PR](https://example.com/pr) and omnifocus:///task/abc123');
  assert.deepEqual(runs.filter(r => r.link).map(r => r.link), ['https://example.com/a', 'https://example.com/pr', 'omnifocus:///task/abc123']);
  assert.equal(plain(runs), 'Source: https://example.com/a. See PR and omnifocus:///task/abc123');
});

test('named omnifocus link is one run: text shown, url linked', () => {
  const runs = noteToRuns('Source: [Fix it](omnifocus:///task/abc123)');
  assert.deepEqual(runs.slice(1), [{ text: ' ' }, { text: 'Fix it', link: 'omnifocus:///task/abc123' }]);
});

test('named obsidian link keeps %-encoding unchanged', () => {
  const u = 'obsidian://open?vault=Notes&file=700%20Notes%2FA%20note';
  const runs = noteToRuns(`Source: [A note](${u})`);
  assert.deepEqual(runs.filter(r => r.link), [{ text: 'A note', link: u }]);
});

test('bare obsidian and other schemes are linked', () => {
  const runs = noteToRuns('Source: obsidian://open?vault=N&file=x and shortcuts://run-shortcut?name=A, ok');
  assert.deepEqual(runs.filter(r => r.link).map(r => r.link), ['obsidian://open?vault=N&file=x', 'shortcuts://run-shortcut?name=A']);
});

test('two markdown links on one line, nothing linked inside them', () => {
  const runs = noteToRuns('Source: [A](x-devonthink-item://1) / [B](https://b.example/p)');
  assert.deepEqual(runs.filter(r => r.link), [{ text: 'A', link: 'x-devonthink-item://1' }, { text: 'B', link: 'https://b.example/p' }]);
  assert.equal(plain(runs), 'Source: A / B');
});

test('brackets that are not a link stay literal', () => {
  const runs = noteToRuns('Outcome: see [draft] and [x](not a url) and arr[0](1)');
  assert.equal(runs.filter(r => r.link).length, 0);
  assert.equal(plain(runs), 'Outcome: see [draft] and [x](not a url) and arr[0](1)');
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

test('applyNote falls back to plain text and returns a warning when the rich path throws', () => {
  breakRich();
  const mk = (note) => ({ note, noteText: { append() { throw new Error('append failed'); } } });
  const a = mk('');
  const w = applyNote(a, 'Outcome: X\nState: Y', false, false);
  assert.equal(a.note, 'Outcome: X\nState: Y');
  assert.match(w, /plain text instead.*boom/);
  const b = mk('old');
  assert.match(applyNote(b, 'Log: more', true, false), /plain text instead/);
  assert.equal(b.note, 'old\nLog: more');
  // a non-template note never touches the rich path
  const c = mk('');
  assert.equal(applyNote(c, 'just text', false, false), null);
  assert.equal(c.note, 'just text');
  // --plain-note: no warning, plain write
  const d = mk('x');
  assert.equal(applyNote(d, 'Outcome: Z', true, true), null);
  assert.equal(d.note, 'x\nOutcome: Z');
});

test('labels with a bracketed qualifier are bold as a whole and get a blank line before them', () => {
  const runs = noteToRuns('Outcome: A\nNext action (user): x\nThen (Attache): y');
  assert.deepEqual(runs.filter(r => r.bold).map(r => r.text), ['Outcome:', 'Next action (user):', 'Then (Attache):']);
  assert.equal(plain(runs), 'Outcome: A\n\nNext action (user): x\n\nThen (Attache): y');
});

test('a non-template label with a qualifier is not bold', () => {
  assert.equal(noteToRuns('Note (see below): z'), null);
  const runs = noteToRuns('Outcome: A\nNote (see below): z');
  assert.deepEqual(runs.filter(r => r.bold).map(r => r.text), ['Outcome:']);
  assert.equal(plain(runs), 'Outcome: A\nNote (see below): z');
});
