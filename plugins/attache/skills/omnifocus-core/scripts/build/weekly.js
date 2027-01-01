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
import { dayBounds, localDate, summarize } from './eod.js';
import { mdLiteral } from './md-literal.js';
import { extractKeys, listBlock, mergeBlocks, readScalar, scalarBlock } from './frontmatter.js';
const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s/;
function outsideFences(lines) {
    let fence = null;
    return lines.map((l) => {
        const m = FENCE.exec(l);
        if (m) {
            if (fence === null) {
                fence = m[1];
                return false;
            }
            if (m[1][0] === fence[0]) {
                fence = null;
                return false;
            }
        }
        return fence === null;
    });
}
/** Line range [start, end) of the section under `heading` (to the next heading of the same or higher level), or null. */
export function sectionBounds(text, heading) {
    const lines = text.split('\n');
    const outside = outsideFences(lines);
    const starts = lines.map((l, i) => (outside[i] && l.trimEnd() === heading ? i : -1)).filter((i) => i >= 0);
    if (starts.length !== 1)
        return null;
    const start = starts[0];
    const level = (HEADING.exec(heading)?.[1] ?? '##').length;
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
        const m = HEADING.exec(lines[i]);
        if (outside[i] && m && m[1].length <= level) {
            end = i;
            break;
        }
    }
    return { start, end };
}
export const WEEK_KEYS = ['completed_count', 'dropped_count', 'projects_dropped_count', 'projects_completed'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (y, m, d) => new Date(y, m - 1, d);
/** The ISO week (YYYY-Www) that contains a local YYYY-MM-DD. */
export function isoWeekOf(date) {
    const [y, m, d] = date.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // the Thursday of this week decides the year
    const year = t.getUTCFullYear();
    const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
    return `${year}-W${week < 10 ? '0' : ''}${week}`;
}
/** Monday..Sunday of an ISO week. */
export function isoWeekRange(week) {
    const m = /^(\d{4})-W(\d{2})$/.exec(week);
    if (!m)
        throw new Error(`--week must look like 2026-W51, got "${week}"`);
    const [y, w] = [Number(m[1]), Number(m[2])];
    if (w < 1 || w > 53 || isoWeekOf(localDate(day(y, 1, 4 + (w - 1) * 7))) !== week)
        throw new Error(`${week} is not an ISO week`);
    const jan4 = day(y, 1, 4);
    const monday = day(y, 1, 4 - ((jan4.getDay() + 6) % 7) + (w - 1) * 7);
    return { start: localDate(monday), end: localDate(day(monday.getFullYear(), monday.getMonth() + 1, monday.getDate() + 6)) };
}
/** The week's range from the note's journal-start-date/journal-end-date; the ISO week when either is missing or not a date. */
export function weekRange(note, week) {
    const start = readScalar(note, 'journal-start-date'), end = readScalar(note, 'journal-end-date');
    const s = start?.slice(0, 10), e = end?.slice(0, 10);
    if (s && e && DAY.test(s) && DAY.test(e) && s <= e)
        return { start: s, end: e, source: 'frontmatter' };
    return { ...isoWeekRange(week), source: 'iso-week' };
}
/** since/until instants for the range: local midnight of start to local midnight after end (window [since, until)). */
export function rangeBounds(r) {
    return { since: dayBounds(r.start).since, until: dayBounds(r.end).until };
}
export function buildWeekRecord(week, range, data, excludeTag = DEFAULT_EXCLUDE_TAG) {
    const s = summarize(data, excludeTag);
    const rec = { week, ...range, completed_count: s.tasks.length, closed: s.tasks.map((t) => ({ id: t.id, name: t.name })) };
    if (s.dropped_count !== undefined)
        rec.dropped_count = s.dropped_count;
    if (s.projects_dropped_count !== undefined)
        rec.projects_dropped_count = s.projects_dropped_count;
    if (s.projects_completed)
        rec.projects_completed = s.projects_completed;
    return rec;
}
function weekBlocks(rec) {
    const out = [scalarBlock('completed_count', rec.completed_count)];
    if (rec.dropped_count !== undefined)
        out.push(scalarBlock('dropped_count', rec.dropped_count));
    if (rec.projects_dropped_count !== undefined)
        out.push(scalarBlock('projects_dropped_count', rec.projects_dropped_count));
    if (rec.projects_completed)
        out.push(listBlock('projects_completed', rec.projects_completed));
    return out;
}
export const mergeWeek = (note, rec) => mergeBlocks(note, weekBlocks(rec));
/** The four keys as the merged note holds them. */
export const weekKeysOf = (note) => extractKeys(note, WEEK_KEYS);
// --- Body: "### Closed this week" inside "## ✅ Weekly Review" ---
export const WEEK_SECTION = '## ✅ Weekly Review';
export const CLOSED_HEADING = '### Closed this week';
/** The subsection's lines: the heading, then one link per task (`]` and other markup escaped), or `none`. */
export function closedBlock(rec) {
    const links = rec.closed.map((c) => `- [${mdLiteral(c.name)}](omnifocus:///task/${c.id})`);
    return [CLOSED_HEADING, ...(links.length ? links : ['none'])];
}
const trailingBlanks = (lines) => { let n = 0; while (n < lines.length && lines[lines.length - 1 - n].trim() === '')
    n++; return n; };
/**
 * Put "### Closed this week" into the note's "## ✅ Weekly Review" section: only that subsection is replaced (human subsections and text
 * stay); the subsection is added at the end of the section when missing, and the section at the end of the note when missing.
 * Rerun-safe: the same record gives the same bytes.
 */
export function applyClosedWeek(note, rec) {
    const block = closedBlock(rec);
    const sb = sectionBounds(note, WEEK_SECTION);
    if (!sb) {
        if (note.split('\n').filter((l) => l.trimEnd() === WEEK_SECTION).length > 1)
            throw new Error(`"${WEEK_SECTION}" appears more than once in the note: fix it by hand`);
        return (note.endsWith('\n') ? note : note + '\n') + '\n' + [WEEK_SECTION, '', ...block, ''].join('\n');
    }
    const lines = note.split('\n');
    const sec = lines.slice(sb.start, sb.end);
    if (sec.filter((l) => l.trimEnd() === CLOSED_HEADING).length > 1)
        throw new Error(`"${CLOSED_HEADING}" appears more than once in ${WEEK_SECTION}: fix it by hand`);
    const sub = sectionBounds(sec.join('\n'), CLOSED_HEADING);
    let next;
    if (sub) {
        const old = sec.slice(sub.start, sub.end);
        next = [...sec.slice(0, sub.start), ...block, ...Array(trailingBlanks(old)).fill(''), ...sec.slice(sub.end)];
    }
    else {
        const k = trailingBlanks(sec);
        next = [...sec.slice(0, sec.length - k), '', ...block, ...Array(k).fill('')];
    }
    return [...lines.slice(0, sb.start), ...next, ...lines.slice(sb.end)].join('\n');
}
/** The note as `--write` leaves it: the four keys replaced in place, then the closed-tasks subsection. */
export const mergeWeekNote = (note, rec) => applyClosedWeek(mergeWeek(note, rec), rec);
