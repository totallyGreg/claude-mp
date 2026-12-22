// Run: node --test test/tag-lists-bounded.test.mjs  (needs no OmniFocus)
// The tag lists in the Process Inbox and Analyze Selected prompts are bounded by the prompt budget:
// the most-used tags (by available task count) stay, the rest are dropped; a short list is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'attache-analyst');
class FakeVersion {
  constructor(s) { this.major = Number(String(s).split('.')[0]); }
  atLeast(other) { return this.major >= other.major; }
}
const prompts = [];
const LanguageModel = {
  Schema: { fromJSON: (s) => s }, GenerationOptions: class {},
  Session: class {
    async respondWithSchema(prompt, schema) {
      prompts.push(prompt);
      return JSON.stringify(schema.name === 'inbox-clarify' ? { action: 'drop', tags: [], reasoning: 'r' } : { clarity: '7', priority: 'high', suggestedTags: [], improvements: [] });
    }
  },
};
class Alert {
  constructor(title, message) { this.title = title; this.message = message; this.options = []; }
  addOption(o) { this.options.push(o); }
  async show() { if (process.env.DBG) console.log(this.title, this.message); return 0; }
}
class Form { addField() {} async show() { return null; } }
Form.Field = { String: class {}, Option: class {}, Checkbox: class {}, Date: class {} };
const libs = {};
const PlugIn = { Library: class {}, Action: class { constructor(fn) { this.run = fn; } }, all: [], find: () => ({ library: (n) => libs[n] }) };
function loadLib(name, os) {
  const dev = { current: { operatingSystemVersion: new FakeVersion(os) } };
  const js = ts.transpileModule(readFileSync(join(analyst, 'scripts', 'src', 'attache', name + '.ts'), 'utf-8'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return new Function('PlugIn', 'Version', 'Device', 'LanguageModel', 'Alert', 'const lib = ' + js + '\n;return lib')(PlugIn, FakeVersion, dev, LanguageModel, Alert);
}

const task = (name, extra = {}) => ({ name, note: '', completed: false, dropped: false, taskStatus: 1, tags: [], flagged: false, project: null, containsSingletonActions: false, hasChildren: false, children: [], id: { primaryKey: name }, ...extra });
const tag = (name, used) => ({ name, status: 1, children: [], availableTasks: Array.from({ length: used }, () => ({})) });
const EMOJI = ['🏠', '💼', '🧠', '⚡', '🔥', '📞', '🛒', '🚗', '📚', '🎯'];
// 1200 emoji-heavy tags (500 still fit the 8192 window); tag i has i available tasks, so the highest numbers are the most used.
const manyTags = () => Array.from({ length: 1200 }, (_, i) => tag(`${EMOJI[i % 10]}${EMOJI[(i * 7) % 10]} Tag ${i}`, i));

function load(name, os, dbTags) {
  const world = {
    PlugIn, Version: FakeVersion, Device: { current: { operatingSystemVersion: new FakeVersion(os) } }, LanguageModel, console: { error(...a) { if (process.env.DBG) console.log(...a); }, log() {} }, Alert, Form,
    Preferences: class { readString() { return null; } write() {} },
    Pasteboard: { general: {} }, URL: { fromString: () => ({ open() {} }) },
    Task: { Status: { Available: 1, Next: 1, Overdue: 7, Completed: 5, Dropped: 6 } }, Tag: { Status: { Dropped: 9 } }, Folder: { Status: { Dropped: 9 } },
    Project: { Status: { Active: 1, OnHold: 2, Done: 3, Dropped: 4 }, byIdentifier: () => null },
    Perspective: { BuiltIn: {}, Custom: { all: [] } },
    flattenedTasks: [], flattenedProjects: [], inbox: [task('buy milk')], tags: dbTags, folders: [],
    flattenedTags: { byName: (n) => dbTags.find((t) => t.name === n) || null },
  };
  Object.assign(libs, { foundationModelsUtils: loadLib('foundationModelsUtils', os), aiSchemas: loadLib('aiSchemas', os), preferencesManager: { hasPreferences: () => false }, hierarchicalBatcher: { folderSpec: () => ({}), projectSpec: () => ({}), taskSpec: () => ({}) }, systemDiscovery: { discoverySpec: () => ({}) } });
  const src = readFileSync(join(analyst, 'assets', 'Attache.omnifocusjs', 'Resources', name + '.js'), 'utf-8');
  const names = Object.keys(world);
  const action = new Function(...names, 'const __a = ' + src.replace(/^;\(/m, '(') + '\n;return __a')(...names.map((k) => world[k]));
  return { libs, run: (selection) => action.run.call({ plugIn: { library: (n) => libs[n] } }, selection, null) };
}

// a bare emoji is about one token per character, but JS length counts it as 2
const weight = (s) => [...s].reduce((n, c) => n + (c.codePointAt(0) > 0xffff ? 2.4 : 1), 0);
const ACTIONS = [['processInbox', 'coaching', () => ({ inbox: true })], ['analyzeSelected', 'analysis', () => ({ tasks: [task('write report')] })]];

for (const [name, kind, selection] of ACTIONS) {
  for (const os of ['26.0', '27.2.1']) {
    test(`${name} on macOS ${os}: 1200 emoji tags keep the whole prompt within the budget`, async () => {
      prompts.length = 0;
      const a = load(name, os, manyTags());
      await a.run(selection());
      assert.equal(prompts.length, 1, 'the model was asked once');
      const budget = a.libs.foundationModelsUtils.promptCharBudget(kind);
      assert.ok(weight(prompts[0]) <= budget, `${name} ${os}: prompt weighs ${weight(prompts[0])}, budget ${budget}`);
    });

    test(`${name} on macOS ${os}: the most-used tags are kept and the least-used dropped`, async () => {
      prompts.length = 0;
      const a = load(name, os, manyTags());
      await a.run(selection());
      assert.match(prompts[0], /Tag 1199\b/, 'the most-used tag stays');
      assert.doesNotMatch(prompts[0], /Tag 0\b/, 'the least-used tag is dropped');
    });
  }

  test(`${name}: with few tags the list is unchanged`, async () => {
    prompts.length = 0;
    const few = [tag('@home', 3), tag('@work', 9), tag('Waiting', 1)];
    const a = load(name, '26.0', few);
    await a.run(selection());
    assert.ok(prompts[0].includes('@home, @work, Waiting'), prompts[0]);
  });
}

test('boundList keeps usage order, drops the rest, and leaves a short list alone', () => {
  const fm = loadLib('foundationModelsUtils', '27.0');
  const use = { a: 1, b: 5, c: 3 };
  assert.deepEqual(fm.boundList(['a', 'b', 'c'], (n) => use[n], 1000), ['a', 'b', 'c']);
  assert.deepEqual(fm.boundList(['a', 'b', 'c'], (n) => use[n], 6), ['b', 'c']);
  const emojiUse = (n) => ({ '😀': 5, a: 1 })[n];
  assert.deepEqual(fm.boundList(['😀', 'a'], emojiUse, 4), [], 'an emoji weighs a token (2.4 characters) plus the separator');
  assert.deepEqual(fm.boundList(['😀', 'a'], emojiUse, 5), ['😀']);
});
