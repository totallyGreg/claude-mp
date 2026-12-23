// Run: node --test src/verbs.test.mjs  (after `npm run build:cli`; needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonical, sinceWord } from '../build/verbs.js';

test('new names map to the internal commands; old names pass through (hidden aliases)', () => {
  const cases = [
    [['bundle', 'install', 'Attache', '--print'], ['bundle-install', 'Attache', '--print']],
    [['plugin', 'install', '--print'], ['bundle-install', 'Attache', '--print']],
    [['trigger', 'install'], ['trigger-install']],
    [['ai', 'check', '--schemas'], ['ai-check', '--schemas']],
    [['perspective', 'show', 'Attache: Current'], ['perspective', 'Attache: Current']],
    [['perspective', 'rules'], ['perspective-rules']],
    [['perspective', 'set', '--name', 'X'], ['perspective-configure', '--name', 'X']],
    [['projects', 'stalled', '--days', '7'], ['stalled', '--days', '7']],
    [['list', 'tagged', 'AI Agent 🤖'], ['tagged', 'AI Agent 🤖']],
    [['project', 'mark-reviewed', 'p1'], ['project', 'review', 'p1']],
    // old names and untouched verbs are already internal
    [['plugin-install', '--print'], ['bundle-install', 'Attache', '--print']], [['stalled'], ['stalled']], [['tagged', 'x'], ['tagged', 'x']],
    [['project', 'review', 'p1'], ['project', 'review', 'p1']], [['list', 'inbox'], ['list', 'inbox']], [[], []],
  ];
  for (const [input, want] of cases) assert.deepEqual(canonical(input), want, input.join(' '));
});

test('--since today is the local date; other values pass through', () => {
  assert.equal(sinceWord('today', new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(sinceWord('2026-12-01'), '2026-12-01');
});
