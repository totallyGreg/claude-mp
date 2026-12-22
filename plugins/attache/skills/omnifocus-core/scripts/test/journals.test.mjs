// Run: node --test test/journals.test.mjs  (after `npm run build:cli`)
// The Journals config as ofo reads it: parsing, where a note goes, what Journals adds to a note it creates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJournal, loadJournal, journalName, journalNotePath, renderVars, formatDate, applyJournal, dayPeriod, DEFAULT_JOURNAL } from '../build/journals.js';
import { isoWeekRange } from '../build/weekly.js';
import { writeDay } from '../build/eod-write.js';
import { writeWeek } from '../build/weekly-write.js';
import { buildRecord } from '../build/eod.js';
import { buildWeekRecord } from '../build/weekly.js';
import { sha256, stableSha } from '../build/eod-write.js';
import { CONFIG, CONFIG_PATH, DAY, WEEK } from './journals-fixture.mjs';

const day = () => parseJournal(CONFIG, DEFAULT_JOURNAL.day, 'day', 'Notes');
const week = () => parseJournal(CONFIG, DEFAULT_JOURNAL.week, 'week', 'Notes');

test('the real config shape parses: folder, name, template and field names come from the file', () => {
  assert.deepEqual(day(), { name: '☀️Periodic daily', type: 'day', dateFormat: 'YYYY-MM-DD', folder: '500 ♽ Cycles/520 🌄 Days/{{date:YYYY}}', nameTemplate: '{{date}}',
    template: '900 📐Templates/910 File Templates/🌄 New Day.md', dateField: 'journal-date', startDateField: 'journal-start-date', endDateField: 'journal-end-date', addStartDate: false, addEndDate: false });
  const w = week();
  assert.equal(w.dateFormat, 'GGGG-[W]ww'); assert.equal(w.folder, '500 ♽ Cycles/530 🗓 Weeks');
  assert.equal(w.template, '900 📐Templates/910 File Templates/🗓 New Week.md'); assert.deepEqual([w.addStartDate, w.addEndDate], [true, true]);
});

test('config problems say what to fix', () => {
  assert.throws(() => parseJournal(null, 'x', 'day', 'Notes'), /No Journals config at \.obsidian\/plugins\/journals\/data\.json in vault "Notes"/);
  assert.throws(() => parseJournal('{nope', 'x', 'day', 'Notes'), /not valid JSON/);
  assert.throws(() => parseJournal(CONFIG, 'Nope', 'day', 'Notes'), /no journal "Nope" \(it has: ☀️Periodic daily, ☀️Periodic weekly\).*--journal or OFO_JOURNAL_DAILY/);
  assert.throws(() => parseJournal(CONFIG, DEFAULT_JOURNAL.week, 'day', 'Notes'), /writes week notes, not day notes/);
  const bad = JSON.parse(CONFIG); for (const j of Object.values(bad.journals)) delete j.templates;
  assert.throws(() => parseJournal(JSON.stringify(bad), DEFAULT_JOURNAL.day, 'day', 'Notes'), /no template for the journal/);
  assert.throws(() => loadJournal({ read: () => null }, DEFAULT_JOURNAL.day, 'day', 'Notes'), /No Journals config/);
});

test('the journal is chosen by flag, then environment, then the default', () => {
  assert.equal(journalName('day', undefined, {}), '☀️Periodic daily');
  assert.equal(journalName('week', undefined, {}), '☀️Periodic weekly');
  assert.equal(journalName('day', undefined, { OFO_JOURNAL_DAILY: 'Mine' }), 'Mine');
  assert.equal(journalName('day', 'Flag', { OFO_JOURNAL_DAILY: 'Mine' }), 'Flag');
  assert.equal(journalName('week', undefined, { OFO_JOURNAL_DAILY: 'Mine' }), '☀️Periodic weekly');
});

