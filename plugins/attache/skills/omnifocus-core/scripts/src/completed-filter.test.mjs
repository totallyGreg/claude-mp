// Run: node --test src/completed-filter.test.mjs  (after `npm run build:cli`; needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupeById, excludeRoutine, isRoutine, DEFAULT_EXCLUDE_TAG } from '../build/completed-filter.js';

const real = { id: 'a', name: 'Write spec', tags: [] };
const tagged = { id: 'b', name: 'Catch up on Messages', tags: [DEFAULT_EXCLUDE_TAG] };
const repeating = { id: 'c', name: 'Begin the day', tags: [], repetitionRule: 'FREQ=DAILY' };
const underRepeating = { id: 'd', name: 'Prioritize', tags: [], inRepeating: true };

test('excludeRoutine drops tag, repetitionRule and repeating-parent items', () => {
  assert.deepEqual(excludeRoutine([real, tagged, repeating, underRepeating]), [real]);
});

test('exclusion tag is configurable', () => {
  const custom = { id: 'e', name: 'x', tags: ['Chore'] };
  assert.equal(isRoutine(custom), false);
  assert.equal(isRoutine(custom, 'Chore'), true);
  assert.equal(isRoutine(tagged, 'Chore'), false);
});

test('dedupeById keeps first occurrence, keeps id-less items', () => {
  const out = dedupeById([real, { ...real }, { name: 'no id' }, { name: 'no id' }]);
  assert.equal(out.length, 3);
});

test('null repetitionRule and absent inRepeating are not routine', () => {
  assert.equal(isRoutine({ name: 'n', repetitionRule: null }), false);
});
