/**
 * Write the end-of-day record into a daily note through a guarded writer (the archivist's vault-write).
 * ofo never edits a vault file itself: this decides the new content, the injected NoteIO writes it.
 * Rerun-safe: keys are replaced in place, the section is merged, and nothing is written when nothing changed.
 */
import { createHash } from 'crypto';
import { applySection, currentSection, mergeFrontmatter, renderKeys, renderSection, localDate, type EodRecord } from './eod.js';
import { setScalar } from './frontmatter.js';
import { applyJournal, dayPeriod, journalName, journalNotePath, loadJournal, type Journal } from './journals.js';

export interface NoteIO {
  /** The note's text, or null when it does not exist. */
  read(note: string): string | null;
  /** Guarded whole-note write. `base` is the hash of the text this write was computed from (see stableSha). */
  apply(note: string, content: string, opts: { base: string }): void;
  /** Create the note from a Templater template (a vault path such as NEW_DAY_TEMPLATE). */
  createFromTemplate(note: string, template: string): void;
  /** vault-write's lint (`check`) of `content` as it would be written to `note`: the error lines, or [] when clean. */
  lint?(note: string, content: string): string[];
}

/** Lint errors a write of `after` over `before` would introduce (the guard ignores ones already in the note, so does this). */
export function introducedLint(io: Pick<NoteIO, 'lint'>, note: string, before: string | null, after: string): string[] {
  if (!io.lint) return [];
  const old = before === null ? [] : io.lint(note, before);
  const key = (m: string): string => m.replace(/^line \d+: /, '');
  const budget = new Map<string, number>();
  for (const m of old) budget.set(key(m), (budget.get(key(m)) ?? 0) + 1);
  return io.lint(note, after).filter((m) => { const n = budget.get(key(m)) ?? 0; if (n) budget.set(key(m), n - 1); return !n; });
}

/** The daily journal (per Journals' config) and the path of its note for `date`. */
export function dailyNote(io: Pick<NoteIO, 'read'>, date: string, vault: string, journal?: string | undefined): { journal: Journal; note: string } {
  const j = loadJournal(io, journalName('day', journal), 'day', vault);
  return { journal: j, note: journalNotePath(j, dayPeriod(date)) };
}
export const sha256 = (s: string): string => createHash('sha256').update(s, 'utf-8').digest('hex');

/**
 * The hash vault-write accepts as `--base` that survives a `date modified` change: it hashes the text without
 * that frontmatter key and without trailing whitespace (vault-write's stable_text; its default ignore_drift_keys).
 * Obsidian's save hook (Linter) bumps that key at any moment, so the plain sha256 would refuse a write that changed nothing else.
 */
export function stableSha(text: string): string {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).map((l) => l.replace(/\s+$/, ''));
  if (lines.length && lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) lines.splice(0, end, '---', ...lines.slice(1, end).filter((l) => !l.startsWith('date modified:')));
  }
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return sha256(lines.join('\n') + '\n');
}

/**
 * Compute the whole new note from the text just read and write it with ONE guarded apply. When vault-write reports
 * drift (the note changed after the read, e.g. a save by Obsidian), read it again and rebuild from the fresh text, once.
 * Returns what changed (empty: nothing written).
 */
