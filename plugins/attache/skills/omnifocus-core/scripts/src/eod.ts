/**
 * End-of-day record: the facts of what a local day closed in OmniFocus. Pure (no OmniFocus, no I/O).
 * The one definition for both triggers: build-attache.sh compiles it into ofoCore, which the plug-in's
 * End of Day action and `ofo end-of-day` (action ofo-day-record) both call. The "End of Day" QuickAdd
 * macro writes the record into the daily note; the vault's "Closed Today" template decides the layout.
 * Routine work (tag Routine🔁 on the task or its project) is left out.
 */
import { isRoutine, DEFAULT_EXCLUDE_TAG } from './completed-filter.js';

/** Raise with any change to the macro's script or template, or to what the triggers send it. */
export const MACRO_VERSION = 1;
export const CHOICE = 'End of Day';
export const PACKAGE_NAME = `attache-end-of-day-v${MACRO_VERSION}.quickadd.json`;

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

/** True for a real calendar day written YYYY-MM-DD. */
export function isDay(date: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return !!m && localDate(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) === date;
}

/** The link the plug-in opens: runs the macro in `vault` with the record. */
export function endOfDayLink(vault: string, record: EodRecord): string {
  const q: Array<[string, string]> = [['vault', vault], ['choice', CHOICE], ['value-record', JSON.stringify(record)], ['value-macro', String(MACRO_VERSION)]];
  return 'obsidian://quickadd?' + q.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
}
