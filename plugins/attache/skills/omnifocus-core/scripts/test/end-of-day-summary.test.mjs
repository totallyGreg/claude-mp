// Run: node --test test/end-of-day-summary.test.mjs  (after `npm run build:cli`)
// The day's Summary callout: the on-device model (stubbed runner) and the calling agent's layer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRecord } from '../build/eod.js';
import { summarizeDay, renderSummaryCallout, buildPrompt, promptCharBudget, contextTokens, SUMMARY_SCHEMA, SUMMARY_INSTRUCTIONS, FM_BY } from '../build/eod-summary.js';

const at = (h, m) => new Date(2026, 11, 20, h, m).toISOString();
const task = (id, project, h, m, name = 'Task ' + id) => ({ id, name, project, completionDate: at(h, m), tags: [], repeating: false });
const REC = buildRecord('2026-12-20', { tasks: [task('a1', 'Alpha', 9, 5, 'Ship the `x` build'), task('a2', 'Alpha', 9, 6), task('b1', 'Beta_One', 8, 0)], projects: [], droppedTasks: [], droppedProjects: [] });
const answer = (o) => () => JSON.stringify(o);
const OK = answer({ headline: 'Alpha and Beta_One moved.', highlights: ['Alpha work finished', 'Beta_One got started'] });

test('an answer becomes the callout: header, headline, highlights, names escaped', () => {
  const c = renderSummaryCallout(summarizeDay(REC, OK).summary);
  assert.equal(c, `> [!ai]- Summary · by: ${FM_BY}\n> Alpha and Beta_One moved.\n> - Alpha work finished\n> - Beta_One got started`);
  const md = renderSummaryCallout({ headline: 'See [[x]] *now*', highlights: ['a\nb #tag'] });
  assert.equal(md.split('\n').slice(1).join('\n'), '> See \\[\\[x\\]\\] \\*now\\*\n> - a b \\#tag');
});

test('the model gets the record only: names verbatim, counts, schema and instructions', () => {
  let seen;
  summarizeDay(REC, (req) => { seen = req; return JSON.stringify({ headline: 'h', highlights: [] }); });
  assert.match(seen.prompt, /Tasks completed: 3/);
  assert.match(seen.prompt, /- Alpha: Ship the `x` build/);
  assert.match(seen.prompt, /- Beta_One: Task b1/);
  assert.match(seen.instructions, /only what the record says/);
  assert.equal(seen.schema, SUMMARY_SCHEMA);
});

test('fm failure is reported, never thrown; with nothing else to say there is no callout', () => {
  const fm = summarizeDay(REC, () => { throw new Error('fm could not run: spawn /usr/bin/fm ENOENT'); });
  assert.deepEqual(fm, { ok: false, error: 'fm could not run: spawn /usr/bin/fm ENOENT' });
  assert.equal(renderSummaryCallout(null), null);
});

test('a bad answer (not JSON, no headline) is "unavailable", never thrown', () => {
  assert.match(summarizeDay(REC, () => 'Sure! Here is').error, /did not answer with JSON/);
  assert.match(summarizeDay(REC, answer({ highlights: ['x'] })).error, /without a headline/);
  const big = summarizeDay(REC, answer({ headline: 'h', highlights: ['a', 'b', 'c', 'd'] }));
  assert.equal(big.summary.highlights.length, 3);
});

test('an empty day is not sent to the model', () => {
  const empty = buildRecord('2026-12-20', { tasks: [] });
  let called = false;
  assert.equal(summarizeDay(empty, () => { called = true; return '{}'; }).ok, false);
  assert.equal(called, false);
});

test('the schema follows the fm dialect: mandatory keys, no number/boolean, array of strings', () => {
  const s = SUMMARY_SCHEMA;
  for (const k of ['title', 'type', 'additionalProperties', 'x-order', 'required', 'properties']) assert.ok(k in s, k);
  assert.deepEqual([...s['x-order']].sort(), Object.keys(s.properties).sort());
  assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
  assert.equal(s.additionalProperties, false);
  const walk = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v); else if (v === 'number' || v === 'boolean') assert.fail('number/boolean are rejected by fm'); };
  walk(s);
  assert.equal(JSON.parse(JSON.stringify(s)).properties.highlights.items.type, 'string');
});