export function applyWhole(io: Pick<NoteIO, 'read' | 'apply'>, note: string, text: string, build: (text: string) => { next: string; wrote: string[] }): string[] {
  for (let attempt = 0; ; attempt++) {
    const { next, wrote } = build(text);
    if (norm(next) === norm(text)) return [];
    try {
      io.apply(note, next, { base: stableSha(text) });
      return wrote;
    } catch (e) {
      const fresh = attempt === 0 && /\bdrift:/.test(e instanceof Error ? e.message : String(e)) ? io.read(note) : null;
      if (fresh === null) throw e;
      text = fresh;
    }
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Month/Quarter/Year links of `date`: the templates fill them from today, so a note made for another day gets them reset. */
export function setPeriodLinks(note: string, date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  let out = setScalar(note, 'Month', `"[[${date.slice(0, 7)}|${MONTHS[m - 1]}]]"`);
  out = setScalar(out, 'Quarter', `"[[${y}Q${Math.ceil(m / 3)}]]"`);
  return setScalar(out, 'Year', `"[[${y}]]"`);
}

/** The New Day template's Templater code fills Month/Quarter/Year and the Yesterday/Tomorrow line from today (Journals leaves that as it is); correct them for `date`. */
export function fixNewDay(note: string, date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const out = setPeriodLinks(note, date);
  const prev = localDate(new Date(y, m - 1, d - 1)), next = localDate(new Date(y, m - 1, d + 1));
  return out.replace(/^\[\[\d{4}-\d{2}-\d{2}\|Yesterday\]\] <=> \[\[\d{4}-\d{2}-\d{2}\|Tomorrow\]\]$/m, `[[${prev}|Yesterday]] <=> [[${next}|Tomorrow]]`);
}

const norm = (s: string): string => s.replace(/\s+$/, '');

export interface WriteResult { note: string; created: boolean; wrote: string[] }

/**
 * The note's text, making it first when it is missing and `create` is set (shared by the daily and weekly writers):
 * Templater makes it from the journal's template; the caller then runs `applyJournal` on the text it builds from
 * (inside the rebuild, so a retry after drift keeps it).
 */
export function readOrCreate(io: Pick<NoteIO, 'read' | 'createFromTemplate'>, note: string, opts: { create: boolean; vault: string; journal: Journal; kind: string }): { text: string; created: boolean } {
  const text = io.read(note);
  if (text !== null) return { text, created: false };
  const label = (opts.journal.template.split('/').pop() as string).replace(/\.md$/, '');
  if (!opts.create) throw new Error(`The ${opts.kind} note ${note} does not exist in vault "${opts.vault}". Run again with --create to make it from the ${label} template.`);
  io.createFromTemplate(note, opts.journal.template);
  const made = io.read(note);
  if (made === null) throw new Error(`Creating ${note} from the ${label} template did not produce the note. Check that the template exists in vault "${opts.vault}" and Templater is enabled there.`);
  return { text: made, created: true };
}

export function writeDay(io: NoteIO, rec: EodRecord, opts: { create: boolean; vault: string; summary?: string | null; journal?: string | undefined }): WriteResult {
  const { journal, note } = dailyNote(io, rec.date, opts.vault, opts.journal);
  const period = dayPeriod(rec.date);
  const { text, created } = readOrCreate(io, note, { ...opts, journal, kind: 'daily' });

  const wrote = applyWhole(io, note, text, (cur) => buildDay(created ? applyJournal(cur, journal, period) : cur, rec, created, opts.summary));
  return { note, created, wrote };
}

/** The whole new daily note from the note as read: keys merged, the section rebuilt (or appended). `wrote` names what changed. */
export function buildDay(cur: string, rec: EodRecord, created: boolean, summary?: string | null): { next: string; wrote: string[] } {
  let next = mergeFrontmatter(cur, rec);
  if (created) next = fixNewDay(next, rec.date);
  const keys = next !== cur;
  const before = next;
  const existing = currentSection(next);
  next = applySection(next, renderSection(rec, existing, summary));
  if (existing === null) return { next, wrote: ['frontmatter+section'] };
  return { next, wrote: [...(keys ? ['frontmatter'] : []), ...(norm(next) !== norm(before) ? ['section'] : [])] };
}

/** The note as --write would leave it, for a preview; a missing note is previewed as keys plus section. */
export function previewDay(current: string | null, rec: EodRecord, summary?: string | null): string {
  return current === null ? `---\n${renderKeys(rec)}\n---\n\n${renderSection(rec, null, summary)}` : buildDay(current, rec, false, summary).next;
}

/** The preview's top lines when the guard would refuse the write; '' when the text lints clean. */
export function lintHeader(errors: string[]): string {
  return errors.length ? `LINT ERRORS (vault-write would refuse --write):\n${errors.map((e) => '  - ' + e).join('\n')}\n\n` : '';
}
