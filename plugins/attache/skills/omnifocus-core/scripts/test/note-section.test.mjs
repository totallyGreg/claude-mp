// Run: node --test test/note-section.test.mjs  (needs no OmniFocus; uses the built CLI for the payload tests)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, runCli } from './helpers/harness.mjs';

// A fake rich Text: a list of {text, bold, link} characters-runs flattened to per-character styles.
class FakeText {
  constructor(s = '', style = {}) { this.chars = [...s].map((c) => ({ c, ...style })); }
  get string() { return this.chars.map((x) => x.c).join(''); }
  get paragraphs() { return this._paras().map((r) => this._slice(r.start, r.end)); }
  _slice(a, b) { const t = new FakeText(); t.chars = this.chars.slice(a, b).map((x) => ({ ...x })); return t; }
  _paras() {
    const out = []; let start = 0;
    this.chars.forEach((x, i) => { if (x.c === '\n') { out.push({ start, end: i + 1 }); start = i + 1; } });
    if (start < this.chars.length) out.push({ start, end: this.chars.length });
    return out;
  }
  ranges(component) { return this._paras().map((r) => new FakeRange(r.start, r.end)); }
  find(str, options = [], range = null) {
    const s = this.string, lo = range ? range.start : 0, hi = range ? range.end : s.length;
    const anchored = options.includes('Anchored'), back = options.includes('Backwards');
    const at = back ? s.slice(lo, hi).lastIndexOf(str) + lo : s.slice(lo, hi).indexOf(str) + lo;
    const found = back ? s.slice(lo, hi).lastIndexOf(str) >= 0 : s.slice(lo, hi).indexOf(str) >= 0;
    if (!found) return null;
    if (anchored && (back ? at + str.length !== hi : at !== lo)) return null;
    return new FakeRange(at, at + str.length);
  }
  replace(range, t) { this.chars.splice(range.start, range.end - range.start, ...t.chars.map((x) => ({ ...x }))); }
  append(t) { this.chars.push(...t.chars.map((x) => ({ ...x }))); }
  get range() { return new FakeRange(0, this.chars.length); }
  styleForRange(range) {
    const t = this;
    return { set(attr, v) { for (let i = range.start; i < range.end; i++) { if (attr === 'FontWeight') t.chars[i].bold = true; if (attr === 'Link') t.chars[i].link = v; } } };
  }
  // The styled runs, merged: [{text, bold?, link?}]
  get runs() {
    const runs = [];
    for (const x of this.chars) {
      const last = runs[runs.length - 1];
      if (last && !!last.bold === !!x.bold && last.link === x.link) last.text += x.c;
      else runs.push({ text: x.c, ...(x.bold ? { bold: true } : {}), ...(x.link ? { link: x.link } : {}) });
    }
    return runs;
  }
}
class FakeRange { constructor(start, end) { this.start = start; this.end = end; } }

function world(runs) {
  const nt = new FakeText();
  for (const r of runs) { const t = new FakeText(r.text, { ...(r.bold ? { bold: true } : {}), ...(r.link ? { link: r.link } : {}) }); nt.append(t); }
  const task = { id: { primaryKey: 't1' }, name: 'T', note: '', noteText: nt, get containingProject() { return null; }, repetitionRule: null };
  Object.defineProperty(task, 'note', { get: () => nt.string, set: (v) => { nt.chars = new FakeText(v).chars; } });
  const globals = {
    Task: { byIdentifier: () => task, RepetitionScheduleType: {}, AnchorDateKey: {} },
    Text: Object.assign(function (s, st) { return new FakeText(s, {}); }, { Range: FakeRange, FindOption: { Anchored: 'Anchored', Backwards: 'Backwards' } }),
    TextComponent: { Paragraphs: 'Paragraphs' },
    Style: { Attribute: { FontWeight: 'FontWeight', Link: 'Link' } },
    URL: { fromString: (u) => u },
    baseStyle: {},
  };
  // `new Text(s, base)` must return a FakeText: a constructor returning an object wins over `this`.
  globals.Text = Object.assign(function (s) { return new FakeText(s); }, { Range: FakeRange, FindOption: globals.Text.FindOption });
  const { dispatch } = loadCore(globals);
  return { task, nt, update: (a) => dispatch({ action: 'ofo-update', id: 't1', ...a }) };
}

const B = (text) => ({ text, bold: true });
const L = (text, link) => ({ text, link });
const P = (text) => ({ text });
const NOTE = [B('Outcome:'), P(' Ship '), L('it', 'https://a.example/x'), P('\n\n'), B('State:'), P(' old state\nsecond line\nFoo: bar\n\n'),
  B('Next action:'), P(' do '), L('this', 'https://b.example'), P('\n\n'), B('History:'), P(' 12-01 started')];

test('middle section: content with Foo: bar lines is replaced; the rest keeps text and styles', () => {
  const w = world(NOTE);
  const before = w.nt.runs;
  const r = w.update({ noteSection: 'State', noteText: 'new [doc](https://c.example) state' });
  assert.equal(r.success, true);
  assert.equal(r.section, 'State');
  assert.equal(r.created, undefined);
  assert.equal(w.nt.string, 'Outcome: Ship it\n\nState: new doc state\n\nNext action: do this\n\nHistory: 12-01 started');
  const after = w.nt.runs;
  assert.deepEqual(after[0], before[0]); assert.deepEqual(after[1], before[1]); assert.deepEqual(after[2], before[2]);
  assert.deepEqual(after.find((x) => x.text === 'doc'), { text: 'doc', link: 'https://c.example' });
  assert.deepEqual(after.filter((x) => x.bold).map((x) => x.text), ['Outcome:', 'State:', 'Next action:', 'History:']);
  assert.ok(after.some((x) => x.text === 'this' && x.link === 'https://b.example'));
  assert.ok(after.some((x) => x.text === 'it' && x.link === 'https://a.example/x'));
});

