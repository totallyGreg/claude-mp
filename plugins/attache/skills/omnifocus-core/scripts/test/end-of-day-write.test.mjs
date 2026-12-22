// Run: node --test test/end-of-day-write.test.mjs  (after `npm run build:cli`)
// The write flow against an in-memory note, and (when vault-write is on PATH) against the real vault-write in a throwaway vault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRecord, sectionBounds, SECTION_HEADING } from '../build/eod.js';
import { writeDay, fixNewDay, sha256, stableSha, previewDay, introducedLint, lintHeader } from '../build/eod-write.js';
import { renderSection, renderKeys } from '../build/eod.js';
import { CONFIG, CONFIG_PATH, DAY } from './journals-fixture.mjs';

const at = (h, m) => new Date(2026, 11, 20, h, m).toISOString();
const task = (id, project, h, m, name = 'Task ' + id) => ({ id, name, project, completionDate: at(h, m), tags: [], repeating: false });
const REC = buildRecord('2026-12-20', { tasks: [task('a1', 'Alpha, Inc', 9, 5), task('a2', 'Alpha, Inc', 9, 6), task('b1', 'Beta', 8, 0)], projects: [], droppedTasks: [], droppedProjects: [] });
const NOTE = '---\ntags:\n- x\njournal-date: 2026-12-20\nwins: []\n---\n# T\n\n## Notes\n\n---\n## 🌒 Evening Wind Down\n---\n\n# Summary 🏁\n> [!Summary] `=this.wins`\n';
const PATH = DAY('2026-12-20');

// A stand-in for vault-write: whole-file or section replace, refuses a stale base.
function memoryIO(files) {
  const calls = [];
  return {
    calls, files,
    read: (n) => (n === CONFIG_PATH ? CONFIG : files[n] ?? null),
    apply(n, content, { base, section }) {
      if (sha256(files[n]) !== base && stableSha(files[n]) !== base) throw new Error('vault-write apply failed: {"error": "drift: changed since --base"}');
      if (section) {
        const lines = files[n].split('\n'); const b = sectionBounds(files[n], section);
        const rep = content.endsWith('\n') ? content.slice(0, -1) : content;
        files[n] = [...lines.slice(0, b.start), ...rep.split('\n'), ...(b.end < lines.length ? [''] : []), ...lines.slice(b.end)].join('\n');
      } else files[n] = content;
      calls.push({ n, section: section ?? null });
    },
    createFromTemplate(n) { files[n] = NOTE; },
  };
}

test('a missing note fails clearly without --create', () => {
  assert.throws(() => writeDay(memoryIO({}), REC, { create: false, vault: 'Notes' }), /does not exist in vault "Notes".*--create/);
});

test('write twice: one copy of every key and the section; second run writes nothing', () => {
  const io = memoryIO({ [PATH]: NOTE });
  const first = writeDay(io, REC, { create: false, vault: 'Notes' });
  assert.deepEqual(first.wrote, ['frontmatter', 'section']);
  assert.equal(io.calls.length, 1, 'one guarded write per run');
  const after1 = io.files[PATH];
  const second = writeDay(io, REC, { create: false, vault: 'Notes' });
  assert.deepEqual(second.wrote, []);
  assert.equal(io.files[PATH], after1);
  for (const k of ['wins:', 'completed_count:', 'projects_completed:', 'dropped_count:', 'projects_dropped_count:']) assert.equal(after1.split('\n').filter((l) => l.startsWith(k)).length, 1, k);
  assert.equal(after1.split(SECTION_HEADING).length, 2);
  assert.ok(after1.includes('  - "Alpha, Inc · 2 tasks"') && after1.includes('**Alpha, Inc (2)**') && after1.includes('# Summary 🏁'));
});

