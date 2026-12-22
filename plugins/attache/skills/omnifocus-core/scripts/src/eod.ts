/**
 * End-of-day record: what a local day closed in OmniFocus, as daily-note frontmatter keys and the
 * "## 🌒 Evening Wind Down" section. Pure (no OmniFocus, no I/O): unit-testable under plain node.
 *
 * Contract: frontmatter keys are replaced in place and never appended twice; a key whose source is
 * unavailable is left out; the section keeps what a human wrote (Summary callout, Ran overnight,
 * Needs you tomorrow, Usage, unknown subsections) and replaces only "### Closed today".
 */
import { isRoutine, DEFAULT_EXCLUDE_TAG } from './completed-filter.js';
import { listBlock, scalarBlock, mergeBlocks, type KeyBlock } from './frontmatter.js';

export const SECTION_HEADING = '## 🌒 Evening Wind Down';
export const SUMMARY_PLACEHOLDER = '> [!ai]- Summary\n> none yet';
const OURS = '### Closed today';
const HUMAN_SUBSECTIONS = ['### Ran overnight', '### Needs you tomorrow', '### Usage'];
const SEP = '·'; // U+00B7

interface Item { id: string; name: string; project?: string | null; tags?: string[]; projectTags?: string[]; repeating?: boolean }
export interface DoneTask extends Item { completionDate: string }
export interface DoneProject { id: string; name: string; completionDate: string; tags?: string[]; liveTags?: string[] }
export interface DroppedTask extends Item { dropDate: string }
export interface DroppedProject { id: string; name: string; dropDate: string; tags?: string[]; liveTags?: string[] }

/** What OmniFocus said about the day. A field left undefined means "could not be read": its keys stay absent. */
export interface DayData {
  tasks: DoneTask[];
  projects?: DoneProject[];
  droppedTasks?: DroppedTask[];
  droppedProjects?: DroppedProject[];
}

export interface Closed { time: string; project: string; task: string; id: string }
export interface EodRecord {
  date: string;
  wins: string[];
  completed_count: number;
  projects_completed?: string[];
  dropped_count?: number;
  projects_dropped_count?: number;
  closed: Closed[];
}

const pad = (n: number): string => (n < 10 ? '0' : '') + n;

/** Local midnight to the next local midnight for YYYY-MM-DD, as ISO instants (the window is [since, until)). */
export function dayBounds(date: string): { since: string; until: string } {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return { since: new Date(y, m - 1, d).toISOString(), until: new Date(y, m - 1, d + 1).toISOString() };
}

export function localDate(d: Date): string { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const localTime = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const plural = (n: number): string => `${n} ${n === 1 ? 'task' : 'tasks'}`;

/** Routine work: carries the routine tag (Routine🔁; tag only, a repeat rule alone does not count). Not part of the day's history. */
function routine(i: { name: string; tags?: string[]; liveTags?: string[]; projectTags?: string[] }, tag: string | string[]): boolean {
  return isRoutine({ name: i.name, tags: i.tags ?? [], ...(i.liveTags ? { liveTags: i.liveTags } : {}), ...(i.projectTags ? { projectTags: i.projectTags } : {}) }, tag);
}

/** The counts and lists both the day and the week report, routine work out, a completed project counted once (as a project). */
export interface Summary {
  tasks: DoneTask[];
  projects_completed?: string[];
  dropped_count?: number;
  projects_dropped_count?: number;
}

export function summarize(data: DayData, excludeTag: string | string[] = DEFAULT_EXCLUDE_TAG): Summary {
  const doneProjectIds = new Set((data.projects ?? []).map((p) => p.id));
  const tasks = data.tasks
    .filter((t) => !routine(t, excludeTag) && !doneProjectIds.has(t.id))
    .sort((a, b) => a.completionDate.localeCompare(b.completionDate) || a.name.localeCompare(b.name));
  const out: Summary = { tasks };
  if (data.projects) {
    const seen = new Set<string>();
    out.projects_completed = data.projects.filter((p) => !routine(p, excludeTag) && !seen.has(p.id) && seen.add(p.id))
      .sort((a, b) => a.completionDate.localeCompare(b.completionDate) || a.name.localeCompare(b.name))
      .map((p) => `${localDate(new Date(p.completionDate))} ${SEP} ${oneLine(p.name)}`);
  }
  if (data.droppedTasks) out.dropped_count = data.droppedTasks.filter((t) => !routine(t, excludeTag)).length;
  if (data.droppedProjects) out.projects_dropped_count = data.droppedProjects.filter((p) => !routine(p, excludeTag)).length;
  return out;
}

export function buildRecord(date: string, data: DayData, excludeTag: string | string[] = DEFAULT_EXCLUDE_TAG): EodRecord {
  const s = summarize(data, excludeTag);
  const closed: Closed[] = s.tasks.map((t) => ({ time: localTime(new Date(t.completionDate)), project: t.project || 'Inbox', task: oneLine(t.name), id: t.id }));
  const counts = new Map<string, number>();
  for (const c of closed) counts.set(c.project, (counts.get(c.project) ?? 0) + 1);
  const wins = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p, n]) => `${oneLine(p)} ${SEP} ${plural(n)}`);

  const rec: EodRecord = { date, wins, completed_count: closed.length, closed };
  if (s.projects_completed) rec.projects_completed = s.projects_completed;
  if (s.dropped_count !== undefined) rec.dropped_count = s.dropped_count;
  if (s.projects_dropped_count !== undefined) rec.projects_dropped_count = s.projects_dropped_count;
  return rec;
}