test('a 200-task day is bounded to the budget and says what was cut', () => {
  const tasks = Array.from({ length: 200 }, (_, i) => task('t' + i, 'Project ' + (i % 7), 8 + (i % 10), i % 60, `Write the migration note number ${i} for the quarterly release, then review the rollout checklist with the whole team`));
  const rec = buildRecord('2026-12-20', { tasks });
  const { prompt, omitted } = buildPrompt(rec);
  assert.ok(prompt.length <= promptCharBudget(), `${prompt.length} <= ${promptCharBudget()}`);
  assert.ok(omitted > 0 && omitted < 200);
  assert.match(prompt, new RegExp(`\\(${omitted} more completed tasks are not listed`));
  assert.match(prompt, /Tasks completed: 200/);
  assert.equal(promptCharBudget(8192), Math.floor((8192 - 800 - 400) * 2.4));
  assert.equal(contextTokens('27.2.0'), 8192);
  assert.equal(contextTokens('25.1.0'), 4096);
  const small = buildPrompt(rec, promptCharBudget(4096));
  assert.ok(small.prompt.length <= promptCharBudget(4096) && small.omitted > omitted);
});

test('a small day is sent whole, in the day\'s order', () => {
  const { prompt, omitted } = buildPrompt(REC);
  assert.equal(omitted, 0);
  assert.ok(prompt.indexOf('Beta_One: Task b1') < prompt.indexOf('Alpha: Task a2'));
});

test('agent layer: appended inside the callout under its own bold name', () => {
  const c = renderSummaryCallout(summarizeDay(REC, OK).summary, { name: 'Claude', text: 'Mostly Alpha.\n\n- next: Beta\n' });
  assert.equal(c.split('\n').slice(-5).join('\n'), '>\n> **Claude:**\n> Mostly Alpha.\n>\n> - next: Beta');
  assert.ok(c.split('\n').every((l) => l.startsWith('>') || l === ''), 'every line stays inside the callout');
  const alone = renderSummaryCallout(null, { name: 'Claude', text: 'Only me.' });
  assert.equal(alone, '> [!ai]- Summary · by: Claude\n> Only me.');
  assert.equal(renderSummaryCallout(null), null);
});



test('post-check: a highlight equal to a task title (case-insensitive, "Next session:" stripped) is dropped; the headline stays', () => {
  const rec = buildRecord('2026-12-20', { tasks: [task('a', 'Alpha', 9, 0, 'Next session: Build the flat layout'), task('b', 'Alpha', 9, 1, 'Fix the parser.'), task('c', 'Beta', 9, 2, 'Other')], projects: [], droppedTasks: [], droppedProjects: [] });
  const r = summarizeDay(rec, answer({ headline: 'Alpha moved.', highlights: ['build the FLAT layout', 'Alpha: Fix the parser', 'Next session: Other', 'The parser and layout work landed'] }));
  assert.deepEqual(r.summary.highlights, ['The parser and layout work landed']);
  const all = summarizeDay(rec, answer({ headline: 'Alpha moved.', highlights: ['Fix the parser'] }));
  assert.equal(all.ok, true);
  assert.equal(all.summary.headline, 'Alpha moved.');
  assert.deepEqual(all.summary.highlights, []);
  assert.match(renderSummaryCallout(all.summary), /^> \[!ai\]- Summary · by: Apple Foundation Models\n> Alpha moved\.$/);
});

test('the prompt shows task titles without "Next session:" and the instructions carry an example', () => {
  const rec = buildRecord('2026-12-20', { tasks: [task('a', 'Alpha', 9, 0, 'Next session: Build the flat layout')], projects: [], droppedTasks: [], droppedProjects: [] });
  assert.match(buildPrompt(rec).prompt, /- Alpha: Build the flat layout/);
  assert.ok(!/Next session/.test(buildPrompt(rec).prompt));
  assert.match(SUMMARY_INSTRUCTIONS, /Example answer/);
});