test('human content in Summary, Ran overnight, Needs you tomorrow and Usage survives a rerun', () => {
  const io = memoryIO({ [PATH]: NOTE });
  writeDay(io, REC, { create: false, vault: 'Notes' });
  io.files[PATH] = io.files[PATH]
    .replace('> [!ai]- Summary\n> none yet', '> [!ai]- Summary · by: me\n> Good day.')
    .replace('### Ran overnight\nnone', '### Ran overnight\nBackup at 3am')
    .replace('### Usage\nnone', '### Usage\n40k tokens');
  const rec2 = buildRecord('2026-12-20', { tasks: [task('z', 'Zed', 20, 0)], projects: [], droppedTasks: [], droppedProjects: [] });
  const r = writeDay(io, rec2, { create: false, vault: 'Notes' });
  assert.deepEqual(r.wrote, ['frontmatter', 'section']);
  const t = io.files[PATH];
  assert.ok(t.includes('> Good day.') && t.includes('Backup at 3am') && t.includes('40k tokens') && !t.includes('none yet'));
  assert.ok(t.includes('**Zed (1)**') && !t.includes('Alpha, Inc (2)'));
  assert.ok(t.includes('# Summary 🏁'));
});

test('a note without the section gets it at the end, written once', () => {
  const io = memoryIO({ [PATH]: '---\nwins: []\n---\n# T\n' });
  const r = writeDay(io, REC, { create: false, vault: 'Notes' });
  assert.deepEqual(r.wrote, ['frontmatter+section']);
  assert.ok(io.files[PATH].endsWith('### Usage\nnone\n'));
  assert.deepEqual(writeDay(io, REC, { create: false, vault: 'Notes' }).wrote, []);
});

test('--create makes the note and fixes the template dates for a past day', () => {
  const tpl = NOTE.replace('journal-date: 2026-12-20\n', 'Month: "[[2026-12|December]]"\nQuarter: "[[2026Q4]]"\nYear: "[[2026]]"\n').replace('# T\n', '# T\n[[2026-12-21|Yesterday]] <=> [[2026-12-23|Tomorrow]]\n');
  const io = memoryIO({}); io.createFromTemplate = (n) => { io.files[n] = tpl; };
  const rec = buildRecord('2026-03-05', { tasks: [] });
  const r = writeDay(io, rec, { create: true, vault: 'Notes' });
  const t = io.files[DAY('2026-03-05')];
  assert.equal(r.created, true);
  assert.ok(t.includes('journal-date: 2026-03-05') && t.includes('Month: "[[2026-03|March]]"') && t.includes('Quarter: "[[2026Q1]]"') && t.includes('Year: "[[2026]]"'));
  assert.ok(t.includes('[[2026-03-04|Yesterday]] <=> [[2026-03-06|Tomorrow]]'));
  assert.equal(fixNewDay(fixNewDay(t, '2026-03-05'), '2026-03-05'), t);
});

// --- real vault-write in a throwaway git vault (skipped when it is not installed) ---
const hasVW = spawnSync('vault-write', ['--help']).status === 0;
test('real vault-write: two writes leave one copy; commas in names; section replaced, rest untouched', { skip: !hasVW }, () => {
  const root = mkdtempSync(join(tmpdir(), 'eod-vault-'));
  const dir = join(root, '500 ♽ Cycles', '520 🌄 Days', '2026');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '2026-12-20.md'), NOTE);
  mkdirSync(join(root, '.obsidian/plugins/journals'), { recursive: true }); writeFileSync(join(root, CONFIG_PATH), CONFIG);
  writeFileSync(join(root, 'local.md'), `vault_path: ${root}\ncurator_write_zones: 500 ♽ Cycles\n`);
  const env = { ...process.env, ARCHIVIST_LOCAL_MD: join(root, 'local.md'), XDG_STATE_HOME: join(root, 'state'),
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'ignore', env });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'init');
  const io = {
    read: (n) => (existsSync(join(root, n)) ? readFileSync(join(root, n), 'utf-8') : null),
    apply(n, content, { base, section }) {
      writeFileSync(join(root, 'in.md'), content);
      const r = spawnSync('vault-write', ['apply', n, '--from', join(root, 'in.md'), '--base', base, ...(section ? ['--section', section] : [])], { env, encoding: 'utf-8' });
      if (r.status !== 0) throw new Error(r.stdout + r.stderr);
    },
    createFromTemplate() { throw new Error('unused'); },
  };
  assert.deepEqual(writeDay(io, REC, { create: false, vault: 'x' }).wrote, ['frontmatter', 'section']);
  const once = readFileSync(join(dir, '2026-12-20.md'), 'utf-8');
  assert.deepEqual(writeDay(io, REC, { create: false, vault: 'x' }).wrote, []);
  assert.equal(readFileSync(join(dir, '2026-12-20.md'), 'utf-8'), once);
  assert.equal(once.split('completed_count:').length, 2);
  assert.ok(once.includes('  - "Alpha, Inc · 2 tasks"') && once.includes('# Summary 🏁\n> [!Summary]'));
});

