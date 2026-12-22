// Run: node --test test/end-of-day-write.test.mjs  (after `npm run build:cli`)
// The write flow against an in-memory note, and (when vault-write is on PATH) against the real vault-write in a throwaway vault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRecord, sectionBounds, SECTION_HEADING } from '../build/eod.js';
import { writeDay, dailyNotePath, fixNewDay, sha256 } from '../build/eod-write.js';

const at = (h, m) => new Date(2026, 11, 20, h, m).toISOString();
const task = (id, project, h, m, name = 'Task ' + id) => ({ id, name, project, completionDate: at(h, m), tags: [], repeating: false });
const REC = buildRecord('2026-12-20', { tasks: [task('a1', 'Alpha, Inc', 9, 5), task('a2', 'Alpha, Inc', 9, 6), task('b1', 'Beta', 8, 0)], projects: [], droppedTasks: [], droppedProjects: [] });
const NOTE = '---\ntags:\n- x\njournal-date: 2026-12-20\nwins: []\n---\n# T\n\n## Notes\n\n---\n## 🌒 Evening Wind Down\n---\n\n# Summary 🏁\n> [!Summary] `=this.wins`\n';
const PATH = dailyNotePath('2026-12-20');

// A stand-in for vault-write: whole-file or section replace, refuses a stale base.
function memoryIO(files) {
  const calls = [];
  return {
    calls, files,
    read: (n) => files[n] ?? null,
    apply(n, content, { base, section }) {
      if (sha256(files[n]) !== base) throw new Error('drift');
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
  const t = io.files[dailyNotePath('2026-03-05')];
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
