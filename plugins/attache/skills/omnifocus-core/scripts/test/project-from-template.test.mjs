// Run: node --test test/project-from-template.test.mjs  (needs no OmniFocus)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

/** Rich text stand-in: find/replace by string, counting edits so a test can tell a range edit from a rewrite. */
class FakeText {
  constructor(s) { this.string = s; }
  find(s) { const i = this.string.indexOf(s); return i < 0 ? null : { i, n: s.length }; }
  styleForRange() { return 'style'; }
  replace(r, t) { this.string = this.string.slice(0, r.i) + t.string + this.string.slice(r.i + r.n); }
  remove(r) { this.replace(r, { string: '' }); }
}
const item = (name, note = '') => { const noteText = new FakeText(note); return { name, noteText, get note() { return this.noteText.string; }, set note(_) { throw new Error('a plain note write drops links'); } }; };

function world({ note, tasks = [], projectName = 'Explore «Thing»' }) {
  const made = [];
  const folder = { name: 'Ideas', ending: 'ideas-end' };
  const build = () => {
    const root = item(projectName, note);
    return Object.assign(root, {
      id: { primaryKey: 'tpl' }, status: 'OnHold', reviewInterval: { steps: 2, unit: 'weeks' }, nextReviewDate: new Date(2020, 0, 1),
      parentFolder: { name: 'Templates' }, flattenedTasks: tasks.map(([n, x]) => item(n, x)), sequential: false,
    });
  };
  const tpl = build();
  const core = loadCore({
    Project: { Status: { Active: 'Active', OnHold: 'OnHold', Done: 'Done', Dropped: 'Dropped' }, byIdentifier: (i) => (i === 'tpl' ? tpl : null) },
    Folder: { Status: { Dropped: 'Dropped' }, byIdentifier: () => null }, flattenedProjects: [tpl], library: { ending: 'library-end' }, Text: FakeText, deleteObject: () => {},
    flattenedFolders: { byName: (n) => (n === 'Ideas' ? folder : null) },
    duplicateSections: ([src], where) => { const c = build(); c.id = { primaryKey: 'new' }; c.parentFolder = folder; c.where = where; made.push(c); return [c]; },
  });
  return { go: (a) => core.dispatch({ action: 'ofo-project-from-template', template: 'tpl', ...a }), made, tpl };
}

const NOTE = '$FOLDER=Ideas\n«Thing»\nRead «URL»\n';
const TASKS = [['Try «Thing»', 'Notes on «Thing» and «Thing»'], ['Ask «Person»', '']];

test('copies into the template folder, fills names and notes, and starts it active with a fresh review date', () => {
  const w = world({ note: NOTE, tasks: TASKS });
  const r = w.go({ values: { Thing: 'Kites', URL: '' } });
  assert.equal(r.success, true, r.error);
  const p = w.made[0];
  assert.equal(p.where, 'ideas-end');
  assert.equal(p.name, 'Explore Kites');
  assert.equal(p.note, 'Kites\nRead \n');
  assert.deepEqual(p.flattenedTasks.map((t) => t.name), ['Try Kites', 'Ask «Person»']);
  assert.equal(p.flattenedTasks[0].note, 'Notes on Kites and Kites');
  assert.equal(p.status, 'Active');
  const days = (p.nextReviewDate - Date.now()) / 86400000;
  assert.ok(days > 12.9 && days < 14.1, String(days));
  assert.deepEqual(r.unfilled, ['Person']);
  assert.equal(w.tpl.name, 'Explore «Thing»', 'the template is untouched');
});

test('refuses before copying: missing value, unknown name, missing folder, unsupported marker, unknown template', () => {
  for (const [note, args, why] of [
    [NOTE, { values: { Thing: 'x' } }, /URL/],
    [NOTE, { values: { Thing: 'x', URL: 'y', Colour: 'z' } }, /Colour/],
    [NOTE, { values: { Thing: '«Thing»', URL: '' } }, /«/],
    ['$FOLDER=Gone\n«Thing»', { values: { Thing: 'x' } }, /Folder not found: Gone/],
    ['«Thing»', { values: { Thing: 'x' } }, /--folder/],
    ['$FOLDER=Ideas\n«Thing»\n$DUE=Friday', { values: { Thing: 'x' } }, /\$DUE/],
    [NOTE, { template: 'nope', values: {} }, /not found/],
  ]) {
    const w = world({ note });
    const r = w.go(args);
    assert.equal(r.success, false, String(why));
    assert.match(r.error, why);
    assert.equal(w.made.length, 0);
  }
});

test('an unsupported marker on a task is refused too', () => {
  const w = world({ note: '$FOLDER=Ideas', projectName: 'Plain', tasks: [['a', 'maybe $OPTIONAL']] });
  assert.match(w.go({ values: {} }).error, /\$OPTIONAL/);
});

test('--folder wins over the template; a value for a name used only in tasks is accepted', () => {
  const w = world({ note: '$FOLDER=Gone\n«Thing»', tasks: TASKS });
  const r = w.go({ folder: 'Ideas', values: { Thing: 'Kites', Person: 'Ann' } });
  assert.equal(r.success, true, r.error);
  assert.deepEqual(r.unfilled, []);
  assert.equal(w.made[0].flattenedTasks[1].name, 'Ask Ann');
});

test('CLI: project create --template sends the values; a bad --fill sends nothing', () => {
  const p = runCli(['project', 'create', '--template', 'tpl', '--fill', 'Thing=a=b', '--fill', 'URL=', '--folder', 'Ideas']).payload;
  assert.deepEqual({ ...p }, { action: 'ofo-project-from-template', template: 'tpl', values: { Thing: 'a=b', URL: '' }, folder: 'Ideas' });
  assert.equal(runCli(['project', 'create', '--template', 'tpl', '--fill', 'Thing']).payload, null);
  assert.equal(runCli(['project', 'create', '--template', 'tpl', '--name', 'X']).payload, null);
  assert.equal(runCli(['project', 'create', '--name', 'X', '--fill', 'A=b']).payload, null);
});

test('CLI: project create needs exactly one of --folder or --root, and the refusal names both', () => {
  for (const args of [['--name', 'X'], ['--name', 'X', '--folder', ''], ['--name', 'X', '--folder', 'Ideas', '--root']]) {
    const r = runCli(['project', 'create', ...args]);
    assert.equal(r.code, 1);
    assert.equal(r.payload, null);
    assert.match(r.out, /--folder/);
    assert.match(r.out, /--root/);
  }
  assert.equal(runCli(['project', 'create', '--name', 'X', '--folder', 'Ideas']).payload.folder, 'Ideas');
  const root = runCli(['project', 'create', '--name', 'X', '--root']);
  assert.equal(root.code, 0, root.out);
  assert.equal(root.payload.folder, undefined);
});

test('CLI: project create --template --root is sent, and not with --folder', () => {
  assert.equal(runCli(['project', 'create', '--template', 'tpl', '--root']).payload.root, true);
  assert.equal(runCli(['project', 'create', '--template', 'tpl', '--root', '--folder', 'Ideas']).payload, null);
});

test('a template with no $FOLDER= line is refused naming --folder and --root; --root copies to the top level', () => {
  const refused = world({ note: 'x', projectName: 'Plain' }).go({ values: {} });
  assert.match(refused.error, /--folder or --root/);
  for (const note of ['x', '$FOLDER=Gone\nx']) {
    const w = world({ note, projectName: 'Plain' });
    const r = w.go({ values: {}, root: true });
    assert.equal(r.success, true, r.error);
    assert.equal(w.made[0].where, 'library-end');
    assert.equal(w.made[0].note, 'x');
  }
});
