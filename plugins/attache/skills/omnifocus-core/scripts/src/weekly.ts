/**
 * Weekly-review record: what OmniFocus closed in the week of a weekly note, as four frontmatter keys.
 * Pure (no OmniFocus, no I/O). Shares the routine rule, the project-not-also-task rule and the key editing
 * with end-of-day (summarize in eod.ts, mergeBlocks in frontmatter.ts).
 *
 * Contract: the note is made only by `--write --create` (weekly-write.ts); the range is its journal-start-date..journal-end-date, both
 * inclusive local days, else the ISO week Monday..Sunday; only these four keys are touched; a key whose source
 * is unavailable stays absent; a real zero is 0.
 */
import { DEFAULT_EXCLUDE_TAG } from './completed-filter.js';
import { dayBounds, localDate, summarize, type DayData } from './eod.js';
import { extractKeys, listBlock, mergeBlocks, readScalar, scalarBlock, type KeyBlock } from './frontmatter.js';

export const weekNotePath = (week: string): string => `500 ♽ Cycles/530 🗓 Weeks/${week}.md`;
export const WEEK_KEYS = ['completed_count', 'dropped_count', 'projects_dropped_count', 'projects_completed'];

export interface WeekRange { start: string; end: string; source: 'frontmatter' | 'iso-week' }
export interface WeekRecord extends WeekRange {
  week: string;
  completed_count: number;
  dropped_count?: number;
  projects_dropped_count?: number;
  projects_completed?: string[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (y: number, m: number, d: number): Date => new Date(y, m - 1, d);

/** The ISO week (YYYY-Www) that contains a local YYYY-MM-DD. */
export function isoWeekOf(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // the Thursday of this week decides the year
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${week < 10 ? '0' : ''}${week}`;
}

/** Monday..Sunday of an ISO week. */
export function isoWeekRange(week: string): { start: string; end: string } {
  const m = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!m) throw new Error(`--week must look like 2026-W51, got "${week}"`);
  const [y, w] = [Number(m[1]), Number(m[2])];
  if (w < 1 || w > 53 || isoWeekOf(localDate(day(y, 1, 4 + (w - 1) * 7))) !== week) throw new Error(`${week} is not an ISO week`);
  const jan4 = day(y, 1, 4);
  const monday = day(y, 1, 4 - ((jan4.getDay() + 6) % 7) + (w - 1) * 7);
  return { start: localDate(monday), end: localDate(day(monday.getFullYear(), monday.getMonth() + 1, monday.getDate() + 6)) };
}

/** The week's range from the note's journal-start-date/journal-end-date; the ISO week when either is missing or not a date. */
export function weekRange(note: string, week: string): WeekRange {
  const start = readScalar(note, 'journal-start-date'), end = readScalar(note, 'journal-end-date');
  const s = start?.slice(0, 10), e = end?.slice(0, 10);
  if (s && e && DAY.test(s) && DAY.test(e) && s <= e) return { start: s, end: e, source: 'frontmatter' };
  return { ...isoWeekRange(week), source: 'iso-week' };
}

/** since/until instants for the range: local midnight of start to local midnight after end (window [since, until)). */
export function rangeBounds(r: { start: string; end: string }): { since: string; until: string } {
  return { since: dayBounds(r.start).since, until: dayBounds(r.end).until };
}

export function buildWeekRecord(week: string, range: WeekRange, data: DayData, excludeTag: string | string[] = DEFAULT_EXCLUDE_TAG): WeekRecord {
  const s = summarize(data, excludeTag);
  const rec: WeekRecord = { week, ...range, completed_count: s.tasks.length };
  if (s.dropped_count !== undefined) rec.dropped_count = s.dropped_count;
  if (s.projects_dropped_count !== undefined) rec.projects_dropped_count = s.projects_dropped_count;
  if (s.projects_completed) rec.projects_completed = s.projects_completed;
  return rec;
}

function weekBlocks(rec: WeekRecord): KeyBlock[] {
  const out: KeyBlock[] = [scalarBlock('completed_count', rec.completed_count)];
  if (rec.dropped_count !== undefined) out.push(scalarBlock('dropped_count', rec.dropped_count));
  if (rec.projects_dropped_count !== undefined) out.push(scalarBlock('projects_dropped_count', rec.projects_dropped_count));
  if (rec.projects_completed) out.push(listBlock('projects_completed', rec.projects_completed));
  return out;
}

export const mergeWeek = (note: string, rec: WeekRecord): string => mergeBlocks(note, weekBlocks(rec));
/** The four keys as the merged note holds them. */
export const weekKeysOf = (note: string): string => extractKeys(note, WEEK_KEYS);
