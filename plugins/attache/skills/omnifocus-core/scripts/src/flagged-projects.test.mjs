// Run: node --test src/flagged-projects.test.mjs  (after `npm run build:cli`; needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flaggedProjects } from '../build/flagged-projects.js';

const dump = {
  success: true,
  projects: [
    { id: 'a', name: 'Audiobook OCD', folder: 'Coding', dueDate: null, taskCount: 12, flagged: true },
    { id: 'b', name: 'Garden', folder: null, taskCount: 3, flagged: false },
    { id: 'c', name: 'Board Member Tasks', folder: 'Snell', flagged: true },
  ],
  tasks: [],
};

test('keeps only flagged projects, in dump order, with stable fields', () => {
  assert.deepEqual(flaggedProjects(dump), {
    success: true, count: 2,
    projects: [
      { id: 'a', name: 'Audiobook OCD', folder: 'Coding', dueDate: null, taskCount: 12 },
      { id: 'c', name: 'Board Member Tasks', folder: 'Snell', dueDate: null, taskCount: 0 },
    ],
  });
});

test('no flagged projects is an empty list, not an error', () => {
  assert.deepEqual(flaggedProjects({ success: true, projects: [] }), { success: true, count: 0, projects: [] });
});

test('a failed dump passes its error through', () => {
  assert.deepEqual(flaggedProjects({ success: false, error: 'OmniFocus is not running' }), { success: false, error: 'OmniFocus is not running' });
});
