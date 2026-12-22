// Run: node --test test/trigger-actions.test.mjs  (after `npm run build:cli`)
// The OmniFocus menu actions "End of Day" and "Weekly Review: Record the Week" only open a Shortcut by name; that name
// must be the one `ofo trigger-install` builds, and the action must be in the manifest with its strings in the bundle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHORTCUTS } from '../build/trigger-install.js';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
const manifest = JSON.parse(readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'manifest.json'), 'utf8'));

async function run(id) {
  const src = readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', id + '.js'), 'utf8');
  const opened = [], alerts = [];
  class Action { constructor(fn) { this.run = fn; } }
  class Alert { constructor(t, m) { alerts.push([t, m]); } show() {} }
  const URLish = { fromString: (s) => (s ? { open: () => opened.push(s) } : null) };
  const action = new Function('PlugIn', 'URL', 'Alert', src.replace(/\n\(\(\) => \{/, '\nreturn (() => {'))({ Action }, URLish, Alert);
  await action.run([], null);
  return { action, opened, alerts };
}

for (const [id, kind] of [['endOfDayRecord', 'end-of-day'], ['weeklyRecord', 'weekly-review']]) {
  test(`${id} opens the x-callback Shortcut "${kind}" builds, and returns to OmniFocus`, async () => {
    const name = SHORTCUTS.find((s) => s.kind === kind).name;
    const { action, opened, alerts } = await run(id);
    assert.equal(action.validate([], null), true);
    assert.deepEqual(alerts, []);
    assert.equal(opened.length, 1);
    const u = new URL(opened[0]);
    assert.equal(u.protocol + '//' + u.host + u.pathname, 'shortcuts://x-callback-url/run-shortcut');
    assert.equal(u.searchParams.get('name'), name);
    assert.equal(u.searchParams.get('x-success'), 'omnifocus:///');
    assert.equal(u.searchParams.get('x-error'), 'omnifocus:///');
  });

  test(`${id} is in the manifest with strings and a script in the shipped bundle`, () => {
    assert.ok(manifest.actions.some((a) => a.identifier === id && a.label && a.image));
    const bundle = join(analyst, 'scripts', 'build', 'Attache.omnifocusjs', 'Resources');
    assert.ok(existsSync(join(bundle, id + '.js')) && existsSync(join(bundle, 'en.lproj', id + '.strings')));
  });
}