test('note paths: day folder by year, week by ISO week, across year edges', () => {
  const d = (s) => journalNotePath(day(), dayPeriod(s)), w = (s) => journalNotePath(week(), isoWeekRange(s));
  assert.equal(d('2026-12-20'), '500 ♽ Cycles/520 🌄 Days/2026/2026-12-20.md');
  assert.equal(d('2027-01-01'), '500 ♽ Cycles/520 🌄 Days/2027/2027-01-01.md');
  assert.equal(w('2026-W51'), '500 ♽ Cycles/530 🗓 Weeks/2026-W51.md');
  assert.equal(w('2026-W53'), '500 ♽ Cycles/530 🗓 Weeks/2026-W53.md');
  assert.equal(w('2027-W01'), '500 ♽ Cycles/530 🗓 Weeks/2027-W01.md');
  assert.equal(w('2025-W01'), '500 ♽ Cycles/530 🗓 Weeks/2025-W01.md'); // Monday 2024-12-30: the ISO year, not the calendar year
  assert.equal(d('2026-12-20'), DAY('2026-12-20')); assert.equal(w('2026-W51'), WEEK('2026-W51'));
});

test('formats: moment tokens, [literals], ISO week tokens', () => {
  assert.equal(formatDate('2026-12-20', 'dddd MMMM Do, YYYY'), 'Sunday December 20th, 2026');
  assert.equal(formatDate('2026-03-01', 'ddd D MMM YY [Q]Q'), 'Sun 1 Mar 26 Q1');
  assert.equal(formatDate('2026-12-28', 'GGGG-[W]ww'), '2026-W53');
  assert.equal(formatDate('2027-01-04', 'GGGG-[W]WW'), '2027-W01');
  assert.equal(formatDate('2026-02-12', 'YYYY-MM[|]MMMM'), '2026-02|February');
  assert.equal(formatDate('2026-12-22', 'Do'), '22nd'); assert.equal(formatDate('2026-12-23', 'Do'), '23rd'); assert.equal(formatDate('2026-12-11', 'Do'), '11th');
});

test('variables: date uses the journal format, start/end use theirs, unknown ones stay', () => {
  const p = isoWeekRange('2026-W53');
  assert.equal(renderVars('{{date}} {{date:YYYY[Q]Q}} {{start_date:YYYY-MM-DD}} {{end_date:YYYY-MM-DD}} {{journal_name}} {{relative_date}}', week(), p),
    '2026-W53 2026Q4 2026-12-28 2027-01-03 ☀️Periodic weekly {{relative_date}}');
  assert.equal(renderVars('{{date}}', day(), dayPeriod('2027-01-01')), '2027-01-01');
});

const NOTE = '---\naliases:\n  - 🗓 {{date}}\nYear: "[[{{date:YYYY}}]]"\nMonth: "[[{{date:YYYY-MM[|]MMMM}}]]"\njournal-start-date: "{{start_date:YYYY-MM-DD}}"\nwins: []\n---\n# 🗓 {{date}}\n';

test('applyJournal: journal key and date field; start/end only when the journal asks; {{date}} in aliases and heading', () => {
  const w = applyJournal(NOTE, week(), isoWeekRange('2026-W53'));
  for (const l of ['journal: ☀️Periodic weekly', 'journal-date: 2026-12-28', 'journal-start-date: 2026-12-28', 'journal-end-date: 2027-01-03', '  - 🗓 2026-W53', 'Year: "[[2026]]"', 'Month: "[[2026-12|December]]"']) assert.ok(w.includes(l + '\n'), l);
  assert.ok(w.endsWith('# 🗓 2026-W53\n') && !w.includes('{{'));
  const d = applyJournal('---\nwins: []\n---\n', day(), dayPeriod('2026-12-20'));
  assert.equal(d, '---\nwins: []\njournal: ☀️Periodic daily\njournal-date: 2026-12-20\n---\n');
  assert.ok(!d.includes('journal-start-date') && !d.includes('journal-end-date'));
  const flags = { ...day(), addStartDate: true };
  assert.ok(applyJournal('---\n---\n', flags, dayPeriod('2026-12-20')).includes('journal-start-date: 2026-12-20\n'));
  assert.equal(applyJournal(applyJournal(NOTE, week(), isoWeekRange('2026-W53')), week(), isoWeekRange('2026-W53')), w, 'idempotent');
  assert.ok(applyJournal('---\n---\n', { ...day(), name: 'a: b' }, dayPeriod('2026-12-20')).includes('journal: "a: b"\n'));
});

