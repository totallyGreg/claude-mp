// Installed copies are found by manifest identifier, so plugin-install never adds a second Attache
// (ds5, 2026-12-23: an iCloud placeholder hid the installed copy and the Install dialog added another).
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
const run = (h, args) => spawnSync(ofo, ['plugin-install', ...args], { encoding: 'utf8', env: { ...process.env, HOME: h } });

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

test('two installed Attache copies: plugin-install stops and lists both, changing nothing', () => {
  const { h } = home({ 'Attache.omnifocusjs': { identifier: ATTACHE_ID, version: '2.62.1' }, 'Attache 2.omnifocusjs': { identifier: ATTACHE_ID, version: '2.62.1' } });
  for (const args of [['--print'], ['--open', '--print']]) {
    const r = run(h, args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stdout + r.stderr, /Found 2 Attache plug-ins/);
  }
});

test('one copy under another name: the swap replaces that copy, never adds Attache.omnifocusjs beside it', () => {
  const { h, dir } = home({ 'Attache 2.omnifocusjs': { identifier: ATTACHE_ID, version: '2.16.0' } });
  const out = JSON.parse(run(h, ['--print']).stdout);
  assert.equal(out.firstInstall, undefined);
  assert.equal(out.pluginsDir, dir);
  assert.ok(out.steps.some((s) => s.includes(join(dir, 'Attache 2.omnifocusjs'))), out.steps.join('\n'));
});

test('a leftover ofo-core is reported, not blocking', () => {
  const { h } = home({ 'Attache.omnifocusjs': { identifier: ATTACHE_ID, version: '2.62.1' }, 'ofo-core.omnifocusjs': { identifier: OFO_CORE_ID, version: '1.0.0' } });
  const r = run(h, ['--print']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.staleOfoCore.length, 1);
  assert.match(out.staleOfoCoreNote, /merged into Attache/);
});
