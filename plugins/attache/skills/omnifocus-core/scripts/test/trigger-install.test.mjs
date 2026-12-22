// Run: node --test test/trigger-install.test.mjs  (after `npm run build:cli`)
// `ofo trigger-install` in a fake HOME with a stubbed `shortcuts`: stub copy and backup, both Shortcuts built and
// signed into the cache, the open commands printed (not run), --print changing nothing, --open running them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const ofo = join(scripts, 'ofo');
const launcher = readFileSync(join(scripts, 'attache-trigger-stub'));
const fullLauncher = readFileSync(join(scripts, 'attache-trigger'));
const VERSION = JSON.parse(readFileSync(join(scripts, '..', '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;

/** A fake HOME plus a `shortcuts` stub that logs its argv and "signs" by copying input to output. */
function fake({ failSign = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tinstall-'));
  const home = join(root, 'home'); mkdirSync(home);
  const stub = join(root, 'shortcuts');
  writeFileSync(stub, `#!/bin/sh\necho "$*" >> "${root}/shortcuts.log"\n${failSign ? 'echo "no network" >&2; exit 1' : `while [ $# -gt 0 ]; do case "$1" in --input) i="$2";; --output) o="$2";; esac; shift; done; cp "$i" "$o"`}\n`);
  chmodSync(stub, 0o755);
  const run = (...args) => spawnSync(ofo, ['trigger-install', ...args], { encoding: 'utf8', env: { ...process.env, OFO_HOME: home, OFO_SHORTCUTS_BIN: stub } });
  return { root, home, run, log: () => (existsSync(join(root, 'shortcuts.log')) ? readFileSync(join(root, 'shortcuts.log'), 'utf8') : '') };
}
const CACHE = (h) => join(h, 'Library', 'Caches', 'ofo', 'shortcuts');
const DEST = (h) => join(h, '.local', 'bin', 'attache-trigger');

test('installs the stub (not the full launcher), builds and signs both Shortcuts, prints the open commands and runs none', () => {
  const f = fake();
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, true);
  assert.equal(out.launcher.state, 'installed');
  assert.deepEqual(readFileSync(DEST(f.home)), launcher);
  assert.notDeepEqual(readFileSync(DEST(f.home)), fullLauncher);
  assert.ok(statSync(DEST(f.home)).mode & 0o100, 'launcher is executable');
  assert.deepEqual(readdirSync(CACHE(f.home)).sort(), ['Attache End of Day.shortcut', 'Attache Weekly Review.shortcut'], 'no .unsigned leftovers');
  assert.deepEqual(out.open, [`open "${CACHE(f.home)}/Attache End of Day.shortcut"`, `open "${CACHE(f.home)}/Attache Weekly Review.shortcut"`]);
  const log = f.log().trim().split('\n');
  assert.equal(log.length, 2);
  assert.match(log[0], /^sign --mode people-who-know-me --input .*\.unsigned\/Attache End of Day\.shortcut --output .*Attache End of Day\.shortcut$/);
});

test('each Shortcut runs the launcher with its subcommand, then shows the result as a notification', () => {
  const f = fake(); f.run();
  // the signed files are binary plists: read them as XML
  const xml = (n) => spawnSync('plutil', ['-convert', 'xml1', '-o', '-', join(CACHE(f.home), n + '.shortcut')], { encoding: 'utf8' }).stdout;
  const eod = xml('Attache End of Day'), wk = xml('Attache Weekly Review');
  assert.match(eod, /<string>exec "\$HOME\/\.local\/bin\/attache-trigger" end-of-day<\/string>/);
  assert.match(wk, /<string>exec "\$HOME\/\.local\/bin\/attache-trigger" weekly-review<\/string>/);
  for (const t of [eod, wk]) {
    assert.match(t, /is\.workflow\.actions\.runshellscript[^]*is\.workflow\.actions\.notification/);
    const ids = [...t.matchAll(/<key>UUID<\/key>\s*<string>([0-9A-F-]{36})<\/string>/g)].map((m) => m[1]);
    assert.equal(ids.length, 3, 'comment, script, notification');
    assert.ok(t.includes(`<key>OutputUUID</key>\n          <string>${ids[1]}`) || t.includes(`<string>${ids[1]}</string>`), 'the notification reads the script output');
  }
  const lint = spawnSync('plutil', ['-lint', join(CACHE(f.home), 'Attache End of Day.shortcut')], { encoding: 'utf8' });
  if (lint.error === undefined) assert.equal(lint.status, 0, lint.stdout + lint.stderr);
});

test('a second run leaves an identical stub alone; a different one is backed up first', () => {
  const f = fake(); f.run();
  assert.equal(JSON.parse(f.run().stdout).launcher.state, 'unchanged');
  assert.equal(readdirSync(dirname(DEST(f.home))).length, 1, 'no backup');
  writeFileSync(DEST(f.home), '#!/bin/sh\necho old\n');
  const out = JSON.parse(f.run().stdout);
  assert.equal(out.launcher.state, 'updated');
  assert.match(out.launcher.backup, /attache-trigger\.bak-\d{14}$/);
  assert.equal(readFileSync(out.launcher.backup, 'utf8'), '#!/bin/sh\necho old\n');
  assert.deepEqual(readFileSync(DEST(f.home)), launcher);
});

test('an old full copy of the launcher is replaced by the stub (backed up); --print calls it stale and leaves it', () => {
  const f = fake();
  mkdirSync(dirname(DEST(f.home)), { recursive: true });
  writeFileSync(DEST(f.home), fullLauncher);
  const plan = JSON.parse(f.run('--print').stdout);
  assert.equal(plan.launcher.state, 'stale');
  assert.deepEqual(readFileSync(DEST(f.home)), fullLauncher, '--print changes nothing');
  const out = JSON.parse(f.run().stdout);
  assert.equal(out.launcher.state, 'updated');
  assert.deepEqual(readFileSync(out.launcher.backup), fullLauncher);
  assert.deepEqual(readFileSync(DEST(f.home)), launcher);
  assert.equal(JSON.parse(f.run('--print').stdout).launcher.state, 'unchanged');
});

test('every Shortcut starts with a Comment: Purpose, Use when, Needs, Input / Output, Used by, Source (with the version)', () => {
  const f = fake(); f.run();
  const json = (n) => JSON.parse(spawnSync('plutil', ['-convert', 'json', '-o', '-', join(CACHE(f.home), n + '.shortcut')], { encoding: 'utf8' }).stdout);
  for (const [n, who] of [['Attache End of Day', 'Siri ("Attache End of Day"), OmniFocus Automation menu (End of Day), Claude (/attache:ofo-end-of-day)'],
                          ['Attache Weekly Review', 'Siri ("Attache Weekly Review"), OmniFocus Automation menu (Weekly Review: Record the Week), Claude (/attache:ofo-weekly-review)']]) {
    const first = json(n).WFWorkflowActions[0];
    assert.equal(first.WFWorkflowActionIdentifier, 'is.workflow.actions.comment');
    const lines = first.WFWorkflowActionParameters.WFCommentActionText.split('\n');
    assert.deepEqual(lines.map((l) => l.split(':')[0]), ['Purpose', 'Use when', 'Needs', 'Input / Output', 'Used by', 'Source']);
    assert.equal(lines[4], 'Used by: ' + who);
    assert.match(lines[2], /Journals plugin.*Allow Running Scripts/);
    assert.equal(lines[5], `Source: generated by ofo trigger-install ${VERSION}; edits are replaced on reinstall.`);
    assert.equal(json(n).WFWorkflowActions[1].WFWorkflowActionIdentifier, 'is.workflow.actions.runshellscript');
  }
});

test('--print shows the plan and changes nothing (no launcher, no files, shortcuts never called)', () => {
  const f = fake();
  const out = JSON.parse(f.run('--print').stdout);
  assert.equal(out.dryRun, true);
  assert.equal(out.launcher.state, 'installed');
  assert.equal(out.open.length, 2);
  assert.ok(!existsSync(join(f.home, '.local')) && !existsSync(join(f.home, 'Library')));
  assert.equal(f.log(), '');
});

test('a signing failure is reported and leaves no half-built file', () => {
  const f = fake({ failSign: true });
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(JSON.parse(r.stderr.trim().split('\n').pop()).error, /shortcuts sign failed: no network/);
  assert.deepEqual(readdirSync(CACHE(f.home)), []);
});

test('unknown flags are rejected', () => {
  assert.equal(fake().run('--bogus').status, 1);
});

// --dev / --no-dev: ~/.config/attache/trigger.env points the launcher at the ofo this ran from.
const SETTINGS = (h) => join(h, '.config', 'attache', 'trigger.env');

test('--dev writes ATTACHE_OFO = this ofo; the launcher then resolves it from the file', () => {
  const f = fake();
  const out = JSON.parse(f.run('--dev').stdout);
  assert.equal(out.dev.state, 'written');
  assert.equal(out.dev.ofo, ofo);
  assert.equal(readFileSync(SETTINGS(f.home), 'utf8'), `ATTACHE_OFO=${ofo}\n`);
  const r = spawnSync(DEST(f.home), ['--resolve'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: f.home, ATTACHE_CACHE: join(f.root, 'none') } });
  assert.match(r.stdout, new RegExp(`ofo=${ofo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(file\\)`));
});

test('--dev again changes nothing; other settings lines are kept; an old ATTACHE_OFO is replaced', () => {
  const f = fake();
  mkdirSync(dirname(SETTINGS(f.home)), { recursive: true });
  writeFileSync(SETTINGS(f.home), '# mine\nATTACHE_VAULT=Work\nATTACHE_OFO=/old/ofo\n');
  assert.equal(JSON.parse(f.run('--dev').stdout).dev.state, 'written');
  assert.equal(readFileSync(SETTINGS(f.home), 'utf8'), `# mine\nATTACHE_VAULT=Work\nATTACHE_OFO=${ofo}\n`);
  assert.equal(JSON.parse(f.run('--dev').stdout).dev.state, 'unchanged');
});

test('--no-dev removes the line (the file too when nothing else is in it); absent is fine', () => {
  const f = fake();
  assert.equal(JSON.parse(f.run('--no-dev').stdout).dev.state, 'absent');
  f.run('--dev');
  assert.equal(JSON.parse(f.run('--no-dev').stdout).dev.state, 'removed');
  assert.ok(!existsSync(SETTINGS(f.home)));
  writeFileSync(SETTINGS(f.home), 'ATTACHE_VAULT=Work\nATTACHE_OFO=/x\n');
  assert.equal(JSON.parse(f.run('--no-dev').stdout).dev.state, 'removed');
  assert.equal(readFileSync(SETTINGS(f.home), 'utf8'), 'ATTACHE_VAULT=Work\n');
});

test('--dev --print says what it would do and writes no settings', () => {
  const f = fake();
  const out = JSON.parse(f.run('--dev', '--print').stdout);
  assert.equal(out.dev.state, 'written');
  assert.ok(!existsSync(SETTINGS(f.home)));
});

test('without --dev the settings file is never touched', () => {
  const f = fake();
  f.run();
  assert.ok(!existsSync(join(f.home, '.config')));
});

test('the file handed to `shortcuts sign` is a binary plist (bplist00) named *.shortcut (the real tool rejects other extensions), and still lints', () => {
  const f = fake();
  const stub = join(f.root, 'shortcuts');
  // the stub keeps the first bytes of what it was asked to sign
  writeFileSync(stub, `#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in --input) i="$2";; --output) o="$2";; esac; shift; done\nhead -c 8 "$i" >> "${f.root}/magic.log"; echo >> "${f.root}/magic.log"; case "$i" in *.shortcut) ;; *) echo "bad extension: $i" >&2; exit 1;; esac; cp "$i" "$o"\n`);
  assert.equal(f.run().status, 0);
  assert.ok(readFileSync(join(f.root, 'magic.log'), 'latin1').length > 0);
  assert.deepEqual(readFileSync(join(f.root, 'magic.log'), 'latin1').trim().split('\n'), ['bplist00', 'bplist00']);
  for (const n of ['Attache End of Day', 'Attache Weekly Review']) {
    const file = join(CACHE(f.home), `${n}.shortcut`);
    assert.equal(readFileSync(file).subarray(0, 8).toString('latin1'), 'bplist00');
    const lint = spawnSync('plutil', ['-lint', file], { encoding: 'utf8' });
    assert.equal(lint.status, 0, lint.stdout + lint.stderr);
    const xml = spawnSync('plutil', ['-convert', 'xml1', '-o', '-', file], { encoding: 'utf8' }).stdout;
    assert.match(xml, /is\.workflow\.actions\.runshellscript[^]*is\.workflow\.actions\.notification/);
  }
});