test('last section (History) and a qualified label', () => {
  const w = world(NOTE);
  assert.equal(w.update({ noteSection: 'History', noteText: 'a\nb' }).success, true);
  assert.ok(w.nt.string.endsWith('\n\nHistory: a\nb'));
  const q = world([B('State (draft):'), P(' x\n\n'), B('Verify:'), P(' y')]);
  assert.equal(q.update({ noteSection: 'State', noteText: 'z' }).success, true);
  assert.equal(q.nt.string, 'State (draft): z\n\nVerify: y');
});

test('multi-line section keeps the trailing blank line and the next label', () => {
  const w = world(NOTE);
  w.update({ noteSection: 'State', noteText: 'one\ntwo\nthree' });
  assert.equal(w.nt.string, 'Outcome: Ship it\n\nState: one\ntwo\nthree\n\nNext action: do this\n\nHistory: 12-01 started');
});

test('not found, with and without --create; unlabelled note', () => {
  const w = world([B('Outcome:'), P(' x')]);
  const r = w.update({ noteSection: 'State', noteText: 'n' });
  assert.equal(r.success, false);
  assert.equal(r.error, "No 'State:' section in the note");
  assert.equal(w.nt.string, 'Outcome: x');
  const c = w.update({ noteSection: 'State', noteText: 'n [l](https://l.example)', create: true });
  assert.equal(c.success, true); assert.equal(c.created, true); assert.equal(c.section, 'State');
  assert.equal(w.nt.string, 'Outcome: x\n\nNow: n l');
  assert.deepEqual(w.nt.runs.filter((x) => x.bold).map((x) => x.text), ['Outcome:', 'Now:']);
  assert.ok(w.nt.runs.some((x) => x.text === 'l' && x.link === 'https://l.example'));
  const plain = world([P('just words\nand more')]);
  assert.equal(plain.update({ noteSection: 'State', noteText: 'n' }).error, "No 'State:' section in the note");
  const p2 = world([P('just words')]);
  assert.equal(p2.update({ noteSection: 'State', noteText: 'n', create: true }).success, true);
  assert.equal(p2.nt.string, 'just words\n\nNow: n');
  const empty = world([]);
  empty.update({ noteSection: 'State', noteText: 'n', create: true });
  assert.equal(empty.nt.string, 'Now: n');
});

test('duplicated label fails and says how many', () => {
  const w = world([B('State:'), P(' a\n\n'), B('State:'), P(' b')]);
  const r = w.update({ noteSection: 'State', noteText: 'n' });
  assert.equal(r.success, false);
  assert.match(r.error, /appears 2 times/);
  assert.equal(w.nt.string, 'State: a\n\nState: b');
});

test('match is case-sensitive and unknown labels are refused', () => {
  const w = world([B('State:'), P(' a')]);
  assert.match(w.update({ noteSection: 'state', noteText: 'n' }).error, /Unknown note label/);
  assert.equal(w.nt.string, 'State: a');
});

test('CLI: --note-section without --text errors; payloads for both verbs', () => {
  assert.notEqual(runCli(['update', 't1', '--note-section', 'State']).code, 0);
  assert.notEqual(runCli(['project', 'update', 'p1', '--note-section', 'State']).code, 0);
  const t = runCli(['update', 't1', '--note-section', 'State', '--text', 'hi', '--create', '--flagged']);
  assert.equal(t.payload.action, 'ofo-update');
  assert.equal(t.payload.noteSection, 'State'); assert.equal(t.payload.noteText, 'hi');
  assert.equal(t.payload.create, true); assert.equal(t.payload.flagged, true);
  const p = runCli(['project', 'update', 'p1', '--note-section', 'Next action', '--text', 'go']);
  assert.equal(p.payload.action, 'ofo-update-project');
  assert.equal(p.payload.noteSection, 'Next action'); assert.equal(p.payload.noteText, 'go');
});

test('renamed labels: either name finds the section, and its label stays as written', () => {
  const old = world([B('State:'), P(' a\n\n'), B('Next action:'), P(' b')]);
  assert.equal(old.update({ noteSection: 'Now', noteText: 'c' }).success, true);
  assert.equal(old.update({ noteSection: 'Next', noteText: 'd' }).success, true);
  assert.equal(old.nt.string, 'State: c\n\nNext action: d');
  const now = world([B('Now:'), P(' a\n\n'), B('Next:'), P(' b')]);
  assert.equal(now.update({ noteSection: 'State', noteText: 'c' }).success, true);
  assert.equal(now.nt.string, 'Now: c\n\nNext: b');
  const both = world([B('State:'), P(' a\n\n'), B('Now:'), P(' b')]);
  assert.match(both.update({ noteSection: 'Now', noteText: 'c' }).error, /appears 2 times/);
});

test('Feedback, Why and Reply to are sections', () => {
  for (const name of ['Feedback', 'Why', 'Reply to']) {
    const w = world([B('Outcome:'), P(' x')]);
    assert.equal(w.update({ noteSection: name, noteText: 'n', create: true }).success, true, name);
    assert.equal(w.nt.string, 'Outcome: x\n\n' + name + ': n');
  }
});
