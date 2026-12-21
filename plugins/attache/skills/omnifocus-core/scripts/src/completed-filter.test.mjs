// Run: node --test src/completed-filter.test.mjs  (after `npm run build:cli`; needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { excludeRoutine, isRoutine, DEFAULT_EXCLUDE_TAG } from '../build/completed-filter.js';

const real = { id: 'a', name: 'Write spec', tags: [] };
const tagged = { id: 'b', name: 'Catch up on Messages', tags: [DEFAULT_EXCLUDE_TAG] };
const repeatingUntagged = { id: 'c', name: 'hol-vertex key expiry', tags: [], repetitionRule: 'FREQ=DAILY;INTERVAL=30', inRepeating: true };

test('a tagged task is dropped', () => {
  assert.deepEqual(excludeRoutine([real, tagged]), [real]);
});

test('a repeating but untagged task stays listed', () => {
  assert.deepEqual(excludeRoutine([real, repeatingUntagged]), [real, repeatingUntagged]);
});

test('exclusion tag is configurable', () => {
  const custom = { id: 'e', name: 'x', tags: ['Chore'] };
  assert.equal(isRoutine(custom), false);
  assert.equal(isRoutine(custom, 'Chore'), true);
  assert.equal(isRoutine(tagged, 'Chore'), false);
});

test('items without tags are kept', () => {
  assert.equal(isRoutine({ name: 'n' }), false);
});
