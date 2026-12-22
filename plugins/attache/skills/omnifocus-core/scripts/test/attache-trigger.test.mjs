// Run: node --test test/attache-trigger.test.mjs
// scripts/attache-trigger against a fake plugin cache and a fake ofo: version pick (13.10 beats 13.9), the exact
// command per subcommand, VAULT_WRITE, ATTACHE_OFO, and the one-line result (success / up to date / failure; always exit 0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const trigger = join(dirname(fileURLToPath(import.meta.url)), '..', 'attache-trigger');
const exe = (p, body) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, body); chmodSync(p, 0o755); };

/** A fake ~/.claude/plugins/cache/totally-tools with these attache and archivist versions; every fake ofo logs its argv and VAULT_WRITE. */
function fakeCache(attache, archivist, ofoBody) {
  const root = mkdtempSync(join(tmpdir(), 'trigger-'));
  const cache = join(root, 'cache');
  for (const v of attache) exe(join(cache, 'attache', v, 'skills/omnifocus-core/scripts/ofo'),
    `#!/bin/sh\necho "${v} $* VW=$VAULT_WRITE" >> "${root}/log"\n${ofoBody}\n`);
  for (const v of archivist) exe(join(cache, 'archivist', v, 'bin/vault-write'), '#!/bin/sh\n');
  mkdirSync(join(root, 'home'), { recursive: true });
  return { root, cache, home: join(root, 'home'), log: () => (existsSync(join(root, 'log')) ? readFileSync(join(root, 'log'), 'utf8') : '') };
}
// A bare PATH (node + system dirs): a vault-write that the developer's own shell puts on PATH must not leak in.
const BARE_PATH = `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`;
const run = (c, args, env = {}) =>
  spawnSync(trigger, args, { encoding: 'utf8', env: { PATH: BARE_PATH, HOME: c.home, ATTACHE_CACHE: c.cache, TMPDIR: c.root, ...env } });
const DONE = `echo '{"success":true,"vault":"Notes","note":"500 ♽ Cycles/520 🌄 Days/2026/2026-12-22.md","created":false,"wrote":["frontmatter","section"]}'`;

test('--resolve picks the newest version by number: 13.10.0 over 13.9.0 and 13.2.0; archivist 2.10.0 over 2.8.1', () => {
  const c = fakeCache(['13.9.0', '13.10.0', '13.2.0'], ['2.8.1', '2.10.0'], DONE);
  const r = run(c, ['--resolve']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`ofo=${c.cache}/attache/13\\.10\\.0/skills/omnifocus-core/scripts/ofo\\n`));
  assert.match(r.stdout, new RegExp(`vault-write=${c.cache}/archivist/2\\.10\\.0/bin/vault-write\\n`));
  assert.match(r.stdout, /node=\S+\n/);
  assert.equal(c.log(), '', '--resolve runs nothing');
});

test('a dir without ofo is skipped: the newest dir that has it wins', () => {
  const c = fakeCache(['13.9.0'], [], DONE);
  mkdirSync(join(c.cache, 'attache', '13.11.0'), { recursive: true });
  assert.match(run(c, ['--resolve']).stdout, /attache\/13\.9\.0\/skills/);
});

test('ATTACHE_OFO and VAULT_WRITE override the cache', () => {
  const c = fakeCache(['13.9.0'], ['2.8.1'], DONE);
  const mine = join(c.root, 'my-ofo'); exe(mine, '#!/bin/sh\necho "mine $*" >> "' + c.root + '/log"\n' + DONE + '\n');
  const r = run(c, ['end-of-day'], { ATTACHE_OFO: mine, VAULT_WRITE: '/x/vault-write' });
  assert.equal(r.status, 0);
  assert.match(c.log(), /^mine end-of-day /);
  assert.match(run(c, ['--resolve'], { ATTACHE_OFO: mine, VAULT_WRITE: '/x/vault-write' }).stdout, /ofo=.*my-ofo\n[^]*vault-write=\/x\/vault-write/);
});

test('end-of-day runs the one command with the cache vault-write; one line, exit 0', () => {
  const c = fakeCache(['13.10.0'], ['2.8.1'], DONE);
  const r = run(c, ['end-of-day']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'End of day: wrote frontmatter + section → 2026-12-22.md\n');
  assert.equal(c.log(), `13.10.0 end-of-day --vault Notes --summarize --keep-summary --write --create VW=${c.cache}/archivist/2.8.1/bin/vault-write\n`);
});

test('weekly-review runs ofo weekly-review --vault Notes --write (never --create)', () => {
  const c = fakeCache(['13.10.0'], ['2.8.1'], DONE);
  const r = run(c, ['weekly-review']);
  assert.match(r.stdout, /^Weekly review: wrote /);
  assert.match(c.log(), /^13\.10\.0 weekly-review --vault Notes --write VW=/);
  assert.ok(!c.log().includes('--create'));
});

test('nothing to write is "already up to date"; a created note says so', () => {
  const up = fakeCache(['13.10.0'], [], `echo '{"success":true,"note":"a/2026-12-22.md","created":false,"wrote":["nothing: already up to date"]}'`);
  assert.equal(run(up, ['end-of-day']).stdout, 'End of day: already up to date → 2026-12-22.md\n');
  const made = fakeCache(['13.10.0'], [], `echo '{"success":true,"note":"a/2026-12-22.md","created":true,"wrote":["frontmatter+section"]}'`);
  assert.equal(run(made, ['end-of-day']).stdout, 'End of day: note created, wrote frontmatter+section → 2026-12-22.md\n');
});

test('failure: ofo exits 1 with {success:false,error} on stderr -> one "failed:" line, exit 0', () => {
  const c = fakeCache(['13.10.0'], [], `echo '{"success":false,"error":"The weekly note W52 does not exist in vault \\"Notes\\"."}' >&2; exit 1`);
  const r = run(c, ['weekly-review']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'Weekly review failed: The weekly note W52 does not exist in vault "Notes".\n');
});

test('failure without JSON (crash) and success:false on stdout are still one line', () => {
  const crash = fakeCache(['13.10.0'], [], 'echo "boom: no OmniFocus" >&2; exit 3');
  assert.equal(run(crash, ['end-of-day']).stdout, 'End of day failed: boom: no OmniFocus\n');
  const soft = fakeCache(['13.10.0'], [], `echo '{"success":false,"error":"plug-in too old"}'`);
  assert.equal(run(soft, ['end-of-day']).stdout, 'End of day failed: plug-in too old\n');
});

test('no ofo in the cache, and an unknown subcommand: a line, exit 0', () => {
  const c = fakeCache([], [], DONE);
  const r = run(c, ['end-of-day']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^End of day failed: ofo not found/);
  const u = run(c, ['bogus']);
  assert.equal(u.status, 0);
  assert.match(u.stdout, /usage: end-of-day \| weekly-review \| --resolve/);
});
