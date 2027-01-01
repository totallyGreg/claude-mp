// Run: node --test test/quickadd-macro.test.mjs  (after `npm run build`)
// The "End of Day" QuickAdd macro as it ships: the script and template are decoded out of the package and run
// against a stand-in Obsidian (vault, Templater, frontmatter). The live checks are in the sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MACRO_VERSION, PACKAGE_NAME } from '../build/eod.js';
import { formatDate, journalNotePath, parseJournal } from '../build/journals.js';
import { CONFIG, CONFIG_PATH, DAY } from './journals-fixture.mjs';

const assets = new URL('../../assets/quickadd/', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL(PACKAGE_NAME, assets), 'utf-8'));
const asset = (kind) => {
  const a = pkg.assets.find((x) => x.kind === kind);
  return { path: a.originalPath, text: Buffer.from(a.content, 'base64').toString('utf-8') };
};
const SCRIPT = asset('user-script');
// Not in the package: an import overwrites what it carries, and the layout is the user's to edit.
const TEMPLATE = { path: '900 📐Templates/910 File Templates/918 Snippet Templates/Closed Today.md', text: readFileSync(new URL('Closed Today.md', assets), 'utf-8') };
const load = () => { const m = { exports: {} }; new Function('module', 'exports', SCRIPT.text)(m, m.exports); return m.exports; };

// Enough of Templater for our template and a New Day stub: <%* code %>, <% expression %>, -%> eats the newline.
function templater(content, tp) {
  const parts = content.split(/<%(\*?)([\s\S]*?)(-?)%>/);
  let js = 'let out = ' + JSON.stringify(parts[0]) + ';\n';
  for (let i = 1; i < parts.length; i += 4) {
    const [star, code, trim, text] = parts.slice(i, i + 4);
    js += star ? code + '\n' : `out += String(${code.trim()});\n`;
    js += 'out += ' + JSON.stringify(trim ? text.replace(/^\n/, '') : text) + ';\n';
  }
  return new Function('tp', js + 'return out;')(tp);
}

const unq = (s) => (s.startsWith('"') ? JSON.parse(s) : /^-?\d+$/.test(s) ? Number(s) : s);
function parseYaml(y) {
  const o = {}; let k = null;
  for (const l of y.split('\n')) {
    const item = /^\s*-\s+(.*)$/.exec(l), kv = /^([^\s:][^:]*):\s*(.*)$/.exec(l);
    if (item && k) (o[k] ||= []).push(unq(item[1]));
    else if (kv) { k = kv[1]; o[k] = kv[2] === '' ? null : kv[2] === '[]' ? [] : unq(kv[2]); }
  }
  return o;
}
const dumpYaml = (o) => Object.entries(o).map(([k, v]) => (Array.isArray(v) ? (v.length ? `${k}:\n${v.map((i) => '  - ' + JSON.stringify(i)).join('\n')}` : `${k}: []`) : `${k}: ${v ?? ''}`)).join('\n');
const FM = /^---\n([\s\S]*?)\n---\n/;

const NEW_DAY = '---\ntags:\n- x\nwins: []\n---\n# <% tp.file.title %> {{date:dddd}}\n\n## Notes\n\n---\n## 🌒 Evening Wind Down\n---\n\n# Summary 🏁\nmine\n';
const NOTE = NEW_DAY.replace('<% tp.file.title %> {{date:dddd}}', 'T');