// --- markdown-sensitive names ---
const NASTY = [
  'S85 step 3: abctl abs <METHOD> <path>', 'fix [x] and [[link]]', 'a|b|c', '#tag first', 'see #42 and a#b', '*bold* and **more** _it_ snake_case',
  'C:\\dir\\', 'trailing slash \\', 'price $5 and $10', 'a ~~b~~ ==c== %%d%%', 'R&amp;D &#35; & more', 'it`s odd <X>', 'run `<keep>` and <drop> <a href="x">',
  '<https://example.com> auto', '1 < 2 > 0', '![img](x) [^1]', '`=evil()` code', 'tab\there   spaces',
];
const nastyRec = (names) => buildRecord('2026-12-20', { tasks: names.map((n, i) => task('n' + i, n, 9, i, n)), projects: [], droppedTasks: [], droppedProjects: [] });

test('the backfill form: <…> spans in a name are wrapped in backticks', () => {
  const sec = renderSection(nastyRec(['S85 step 3: abctl abs <METHOD> <path>']), null);
  assert.ok(sec.includes('[S85 step 3: abctl abs `<METHOD>` `<path>`](omnifocus:///task/n0)'), sec);
});

test('rendering the same record twice gives identical text, escaped names included', () => {
  const rec = nastyRec(NASTY);
  const once = renderSection(rec, null);
  assert.equal(renderSection(rec, once), once);
  const io = memoryIO({ [PATH]: NOTE });
  writeDay(io, rec, { create: false, vault: 'x' });
  assert.deepEqual(writeDay(io, rec, { create: false, vault: 'x' }).wrote, []);
});

test('no name is read as markup: escapes cover [ ] | # * _ $ ~ = % & \\ ` <', () => {
  const sec = renderSection(nastyRec(['a [x] b|c #d *e* f_ $g ~~h~~ ==i== %%j%% &amp; k\\ `l']), null);
  const line = sec.split('\n').find((l) => l.startsWith('- '));
  assert.ok(line.includes('a \\[x\\] b\\|c \\#d \\*e\\* f\\_ \\$g \\~\\~h\\~\\~ \\=\\=i\\=\\= \\%\\%j\\%\\% \\&amp; k\\\\ &#96;l'), line);
  assert.ok(renderSection(nastyRec(['snake_case_name v1.2_x']), null).includes('[snake_case_name v1.2_x]'));
});

test('project group headings and YAML strings take the same names', () => {
  const rec = buildRecord('2026-12-20', { tasks: [task('p', '<P> *x*', 9, 0, 't')], projects: [{ id: 'pp', name: 'Proj "q" \\ <Z>', completionDate: at(10, 0) }], droppedTasks: [], droppedProjects: [] });
  const sec = renderSection(rec, null);
  assert.ok(sec.includes('**`<P>` \\*x\\* (1)**'), sec);
  const keys = renderKeys(rec);
  assert.ok(keys.includes('  - "<P> *x* · 1 task"') && keys.includes('  - "2026-12-20 · Proj \\"q\\" \\\\ <Z>"'), keys);
});