// --- Frontmatter ---

/** The managed keys as YAML lines, in contract order; keys without a source are not rendered. */
export function renderKeys(rec: EodRecord): string {
  return keyBlocks(rec).map((b) => b.lines.join('\n')).join('\n');
}

function keyBlocks(rec: EodRecord): KeyBlock[] {
  const out: KeyBlock[] = [listBlock('wins', rec.wins), scalarBlock('completed_count', rec.completed_count)];
  if (rec.projects_completed) out.push(listBlock('projects_completed', rec.projects_completed));
  if (rec.dropped_count !== undefined) out.push(scalarBlock('dropped_count', rec.dropped_count));
  if (rec.projects_dropped_count !== undefined) out.push(scalarBlock('projects_dropped_count', rec.projects_dropped_count));
  return out;
}

export function mergeFrontmatter(note: string, rec: EodRecord): string { return mergeBlocks(note, keyBlocks(rec)); }

// --- Section ---

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s/;

function outsideFences(lines: string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((l) => {
    const m = FENCE.exec(l);
    if (m) {
      if (fence === null) { fence = m[1] as string; return false; }
      if ((m[1] as string)[0] === fence[0]) { fence = null; return false; }
    }
    return fence === null;
  });
}

/** Line range [start, end) of the section under `heading` (to the next heading of the same or higher level), or null. */
export function sectionBounds(text: string, heading: string): { start: number; end: number } | null {
  const lines = text.split('\n');
  const outside = outsideFences(lines);
  const starts = lines.map((l, i) => (outside[i] && l.trimEnd() === heading ? i : -1)).filter((i) => i >= 0);
  if (starts.length !== 1) return null;
  const start = starts[0] as number;
  const level = (HEADING.exec(heading)?.[1] ?? '##').length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = HEADING.exec(lines[i] as string);
    if (outside[i] && m && (m[1] as string).length <= level) { end = i; break; }
  }
  return { start, end };
}

// What vault-write's linter reads as an inline code span / an HTML-like tag (kept in step with archivist's vault-write).
const CODE_SPAN = /(`+)(.+?)\1/g;
const MARKUP = new RegExp([
  String.raw`<\/?[A-Za-z][\w-]*(?:\s[^<>\x60]*)?\/?>`, // <METHOD>, <path>, <a href="x">: wrapped in backticks, the linter's own advice
  String.raw`\\|[*\[\]|<$]`,                            // backslash, emphasis, link/wikilink brackets, table pipe, stray <, math
  '`',                                                    // a lone backtick (code spans in the name are kept whole)
  String.raw`&(?=#?\w+;)`,                                // &amp; would render as &
  '~~|==|%%',                                             // strikethrough, highlight, comment
  String.raw`(?<![A-Za-z0-9_])#(?=[^\s#])`,               // #tag
  String.raw`(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])`,         // emphasis underscore, not snake_case
].join('|'), 'g');

function escapeText(s: string): string {
  return s.replace(MARKUP, (m) => {
    if (m.length > 1 && m[0] === '<') return '`' + m + '`';
    if (m === '`') return '&#96;'; // a bare backtick would pair with a wrapped span in the linter's eyes
    return m.replace(/./g, '\\$&');
  });
}

/** A task/project name as literal markdown text (link text or a bold heading): code spans kept, everything else escaped. Deterministic, so a rerun renders the same bytes. */
export function mdLiteral(name: string): string {
  const s = oneLine(name);
  let out = '', at = 0;
  for (const m of s.matchAll(CODE_SPAN)) {
    const body = (m[2] as string).trim();
    if (body.startsWith('=') || body.startsWith('$=')) continue; // Dataview would run it: escaped as plain text
    out += escapeText(s.slice(at, m.index)) + m[0];
    at = (m.index as number) + m[0].length;
  }
  return out + escapeText(s.slice(at));
}

