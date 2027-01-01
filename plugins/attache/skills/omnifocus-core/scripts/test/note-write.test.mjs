// Run: node --test test/note-write.test.mjs  (after `npm run build:cli`)
// The guarded whole-note write (weekly record): one apply, drift-safe, and the lint preview.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyWhole, sha256, stableSha, introducedLint, lintHeader } from '../build/note-write.js';

const NOTE = '---\ndate modified: 2026-12-20T08:00:00+01:00\n---\n# T\n';
const bump = (t) => t.replace(/^date modified:.*$/m, 'date modified: 2026-12-20T23:59:59+01:00');
const add = (t) => ({ next: t.includes('added') ? t : t + 'added\n', wrote: ['section'] });

function memoryIO(text) {
  const io = {
    text, applies: 0,
    read: () => io.text,
    apply(_n, content, { base }) {
      if (sha256(io.text) !== base && stableSha(io.text) !== base) throw new Error('vault-write apply failed: {"error": "drift: changed since --base"}');
      io.applies++; io.text = content;
    },
  };
  return io;
}

test('one apply; nothing is written when nothing changed', () => {
  const io = memoryIO(NOTE);
  assert.deepEqual(applyWhole(io, 'n.md', NOTE, add), ['section']);
  assert.deepEqual(applyWhole(io, 'n.md', io.text, add), []);
  assert.equal(io.applies, 1);
});

test('a date-modified bump after the read does not refuse the write', () => {
  const io = memoryIO(bump(NOTE));
  applyWhole(io, 'n.md', NOTE, add);
  assert.equal(io.applies, 1);
});

test('a real drift is retried once from the fresh text; a second drift, or a refusal, is an error', () => {
  const io = memoryIO(NOTE + 'human edit\n');
  applyWhole(io, 'n.md', NOTE, add);
  assert.equal(io.text, NOTE + 'human edit\nadded\n');
  const moving = memoryIO(NOTE); const apply = moving.apply;
  moving.apply = (p, c, o) => { moving.text += 'more\n'; apply(p, c, o); };
  assert.throws(() => applyWhole(moving, 'n.md', NOTE, add), /drift/);
  const refused = memoryIO(NOTE); refused.apply = () => { throw new Error('vault-write refused: lint'); };
  assert.throws(() => applyWhole(refused, 'n.md', NOTE, add), /lint/);
});

test('--print lint: only errors the write would introduce, listed at the top', () => {
  const io = { lint: (_n, c) => (c.includes('BAD') ? ['line 3: <A> renders as an HTML tag', 'line 9: <OLD> renders as an HTML tag'] : c.includes('OLD') ? ['line 2: <OLD> renders as an HTML tag'] : []) };
  assert.deepEqual(introducedLint(io, 'n.md', 'OLD', 'BAD OLD'), ['line 3: <A> renders as an HTML tag']);
  assert.deepEqual(introducedLint(io, 'n.md', null, 'fine'), []);
  assert.deepEqual(introducedLint({}, 'n.md', null, 'BAD'), []);
  assert.equal(lintHeader([]), '');
  assert.match(lintHeader(['line 3: x']), /^LINT ERRORS \(vault-write would refuse --write\):\n  - line 3: x\n\n$/);
});