const hasVWc = spawnSync('vault-write', ['--help']).status === 0;
test('every nasty name passes the real vault-write lint (check), as a bullet and as a heading', { skip: !hasVWc }, () => {
  const root = mkdtempSync(join(tmpdir(), 'eod-lint-'));
  for (const name of NASTY) {
    const rec = nastyRec([name]);
    const f = join(root, 'n.md');
    writeFileSync(f, '---\nwins: []\n---\n# T\n\n' + renderSection(rec, null));
    const r = spawnSync('vault-write', ['check', f], { encoding: 'utf-8' });
    assert.equal(r.status, 0, name + ' -> ' + r.stdout);
  }
});

// --- one write lands, even when Obsidian touches date modified ---
const STAMPED = NOTE.replace('journal-date: 2026-12-20\n', 'journal-date: 2026-12-20\ndate modified: 2026-12-20T08:00:00+01:00\n');
const bump = (t) => t.replace(/^date modified:.*$/m, 'date modified: 2026-12-20T23:59:59+01:00');

test('a date-modified bump after the read does not refuse the write: one call, one run', () => {
  const io = memoryIO({ [PATH]: STAMPED });
  const read = io.read; let first = true;
  io.read = (n) => { const t = read(n); if (first && n === PATH) { first = false; io.files[n] = bump(io.files[n]); } return t; }; // Obsidian saves right after our read
  const r = writeDay(io, REC, { create: false, vault: 'x' });
  assert.deepEqual(r.wrote, ['frontmatter', 'section']);
  assert.equal(io.calls.length, 1);
  assert.ok(io.files[PATH].includes('### Closed today'));
});

test('a real drift is retried once from the fresh text, keeping the human edit; a second drift is an error', () => {
  const io = memoryIO({ [PATH]: NOTE });
  const apply = io.apply; let n = 0;
  io.apply = (p, c, o) => { if (n++ === 0) io.files[p] = io.files[p].replace('# T', '# T\nhuman edit'); apply(p, c, o); };
  const r = writeDay(io, REC, { create: false, vault: 'x' });
  assert.deepEqual(r.wrote, ['frontmatter', 'section']);
  assert.ok(io.files[PATH].includes('human edit') && io.files[PATH].includes('### Closed today'));
  const io2 = memoryIO({ [PATH]: NOTE }); const a2 = io2.apply;
  io2.apply = (p, c, o) => { io2.files[p] += '\nmore ' + Math.random(); a2(p, c, o); };
  assert.throws(() => writeDay(io2, REC, { create: false, vault: 'x' }), /drift/);
  const io3 = memoryIO({ [PATH]: NOTE }); io3.apply = () => { throw new Error('vault-write refused: lint'); };
  assert.throws(() => writeDay(io3, REC, { create: false, vault: 'x' }), /lint/);
});