function renderClosed(rec: EodRecord): string {
  if (!rec.closed.length) return 'none';
  const groups = new Map<string, Closed[]>();
  for (const c of rec.closed) groups.set(c.project, [...(groups.get(c.project) ?? []), c]);
  return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([p, cs]) => [`**${mdLiteral(p)} (${cs.length})**`, ...cs.map((c) => `- ${c.time} ${SEP} [${mdLiteral(c.task)}](omnifocus:///task/${c.id})`)].join('\n'))
    .join('\n\n');
}

const SUMMARY_CALLOUT = /^>\s*\[!ai\][+-]?\s*Summary/im;

/** `text` without its Summary callout: the header line and the `>` lines that follow it. */
function dropCallout(text: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => SUMMARY_CALLOUT.test(l));
  if (at < 0) return text;
  let end = at + 1;
  while (end < lines.length && /^>/.test(lines[end] as string)) end++;
  return [...lines.slice(0, at), ...lines.slice(end)].join('\n').trim();
}

/**
 * True when the note's Evening Wind Down section holds a Summary callout with real text: not the "none yet" placeholder
 * and not a failed run ("AI unavailable: ..."), which should be tried again. `--keep-summary` leaves such a callout alone.
 */
export function hasRealSummary(note: string | null): boolean {
  if (!note) return false;
  const lines = (currentSection(note) ?? note).split('\n');
  const at = lines.findIndex((l) => SUMMARY_CALLOUT.test(l));
  if (at < 0) return false;
  const body: string[] = [];
  for (let i = at + 1; i < lines.length && /^>/.test(lines[i] as string); i++) body.push((lines[i] as string).replace(/^>\s?/, '').trim());
  const text = body.join(' ').trim();
  return text !== '' && text !== 'none yet' && !/^AI unavailable:/i.test(text);
}

/** The section for the note: ours rebuilt, the rest kept from `existing` (the current section text, or null). */
export function renderSection(rec: EodRecord, existing: string | null, summary?: string | null): string {
  let preamble = '';
  const kept = new Map<string, string>();
  const extra: Array<[string, string]> = [];
  let separator = false;

  if (existing !== null) {
    let lines = existing.split('\n').slice(1); // drop the heading line
    while (lines.length && lines[0]?.trim() === '') lines.shift();
    if (lines[0]?.trim() === '---') { separator = true; lines.shift(); }
    while (lines.length && lines[lines.length - 1]?.trim() === '') lines.pop();
    if (lines[lines.length - 1]?.trim() === '---') { separator = true; lines.pop(); }
    const outside = outsideFences(lines);
    let cur: string | null = null;
    let buf: string[] = [];
    const flush = (): void => {
      const body = buf.join('\n').trim();
      if (cur === null) preamble = body;
      else if (cur === OURS) { /* rebuilt below */ }
      else if (HUMAN_SUBSECTIONS.includes(cur)) kept.set(cur, body);
      else extra.push([cur, body]);
    };
    lines.forEach((l, i) => {
      if (outside[i] && /^### /.test(l)) { flush(); cur = l.trimEnd(); buf = []; } else buf.push(l);
    });
    flush();
  }

  const parts: string[] = [SECTION_HEADING, ''];
  if (summary) { preamble = dropCallout(preamble); parts.push(summary, ''); } // a new summary replaces the callout as a whole
  else if (!SUMMARY_CALLOUT.test(preamble)) parts.push(SUMMARY_PLACEHOLDER, '');
  if (preamble) parts.push(preamble, '');
  parts.push(OURS, renderClosed(rec), '');
  for (const h of HUMAN_SUBSECTIONS) {
    const body = kept.get(h) ?? '';
    parts.push(h, body === '' || body === 'none' ? 'none' : body, '');
  }
  for (const [h, body] of extra) parts.push(h, body, '');
  if (separator) parts.push('---', '');
  return parts.join('\n');
}

/** Put `section` into the note: replace the existing one, or append at the end when missing. */
export function applySection(note: string, section: string): string {
  const b = sectionBounds(note, SECTION_HEADING);
  if (!b) return (note.endsWith('\n') ? note : note + '\n') + '\n' + section;
  const lines = note.split('\n');
  const tail = lines.slice(b.end);
  const block = section.replace(/\n+$/, '').split('\n');
  return [...lines.slice(0, b.start), ...block, ...(tail.length ? ['', ...tail] : [''])].join('\n');
}

/** The current section text (heading to the line before the next heading), or null. */
export function currentSection(note: string): string | null {
  const b = sectionBounds(note, SECTION_HEADING);
  return b ? note.split('\n').slice(b.start, b.end).join('\n') : null;
}
