/**
 * End-of-day record: what a local day closed in OmniFocus, as daily-note frontmatter keys and the
 * "## 🌒 Evening Wind Down" section. Pure (no OmniFocus, no I/O): unit-testable under plain node.
 *
 * Contract: frontmatter keys are replaced in place and never appended twice; a key whose source is
 * unavailable is left out; the section keeps what a human wrote (Summary callout, Ran overnight,
 * Needs you tomorrow, Usage, unknown subsections) and replaces only "### Closed today".
 */
import { isRoutine, DEFAULT_EXCLUDE_TAG } from './completed-filter.js';

export const SECTION_HEADING = '## 🌒 Evening Wind Down';
export const SUMMARY_PLACEHOLDER = '> [!ai]- Summary\n> none yet';
const OURS = '### Closed today';
const HUMAN_SUBSECTIONS = ['### Ran overnight', '### Needs you tomorrow', '### Usage'];
const SEP = '·'; // U+00B7

interface Item { id: string; name: string; project?: string | null; tags?: string[]; repeating?: boolean }
export interface DoneTask extends Item { completionDate: string }
export interface DoneProject { id: string; name: string; completionDate: string; tags?: string[] }
export interface DroppedTask extends Item { dropDate: string }
export interface DroppedProject { id: string; name: string; dropDate: string; tags?: string[] }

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
function routine(i: { name: string; tags?: string[] }, tag: string | string[]): boolean { return isRoutine({ name: i.name, tags: i.tags ?? [] }, tag); }

export function buildRecord(date: string, data: DayData, excludeTag: string | string[] = DEFAULT_EXCLUDE_TAG): EodRecord {
  const projects = data.projects?.filter((p) => !routine(p, excludeTag));
  const doneProjectIds = new Set((data.projects ?? []).map((p) => p.id));
  const tasks = data.tasks
    .filter((t) => !routine(t, excludeTag) && !doneProjectIds.has(t.id))
    .sort((a, b) => a.completionDate.localeCompare(b.completionDate) || a.name.localeCompare(b.name));

  const closed: Closed[] = tasks.map((t) => ({ time: localTime(new Date(t.completionDate)), project: t.project || 'Inbox', task: oneLine(t.name), id: t.id }));
  const counts = new Map<string, number>();
  for (const c of closed) counts.set(c.project, (counts.get(c.project) ?? 0) + 1);
  const wins = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p, n]) => `${oneLine(p)} ${SEP} ${plural(n)}`);

  const rec: EodRecord = { date, wins, completed_count: closed.length, closed };
  if (projects) {
    rec.projects_completed = [...projects]
      .sort((a, b) => a.completionDate.localeCompare(b.completionDate))
      .map((p) => `${localDate(new Date(p.completionDate))} ${SEP} ${oneLine(p.name)}`);
  }
  if (data.droppedTasks) rec.dropped_count = data.droppedTasks.filter((t) => !routine(t, excludeTag)).length;
  if (data.droppedProjects) rec.projects_dropped_count = data.droppedProjects.filter((p) => !routine(p, excludeTag)).length;
  return rec;
}

// --- Frontmatter ---

const q = (s: string): string => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

/** The managed keys as YAML lines, in contract order; keys without a source are not rendered. */
export function renderKeys(rec: EodRecord): string {
  return keyBlocks(rec).map((b) => b.lines.join('\n')).join('\n');
}

interface KeyBlock { key: string; lines: string[] }
function list(key: string, items: string[]): KeyBlock {
  return { key, lines: items.length ? [`${key}:`, ...items.map((i) => `  - ${q(i)}`)] : [`${key}: []`] };
}
function keyBlocks(rec: EodRecord): KeyBlock[] {
  const out: KeyBlock[] = [list('wins', rec.wins), { key: 'completed_count', lines: [`completed_count: ${rec.completed_count}`] }];
  if (rec.projects_completed) out.push(list('projects_completed', rec.projects_completed));
  if (rec.dropped_count !== undefined) out.push({ key: 'dropped_count', lines: [`dropped_count: ${rec.dropped_count}`] });
  if (rec.projects_dropped_count !== undefined) out.push({ key: 'projects_dropped_count', lines: [`projects_dropped_count: ${rec.projects_dropped_count}`] });
  return out;
}

function frontmatterEnd(lines: string[]): number {
  if (lines[0]?.trim() !== '---') throw new Error('the note has no frontmatter on line 1');
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) throw new Error('the note frontmatter is not closed');
  return end;
}

/** Index range [start, stop) of a top-level key and its block-list lines, or null. */
function keyRange(lines: string[], end: number, key: string): [number, number] | null {
  const start = lines.findIndex((l, i) => i > 0 && i < end && (l === key + ':' || l.startsWith(key + ':')) && /^[^\s-]/.test(l) && l.slice(key.length).startsWith(':'));
  if (start < 0) return null;
  let stop = start + 1;
  while (stop < end && /^(\s+\S|-\s)/.test(lines[stop] as string)) stop++;
  return [start, stop];
}

/** Set a top-level scalar key (replace in place, or add before the closing ---). */
export function setScalar(note: string, key: string, value: string): string {
  const lines = note.split('\n');
  const end = frontmatterEnd(lines);
  const r = keyRange(lines, end, key);
  const line = `${key}: ${value}`;
  if (r) lines.splice(r[0], r[1] - r[0], line); else lines.splice(end, 0, line);
  return lines.join('\n');
}

export function mergeFrontmatter(note: string, rec: EodRecord): string {
  const lines = note.split('\n');
  let end = frontmatterEnd(lines);
  let anchor = end; // a missing key goes after the previous managed key, else before the closing ---
  for (const b of keyBlocks(rec)) {
    const r = keyRange(lines, end, b.key);
    if (r) {
      lines.splice(r[0], r[1] - r[0], ...b.lines);
      anchor = r[0] + b.lines.length;
    } else {
      lines.splice(anchor, 0, ...b.lines);
      anchor += b.lines.length;
    }
    end = frontmatterEnd(lines);
  }
  return lines.join('\n');
}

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

function esc(s: string): string { return oneLine(s).replace(/([[\]])/g, '\\$1'); }

function renderClosed(rec: EodRecord): string {
  if (!rec.closed.length) return 'none';
  const groups = new Map<string, Closed[]>();
  for (const c of rec.closed) groups.set(c.project, [...(groups.get(c.project) ?? []), c]);
  return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([p, cs]) => [`**${oneLine(p)} (${cs.length})**`, ...cs.map((c) => `- ${c.time} ${SEP} [${esc(c.task)}](omnifocus:///task/${c.id})`)].join('\n'))
    .join('\n\n');
}

const SUMMARY_CALLOUT = /^>\s*\[!ai\][+-]?\s*Summary/im;

/** The section for the note: ours rebuilt, the rest kept from `existing` (the current section text, or null). */
export function renderSection(rec: EodRecord, existing: string | null): string {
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
  if (!SUMMARY_CALLOUT.test(preamble)) parts.push(SUMMARY_PLACEHOLDER, '');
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