// --- through the writers, against an in-memory vault ---
function vault(tpl) {
  const files = {}, made = [];
  return { files, made,
    read: (n) => (n === CONFIG_PATH ? CONFIG : files[n] ?? null),
    apply(n, c, { base }) { if (sha256(files[n]) !== base && stableSha(files[n]) !== base) throw new Error('drift'); files[n] = c; },
    createFromTemplate(n, t) { made.push([n, t]); files[n] = tpl; } };
}
const DAYTPL = '---\naliases:\n- Sunday\nWeek: "[[2026-W51]]"\nMonth: "[[2026-12|December]]"\nQuarter: "[[2026Q4]]"\nYear: "[[2026]]"\nfileClass: journal\njournal: ☀️Periodic daily\nwins: []\n---\n# 🌎 x\n[[2026-12-21|Yesterday]] <=> [[2026-12-23|Tomorrow]]\n';

test('writeDay --create: Journals path and template, journal-date set, Month/Quarter/Year from the date, rerun writes nothing', () => {
  const io = vault(DAYTPL);
  const rec = buildRecord('2027-01-01', { tasks: [] });
  const r = writeDay(io, rec, { create: true, vault: 'Notes' });
  assert.equal(r.note, DAY('2027-01-01')); assert.deepEqual(io.made, [[DAY('2027-01-01'), '900 📐Templates/910 File Templates/🌄 New Day.md']]);
  const t = io.files[DAY('2027-01-01')];
  assert.equal(t.match(/^journal: /gm).length, 1);
  for (const l of ['journal-date: 2027-01-01', 'Month: "[[2027-01|January]]"', 'Quarter: "[[2027Q1]]"', 'Year: "[[2027]]"']) assert.ok(t.includes(l + '\n'), l);
  assert.ok(!t.includes('journal-start-date') && !t.includes('journal-end-date'));
  assert.ok(t.includes('[[2026-12-31|Yesterday]] <=> [[2027-01-02|Tomorrow]]'));
  const again = writeDay(io, rec, { create: true, vault: 'Notes' });
  assert.deepEqual([again.created, again.wrote], [false, []]); assert.equal(io.made.length, 1);
});

test('writeWeek --create across 2026-W53 and 2027-W01: path, key set, rerun writes nothing', () => {
  for (const [wk, start, end] of [['2026-W53', '2026-12-28', '2027-01-03'], ['2027-W01', '2027-01-04', '2027-01-10']]) {
    const io = vault(NOTE);
    const rec = buildWeekRecord(wk, { ...isoWeekRange(wk), source: 'iso-week' }, { tasks: [] });
    const r = writeWeek(io, rec, { vault: 'Notes', create: true });
    assert.equal(r.note, WEEK(wk));
    const t = io.files[WEEK(wk)];
    for (const l of ['journal: ☀️Periodic weekly', `journal-date: ${start}`, `journal-start-date: ${start}`, `journal-end-date: ${end}`, `  - 🗓 ${wk}`]) assert.ok(t.includes(l + '\n'), l);
    const again = writeWeek(io, rec, { vault: 'Notes', create: true });
    assert.deepEqual([again.created, again.wrote], [false, []]);
  }
});

test('a custom journal name is honoured, and a missing config is a clear error before anything is made', () => {
  const io = vault(DAYTPL);
  assert.throws(() => writeDay(io, buildRecord('2026-12-20', { tasks: [] }), { create: true, vault: 'Notes', journal: 'Other' }), /no journal "Other"/);
  const bare = { ...io, read: () => null };
  assert.throws(() => writeDay(bare, buildRecord('2026-12-20', { tasks: [] }), { create: true, vault: 'Notes' }), /No Journals config/);
  assert.throws(() => writeWeek(bare, buildWeekRecord('2026-W51', { ...isoWeekRange('2026-W51'), source: 'iso-week' }, { tasks: [] }), { vault: 'Notes', create: true }), /No Journals config/);
  assert.equal(io.made.length, 0);
});
