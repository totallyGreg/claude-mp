// Run: node --test src/completed-filter.test.mjs  (after `npm run build:cli`; needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { excludeRoutine, isRoutine, tagNames, missingTagWarnings, DEFAULT_EXCLUDE_TAG } from '../build/completed-filter.js';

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

test('default routine tag is Routine🔁; Maintain♾️ is upkeep work and stays', () => {
  assert.equal(DEFAULT_EXCLUDE_TAG, 'Routine🔁');
  assert.equal(isRoutine({ name: 'n', tags: ['Maintain♾️'] }), false);
});

test('several exclusion tags', () => {
  assert.equal(isRoutine({ name: 'n', tags: ['Chore'] }, ['Routine🔁', 'Chore']), true);
});

test('missing routine tag: one warning line each, nothing else', () => {
  const known = tagNames([{ name: 'Mindset', children: [{ name: 'Maintain♾️', children: [] }] }, { name: 'Other' }]);
  assert.deepEqual(known, ['Mindset', 'Maintain♾️', 'Other']);
  assert.deepEqual(missingTagWarnings(known, 'Routine🔁'), ['routine tag Routine🔁 not found; nothing excluded']);
  assert.deepEqual(missingTagWarnings([...known, 'Routine🔁'], 'Routine🔁'), []);
});

test('a project copy is routine when its live project carries the tag, even if the copy does not', () => {
  assert.equal(isRoutine({ name: 'Begin the day', tags: ['Maintain♾️'], liveTags: ['Morning🕘', 'Routine🔁', 'Maintain♾️'] }), true);
  assert.equal(isRoutine({ name: 'Taxes', tags: ['Maintain♾️'], liveTags: ['Maintain♾️'] }), false, 'untagged live project: copy stays listed');
  assert.equal(isRoutine({ name: 'One-off', tags: [] }), false, 'a non-copy has no liveTags and is unaffected');
});

test('a task is routine through its project or its project\'s live project, not through an untagged project', () => {
  assert.equal(isRoutine({ name: 't', tags: [], projectTags: ['Routine🔁'] }), true);
  assert.equal(isRoutine({ name: 't', tags: [], projectTags: ['Maintain♾️', 'Routine🔁'] }), true, 'copy whose live project has it');
  assert.equal(isRoutine({ name: 't', tags: [], projectTags: ['Maintain♾️'] }), false);
  assert.equal(isRoutine({ name: 't', tags: [], projectTags: [] }), false);
});