function obsidian(files = {}) {
  const store = { [CONFIG_PATH]: CONFIG, [TEMPLATE.path]: TEMPLATE.text, '900 📐Templates/910 File Templates/🌄 New Day.md': NEW_DAY, ...files };
  const folders = new Set(), writes = [], notices = [];
  const file = (p) => (p in store ? { path: p, basename: p.split('/').pop().replace(/\.md$/, '') } : folders.has(p) ? { path: p, children: [] } : null);
  const app = {
    vault: {
      adapter: { exists: async (p) => p in store, read: async (p) => store[p] },
      getAbstractFileByPath: file,
      createFolder: async (p) => { folders.add(p); },
      create: async (p, text) => { assert.ok(!(p in store), 'never over a file'); store[p] = text; writes.push(p); return file(p); },
      read: async (f) => store[f.path],
      process: async (f, fn) => { const next = fn(store[f.path]); if (next !== store[f.path]) writes.push(f.path); store[f.path] = next; },
    },
    fileManager: {
      processFrontMatter: async (f, fn) => {
        const m = FM.exec(store[f.path]);
        const fm = m ? parseYaml(m[1]) : {};
        fn(fm);
        writes.push(f.path);
        store[f.path] = `---\n${dumpYaml(fm)}\n---\n` + (m ? store[f.path].slice(m[0].length) : store[f.path]);
      },
    },
    plugins: { plugins: { 'templater-obsidian': { templater: {
      create_running_config: (template_file, target_file) => ({ template_file, target_file }),
      parse_template: async (config, content) => templater(content, { config, file: { title: config.target_file.basename } }),
      create_new_note_from_template: async (tfile, folder, name, open) => {
        assert.equal(open, false, 'never opens the note');
        const p = `${folder.path}/${name}.md`;
        store[p] = templater(store[tfile.path], { file: { title: name } });
        writes.push(p);
        return file(p);
      },
    } } } },
  };
  const api = {
    parseYaml,
    moment: (s) => ({ isValid: () => { const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }, format: (f) => formatDate(s, f) }),
    Notice: class { constructor(m) { notices.push(m); } },
  };
  const run = async (variables) => {
    const N = globalThis.Notice; globalThis.Notice = api.Notice;
    try { await load()({ app, obsidian: api, variables }); } finally { globalThis.Notice = N; }
  };
  return { store, writes, notices, run };
}

const D = '2026-12-20', NOTE_PATH = DAY(D);
const REC = {
  date: D, wins: ['Garden · 2 tasks', 'Inbox · 1 task'], completed_count: 3, projects_completed: [`${D} · Shed`], dropped_count: 1, projects_dropped_count: 0,
  closed: [
    { time: '00:00', project: 'Inbox', task: 'Reply', id: 'i1' },
    { time: '09:05', project: 'Garden', task: 'Fix [the] "gate" & 50% 🚀 #now %%hide%% <% tp.x %>', id: 'a1' },
    { time: '09:30', project: 'Garden', task: 'Buy `$= dv.x` hinges', id: 'a2.5' },
  ],
};
const vars = (rec = REC, more = {}) => ({ record: JSON.stringify(rec), macro: String(MACRO_VERSION), ...more });
const EMPTY = { date: D, wins: [], completed_count: 0, projects_completed: [], dropped_count: 0, projects_dropped_count: 0, closed: [] };
const count = (s, needle) => s.split(needle).length - 1;

test('writes the properties and Closed today; names stay literal text', async () => {
  const o = obsidian({ [NOTE_PATH]: NOTE });
  await o.run(vars());
  const t = o.store[NOTE_PATH];
  assert.equal(parseYaml(FM.exec(t)[1]).completed_count, 3);
  assert.deepEqual(parseYaml(FM.exec(t)[1]).wins, REC.wins);
  assert.ok(t.includes('### Closed today\n**Garden (2)**\n- 09:05 · [Fix \\[the\\] "gate" & 50% 🚀 \\#now \\%\\%hide\\%\\% \\<% tp.x %>](omnifocus:///task/a1)\n'), t);
  assert.ok(t.includes('**Inbox (1)**\n- 00:00 · [Reply](omnifocus:///task/i1)\n'));
  assert.ok(!t.includes('`$='), 'an inline query in a name is never live');
  assert.ok(!t.includes('[!ai]'), 'no summary unless one is sent');
  assert.ok(t.endsWith('# Summary 🏁\nmine\n'));
});

test('a rerun writes nothing and the note is identical', async () => {
  const o = obsidian({ [NOTE_PATH]: NOTE });
  await o.run(vars());
  const first = o.store[NOTE_PATH];
  o.writes.length = 0;
  await o.run(vars());
  assert.equal(o.store[NOTE_PATH], first);
  assert.deepEqual(o.writes, []);
});

