/**
 * Write the weekly record into a weekly note through a guarded writer (same NoteIO as end-of-day).
 * A missing note is made from the weekly journal's template only with `create`; rerun-safe: nothing is written when nothing changed.
 */
import { applyWhole, readOrCreate, type NoteIO } from './eod-write.js';
import { applyJournal, journalName, journalNotePath, loadJournal, type Journal } from './journals.js';
import { isoWeekRange, mergeWeekNote, type WeekRecord } from './weekly.js';

/** The weekly journal (per Journals' config) and the path of its note for `week`. */
export function weeklyNote(io: Pick<NoteIO, 'read'>, week: string, vault: string, journal?: string | undefined): { journal: Journal; note: string } {
  const j = loadJournal(io, journalName('week', journal), 'week', vault);
  return { journal: j, note: journalNotePath(j, isoWeekRange(week)) };
}

export function writeWeek(io: Pick<NoteIO, 'read' | 'apply' | 'createFromTemplate'>, rec: WeekRecord, opts: { vault: string; create?: boolean; journal?: string | undefined }): { note: string; created: boolean; wrote: string[] } {
  const { journal, note } = weeklyNote(io, rec.week, opts.vault, opts.journal);
  const period = isoWeekRange(rec.week);
  const { text, created } = readOrCreate(io, note, { create: !!opts.create, vault: opts.vault, journal, kind: 'weekly' });
  const wrote = applyWhole(io, note, text, (cur) => ({ next: mergeWeekNote(created ? applyJournal(cur, journal, period) : cur, rec), wrote: ['frontmatter', 'Closed this week'] }));
  return { note, created, wrote };
}
