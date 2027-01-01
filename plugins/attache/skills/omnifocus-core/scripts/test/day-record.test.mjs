// Run: node --test test/day-record.test.mjs  (after `npm run build`)
// One definition of a day's record, in the shipped ofoCore, and the same bytes from both triggers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadBundleCore, analyst, bundle, DATE } from './helpers/fake-omnifocus.mjs';

const CLI = fileURLToPath(new URL('../build/ofo-cli.js', import.meta.url));
const FAKE = fileURLToPath(new URL('./helpers/fake-omnifocus.mjs', import.meta.url));
const dayRecord = (args) => loadBundleCore().dispatch({ action: 'ofo-day-record', date: DATE, ...args });

test('the record is what the day closed, as plain facts, without routine work (tag on the task or its project)', () => {
  const r = dayRecord();
  assert.equal(r.success, true, r.error);
  assert.deepEqual(r.record.closed.map((c) => [c.time, c.project, c.task, c.id]), [
    ['00:00', 'Inbox', 'Reply to letter', 'i1'],
    ['09:05', 'Garden', 'Fix [the] "gate" & 50% 🚀', 'a1'],
    ['09:30', 'Garden', 'Buy hinges', 'a2'],
  ]);
  assert.equal(r.record.date, DATE);
  assert.equal(r.record.completed_count, 3);
  assert.equal(r.record.wins[0], 'Garden · 2 tasks');
  assert.deepEqual(r.record.projects_completed, [`${DATE} · Shed`]);
  assert.equal(r.record.dropped_count, 1);
  assert.equal(r.record.projects_dropped_count, 1);
});

test('excludeTags replaces the default routine tag; a bad date is refused', () => {
  assert.equal(dayRecord({ excludeTags: ['other'] }).record.completed_count, 5);
  for (const date of ['2026-13-01', '2026-02-30', 'today', undefined]) {
    assert.equal(loadBundleCore().dispatch({ action: 'ofo-day-record', date }).success, false, String(date));
  }
});