test('hand-written text around and inside the section survives', async () => {
  const o = obsidian({ [NOTE_PATH]: NOTE });
  await o.run(vars());
  o.store[NOTE_PATH] = o.store[NOTE_PATH]
    .replace('## Notes\n', '## Notes\nBEFORE\n')
    .replace('## 🌒 Evening Wind Down\n', '## 🌒 Evening Wind Down\nINTRO\n\n')
    .replace('---\n\n# Summary', '### Ran overnight\nBACKUP\n\n---\n\n# Summary');
  const edited = o.store[NOTE_PATH];
  await o.run(vars());
  assert.equal(o.store[NOTE_PATH], edited, 'nothing changes around an unchanged block');
  await o.run(vars({ ...REC, completed_count: 1, closed: [REC.closed[0]] }));
  const t = o.store[NOTE_PATH];
  for (const s of ['BEFORE', 'INTRO', '### Ran overnight\nBACKUP', 'mine']) assert.ok(t.includes(s), s);
  assert.ok(!t.includes('Garden (2)') && t.includes('**Inbox (1)**'));
  assert.equal(count(t, '### Closed today'), 1);
});

test('a note without the heading gets it at the end, once; an empty day says none', async () => {
  const o = obsidian({ [NOTE_PATH]: '---\nwins: []\n---\n# T\nbody\n' });
  await o.run(vars(EMPTY));
  const t = o.store[NOTE_PATH];
  assert.ok(t.endsWith('# T\nbody\n\n## 🌒 Evening Wind Down\n\n### Closed today\nnone\n'), t);
  await o.run(vars(EMPTY));
  assert.equal(o.store[NOTE_PATH], t);
});

test('a summary replaces only the Summary callout; without one the callout is kept', async () => {
  const o = obsidian({ [NOTE_PATH]: NOTE.replace('## 🌒 Evening Wind Down\n', '## 🌒 Evening Wind Down\n\n> [!ai]- Summary\n> none yet\n\nINTRO\n') });
  await o.run(vars(REC, { summary: '> [!ai]- Summary · by: A\n> First.' }));
  await o.run(vars(REC));
  assert.ok(o.store[NOTE_PATH].includes('> First.') && !o.store[NOTE_PATH].includes('none yet'));
  await o.run(vars(REC, { summary: '> [!ai]- Summary · by: B\n> Second.\n> Two lines.' }));
  const t = o.store[NOTE_PATH];
  assert.equal(count(t, '[!ai]'), 1);
  assert.ok(t.includes('> Second.\n> Two lines.\n\nINTRO\n') && !t.includes('First.'), t);

  const none = obsidian({ [NOTE_PATH]: NOTE });
  await none.run(vars(REC, { summary: '> [!ai]- Summary · by: A\n> Added.' }));
  const once = none.store[NOTE_PATH];
  assert.ok(once.includes('## 🌒 Evening Wind Down\n\n> [!ai]- Summary · by: A\n> Added.\n\n### Closed today\n'), once);
  await none.run(vars(REC, { summary: '> [!ai]- Summary · by: A\n> Added.' }));
  assert.equal(none.store[NOTE_PATH], once);
});

test('a missing note is made from the Journals config, with what Journals adds', async () => {
  const o = obsidian();
  await o.run(vars());
  const path = journalNotePath(parseJournal(CONFIG, '☀️Periodic daily', 'day', 'x'), { start: D, end: D });
  assert.equal(path, NOTE_PATH);
  const t = o.store[path];
  assert.ok(t, 'the note is where Journals would put it');
  const fm = parseYaml(FM.exec(t)[1]);
  assert.deepEqual([fm.journal, fm['journal-date'], fm['journal-start-date'], fm.completed_count], ['☀️Periodic daily', D, undefined, 3]);
  assert.ok(t.includes(`# ${D} Sunday\n`), 'title from the template, {{date}} variables rendered');
});

test('config, journal and template problems say what to fix and write nothing', async () => {
  for (const [files, v, message] of [
    [{ [CONFIG_PATH]: undefined }, vars(), /Journals config/],
    [{}, vars(REC, { journal: 'Nope' }), /no day journal "Nope"/],
    [{}, vars(REC, { journal: '☀️Periodic weekly' }), /no day journal/],
  ]) {
    const o = obsidian({ [NOTE_PATH]: NOTE, ...files });
    for (const [k, x] of Object.entries(files)) if (x === undefined) delete o.store[k];
    await assert.rejects(o.run(v), message);
    assert.equal(o.store[NOTE_PATH], NOTE);
    assert.match(o.notices.at(-1), /End of Day failed/);
  }
});

