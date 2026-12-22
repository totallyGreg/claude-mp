/**
 * Write the weekly record into a weekly note through a guarded writer (same NoteIO as end-of-day).
 * A missing note is made from the 🗓 New Week template only with `create`; rerun-safe: nothing is written when nothing changed.
 */
import { applyWhole, readOrCreate, setPeriodLinks, NEW_WEEK_TEMPLATE, type NoteIO } from './eod-write.js';
import { setScalar } from './frontmatter.js';
import { isoWeekRange, mergeWeek, weekNotePath, type WeekRecord } from './weekly.js';

/**
 * The template fills the date fields from today; set them from the week: journal-date and journal-start-date are the Monday,
 * journal-end-date the Sunday, {{date}} (aliases, heading) the week, Month/Quarter/Year link the Monday's month (a week across a boundary belongs to its Monday).
 */
export function fixNewWeek(note: string, week: string): string {
  const { start, end } = isoWeekRange(week);
  let out = setScalar(note, 'journal-date', start);
  out = setScalar(out, 'journal-start-date', start);
  out = setScalar(out, 'journal-end-date', end);
  return setPeriodLinks(out, start).split('{{date}}').join(week); // Templater leaves {{date}} in the aliases and the heading
}

export function writeWeek(io: Pick<NoteIO, 'read' | 'apply' | 'createFromTemplate'>, rec: WeekRecord, opts: { vault: string; create?: boolean }): { note: string; created: boolean; wrote: string[] } {
  const note = weekNotePath(rec.week);
  const { text, created } = readOrCreate(io, note, { create: !!opts.create, vault: opts.vault, template: NEW_WEEK_TEMPLATE, kind: 'weekly', label: '🗓 New Week' });
  const wrote = applyWhole(io, note, text, (cur) => ({ next: mergeWeek(created ? fixNewWeek(cur, rec.week) : cur, rec), wrote: ['frontmatter'] }));
  return { note, created, wrote };
}