// The plug-in action, with a stand-in Form that picks `pick` (or the default when pick is undefined).
async function menuLink(pick) {
  const src = readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', 'endOfDayRecord.js'), 'utf8');
  const opened = [], alerts = [], fields = [];
  class Action { constructor(fn) { this.run = fn; } }
  class Alert { constructor(t, m) { alerts.push([t, m]); } show() {} }
  class DateField { constructor(key, label, value) { Object.assign(this, { key, label, value }); } }
  class Form {
    constructor() { this.values = {}; }
    addField(f) { fields.push(f); this.values[f.key] = f.value; }
    async show() { if (pick) this.values.date = pick; return this; }
  }
  Form.Field = { Date: DateField };
  const URLish = { fromString: (s) => ({ open: () => opened.push(s) }) };
  const action = new Function('PlugIn', 'URL', 'Alert', 'Form', src.replace(/\n\(\(\) => \{/, '\nreturn (() => {'))({ Action }, URLish, Alert, Form);
  await action.run.call({ plugIn: { library: () => loadBundleCore() } }, [], null);
  return { opened, alerts, fields };
}

test('the menu action asks for a day, today by default, and nothing else', async () => {
  const { fields } = await menuLink(new Date(2026, 11, 20, 15, 30));
  assert.equal(fields.length, 1);
  assert.equal(fields[0].value.toDateString(), new Date().toDateString());
});

// The CLI, with OmniFocus and Obsidian both stood in for.
async function cli(args, { reply = { ok: true }, note = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ofo-eod-'));
  const log = join(dir, 'obsidian.log');
  writeFileSync(join(dir, 'osascript'), `#!/usr/bin/env node
import(${JSON.stringify(FAKE)}).then(({ loadBundleCore }) => {
  const script = process.argv[3].replace(/\\\\"/g, '"').replace(/\\\\\\\\/g, '\\\\');
  const payload = JSON.parse(/var args = (\\{.*?\\});\\n/s.exec(script)[1]);
  process.stdout.write(JSON.stringify(loadBundleCore().dispatch(payload)));
});
`);
  writeFileSync(join(dir, 'obsidian'), `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
process.stdout.write(a[1] === 'quickadd:run' ? ${JSON.stringify(JSON.stringify(reply))} : ${JSON.stringify(note)});
`);
  for (const f of ['osascript', 'obsidian']) chmodSync(join(dir, f), 0o755);
  let out = '', err = '', code = 0;
  try {
    ({ stdout: out, stderr: err } = await promisify(execFile)('node', [CLI, ...args], { env: { ...process.env, PATH: dir + ':' + process.env.PATH, HOME: dir } }));
  } catch (e) { out = e.stdout; err = e.stderr; code = e.code; }
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  const run = calls.find((c) => c[1] === 'quickadd:run');
  return { out, err, code, calls, vars: run ? JSON.parse(run.find((x) => x.startsWith('vars=')).slice(5)) : null };
}
const NOTE = '---\ncompleted_count: 3\n---\n';

test('both triggers hand the macro the same record for the same day', async () => {
  const { opened, alerts } = await menuLink(new Date(2026, 11, 20, 15, 30));
  assert.deepEqual(alerts, []);
  assert.equal(opened.length, 1);
  const link = new URL(opened[0]);
  assert.equal(link.protocol + '//' + link.host, 'obsidian://quickadd');
  assert.equal(link.searchParams.get('vault'), 'Notes');
  assert.equal(link.searchParams.get('choice'), 'End of Day');
  const r = await cli(['end-of-day', '--date', DATE, '--write'], { note: NOTE });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.vars.record, link.searchParams.get('value-record'));
  assert.equal(String(r.vars.macro), link.searchParams.get('value-macro'));
  assert.equal(r.vars.summary, undefined, 'no summary unless asked for');
});

test('--write runs the macro in the named vault, reads the note back, and reads no vault file itself', async () => {
  const r = await cli(['end-of-day', '--date', DATE, '--write', '--vault', 'Obsidian Sandbox', '--journal', 'J'], { note: NOTE });
  assert.deepEqual(r.calls.map((c) => c.slice(0, 2)), [['vault=Obsidian Sandbox', 'quickadd:run'], ['vault=Obsidian Sandbox', 'read']]);
  assert.equal(r.calls[0][2], 'choice=End of Day');
  assert.equal(r.vars.journal, 'J');
  assert.deepEqual(JSON.parse(r.out), { success: true, vault: 'Obsidian Sandbox', date: DATE, completed_count: 3, verified: true });
});

test('--write fails when the macro fails or the note does not show the record', async () => {
  const failed = await cli(['end-of-day', '--date', DATE, '--write'], { reply: { ok: false, error: 'no template' } });
  assert.notEqual(failed.code, 0);
  assert.match(failed.out + failed.err, /no template/);
  const stale = await cli(['end-of-day', '--date', DATE, '--write'], { note: '---\ncompleted_count: 1\n---\n' });
  assert.notEqual(stale.code, 0);
  assert.match(stale.out + stale.err, /read back/);
  const unnamed = await cli(['end-of-day', '--date', DATE, '--write'], { note: 'Error: File "x" not found.' });
  assert.equal(JSON.parse(unnamed.out).verified, false, 'a journal that does not name notes by date cannot be read back');
});

test('an agent summary is passed as the callout; --print and --json touch no vault', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'ofo-sum-')), 's.md');
  writeFileSync(f, 'Moved the shed on.\n');
  const w = await cli(['end-of-day', '--date', DATE, '--write', '--agent-summary', f, '--agent-name', 'Claude'], { note: NOTE });
  assert.equal(w.vars.summary, '> [!ai]- Summary · by: Claude\n> Moved the shed on.');
  const json = await cli(['end-of-day', '--date', DATE, '--json']);
  assert.deepEqual(json.calls, []);
  assert.deepEqual(JSON.parse(json.out).closed, JSON.parse(w.vars.record).closed);
  const print = await cli(['end-of-day', '--date', DATE, '--print']);
  assert.deepEqual(print.calls, []);
  assert.match(print.out, /completed_count: 3/);
  assert.match(print.out, /### Closed today[\s\S]*\*\*Garden \(2\)\*\*/);
  assert.match(print.out, /Fix \\\[the\\\] "gate"/);
});

test('the action and its strings ship in the bundle', () => {
  assert.ok(existsSync(join(bundle, 'endOfDayRecord.js')) && existsSync(join(bundle, 'en.lproj', 'endOfDayRecord.strings')));
});