test('real vault-write with a Linter date-modified rule: the first run lands, the second is a no-op', { skip: !hasVW }, () => {
  const root = mkdtempSync(join(tmpdir(), 'eod-vault-'));
  const dir = join(root, '500 ♽ Cycles', '520 🌄 Days', '2026');
  mkdirSync(dir, { recursive: true }); mkdirSync(join(root, '.obsidian/plugins/obsidian-linter'), { recursive: true });
  writeFileSync(join(root, '.obsidian/plugins/obsidian-linter/data.json'), JSON.stringify({ ruleConfigs: { 'yaml-timestamp': { enabled: true, 'date-modified': true, format: 'YYYY-MM-DDTHH:mm:ssZ' } } }));
  writeFileSync(join(dir, '2026-12-20.md'), STAMPED);
  mkdirSync(join(root, '.obsidian/plugins/journals'), { recursive: true }); writeFileSync(join(root, CONFIG_PATH), CONFIG);
  writeFileSync(join(root, 'local.md'), `vault_path: ${root}\ncurator_write_zones: 500 ♽ Cycles\n`);
  const env = { ...process.env, ARCHIVIST_LOCAL_MD: join(root, 'local.md'), XDG_STATE_HOME: join(root, 'state'),
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'ignore', env });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'init');
  const file = join(dir, '2026-12-20.md');
  let applies = 0;
  const io = {
    read: (n) => (existsSync(join(root, n)) ? readFileSync(join(root, n), 'utf-8') : null),
    apply(n, content, { base }) {
      applies++;
      writeFileSync(join(root, 'in.md'), content);
      const r = spawnSync('vault-write', ['apply', n, '--from', join(root, 'in.md'), '--base', base], { env, encoding: 'utf-8' });
      if (r.status !== 0) throw new Error(r.stdout + r.stderr);
    },
    createFromTemplate() { throw new Error('unused'); },
  };
  writeFileSync(file, bump(readFileSync(file, 'utf-8'))); // Obsidian saved after the note was last read elsewhere
  // YAML strings keep names verbatim (quoted), so a Dataview-style `=…` code span in a project name is left out here
  const rec = nastyRec(NASTY.filter((n) => !n.includes('`=')));
  assert.deepEqual(writeDay(io, rec, { create: false, vault: 'x' }).wrote, ['frontmatter', 'section']);
  assert.equal(applies, 1);
  const once = readFileSync(file, 'utf-8');
  assert.ok(once.includes('`<METHOD>`') && !/date modified: 2026-12-20T(08|23)/.test(once), 'vault-write restamped date modified');
  // Obsidian bumps date modified again, then a rerun: nothing to write
  writeFileSync(file, once.replace(/^date modified:.*$/m, 'date modified: 2026-12-21T00:00:00+01:00'));
  assert.deepEqual(writeDay(io, rec, { create: false, vault: 'x' }).wrote, []);
  assert.equal(applies, 1);
});

// --- --print shows the guard's lint verdict ---
test('--print lint: only errors the write would introduce, listed at the top', () => {
  const io = { lint: (_n, c) => (c.includes('BAD') ? ['line 3: <A> renders as an HTML tag', 'line 9: <OLD> renders as an HTML tag'] : c.includes('OLD') ? ['line 2: <OLD> renders as an HTML tag'] : []) };
  assert.deepEqual(introducedLint(io, 'n.md', 'OLD', 'BAD OLD'), ['line 3: <A> renders as an HTML tag']);
  assert.deepEqual(introducedLint(io, 'n.md', null, 'fine'), []);
  assert.deepEqual(introducedLint({}, 'n.md', null, 'BAD'), []);
  assert.equal(lintHeader([]), '');
  assert.match(lintHeader(['line 3: x']), /^LINT ERRORS \(vault-write would refuse --write\):\n  - line 3: x\n\n$/);
});

test('--print preview is the note --write leaves, and lints clean with the real vault-write for a nasty name', { skip: !hasVWc }, () => {
  const rec = nastyRec(NASTY.filter((n) => !n.includes('`=')));
  const dir = mkdtempSync(join(tmpdir(), 'eod-prev-'));
  const io = { lint(_n, c) { const f = join(dir, 'p.md'); writeFileSync(f, c); const r = spawnSync('vault-write', ['check', f], { encoding: 'utf-8' }); return r.status === 0 ? [] : (JSON.parse(r.stdout).errors ?? [r.stdout]); } };
  assert.deepEqual(introducedLint(io, PATH, NOTE, previewDay(NOTE, rec)), []);
  assert.deepEqual(introducedLint(io, PATH, null, previewDay(null, rec)), []);
  const mio = memoryIO({ [PATH]: NOTE }); writeDay(mio, rec, { create: false, vault: 'x' });
  assert.equal(previewDay(NOTE, rec), mio.files[PATH]);
});
