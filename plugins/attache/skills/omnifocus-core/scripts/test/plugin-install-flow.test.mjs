// Run: node --test test/plugin-install-flow.test.mjs  (macOS: uses ditto; needs no OmniFocus, never quits or opens anything)
// `ofo bundle install Attache --dev-swap` (development only) swaps the bundle itself. These pin: a bundle whose Resources do not match the manifest is
// refused (OmniFocus silently dropped such a plug-in on 2.50.0), the order of the steps, the backup, and the failure texts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import ts from 'typescript';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'pi-'));
// transpile the module next to a package.json so the .js is loaded as ESM
const src = ts.transpileModule(readFileSync(join(here, '..', 'src', 'plugin-install.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
writeFileSync(join(dir, 'plugin-install.mjs'), src);
const pi = await import(join(dir, 'plugin-install.mjs'));

function bundle(root, version, { drop = [] } = {}) {
  const b = join(root, 'Attache.omnifocusjs');
  mkdirSync(join(b, 'Resources'), { recursive: true });
  writeFileSync(join(b, 'manifest.json'), JSON.stringify({ version, actions: [{ identifier: 'a' }], libraries: [{ identifier: 'lib' }] }));
  for (const f of ['a.js', 'lib.js']) if (!drop.includes(f)) writeFileSync(join(b, 'Resources', f), 'v' + version);
  return b;
}
function setup({ drop } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pi-run-'));
  const plugins = join(root, 'Plug-Ins');
  mkdirSync(plugins);
  bundle(plugins, '2.50.0');
  const next = bundle(join(root, 'new'), '2.51.0', { drop });
  return { root, plugins, next, opts: { bundle: next, pluginsDir: plugins, backupDir: join(root, 'backups') } };
}
function fakeEnv(trace, { versions = ['2.51'], running = [true, false], throwOnVersion = null } = {}) {
  let v = 0, r = 0;
  return {
    quit: () => trace.push('quit'), isRunning: () => { trace.push('isRunning'); return running[Math.min(r++, running.length - 1)]; },
    sleep: (s) => trace.push('sleep' + s), open: () => trace.push('open'), log: () => {},
    pluginVersion: () => { trace.push('stats'); if (throwOnVersion) throw new Error(throwOnVersion); return versions[Math.min(v++, versions.length - 1)]; },
  };
}

test('a bundle missing files the manifest names is refused, and nothing is quit or changed', () => {
  const s = setup({ drop: ['lib.js'] });
  const trace = [];
  assert.match(pi.bundleProblems(s.next)[0], /missing 1 file.*lib\.js/);
  assert.throws(() => pi.runInstall(s.opts, fakeEnv(trace), 'x'), /Refusing to install.*lib\.js/);
  assert.deepEqual(trace, []);
  assert.equal(readFileSync(join(s.plugins, 'Attache.omnifocusjs', 'Resources', 'lib.js'), 'utf8'), 'v2.50.0');
});

test('the real source folder is refused and the shipped build is accepted', () => {
  const analyst = join(here, '..', '..', '..', 'attache-analyst');
  assert.ok(pi.bundleProblems(join(analyst, 'assets', 'Attache.omnifocusjs')).length > 0, 'assets/ is a source folder without the compiled libraries');
  assert.deepEqual(pi.bundleProblems(join(analyst, 'scripts', 'build', 'Attache.omnifocusjs')), []);
});

test('install order: quit, wait until gone plus 3 s, swap, open, then poll until the version matches', () => {
  const s = setup();
  const trace = [];
  const r = pi.runInstall(s.opts, fakeEnv(trace, { versions: ['2.50', '2.51'] }), 'T1');
  assert.deepEqual(trace, ['quit', 'isRunning', 'sleep1', 'isRunning', 'sleep3', 'open', 'stats', 'sleep3', 'stats']);
  assert.equal(r.installedVersion, '2.51');
  assert.equal(readFileSync(join(s.plugins, 'Attache.omnifocusjs', 'Resources', 'lib.js'), 'utf8'), 'v2.51.0');
  assert.equal(readFileSync(join(r.backup, 'Resources', 'lib.js'), 'utf8'), 'v2.50.0');
  assert.deepEqual(readdirSync(s.plugins), ['Attache.omnifocusjs'], 'no .tmp or backup left in Plug-Ins');
  assert.ok(existsSync(r.backup));
});

test('the first timeout stops with "OmniFocus not answering"; the old bundle is named', () => {
  const s = setup();
  const trace = [];
  assert.throws(() => pi.runInstall(s.opts, fakeEnv(trace, { throwOnVersion: 'timed out' }), 'T2'), /OmniFocus not answering \(timed out\).*old one is at/);
  assert.equal(trace.filter((t) => t === 'stats').length, 1);
});

test('a version that never matches ends with the version it saw', () => {
  const s = setup();
  assert.throws(() => pi.runInstall(s.opts, fakeEnv([], { versions: ['2.50'] }), 'T3'), /reports plug-in version 2\.50, not 2\.51\.0/);
});

test('OmniFocus that will not quit leaves the bundle alone', () => {
  const s = setup();
  assert.throws(() => pi.runInstall(s.opts, fakeEnv([], { running: [true] }), 'T4'), /did not quit/);
  assert.equal(readFileSync(join(s.plugins, 'Attache.omnifocusjs', 'Resources', 'lib.js'), 'utf8'), 'v2.50.0');
});

test('folders are found by the installed bundle they hold', () => {
  const s = setup();
  const empty = mkdtempSync(join(tmpdir(), 'pi-empty-'));
  assert.deepEqual(pi.foldersHolding([empty, s.plugins]), [s.plugins]);
  assert.equal(pi.pluginDirCandidates('/h').length, 2);
});

test('--dev-swap --print shows the steps, the folder and the backup, and changes nothing', () => {
  const r = spawnSync(join(here, '..', 'ofo'), ['bundle', 'install', 'Attache', '--dev-swap', '--print'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dryRun, true);
  assert.ok(Array.isArray(out.steps) && out.steps.length >= 5);
  assert.deepEqual(out.bundleProblems, []);
});
