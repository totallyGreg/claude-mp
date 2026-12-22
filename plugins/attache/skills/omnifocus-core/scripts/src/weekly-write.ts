/**
 * Write the weekly record into an existing weekly note through a guarded writer (same NoteIO as end-of-day).
 * Never creates the note; rerun-safe: nothing is written when nothing changed.
 */
import { applyWhole, type NoteIO } from './eod-write.js';
import { mergeWeek, weekNotePath, type WeekRecord } from './weekly.js';

export function writeWeek(io: Pick<NoteIO, 'read' | 'apply'>, rec: WeekRecord, vault: string): { note: string; wrote: string[] } {
  const note = weekNotePath(rec.week);
  const text = io.read(note);
  if (text === null) throw new Error(`The weekly note ${note} does not exist in vault "${vault}". weekly-review never creates it: create the week note first.`);
  const wrote = applyWhole(io, note, text, (cur) => ({ next: mergeWeek(cur, rec), wrote: ['frontmatter'] }));
  return { note, wrote };
}
