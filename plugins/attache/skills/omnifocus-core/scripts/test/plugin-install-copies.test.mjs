// `bundle install Attache --dev-swap` (development only) finds installed copies by manifest identifier, so the swap
// replaces the right bundle and never adds a second Attache. A regular install reads no folder (it opens the bundle).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { attacheCopies, ofoCoreCopies, installedCopies, ATTACHE_ID, OFO_CORE_ID } from '../build/plugin-install.js';

const ofo = join(dirname(fileURLToPath(import.meta.url)), '..', 'ofo');

/** A fake HOME whose iCloud Plug-Ins folder holds the given bundles ({ name: manifest }). */
function home(bundles) {
  const h = mkdtempSync(join(tmpdir(), 'ofo-copies-'));
  const dir = join(h, 'Library', 'Mobile Documents', 'iCloud~com~omnigroup~OmniFocus', 'Documents', 'Plug-Ins');
  for (const [name, manifest] of Object.entries(bundles)) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, 'manifest.json'), JSON.stringify(manifest));
  }
  return { h, dir };
}
const run = (h, args) => spawnSync(ofo, ['bundle', 'install', 'Attache', ...args], { encoding: 'utf8', env: { ...process.env, HOME: h } });

test('copies are found by identifier, whatever the file is called', () => {
  const { dir } = home({ 'Attache 2.omnifocusjs': { identifier: ATTACHE_ID, version: '2.16.0' }, 'Other.omnifocusjs': { identifier: 'x.y', version: '1' } });
  const found = attacheCopies(installedCopies([dir]));
  assert.equal(found.length, 1);
  assert.match(found[0].path, /Attache 2\.omnifocusjs$/);
  assert.equal(found[0].version, '2.16.0');
});

test('an iCloud placeholder named Attache counts as Attache; ofo-core is recognised by id or name', () => {
  const ph = { path: '/p/Attache.omnifocusjs', identifier: null, version: null, placeholder: true };
  const other = { path: '/p/Templates.omnifocusjs', identifier: null, version: null, placeholder: true };
  assert.deepEqual(attacheCopies([ph, other]), [ph]);
  const core = { path: '/p/whatever.omnifocusjs', identifier: OFO_CORE_ID, version: '1.0.0', placeholder: false };
  const byName = { path: '/p/ofo-core.omnifocusjs', identifier: null, version: null, placeholder: true };
  assert.deepEqual(ofoCoreCopies([core, byName, ph]), [core, byName]);
});

test('two installed Attache copies: --dev-swap stops and lists both; a regular install still just opens', () => {
  const { h } = home({ 'Attache.omnifocusjs': { identifier: ATTACHE_ID, version: '2.62.1' }, 'Attache 2.omnifocusjs': { identifier: ATTACHE_ID, version: '2.62.1' } });
  const r = run(h, ['--dev-swap', '--print']);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /Found 2 Attache plug-ins/);
  const open = run(h, ['--print']);
  assert.equal(open.status, 0, open.stderr);
  assert.deepEqual(JSON.parse(open.stdout).wouldRun[0], 'open');
});

test('--dev-swap with one copy under another name replaces that copy, never adds Attache.omnifocusjs beside it', () => {
  const { h, dir } = home({ 'Attache 2.omnifocusjs': { identifier: ATTACHE_ID, version: '2.16.0' } });
  const out = JSON.parse(run(h, ['--dev-swap', '--print']).stdout);
  assert.equal(out.pluginsDir, dir);
  assert.ok(out.steps.some((s) => s.includes(join(dir, 'Attache 2.omnifocusjs'))), out.steps.join('\n'));
});

test('--dev-swap with no installed Attache refuses and points to plugin install', () => {
  const { h } = home({});
  const r = run(h, ['--dev-swap', '--print']);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /install it once with `ofo bundle install Attache`/);
});