test('a record that could do more than record is refused before anything is written', async () => {
  const task = (o) => ({ ...REC, closed: [{ ...REC.closed[0], ...o }] });
  for (const [name, v] of Object.entries({
    'a name with a newline': vars(task({ task: 'a\n```dataviewjs' })),
    'a project with a newline': vars(task({ project: 'a\nb' })),
    'an id that closes the link': vars(task({ id: 'x) [y](z' })),
    'a time that is not a time': vars(task({ time: '`=1`' })),
    'a count that is not a number': vars({ ...REC, completed_count: '3' }),
    'a win with a newline': vars({ ...REC, wins: ['a\nb'] }),
    'a date that is not a day': vars({ ...REC, date: '2026-02-30' }),
    'a date with a path': vars({ ...REC, date: '../2026-12-20' }),
    'a summary that is not a callout': vars(REC, { summary: '# Gone' }),
    'a summary with a code block': vars(REC, { summary: '> [!ai]- Summary\n> ```dataviewjs\n> 1\n> ```' }),
    'a summary with an inline query': vars(REC, { summary: '> [!ai]- Summary\n> `$= dv.x`' }),
    'not JSON': { record: '{', macro: '1' },
    'no record': {},
  })) {
    const o = obsidian({ [NOTE_PATH]: NOTE });
    await assert.rejects(o.run(v), Error, name);
    assert.deepEqual(o.writes, [], name);
  }
});

test('the package carries the script alone; a missing layout template is made once and never overwritten', async () => {
  assert.deepEqual(pkg.assets.map((a) => a.kind), ['user-script']);
  const o = obsidian({ [NOTE_PATH]: NOTE });
  delete o.store[TEMPLATE.path];
  await o.run(vars());
  assert.equal(o.store[TEMPLATE.path], TEMPLATE.text);
  assert.ok(o.store[NOTE_PATH].includes('**Garden (2)**'));
  o.store[TEMPLATE.path] = '### Closed today\n<% tp.config.record.closed.length %> done\n';
  await o.run(vars());
  assert.equal(o.store[TEMPLATE.path], '### Closed today\n<% tp.config.record.closed.length %> done\n');
  assert.ok(o.store[NOTE_PATH].includes('### Closed today\n3 done\n'));
});

test('a template whose output would not survive a rerun is refused', async () => {
  const o = obsidian({ [NOTE_PATH]: NOTE, [TEMPLATE.path]: TEMPLATE.text + '---\n' });
  await assert.rejects(o.run(vars()), /template/i);
  assert.equal(o.store[NOTE_PATH], NOTE);
});

test('an out-of-date macro says so and writes nothing', async () => {
  const o = obsidian({ [NOTE_PATH]: NOTE });
  await assert.rejects(o.run(vars(REC, { macro: String(MACRO_VERSION + 1) })), new RegExp(`version ${MACRO_VERSION}.*needs version ${MACRO_VERSION + 1}.*import`, 'i'));
  assert.deepEqual(o.writes, []);
});

test('text already in the section before the first run is never taken for ours', async () => {
  for (const section of ['\nTYPED\n\n---\n', '\nTYPED\n', '\n> [!ai]- Summary\n> none yet\n\nTYPED\n---\n', '---\n', '\n']) {
    const o = obsidian({ [NOTE_PATH]: NOTE.replace('## 🌒 Evening Wind Down\n---\n', `## 🌒 Evening Wind Down\n${section}`) });
    await o.run(vars());
    const first = o.store[NOTE_PATH];
    await o.run(vars());
    await o.run(vars({ ...REC, completed_count: 1, closed: [REC.closed[0]] }));
    await o.run(vars());
    const t = o.store[NOTE_PATH];
    assert.equal(t, first, section);
    if (section.includes('TYPED')) assert.ok(t.indexOf('TYPED') < t.indexOf('### Closed today'), t);
    assert.ok(t.endsWith('# Summary 🏁\nmine\n'));
  }
});
