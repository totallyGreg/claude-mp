// Run: node --test test/attache-trigger-stub.test.mjs
// scripts/attache-trigger-stub (the file `ofo trigger-install` puts at ~/.local/bin/attache-trigger) against a fake plugin
// cache: which Attache it picks (env > settings file > newest in the cache, 13.10 > 13.9), that it execs THAT version's
// launcher with the same arguments, and that a missing launcher is one "failed:" line with exit 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stubSrc = join(dirname(fileURLToPath(import.meta.url)), '..', 'attache-trigger-stub');
const exe = (p, body) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, body); chmodSync(p, 0o755); };
const REL = 'skills/omnifocus-core/scripts';

/** A fake HOME with the stub installed, and a fake cache whose launchers log "<version> <args>"; `launcherless` versions have an ofo only. */
function fake(versions, launcherless = []) {
  const root = mkdtempSync(join(tmpdir(), 'stub-'));
  const home = join(root, 'home'), cache = join(root, 'cache');
  const stub = join(home, '.local', 'bin', 'attache-trigger');
  mkdirSync(dirname(stub), { recursive: true }); copyFileSync(stubSrc, stub); chmodSync(stub, 0o755);
  for (const v of versions) {
    exe(join(cache, 'attache', v, REL, 'attache-trigger'), `#!/bin/sh\necho "${v} $*" >> "${root}/log"\necho "ran ${v} $*"\n`);
    writeFileSync(join(cache, 'attache', v, REL, 'ofo'), '');
    mkdirSync(join(cache, 'attache', v, '.claude-plugin'), { recursive: true });
    writeFileSync(join(cache, 'attache', v, '.claude-plugin', 'plugin.json'), `{\n  "name": "attache",\n  "version": "${v}"\n}\n`);
    writeFileSync(join(cache, 'attache', v, REL, 'attache-trigger-stub'), readFileSync(stubSrc));
  }
  for (const v of launcherless) { mkdirSync(join(cache, 'attache', v, REL), { recursive: true }); writeFileSync(join(cache, 'attache', v, REL, 'ofo'), ''); }
  return { root, home, cache, stub, log: () => (existsSync(join(root, 'log')) ? readFileSync(join(root, 'log'), 'utf8') : '') };
}
const BARE_PATH = `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`;
const run = (c, args, env = {}) => spawnSync(c.stub, args, { encoding: 'utf8', env: { PATH: BARE_PATH, HOME: c.home, ATTACHE_CACHE: c.cache, ...env } });
const settings = (c, text) => { mkdirSync(join(c.home, '.config', 'attache'), { recursive: true }); writeFileSync(join(c.home, '.config', 'attache', 'trigger.env'), text); };
const clone = (c, name) => { const o = join(c.root, name, 'ofo'); exe(o, '#!/bin/sh\n'); exe(join(c.root, name, 'attache-trigger'), `#!/bin/sh\necho "${name} $*" >> "${c.root}/log"\n`); return o; };

test('the cache: 13.10.0 beats 13.9.0 and 13.2.0; the launcher gets the same arguments', () => {
  const c = fake(['13.9.0', '13.10.0', '13.2.0']);
  const r = run(c, ['end-of-day']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'ran 13.10.0 end-of-day\n');
  assert.equal(c.log(), '13.10.0 end-of-day\n');
  run(c, ['weekly-review']);
  assert.equal(c.log(), '13.10.0 end-of-day\n13.10.0 weekly-review\n');
});

test('a dir without a launcher is skipped: the newest dir that has one wins', () => {
  const c = fake(['13.9.0'], ['13.11.0']);
  assert.equal(run(c, ['end-of-day']).stdout, 'ran 13.9.0 end-of-day\n');
});

test('the settings file beats the cache; the environment beats the file; the launcher is the one next to that ofo', () => {
  const c = fake(['13.10.0']);
  const a = clone(c, 'cloneA'), b = clone(c, 'cloneB');
  settings(c, `# mine\nATTACHE_VAULT=Work\nATTACHE_OFO=${a}\n`);
  run(c, ['end-of-day']);
  assert.equal(c.log(), 'cloneA end-of-day\n');
  run(c, ['weekly-review'], { ATTACHE_OFO: b });
  assert.equal(c.log(), 'cloneA end-of-day\ncloneB weekly-review\n');
});

test('the settings file is parsed, never run: quotes and ~/ work, command text does nothing', () => {
  const c = fake(['13.10.0']);
  const a = clone(c, 'cloneA');
  settings(c, `touch ${c.root}/pwned\nATTACHE_OFO="${a}"\nX=$(touch ${c.root}/pwned2)\n`);
  run(c, ['end-of-day']);
  assert.equal(c.log(), 'cloneA end-of-day\n');
  assert.ok(!existsSync(join(c.root, 'pwned')) && !existsSync(join(c.root, 'pwned2')));
});

test('no launcher found: one "failed:" line per subcommand and exit 0 (so the Shortcut still notifies)', () => {
  const c = fake([]);
  for (const [arg, label] of [['end-of-day', 'End of day'], ['weekly-review', 'Weekly review']]) {
    const r = run(c, [arg]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, new RegExp(`^${label} failed: .*\\n$`));
    assert.equal(r.stdout.trim().split('\n').length, 1);
  }
  // ATTACHE_OFO pointing at nothing is the same
  assert.match(run(c, ['end-of-day'], { ATTACHE_OFO: join(c.root, 'nope', 'ofo') }).stdout, /^End of day failed: /);
});

test('--resolve prints stub=, launcher= and the version, then the launcher\'s own --resolve', () => {
  const c = fake(['13.9.0', '13.10.0']);
  const r = run(c, ['--resolve']);
  assert.equal(r.status, 0);
  const first = r.stdout.split('\n')[0];
  assert.equal(first, `stub=${c.stub} launcher=${c.cache}/attache/13.10.0/${REL}/attache-trigger (13.10.0, cache)`);
  assert.match(r.stdout, /ran 13\.10\.0 --resolve/);
  assert.match(run(fake([]), ['--resolve']).stdout, /^stub=\S+ launcher=not found/);
});

test('stale detection: --resolve flags an installed stub that differs from the one shipped beside the launcher', () => {
  const c = fake(['13.10.0']);
  assert.doesNotMatch(run(c, ['--resolve']).stdout.split('\n')[0], /STALE/);
  writeFileSync(c.stub, readFileSync(c.stub, 'utf8') + '# edited\n');
  assert.match(run(c, ['--resolve']).stdout.split('\n')[0], /STALE: run ofo trigger-install/);
});

test('an unknown subcommand prints one usage line and exits 0', () => {
  const r = run(fake(['13.10.0']), ['bogus']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^attache-trigger: usage: /);
});
