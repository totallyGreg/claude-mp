(() => {
  var lib = new PlugIn.Library(new Version("1.0"));

  const eod = (() => {
/**
 * Pure tag filter for `ofo completed-today --exclude-routine`.
 * No OmniFocus, no I/O: unit-testable under plain node.
 *
 * Filters by tag only. A repeat rule alone is not a signal: repeating clones have their
 * own ids, and real work (a 30-day key expiry) repeats too.
 */
/** Marks recurring checklists. Maintain♾️ is upkeep work (a key rotation) and belongs in history. */
const DEFAULT_EXCLUDE_TAG = 'Routine🔁';
const asList = (t) => (Array.isArray(t) ? t : [t]);
/** True for routine work: carries any exclusion tag: itself, through its live project, or through the project holding it. */
function isRoutine(t, excludeTag = DEFAULT_EXCLUDE_TAG) {
    const wanted = asList(excludeTag);
    return [...(t.tags || []), ...(t.liveTags || []), ...(t.projectTags || [])].some((x) => wanted.includes(x));
}
/** Drop routine items. */
function excludeRoutine(items, excludeTag = DEFAULT_EXCLUDE_TAG) {
    return items.filter((t) => !isRoutine(t, excludeTag));
}
/** Tag names in an `ofo tags` tree (children included). */
function tagNames(tree) {
    return tree.flatMap((t) => [t.name, ...tagNames((t.children ?? []))]);
}
/** One warning line per exclusion tag that does not exist in OmniFocus (it can exclude nothing). */
function missingTagWarnings(known, wanted) {
    return asList(wanted).filter((t) => !known.includes(t)).map((t) => `routine tag ${t} not found; nothing excluded`);
}
/**
 * End-of-day record: the facts of what a local day closed in OmniFocus. Pure (no OmniFocus, no I/O).
 * The one definition for both triggers: build-attache.sh compiles it into ofoCore, which the plug-in's
 * End of Day action and `ofo end-of-day` (action ofo-day-record) both call. The "End of Day" QuickAdd
 * macro writes the record into the daily note; the vault's "Closed Today" template decides the layout.
 * Routine work (tag Routine🔁 on the task or its project) is left out.
 */
/** Raise with any change to the macro's script or template, or to what the triggers send it. */
const MACRO_VERSION = 1;
const CHOICE = 'End of Day';
const PACKAGE_NAME = `attache-end-of-day-v${MACRO_VERSION}.quickadd.json`;
const SEP = '·'; // U+00B7
const pad = (n) => (n < 10 ? '0' : '') + n;
/** Local midnight to the next local midnight for YYYY-MM-DD, as ISO instants (the window is [since, until)). */
function dayBounds(date) {
    const [y, m, d] = date.split('-').map(Number);
    return { since: new Date(y, m - 1, d).toISOString(), until: new Date(y, m - 1, d + 1).toISOString() };
}
function localDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
const plural = (n) => `${n} ${n === 1 ? 'task' : 'tasks'}`;
/** Routine work: carries the routine tag (Routine🔁; tag only, a repeat rule alone does not count). Not part of the day's history. */
function routine(i, tag) {
    return isRoutine({ name: i.name, tags: i.tags ?? [], ...(i.liveTags ? { liveTags: i.liveTags } : {}), ...(i.projectTags ? { projectTags: i.projectTags } : {}) }, tag);
}
function summarize(data, excludeTag = DEFAULT_EXCLUDE_TAG) {
    const doneProjectIds = new Set((data.projects ?? []).map((p) => p.id));
    const tasks = data.tasks
        .filter((t) => !routine(t, excludeTag) && !doneProjectIds.has(t.id))
        .sort((a, b) => a.completionDate.localeCompare(b.completionDate) || a.name.localeCompare(b.name));
    const out = { tasks };
    if (data.projects) {
        const seen = new Set();
        out.projects_completed = data.projects.filter((p) => !routine(p, excludeTag) && !seen.has(p.id) && seen.add(p.id))
            .sort((a, b) => a.completionDate.localeCompare(b.completionDate) || a.name.localeCompare(b.name))
            .map((p) => `${localDate(new Date(p.completionDate))} ${SEP} ${oneLine(p.name)}`);
    }
    if (data.droppedTasks)
        out.dropped_count = data.droppedTasks.filter((t) => !routine(t, excludeTag)).length;
    if (data.droppedProjects)
        out.projects_dropped_count = data.droppedProjects.filter((p) => !routine(p, excludeTag)).length;
    return out;
}
function buildRecord(date, data, excludeTag = DEFAULT_EXCLUDE_TAG) {
    const s = summarize(data, excludeTag);
    const closed = s.tasks.map((t) => ({ time: localTime(new Date(t.completionDate)), project: t.project || 'Inbox', task: oneLine(t.name), id: t.id }));
    const counts = new Map();
    for (const c of closed)
        counts.set(c.project, (counts.get(c.project) ?? 0) + 1);
    const wins = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p, n]) => `${oneLine(p)} ${SEP} ${plural(n)}`);
    const rec = { date, wins, completed_count: closed.length, closed };
    if (s.projects_completed)
        rec.projects_completed = s.projects_completed;
    if (s.dropped_count !== undefined)
        rec.dropped_count = s.dropped_count;
    if (s.projects_dropped_count !== undefined)
        rec.projects_dropped_count = s.projects_dropped_count;
    return rec;
}
/** True for a real calendar day written YYYY-MM-DD. */
function isDay(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    return !!m && localDate(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) === date;
}
/** The link the plug-in opens: runs the macro in `vault` with the record. */
function endOfDayLink(vault, record) {
    const q = [['vault', vault], ['choice', CHOICE], ['value-record', JSON.stringify(record)], ['value-macro', String(MACRO_VERSION)]];
    return 'obsidian://quickadd?' + q.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
}
  return { isDay, dayBounds, buildRecord, endOfDayLink };
  })();
"use strict";
/// <reference path="../../references/installed/omnifocus.d.ts" />
// ofo-core.ts — OmniFocus plugin library core logic.
// Compiled by tsc, then wrapped in PlugIn.Library IIFE by build script.
// All functions are plain — no imports/exports. The build script assigns
// all named functions (getTask, completeTask, createTask, ...) and
// `dispatch` to `lib.*` in the IIFE wrapper, making them accessible to
// the Attache plugin via: PlugIn.find("com.totallytools.omnifocus.attache").library("ofoCore").getTask(args)
//
// OfoAction, OfoArgs, OfoResult are declared as ambient types in
// ofo-core-ambient.d.ts (included via tsconfig.plugin.json).
// === SHARED HELPERS ===
/**
 * Date input from the CLI. A bare YYYY-MM-DD means local midnight; `new Date("2026-11-24")`
 * would be UTC midnight, i.e. the evening before in US time zones.
 */
function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
}
const NOTE_LABELS = ['Outcome', 'Why', 'Done when', 'Not in scope', 'Now', 'Next', 'Response', 'Feedback', 'Then', 'Source', 'Reply to', 'Tracker', 'Log', 'History',
    // The decision block that opens an approval (see approvalProblem)
    'Decision', 'I recommend', 'What changes', 'Risk', 'Look at', 'To answer',
    // Older names, still read in existing notes (see LABEL_NOW)
    'State', 'Next action', 'Verify',
    // Friction reports (foundry:wtf) use these sections; listing them makes them bold and section-addressable.
    'Subject', 'Type', 'What happened', 'Expected', 'Impact', 'Fix ideas'];
/** Labels that were renamed: either name finds the section, and a new section gets the current name. */
const LABEL_NOW = { 'State': 'Now', 'Next action': 'Next' };
function currentLabel(name) { return LABEL_NOW[name] || name; }
const NOTE_LABEL_RE = new RegExp('^(' + NOTE_LABELS.join('|') + ')(?: \\([^)\\n]*\\))?:');
const NOTE_SCHEME = '[a-z][a-z0-9+.-]*:\\/\\/';
// Alternative 1: a markdown link `[text](url)` (parentheses-free url); alternative 2: a bare URL of any scheme.
const NOTE_URL_RE = new RegExp('\\[([^\\[\\]\\n]+)\\]\\((' + NOTE_SCHEME + '[^\\s()]+)\\)|' + NOTE_SCHEME + '[^\\s)>\\]]+', 'gi');
/** Split text into plain and link runs; `[text](url)` becomes one run showing its text, bare URLs link as themselves. */
function linkRuns(text) {
    const runs = [];
    let last = 0;
    let m;
    NOTE_URL_RE.lastIndex = 0;
    while ((m = NOTE_URL_RE.exec(text)) !== null) {
        if (m.index > last)
            runs.push({ text: text.slice(last, m.index) });
        if (m[2] !== undefined) {
            runs.push({ text: m[1], link: m[2] });
            last = m.index + m[0].length;
        }
        else {
            const url = m[0].replace(/[.,;:!?]+$/, '');
            runs.push({ text: url, link: url });
            last = m.index + url.length;
        }
        NOTE_URL_RE.lastIndex = last;
    }
    if (last < text.length)
        runs.push({ text: text.slice(last) });
    return runs;
}
/** Runs for a note, or null when it is not in template form (no line starts with a label): write it as plain text. */
function noteToRuns(note) {
    const lines = note.split('\n');
    if (!lines.some(function (l) { return NOTE_LABEL_RE.test(l); }))
        return null;
    const blocks = [];
    lines.forEach(function (l) {
        if (NOTE_LABEL_RE.test(l) || blocks.length === 0)
            blocks.push([l]);
        else
            blocks[blocks.length - 1].push(l);
    });
    const runs = [];
    blocks.forEach(function (b, i) {
        const text = b.join('\n').replace(/\s+$/, '');
        if (text === '')
            return;
        if (runs.length > 0)
            runs.push({ text: '\n\n' });
        const m = NOTE_LABEL_RE.exec(text);
        if (m) {
            runs.push({ text: m[0], bold: true });
            linkRuns(text.slice(m[0].length)).forEach(function (r) { runs.push(r); });
        }
        else {
            linkRuns(text).forEach(function (r) { runs.push(r); });
        }
    });
    return runs;
}
/** Build a rich Text from runs. */
function runsToText(runs) {
    const base = baseStyle;
    const out = new Text('', base);
    runs.forEach(function (r) {
        const piece = new Text(r.text, base);
        const s = piece.styleForRange(piece.range);
        if (r.bold)
            s.set(Style.Attribute.FontWeight, 9);
        if (r.link)
            s.set(Style.Attribute.Link, URL.fromString(r.link));
        out.append(piece);
    });
    return out;
}
/**
 * Write or append a note on a Task or Project. Template notes go in as rich text unless plain is true.
 * If the rich path throws, the note is written as plain text instead and the error message is returned
 * (callers put it in `noteWarning`); null when all went well.
 */
function applyNote(obj, note, append, plain) {
    const holder = obj;
    const existing = append ? (holder.note || '') : '';
    const plainSep = existing.length > 0 ? '\n' : '';
    if (plain) {
        holder.note = append ? existing + plainSep + note : note;
        return null;
    }
    try {
        const runs = noteToRuns(note);
        if (append) {
            const sep = existing.length > 0 ? (runs ? '\n\n' : '\n') : '';
            holder.noteText.append(runsToText((sep ? [{ text: sep }] : []).concat(runs || [{ text: note }])));
        }
        else if (runs) {
            holder.noteText = runsToText(runs);
        }
        else {
            holder.note = note;
        }
        return null;
    }
    catch (e) {
        holder.note = append ? existing + plainSep + note : note;
        return 'Rich-text note failed, wrote plain text instead: ' + String(e);
    }
}
/**
 * Find the section called `name` in a note given as paragraph strings (Text.paragraphs: each keeps its
 * trailing newline). A section is its label line plus every line up to the next known label. Pure.
 * `matches` counts the label lines called `name`; `first` describes the first one: its paragraph, the last
 * non-blank paragraph of the section, and the label text (`State:`, `State (x):`) that starts its line.
 */
function findNoteSection(paragraphs, name) {
    const lines = paragraphs.map(function (p) { return p.replace(/\n$/, ''); });
    let matches = 0;
    let first;
    lines.forEach(function (l, i) {
        const m = NOTE_LABEL_RE.exec(l);
        if (!m || currentLabel(m[1]) !== currentLabel(name))
            return;
        matches++;
        if (first)
            return;
        let last = i;
        for (let j = i + 1; j < lines.length && !NOTE_LABEL_RE.test(lines[j]); j++) {
            if (lines[j].trim() !== '')
                last = j;
        }
        first = { start: i, last: last, label: m[0] };
    });
    return first ? { matches: matches, first: first } : { matches: matches };
}
/** Every labelled section of a note as {label: text}, under its current name; '' for a label with no text. Pure. */
function noteFields(note) {
    const out = {};
    let open = '';
    (note || '').split('\n').forEach(function (raw) {
        const line = raw.replace(/^\*\*([^*\n]+:)\*\*/, '$1'); // a literal markdown **Label:**
        const m = NOTE_LABEL_RE.exec(line);
        if (m)
            open = currentLabel(m[1]);
        if (open)
            out[open] = ((out[open] || '') + '\n' + (m ? line.slice(m[0].length) : line)).trim();
    });
    return out;
}
/** What an approval's decision block must answer, in order. 'Look at' is optional. */
const APPROVAL_LABELS = ['Decision', 'I recommend', 'What changes', 'Risk', 'To answer'];
const APPROVAL_MAX_WORDS = 120;
/** Why a note cannot be handed over for approval, or null: it opens with a short, complete decision block. Pure. */
function approvalProblem(note) {
    const text = (note || '').replace(/\*\*/g, '').trim();
    const fields = noteFields(text);
    const missing = APPROVAL_LABELS.filter(function (l) { return !fields[l]; });
    if (fields['Feedback'] === undefined)
        missing.push('Feedback');
    if (missing.length > 0)
        return 'missing ' + missing.map(function (l) { return l + ':'; }).join(', ');
    if (!/^Decision:/.test(text))
        return 'Decision: must be the first line';
    const block = text.split(/^Feedback:/m)[0];
    const words = block.replace(NOTE_URL_RE, function (_m, name) { return name || 'link'; }).split(/\s+/).filter(Boolean).length;
    return words > APPROVAL_MAX_WORDS ? 'the block above Feedback: has ' + words + ' words (at most ' + APPROVAL_MAX_WORDS + ')' : null;
}
/** The System Map's conventions; empty when there is no map. */
function mapConventions() {
    try {
        const map = flattenedTasks.byName('Attache System Map');
        return JSON.parse(map.note).conventions || {};
    }
    catch (_) {
        return {};
    }
}
/** The ID of the user's approval tag (the System Map's reviewTag); null when there is no map or no role. */
function approvalTagId() {
    return mapConventions().reviewTag || null;
}
/** An error when `adding` holds the approval tag and `note` has no usable decision block. */
function approvalError(adding, note) {
    if (adding.length === 0)
        return null;
    const id = approvalTagId();
    const tag = adding.filter(function (t) { return t.id.primaryKey === id; })[0];
    if (!tag)
        return null;
    const problem = approvalProblem(note);
    return problem ? tag.name + ' needs a decision block at the top of the note: ' + problem +
        '. Layout: docs/reference/note-template.md § Approvals. If nothing needs approving, use @action. Nothing was changed.' : null;
}
/** The IDs of the tasks and projects selected in any OmniFocus window (a project and its root task share one ID). */
function selectedIds() {
    const ids = [];
    try {
        document.windows.forEach(function (w) {
            w.selection.databaseObjects.forEach(function (o) { ids.push(o.id.primaryKey); });
        });
    }
    catch (_) { /* no window, or none readable: nothing is being edited here */ }
    return ids;
}
/**
 * An error when a note must not be rewritten now: the item is selected, so the user may be typing in it (replacing
 * a note under the cursor lost their text and crashed OmniFocus 4.10.2 on 2026-12-31), or it is an open approval,
 * whose note is the user's to answer in. staysApproval: false when the same command takes the approval tag off.
 */
function noteInUse(obj, force, staysApproval) {
    if (force === true)
        return null;
    const end = ' Nothing was changed. If the user asked for this edit, add --force.';
    if (selectedIds().indexOf(obj.id.primaryKey) >= 0) {
        return "'" + obj.name + "' is selected in OmniFocus, so the user may be typing in it. Try again later." + end;
    }
    const review = approvalTagId();
    if (staysApproval && review && !obj.completed && !obj.dropDate && obj.tags.some(function (x) { return x.id.primaryKey === review; })) {
        return "'" + obj.name + "' is an open approval: its note belongs to the user until they answer." + end;
    }
    return null;
}
function writesNote(args) {
    return args.note !== undefined || args.noteAppend !== undefined || args.noteSection !== undefined;
}
/** The tags of `tags` that the task does not carry yet. */
function newTags(t, tags) {
    return tags.filter(function (tag) { return !t.tags.some(function (x) { return x.id.primaryKey === tag.id.primaryKey; }); });
}
/**
 * Rewrite one labelled section of a Task or Project note in place, through Text ranges, so the label, the
 * blank lines and everything outside the section keep their characters and styles. With create, a missing
 * section is appended. Returns an error message, or {created}.
 */
function applyNoteSection(obj, name, text, create) {
    if (NOTE_LABELS.indexOf(name) < 0)
        return { error: "Unknown note label '" + name + "' (known: " + NOTE_LABELS.join(', ') + ')' };
    const holder = obj;
    const noteText = holder.noteText;
    const paras = noteText.paragraphs;
    const found = findNoteSection(paras.map(function (p) { return p.string; }), name);
    if (found.matches > 1)
        return { error: "'" + name + ":' appears " + found.matches + ' times in the note; fix it by hand or use --note' };
    if (!found.first) {
        if (!create)
            return { error: "No '" + name + ":' section in the note" };
        const existing = holder.note || '';
        const sep = existing === '' ? '' : /\n\n$/.test(existing) ? '' : /\n$/.test(existing) ? '\n' : '\n\n';
        const runs = (sep ? [{ text: sep }] : []);
        runs.push({ text: currentLabel(name) + ':', bold: true });
        linkRuns(' ' + text).forEach(function (r) { runs.push(r); });
        noteText.append(runsToText(runs));
        return { created: true };
    }
    const sec = found.first;
    const ranges = noteText.ranges(TextComponent.Paragraphs, false);
    if (ranges.length !== paras.length)
        return { error: 'Cannot locate the section: paragraph ranges do not match the note' };
    const anchored = [Text.FindOption.Anchored];
    const labelRange = noteText.find(sec.label, anchored, ranges[sec.start]);
    if (!labelRange)
        return { error: 'Cannot locate the ' + name + ': label in the note' };
    let from = labelRange.end;
    const hasSpace = noteText.find(' ', anchored, new Text.Range(from, ranges[sec.start].end));
    if (hasSpace)
        from = hasSpace.end;
    let to = ranges[sec.last].end;
    if (/\n$/.test(paras[sec.last].string)) {
        const nl = noteText.find('\n', [Text.FindOption.Backwards, Text.FindOption.Anchored], ranges[sec.last]);
        if (nl)
            to = nl.start;
    }
    const runs = linkRuns((hasSpace || text === '' ? '' : ' ') + text);
    noteText.replace(new Text.Range(from, to), runsToText(runs));
    return {};
}
/** Result fields for a --note-section update: the section name, and created when --create added it. */
function sectionFields(r, name) {
    if (!r)
        return {};
    return r.created ? { section: name, created: true } : { section: name };
}
/** "[object Task.Status: Dropped]" → "Dropped"; Omni enums stringify with their type wrapper. */
function enumName(v) {
    const s = String(v);
    const m = s.match(/:\s*(\w+)\]$/);
    return m ? (m[1] ?? s) : s;
}
/** Not completed or dropped. OmniFocus calls such a task Available, Next, Blocked, DueSoon or Overdue. */
function isRemaining(t) {
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
        return false;
    return !(t.completed || t.effectivelyCompleted || t.effectivelyDropped);
}
/** Can be worked on now: every remaining status but Blocked. */
function isActionable(t) {
    const s = t.taskStatus;
    return s === Task.Status.Available || s === Task.Status.Next || s === Task.Status.DueSoon || s === Task.Status.Overdue;
}
/** A remaining flagged task; a project's root task is the project, not a task to list. */
function isFlaggedTask(t) {
    return t.flagged && !t.project && isRemaining(t);
}
/**
 * normalizeTask — single canonical task shape used by getTask, searchTasks, and listTasks.
 * Eliminates field-set drift across the three query functions.
 * OfoTask is declared in ofo-contract.d.ts (ambient, no import needed here).
 */
function normalizeTask(t) {
    let plannedDate = null;
    try {
        plannedDate = t.plannedDate || null;
    }
    catch (_) { }
    let catchUp = null;
    let schedType = null;
    if (t.repetitionRule) {
        try {
            catchUp = t.repetitionRule.catchUpAutomatically;
        }
        catch (_) { }
        try {
            schedType = enumName(t.repetitionRule.scheduleType);
        }
        catch (_) { }
    }
    return {
        id: t.id.primaryKey,
        name: t.name,
        project: t.containingProject ? t.containingProject.name : null,
        tags: t.tags.map(function (tag) { return tag.name; }),
        flagged: t.flagged,
        completed: t.completed,
        dueDate: t.dueDate || null,
        deferDate: t.deferDate || null,
        plannedDate: plannedDate,
        completionDate: t.completionDate || null,
        estimatedMinutes: t.estimatedMinutes || null,
        note: t.note || null,
        added: t.added || null,
        modified: t.modified || null,
        repetitionRule: t.repetitionRule ? t.repetitionRule.ruleString : null,
        repetitionCatchUp: catchUp,
        repetitionScheduleType: schedType,
        taskStatus: enumName(t.taskStatus),
    };
}
/**
 * computeStats — single-pass stats over all tasks, mirroring taskMetrics.collectAllMetrics().
 * Canonical inbox count: inbox.filter(Available) — matches what OmniFocus shows.
 */
function computeStats(allTasks) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart.getTime() + 86400000);
    let inboxCount = 0;
    inbox.forEach(function (t) {
        if (t.taskStatus === Task.Status.Available)
            inboxCount++;
    });
    let overdue = 0, flagged = 0, dueToday = 0, totalActive = 0, withEstimate = 0, plannedToday = 0;
    allTasks.forEach(function (t) {
        if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
            return;
        if (t.effectivelyCompleted || t.effectivelyDropped)
            return;
        totalActive++;
        if (t.flagged && t.taskStatus === Task.Status.Available)
            flagged++;
        if (t.dueDate && t.dueDate < todayStart)
            overdue++;
        if (t.dueDate && t.dueDate >= todayStart && t.dueDate < todayEnd)
            dueToday++;
        if (t.estimatedMinutes != null && t.estimatedMinutes > 0)
            withEstimate++;
        try {
            if (t.plannedDate && t.plannedDate >= todayStart && t.plannedDate < todayEnd)
                plannedToday++;
        }
        catch (_) { }
    });
    let activeProjects = 0, reviewOverdue = 0;
    flattenedProjects.forEach(function (p) {
        if (effectiveStatus(p) !== Project.Status.Active)
            return;
        activeProjects++;
        if (p.nextReviewDate && p.nextReviewDate < todayStart)
            reviewOverdue++;
    });
    return {
        inbox: inboxCount,
        overdue,
        flagged,
        dueToday,
        activeProjects,
        activeTasks: totalActive,
        reviewOverdue,
        plannedToday,
        withEstimate,
    };
}
// === INFO ===
function getTask(args) {
    const id = args.id;
    const type = args.type || 'task';
    if (type === 'project') {
        const p = Project.byIdentifier(id);
        if (!p)
            return { success: false, error: 'Project not found: ' + id };
        let projPlannedDate = null;
        try {
            projPlannedDate = p.plannedDate ? p.plannedDate.toISOString() : null;
        }
        catch (_) { }
        const statusCounts = {};
        const droppedTasks = [];
        p.flattenedTasks.forEach(function (t) {
            const status = enumName(t.taskStatus);
            statusCounts[status] = (statusCounts[status] || 0) + 1;
            if (status === 'Dropped')
                droppedTasks.push(briefTask(t));
        });
        return {
            success: true,
            project: {
                id: p.id.primaryKey,
                name: p.name,
                status: String(p.status),
                completed: p.completed,
                flagged: p.flagged,
                dueDate: p.dueDate ? p.dueDate.toISOString() : null,
                deferDate: p.deferDate ? p.deferDate.toISOString() : null,
                plannedDate: projPlannedDate,
                estimatedMinutes: p.estimatedMinutes,
                note: p.note,
                tags: p.tags.map(function (tag) { return tag.name; }),
                taskCount: p.flattenedTasks.length,
                statusCounts: statusCounts,
                droppedTasks: droppedTasks,
                sequential: p.sequential,
                completeWithLastAction: p.completedByChildren,
                parentFolder: p.parentFolder ? p.parentFolder.name : null,
                reviewInterval: p.reviewInterval ? {
                    steps: p.reviewInterval.steps,
                    unit: String(p.reviewInterval.unit)
                } : null,
                nextReviewDate: p.nextReviewDate ? p.nextReviewDate.toISOString() : null,
                lastReviewDate: p.lastReviewDate ? p.lastReviewDate.toISOString() : null
            }
        };
    }
    else if (type === 'tag') {
        const tag = Tag.byIdentifier(id);
        if (!tag)
            return { success: false, error: 'Tag not found: ' + id };
        const activeTasks = [];
        tag.remainingTasks.forEach(function (t) {
            if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
                return;
            if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
                return;
            activeTasks.push(t);
        });
        return {
            success: true,
            tag: {
                id: tag.id.primaryKey,
                name: tag.name,
                activeTaskCount: activeTasks.length,
                tasks: activeTasks.slice(0, 50).map(function (t) {
                    return {
                        id: t.id.primaryKey,
                        name: t.name,
                        project: t.containingProject ? t.containingProject.name : null,
                        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
                        flagged: t.flagged
                    };
                })
            }
        };
    }
    else {
        const t = Task.byIdentifier(id);
        if (!t)
            return { success: false, error: 'Task not found: ' + id };
        return { success: true, task: { ...normalizeTask(t), children: childSummaries(t), parent: parentSummary(t) } };
    }
}
/** Direct children of a task: id, name, taskStatus. */
function childSummaries(t) {
    return t.children.map(function (c) {
        return { id: c.id.primaryKey, name: c.name, taskStatus: enumName(c.taskStatus) };
    });
}
/** The enclosing action group; null when the task sits directly in a project (or the inbox). */
function parentSummary(t) {
    const par = t.parent;
    if (!par)
        return null;
    // Some versions answer a project's root task for a top-level task.
    const proj = t.containingProject;
    if (proj && proj.task && proj.task.id.primaryKey === par.id.primaryKey)
        return null;
    return { id: par.id.primaryKey, name: par.name };
}
// === COMPLETE ===
function completeTask(args) {
    const id = args.id;
    const t = Task.byIdentifier(id);
    if (!t)
        return { success: false, error: 'Task not found: ' + id };
    t.markComplete();
    return { success: true, task: { id: t.id.primaryKey, name: t.name, completed: true } };
}
// === COMPLETE AND WAIT ===
/**
 * Create a follow-up right after a task, tagged `tag` and linking back, then complete the task.
 * The follow-up comes first: if it can't be made, nothing is completed, and a project that completes
 * with its last action stays open.
 */
function completeAndWait(args) {
    const id = args.id;
    const t = Task.byIdentifier(id);
    if (!t)
        return { success: false, error: 'Task not found: ' + id };
    if (t.project)
        return { success: false, error: 'That is a project; --await works on single tasks' };
    if (t.completed)
        return { success: false, error: 'Task is already completed: ' + t.name };
    if (!args.tag)
        return { success: false, error: 'Missing required arg: tag' };
    const tag = resolveTag(args.tag);
    if (!tag)
        return { success: false, error: 'Tag not found: ' + args.tag };
    const oldName = t.name;
    let next;
    try {
        next = new Task(args.name || 'Waiting on reply: ' + oldName, t.after);
        next.addTag(tag);
        applyNote(next, 'Source: [' + oldName.replace(/[\[\]]/g, '') + '](omnifocus:///task/' + id + ')', false, false);
    }
    catch (e) {
        return { success: false, error: 'Could not create the follow-up, so nothing was completed: ' + String(e instanceof Error ? e.message : e) };
    }
    t.markComplete();
    return {
        success: true,
        task: { id: id, name: oldName, completed: true },
        followUp: { id: next.id.primaryKey, name: next.name, project: next.containingProject ? next.containingProject.name : 'Inbox' }
    };
}
// === DROP ===
function dropTask(args) {
    const id = args.id;
    const allOccurrences = args.allOccurrences || false;
    const t = Task.byIdentifier(id);
    if (!t)
        return { success: false, error: 'Task not found: ' + id };
    if (allOccurrences && !t.repetitionRule) {
        return { success: false, error: 'Task is not repeating; use without --all to drop it.' };
    }
    // Ending the last remaining action of a project set to complete with its last
    // action would complete the project too; refuse unless --force.
    const proj = t.containingProject;
    const endsTask = allOccurrences || !t.repetitionRule;
    if (proj && endsTask && proj.completedByChildren && !args.force) {
        const others = proj.flattenedTasks.filter(function (x) {
            return x.id.primaryKey !== t.id.primaryKey && !x.completed &&
                x.taskStatus !== Task.Status.Completed && x.taskStatus !== Task.Status.Dropped;
        });
        if (others.length === 0) {
            return { success: false, error: 'Dropping "' + t.name + '" would leave project "' + proj.name +
                    '" with no remaining actions, and it completes with its last action. Use --force to drop anyway.' };
        }
    }
    t.drop(allOccurrences);
    return { success: true, task: { id: t.id.primaryKey, name: t.name, dropped: true } };
}
// === DELETE ===
/** Delete ONE task (its subtasks go with it). Projects, folders and tags are refused. */
function deleteTask(args) {
    const id = args.id;
    if (Project.byIdentifier(id))
        return { success: false, error: 'Refusing to delete a project: ofo delete removes single tasks only.' };
    if (Folder.byIdentifier(id))
        return { success: false, error: 'Refusing to delete a folder: ofo delete removes single tasks only.' };
    if (Tag.byIdentifier(id))
        return { success: false, error: 'Refusing to delete a tag: ofo delete removes single tasks only.' };
    const t = Task.byIdentifier(id);
    if (!t)
        return { success: false, error: 'Task not found: ' + id };
    if (t.project)
        return { success: false, error: 'Refusing to delete a project: ofo delete removes single tasks only.' };
    // Same guard as drop: deleting the last remaining action of a "complete with last action" project
    // would leave it with nothing to complete; refuse unless --force. Subtasks go with the task.
    const proj = t.containingProject;
    if (proj && proj.completedByChildren && !args.force) {
        const going = { [t.id.primaryKey]: true };
        t.flattenedChildren.forEach(function (c) { going[c.id.primaryKey] = true; });
        const others = proj.flattenedTasks.filter(function (x) {
            return !going[x.id.primaryKey] && !x.completed &&
                x.taskStatus !== Task.Status.Completed && x.taskStatus !== Task.Status.Dropped;
        });
        if (others.length === 0) {
            return { success: false, error: 'Deleting "' + t.name + '" would leave project "' + proj.name +
                    '" with no remaining actions, and it completes with its last action. Use --force to delete anyway.' };
        }
    }
    const out = { id: t.id.primaryKey, name: t.name, deleted: true, deletedSubtasks: t.flattenedChildren.length };
    deleteObject(t);
    return { success: true, task: out };
}
// === TAG RESOLUTION ===
/**
 * resolveTag — a tag ref is an ID, an omnifocus:///tag/<id> link, or a name.
 * IDs are stable; names are renamable. Returns null when nothing matches.
 */
function resolveTag(ref) {
    const id = String(ref).replace(/^omnifocus:\/\/\/tag\//, '');
    return Tag.byIdentifier(id) || flattenedTags.byName(id) || null;
}
/** resolveTags — resolve every ref or fail naming the first unknown one. */
function resolveTags(refs) {
    const tags = [];
    for (let i = 0; i < refs.length; i++) {
        const tag = resolveTag(refs[i]);
        if (!tag)
            return { tags: [], error: 'Tag not found: ' + refs[i] };
        tags.push(tag);
    }
    return { tags };
}
/** The placement flags that can't go together, or null. */
function placementError(args) {
    const given = [args.before, args.after, args.top, args.bottom].filter(function (v) { return v !== undefined && v !== false; }).length;
    if (given > 1)
        return 'Give only one of --before, --after, --top, --bottom';
    if ((args.before || args.after) && (args.parent || args.project))
        return '--before/--after cannot be combined with --parent/--project';
    return null;
}
function placeUnder(p, atTop) {
    return { location: atTop ? p.beginning : p.ending, container: { type: 'task', id: p.id.primaryKey, name: p.name }, childrenOf: function () { return p.children; } };
}
function placeInProject(p, atTop) {
    return { location: atTop ? p.task.beginning : p.task.ending, container: { type: 'project', id: p.id.primaryKey, name: p.name }, childrenOf: function () { return p.task.children; } };
}
function placeInInbox(atTop) {
    return { location: atTop ? inbox.beginning : inbox.ending, container: { type: 'inbox', id: '', name: 'Inbox' }, childrenOf: function () { return Array.prototype.slice.call(inbox); } };
}
/** Right before or after an anchor task, in the anchor's own container. */
function placeBeside(anchor, before) {
    const ap = anchor.parent;
    const place = ap && !ap.project ? placeUnder(ap, false) : anchor.containingProject ? placeInProject(anchor.containingProject, false) : placeInInbox(false);
    place.location = before ? anchor.before : anchor.after;
    return place;
}
/** The anchor of --before/--after, or why it can't be one. */
function resolveAnchor(id) {
    const anchor = Task.byIdentifier(id);
    if (!anchor)
        return { error: 'Anchor task not found: ' + id };
    if (anchor.project)
        return { error: 'Anchor is a project root task: ' + id };
    return { anchor: anchor };
}
/** A container's remaining children in order, short. */
function siblingOrder(place) {
    return Array.prototype.slice.call(place.childrenOf()).filter(isRemaining).map(briefTask);
}
function briefTask(t) { return { id: t.id.primaryKey, name: t.name }; }
// === CREATE ===
function createTask(args) {
    const conflict = placementError(args);
    if (conflict)
        return { success: false, error: conflict };
    const atTop = args.top === true;
    let place;
    if (args.before || args.after) {
        const r = resolveAnchor((args.before || args.after));
        if (r.error)
            return { success: false, error: r.error };
        place = placeBeside(r.anchor, !!args.before);
    }
    else if (args.parent) {
        // `parent` (task ID) wins over `project` when both are supplied — nesting
        // a task under an existing parent implies that parent's containing project.
        const parentTask = Task.byIdentifier(args.parent);
        if (!parentTask)
            return { success: false, error: 'Parent task not found: ' + args.parent };
        place = placeUnder(parentTask, atTop);
    }
    else if (args.project) {
        const r = resolveProject(args.project);
        if (r.error)
            return { success: false, error: r.error };
        place = placeInProject(r.project, atTop);
    }
    else {
        place = placeInInbox(atTop);
    }
    const placed = !!(args.before || args.after || args.top || args.bottom);
    const resolvedTags = resolveTags(args.tags || []);
    if (resolvedTags.error)
        return { success: false, error: resolvedTags.error };
    const notReady = approvalError(resolvedTags.tags, args.note);
    if (notReady)
        return { success: false, error: notReady };
    const t = new Task(args.name, place.location);
    let noteWarning = null;
    if (args.note)
        noteWarning = applyNote(t, args.note, false, args.plainNote === true);
    if (args.flagged)
        t.flagged = true;
    if (args.due)
        t.dueDate = parseDate(args.due);
    if (args.defer)
        t.deferDate = parseDate(args.defer);
    if (args.estimate)
        t.estimatedMinutes = args.estimate;
    if (args.plannedDate !== undefined) {
        try {
            t.plannedDate = args.plannedDate === null ? null : parseDate(args.plannedDate);
        }
        catch (_) { }
    }
    resolvedTags.tags.forEach(function (tag) { t.addTag(tag); });
    let createPlannedDate = null;
    try {
        createPlannedDate = t.plannedDate ? t.plannedDate.toISOString() : null;
    }
    catch (_) { }
    return {
        success: true,
        task: {
            id: t.id.primaryKey,
            name: t.name,
            project: t.containingProject ? t.containingProject.name : 'Inbox',
            plannedDate: createPlannedDate
        },
        ...(placed ? { order: siblingOrder(place) } : {}),
        ...(noteWarning ? { noteWarning } : {})
    };
}
// === MOVE ===
function moveTask(args) {
    const ids = args.ids || [];
    if (ids.length === 0)
        return { success: false, error: 'No task ids given' };
    const tasks = [];
    for (const id of ids) {
        const t = Task.byIdentifier(id);
        if (!t)
            return { success: false, error: 'Task not found: ' + id };
        if (t.project)
            return { success: false, error: 'Cannot move a project root task: ' + id };
        tasks.push(t);
    }
    const movedIds = tasks.map(function (t) { return t.id.primaryKey; });
    const conflict = placementError(args);
    if (conflict)
        return { success: false, error: conflict };
    if (args.parent && args.project)
        return { success: false, error: 'Give --parent or --project, not both' };
    if (!args.before && !args.after && !args.top && !args.bottom && !args.parent && !args.project) {
        return { success: false, error: 'Give one of --before, --after, --top, --bottom (or --parent/--project)' };
    }
    // Resolve the destination container and insertion location.
    let place;
    const atTop = args.top === true;
    if (args.before || args.after) {
        const anchorId = (args.before || args.after);
        const r = resolveAnchor(anchorId);
        if (r.error)
            return { success: false, error: r.error };
        if (movedIds.indexOf(r.anchor.id.primaryKey) >= 0)
            return { success: false, error: 'A moved task cannot be its own anchor: ' + anchorId };
        place = placeBeside(r.anchor, !!args.before);
    }
    else if (args.parent) {
        const p = Task.byIdentifier(args.parent);
        if (!p)
            return { success: false, error: 'Parent task not found: ' + args.parent };
        if (movedIds.indexOf(p.id.primaryKey) >= 0)
            return { success: false, error: 'A task cannot be moved into itself: ' + args.parent };
        for (let a = p.parent; a; a = a.parent) {
            if (movedIds.indexOf(a.id.primaryKey) >= 0)
                return { success: false, error: 'Parent is a descendant of a moved task (cycle): ' + args.parent };
        }
        place = placeUnder(p, atTop);
    }
    else if (args.project) {
        const r = resolveProject(args.project);
        if (r.error)
            return { success: false, error: r.error };
        place = placeInProject(r.project, atTop);
    }
    else {
        // Current container: all tasks must share it.
        const keyOf = function (t) {
            if (t.parent && !t.parent.project)
                return 't:' + t.parent.id.primaryKey;
            if (t.containingProject)
                return 'p:' + t.containingProject.id.primaryKey;
            return 'inbox';
        };
        const key = keyOf(tasks[0]);
        for (const t of tasks) {
            if (keyOf(t) !== key)
                return { success: false, error: 'Tasks are in different containers; pass --parent or --project' };
        }
        const t0 = tasks[0];
        place = t0.parent && !t0.parent.project ? placeUnder(t0.parent, atTop)
            : t0.containingProject ? placeInProject(t0.containingProject, atTop) : placeInInbox(atTop);
    }
    // Moving several tasks together keeps their given order (OmniFocus inserts
    // the array in order at the location).
    moveTasks(tasks, place.location);
    return {
        success: true,
        moved: tasks.map(briefTask),
        container: place.container,
        order: siblingOrder(place)
    };
}
// === UPDATE ===
function updateTask(args) {
    const id = args.id;
    const t = Task.byIdentifier(id);
    if (!t)
        return { success: false, error: 'Task not found: ' + id };
    if (args.completeWithLastAction !== undefined && t.children.length === 0) {
        return { success: false, error: '--complete-with-last-action is for a task with children; this one has no children' };
    }
    // Tags first: an unknown tag or an unready approval changes nothing.
    const newSet = args.tags !== undefined ? resolveTags(args.tags) : null;
    if (newSet && newSet.error)
        return { success: false, error: newSet.error };
    if (newSet) {
        const notReady = approvalError(newTags(t, newSet.tags), args.note !== undefined ? args.note : t.note);
        if (notReady)
            return { success: false, error: notReady };
    }
    if (writesNote(args)) {
        const review = approvalTagId();
        const inUse = noteInUse(t, args.force, !newSet || newSet.tags.some(function (x) { return x.id.primaryKey === review; }));
        if (inUse)
            return { success: false, error: inUse };
    }
    let sectionResult = null;
    if (args.noteSection !== undefined) {
        if (args.noteText === undefined)
            return { success: false, error: '--note-section needs --text' };
        sectionResult = applyNoteSection(t, args.noteSection, args.noteText, args.create === true);
        if (sectionResult.error)
            return { success: false, error: sectionResult.error };
    }
    if (args.name !== undefined)
        t.name = args.name;
    let noteWarning = null;
    if (args.note !== undefined)
        noteWarning = applyNote(t, args.note, false, args.plainNote === true);
    if (args.noteAppend !== undefined)
        noteWarning = applyNote(t, args.noteAppend, true, args.plainNote === true) || noteWarning;
    if (args.flagged !== undefined)
        t.flagged = args.flagged;
    if (args.sequential !== undefined)
        t.sequential = args.sequential;
    if (args.completeWithLastAction !== undefined)
        t.completedByChildren = args.completeWithLastAction;
    if (args.due !== undefined)
        t.dueDate = args.due === null ? null : parseDate(args.due);
    if (args.defer !== undefined)
        t.deferDate = args.defer === null ? null : parseDate(args.defer);
    if (args.estimate !== undefined)
        t.estimatedMinutes = args.estimate;
    if (args.repeat === null) {
        t.repetitionRule = null;
    }
    else if (args.repeat !== undefined || args.repeatType !== undefined || args.anchor !== undefined || args.catchUp !== undefined) {
        const cur = t.repetitionRule;
        const ruleString = args.repeat ?? (cur ? cur.ruleString : undefined);
        if (!ruleString)
            return { success: false, error: 'Task does not repeat; give --repeat <RRULE> to add a repeat.' };
        const sched = args.repeatType !== undefined ? Task.RepetitionScheduleType[args.repeatType]
            : (cur ? cur.scheduleType : Task.RepetitionScheduleType.Regularly);
        // A new repeat anchors to the date the task actually uses: defer when it has no due date.
        const anchor = args.anchor !== undefined ? Task.AnchorDateKey[args.anchor]
            : (cur ? cur.anchorDateKey : (t.dueDate ? Task.AnchorDateKey.DueDate : Task.AnchorDateKey.DeferDate));
        const catchUp = args.catchUp !== undefined ? args.catchUp : (cur ? cur.catchUpAutomatically : false);
        if (!sched)
            return { success: false, error: 'Unknown repeat type: ' + String(args.repeatType) + ' (Regularly | FromCompletion | None)' };
        if (!anchor)
            return { success: false, error: 'Unknown anchor: ' + String(args.anchor) + ' (DeferDate | DueDate | PlannedDate)' };
        t.repetitionRule = new Task.RepetitionRule(ruleString, null, sched, anchor, catchUp);
    }
    if (args.plannedDate !== undefined) {
        try {
            t.plannedDate = args.plannedDate === null ? null : parseDate(args.plannedDate);
        }
        catch (_) { }
    }
    if (args.project !== undefined) {
        const projName = args.project;
        if (projName === 'inbox' || projName === '') {
            moveTasks([t], inbox.ending);
        }
        else {
            const r = resolveProject(projName);
            if (r.error)
                return { success: false, error: r.error };
            moveTasks([t], r.project.task.ending);
        }
    }
    if (newSet) {
        t.clearTags();
        newSet.tags.forEach(function (tag) { t.addTag(tag); });
    }
    let updatePlannedDate = null;
    try {
        updatePlannedDate = t.plannedDate ? t.plannedDate.toISOString() : null;
    }
    catch (_) { }
    return {
        success: true,
        task: {
            id: t.id.primaryKey,
            name: t.name,
            project: t.containingProject ? t.containingProject.name : 'Inbox',
            flagged: t.flagged,
            sequential: t.sequential,
            ...(args.completeWithLastAction !== undefined ? { completeWithLastAction: t.completedByChildren } : {}),
            dueDate: t.dueDate ? t.dueDate.toISOString() : null,
            deferDate: t.deferDate ? t.deferDate.toISOString() : null,
            plannedDate: updatePlannedDate,
            repetitionRule: t.repetitionRule ? t.repetitionRule.ruleString : null,
            repetitionScheduleType: t.repetitionRule ? enumName(t.repetitionRule.scheduleType) : null,
            repetitionAnchor: t.repetitionRule ? enumName(t.repetitionRule.anchorDateKey) : null,
            repetitionCatchUp: t.repetitionRule ? t.repetitionRule.catchUpAutomatically : null
        },
        ...(noteWarning ? { noteWarning } : {}),
        ...sectionFields(sectionResult, args.noteSection)
    };
}
// === SEARCH ===
function searchTasks(args) {
    const query = (args.query || '').toLowerCase();
    const limit = args.limit || 50;
    const project = (args.project || '').toLowerCase();
    const results = [];
    flattenedTasks.forEach(function (t) {
        if (results.length >= limit)
            return;
        if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
            return;
        if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
            return;
        if (project && (!t.containingProject || t.containingProject.name.toLowerCase() !== project))
            return;
        const nameMatch = t.name.toLowerCase().indexOf(query) !== -1;
        const noteMatch = t.note && t.note.toLowerCase().indexOf(query) !== -1;
        if (nameMatch || noteMatch) {
            results.push(normalizeTask(t));
        }
    });
    return { success: true, count: results.length, tasks: results };
}
// === SIMILAR ===
const SIMILAR_STOPWORDS = ['the', 'and', 'for', 'with', 'from', 'into', 'about', 'your', 'my', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'or'];
function nameTokens(name) {
    const seen = {};
    return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(function (w) {
        if (w.length < 2 || SIMILAR_STOPWORDS.indexOf(w) !== -1 || seen[w])
            return false;
        seen[w] = true;
        return true;
    });
}
/** Jaccard over two word sets. */
function nameScore(a, b) {
    let shared = 0;
    b.forEach(function (w) { if (a.indexOf(w) !== -1)
        shared++; });
    return shared / (a.length + b.length - shared);
}
/** Active tasks whose names share words with a name (or a task's name): Jaccard over word sets. */
function findSimilar(args) {
    let query = args.query || '';
    let selfId = null;
    if (args.id) {
        const src = Task.byIdentifier(args.id);
        if (!src)
            return { success: false, error: 'Task not found: ' + String(args.id) };
        query = src.name;
        selfId = src.id.primaryKey;
    }
    const qTokens = nameTokens(query);
    if (qTokens.length === 0)
        return { success: false, error: 'Nothing to compare: the name has no words of 2+ letters.' };
    const min = args.min || 0.5;
    const limit = args.limit || 20;
    const scored = [];
    flattenedTasks.forEach(function (t) {
        if (selfId && t.id.primaryKey === selfId)
            return;
        if (t.completed || t.effectivelyCompleted || t.effectivelyDropped)
            return;
        if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
            return;
        const tTokens = nameTokens(t.name);
        if (tTokens.length === 0)
            return;
        const score = nameScore(qTokens, tTokens);
        if (score >= min)
            scored.push({ score: Math.round(score * 100) / 100, task: normalizeTask(t) });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    const top = scored.slice(0, limit).map(function (s) { return Object.assign({ score: s.score }, s.task); });
    return { success: true, query: query, min: min, count: top.length, tasks: top };
}
// === PROJECT FACTS (ofo project audit) ===
function taskState(t) {
    if (isRemaining(t))
        return 'open';
    return t.taskStatus === Task.Status.Dropped || t.effectivelyDropped ? 'dropped' : 'completed';
}
/** A task or project a note links to; null when OmniFocus has none with that ID. A project is tried first: its root task shares its ID. */
function linkedState(id) {
    const p = Project.byIdentifier(id);
    if (p) {
        const st = effectiveStatus(p);
        return { name: p.name, state: st === Project.Status.Done ? 'completed' : st === Project.Status.Dropped ? 'dropped' : 'open' };
    }
    const t = Task.byIdentifier(id);
    return t ? { name: t.name, state: taskState(t) } : null;
}
/**
 * Read-only: one project's whole tree (completed and dropped tasks included) with what `ofo project audit` judges.
 * One pass over the project; the only other lookups are the IDs its notes link to. The rules live in project-audit.ts.
 */
function getProjectFacts(args) {
    const found = resolveProject(args.id);
    const p = found.project;
    if (!p)
        return { success: false, error: String(found.error) };
    const rootId = p.task.id.primaryKey;
    const review = approvalTagId();
    const links = {};
    const collect = function (note) {
        const re = /omnifocus:\/\/\/(?:task|project)\/([\w.-]*\w)/g;
        let m;
        while ((m = re.exec(note)) !== null)
            links[m[1]] = true;
    };
    const words = [];
    collect(p.note || '');
    const tasks = p.flattenedTasks.map(function (t) {
        const id = t.id.primaryKey;
        const state = taskState(t);
        const parentId = t.parent && t.parent.id.primaryKey !== rootId ? t.parent.id.primaryKey : null;
        const note = state === 'open' ? t.note || '' : '';
        const row = {
            id: id, name: t.name, parentId: parentId, state: state, note: note,
            tagIds: t.tags.map(function (tag) { return tag.id.primaryKey; }),
            completionDate: t.completionDate ? t.completionDate.toISOString() : null,
            completeWithLastAction: t.completedByChildren
        };
        if (state === 'open') {
            collect(note);
            words.push({ id: id, parentId: parentId, tokens: nameTokens(t.name) });
            if (review && t.tags.some(function (tag) { return tag.id.primaryKey === review; })) {
                const problem = approvalProblem(t.note);
                if (problem)
                    row.approvalProblem = problem;
            }
        }
        return row;
    });
    const linked = {};
    Object.keys(links).forEach(function (id) { linked[id] = linkedState(id); });
    // A group and its own step often share words; that is no duplicate.
    const similar = [];
    for (let i = 0; i < words.length; i++) {
        for (let j = i + 1; j < words.length; j++) {
            const a = words[i], b = words[j];
            if (a.parentId === b.id || b.parentId === a.id || a.tokens.length === 0 || b.tokens.length === 0)
                continue;
            const score = nameScore(a.tokens, b.tokens);
            if (score >= 0.5)
                similar.push([a.id, b.id, Math.round(score * 100) / 100]);
        }
    }
    const map = mapConventions();
    const moveTagIds = [map.agentTag, map.reviewTag, map.actionTag, map.waitingTag].filter(function (id) { return !!id; });
    return { success: true, project: { id: p.id.primaryKey, name: p.name, note: p.note || '' }, tasks: tasks, linked: linked, similar: similar,
        moveTagIds: moveTagIds, reviewRole: !!review };
}
// === LIST ===
function listTasks(args) {
    const filter = args.filter || 'inbox';
    const limit = args.limit || 100;
    const results = [];
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart.getTime() + 86400000);
    const taskSummary = normalizeTask;
    if (filter === 'inbox') {
        inbox.forEach(function (t) {
            if (results.length >= limit)
                return;
            if (!isRemaining(t))
                return;
            results.push(taskSummary(t));
        });
    }
    else if (filter === 'flagged') {
        flattenedTasks.forEach(function (t) {
            if (results.length >= limit)
                return;
            if (isFlaggedTask(t)) {
                results.push(taskSummary(t));
            }
        });
    }
    else if (filter === 'today') {
        flattenedTasks.forEach(function (t) {
            if (results.length >= limit)
                return;
            if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
                return;
            if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
                return;
            const isDueToday = t.dueDate && t.dueDate >= todayStart && t.dueDate < todayEnd;
            const isFlagged = t.flagged;
            let isPlannedToday = false;
            try {
                isPlannedToday = !!(t.plannedDate && t.plannedDate >= todayStart && t.plannedDate < todayEnd);
            }
            catch (_) { }
            if (isDueToday || isFlagged || isPlannedToday) {
                results.push(taskSummary(t));
            }
        });
    }
    else if (filter === 'overdue') {
        flattenedTasks.forEach(function (t) {
            if (results.length >= limit)
                return;
            if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
                return;
            if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
                return;
            if (t.dueDate && t.dueDate < todayStart) {
                results.push(taskSummary(t));
            }
        });
    }
    else if (filter === 'due-soon') {
        const days = args.days || 7;
        const cutoff = new Date(todayStart.getTime() + days * 86400000);
        flattenedTasks.forEach(function (t) {
            if (results.length >= limit)
                return;
            if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
                return;
            if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
                return;
            if (t.dueDate && t.dueDate >= todayStart && t.dueDate < cutoff) {
                results.push(taskSummary(t));
            }
        });
    }
    else if (filter === 'deferred-soon') {
        // Active tasks that become available between now and N days ahead, soonest first.
        const days = args.days || 7;
        const cutoff = new Date(now.getTime() + days * 86400000);
        const hits = [];
        flattenedTasks.forEach(function (t) {
            if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
                return;
            if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
                return;
            if (t.deferDate && t.deferDate >= now && t.deferDate <= cutoff)
                hits.push(t);
        });
        hits.sort(function (a, b) { return a.deferDate.getTime() - b.deferDate.getTime(); });
        hits.slice(0, limit).forEach(function (t) { results.push(taskSummary(t)); });
    }
    return { success: true, filter: filter, count: results.length, tasks: results };
}
// === PERSPECTIVE ===
/** Normalize an aggregation value (string 'all'|'any'|'none' or numeric 0|1|2) → string. */
function normAggregation(val) {
    if (val === 'any' || val === 1)
        return 'any';
    if (val === 'none' || val === 2)
        return 'none';
    return 'all';
}
function startOfToday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
}
/** Does a task's tag set include the given tag id-or-name? */
function taskHasTagRef(t, ref) {
    return t.tags.some(function (tag) {
        return tag.id.primaryKey === ref || tag.name === ref;
    });
}
/**
 * Evaluate one filter rule against a task.
 * Returns true/false when the rule is understood, or null when the rule key is
 * not supported (so the caller can log it and exclude it from the combination —
 * never silently drop fidelity).
 */
function evalTaskRule(t, rule, unsupported) {
    // Nested aggregation group: { aggregateRules, aggregateType } as OmniFocus stores it, or { rules, aggregation }
    const nested = rule && (rule.aggregateRules || rule.rules);
    if (Array.isArray(nested)) {
        const agg = normAggregation(rule.aggregation !== undefined ? rule.aggregation : rule.aggregateType);
        return evalTaskRules(t, nested, agg, unsupported);
    }
    if (!rule || typeof rule !== 'object')
        return null;
    if (rule.disabledRule !== undefined || rule.comment !== undefined)
        return null; // switched off, or a remark
    const now = new Date();
    const todayStart = startOfToday();
    const done = t.completed || t.effectivelyCompleted || t.taskStatus === Task.Status.Completed;
    const dropped = t.effectivelyDropped || t.taskStatus === Task.Status.Dropped;
    let matched = false;
    for (const key of Object.keys(rule)) {
        const v = rule[key];
        switch (key) {
            case 'aggregation':
            case 'aggregateType': continue; // handled at group level
            case 'actionAvailability': {
                if (v === 'available')
                    matched = t.taskStatus === Task.Status.Available;
                else if (v === 'firstAvailable')
                    matched = t.taskStatus === Task.Status.Available;
                else if (v === 'remaining')
                    matched = !done && !dropped;
                else if (v === 'completed')
                    matched = done;
                else if (v === 'dropped')
                    matched = dropped;
                else
                    return unsupported.push(key + '=' + v), null;
                break;
            }
            case 'actionStatus': {
                if (v === 'flagged')
                    matched = t.flagged;
                else if (v === 'due')
                    matched = !!t.dueDate;
                else
                    return unsupported.push(key + '=' + v), null;
                break;
            }
            case 'actionFlagged':
                matched = t.flagged === (v !== false);
                break;
            case 'actionOverdue':
                matched = !done && !dropped && !!t.dueDate && t.dueDate < todayStart;
                break;
            case 'actionHasDueDate':
                matched = (!!t.dueDate) === (v !== false);
                break;
            case 'actionHasDeferDate':
                matched = (!!t.deferDate) === (v !== false);
                break;
            case 'actionDueSoon': {
                const days = Number(v) || 0;
                const cutoff = new Date(todayStart.getTime() + days * 86400000);
                matched = !done && !dropped && !!t.dueDate && t.dueDate >= todayStart && t.dueDate < cutoff;
                break;
            }
            case 'actionCompletedWithinDays': {
                const days = Number(v) || 0;
                const since = new Date(now.getTime() - days * 86400000);
                matched = !!t.completionDate && t.completionDate >= since;
                break;
            }
            case 'actionHasAnyOfTags':
                matched = v.some(function (r) { return taskHasTagRef(t, r); });
                break;
            case 'actionHasAllOfTags':
                matched = v.every(function (r) { return taskHasTagRef(t, r); });
                break;
            case 'actionHasNoneOfTags':
                matched = !v.some(function (r) { return taskHasTagRef(t, r); });
                break;
            case 'actionHasNoTags':
                matched = (t.tags.length === 0) === (v !== false);
                break;
            case 'actionHasAnyTags':
                matched = (t.tags.length > 0) === (v !== false);
                break;
            case 'actionHasText':
            case 'actionMatchText': {
                const needle = String(v).toLowerCase();
                const hay = (t.name + ' ' + (t.note || '')).toLowerCase();
                matched = hay.indexOf(needle) !== -1;
                break;
            }
            case 'actionDateField': {
                // Paired with actionDateIsToday / relative flags on the same rule object.
                const field = v === 'defer' ? t.deferDate : v === 'completed' ? t.completionDate : t.dueDate;
                if (rule.actionDateIsToday === true) {
                    const end = new Date(todayStart.getTime() + 86400000);
                    matched = !!field && field >= todayStart && field < end;
                }
                else {
                    return unsupported.push('actionDateField:' + JSON.stringify(rule)), null;
                }
                break;
            }
            case 'actionDateIsToday': continue; // consumed by actionDateField
            case 'projectStatus':
            case 'actionHasProjectWithStatus': {
                const proj = t.containingProject;
                const s = String(v).toLowerCase().replace(/[-_ ]/g, '');
                if (s === 'stalled') {
                    matched = !!proj && effectiveStatus(proj) === Project.Status.Active &&
                        !proj.flattenedTasks.some(isActionable);
                }
                else if (s === 'active')
                    matched = !!proj && effectiveStatus(proj) === Project.Status.Active;
                else if (s === 'remaining')
                    matched = !!proj && (effectiveStatus(proj) === Project.Status.Active || effectiveStatus(proj) === Project.Status.OnHold);
                else if (s === 'onhold')
                    matched = !!proj && effectiveStatus(proj) === Project.Status.OnHold;
                else if (s === 'dropped')
                    matched = !!proj && effectiveStatus(proj) === Project.Status.Dropped;
                else if (s === 'completed' || s === 'done')
                    matched = !!proj && effectiveStatus(proj) === Project.Status.Done;
                else
                    return unsupported.push(key + '=' + v), null;
                break;
            }
            case 'actionWithinFocus': {
                const ids = v;
                const proj = t.containingProject;
                matched = !!proj && ids.some(function (fid) {
                    if (proj.id.primaryKey === fid)
                        return true;
                    let f = proj.parentFolder;
                    while (f) {
                        if (f.id.primaryKey === fid)
                            return true;
                        f = f.parent;
                    }
                    return false;
                });
                break;
            }
            default:
                return unsupported.push(key), null;
        }
        if (!matched)
            return false; // multiple keys on one rule = AND
    }
    return matched;
}
/** Combine a rule list against a task per aggregation (all/any/none). Unsupported rules are skipped + logged. */
function evalTaskRules(t, rules, aggregation, unsupported) {
    const results = [];
    for (const rule of rules) {
        const r = evalTaskRule(t, rule, unsupported);
        if (r !== null)
            results.push(r);
    }
    if (results.length === 0)
        return true; // nothing evaluable → don't exclude
    if (aggregation === 'any')
        return results.some(function (x) { return x; });
    if (aggregation === 'none')
        return !results.some(function (x) { return x; });
    return results.every(function (x) { return x; }); // 'all'
}
function getPerspective(args) {
    const name = args.name || null;
    const id = args.id || null;
    // limit 0 (or unset) = uncapped; the old silent 100 cap is gone.
    const limit = args.limit || 0;
    let target = null;
    if (id)
        target = Perspective.Custom.byIdentifier(id);
    else if (name)
        target = Perspective.Custom.byName(name);
    if (!target)
        return { success: false, error: 'Perspective not found: ' + (name || id) };
    const rules = (target.archivedFilterRules || []);
    const aggregation = normAggregation(target.archivedTopLevelFilterAggregation);
    // Project-output fast path: a stalled-projects perspective returns projects, not tasks.
    const isStalledProjects = rules.some(function (r) {
        return r.actionHasProjectWithStatus === 'stalled' || r.projectHasNoAvailableActions === true;
    }) && !rules.some(function (r) {
        return r.actionHasAnyOfTags || r.actionHasAllOfTags || r.actionAvailability === 'completed';
    });
    const unsupported = [];
    const results = [];
    let truncated = false;
    if (isStalledProjects) {
        flattenedProjects.forEach(function (p) {
            if (limit > 0 && results.length >= limit) {
                truncated = true;
                return;
            }
            if (effectiveStatus(p) !== Project.Status.Active)
                return;
            const remaining = p.flattenedTasks.filter(isRemaining);
            const available = p.flattenedTasks.filter(isActionable);
            if (remaining.length > 0 && available.length === 0) {
                results.push({
                    id: p.id.primaryKey, name: p.name, type: 'project',
                    remainingTasks: remaining.length, availableTasks: 0,
                    modifiedDate: p.modified ? p.modified.toISOString() : null
                });
            }
        });
    }
    else {
        flattenedTasks.forEach(function (t) {
            if (limit > 0 && results.length >= limit) {
                truncated = true;
                return;
            }
            if (!evalTaskRules(t, rules, aggregation, unsupported))
                return;
            results.push({
                id: t.id.primaryKey, name: t.name, type: 'task',
                project: t.containingProject ? t.containingProject.name : null,
                dueDate: t.dueDate ? t.dueDate.toISOString() : null,
                flagged: t.flagged,
                taskStatus: enumName(t.taskStatus),
                tags: t.tags.map(function (tag) { return tag.name; })
            });
        });
    }
    // Deduplicate unsupported rule keys (logged, never silently dropped).
    const unsupportedUnique = unsupported.filter(function (v, i) { return unsupported.indexOf(v) === i; });
    const out = {
        success: true,
        perspective: target.name,
        perspectiveId: target.id.primaryKey,
        filterRules: rules,
        aggregation: aggregation,
        count: results.length,
        truncated: truncated,
        items: results
    };
    if (unsupportedUnique.length > 0)
        out.unsupportedRules = unsupportedUnique;
    return out;
}
// === PERSPECTIVE CONFIGURE ===
function configurePerspective(args) {
    const name = args.name || null;
    const id = args.id || null;
    let target = null;
    if (id)
        target = Perspective.Custom.byIdentifier(id);
    else if (name)
        target = Perspective.Custom.byName(name);
    if (!target)
        return { success: false, error: 'Perspective not found: ' + (name || id) };
    const rules = args.rules;
    const aggregation = args.aggregation;
    if (!rules && !aggregation) {
        return { success: false, error: 'At least one of rules or aggregation is required' };
    }
    if (rules)
        target.archivedFilterRules = rules;
    if (aggregation)
        target.archivedTopLevelFilterAggregation = aggregation;
    return {
        success: true,
        perspective: target.name,
        perspectiveId: target.id.primaryKey,
        filterRules: target.archivedFilterRules,
        aggregation: target.archivedTopLevelFilterAggregation
    };
}
// === TAG ===
function tagTask(args) {
    const id = args.id;
    const t = Task.byIdentifier(id);
    if (!t)
        return { success: false, error: 'Task not found: ' + id };
    const warnings = [];
    const addNames = args.add || [];
    const removeNames = args.remove || [];
    // Check for add+remove conflict
    for (let i = 0; i < addNames.length; i++) {
        if (removeNames.indexOf(addNames[i]) !== -1) {
            return { success: false, error: 'Cannot add and remove the same tag: ' + addNames[i] };
        }
    }
    // Resolve everything first so an unknown tag changes nothing
    const toRemove = resolveTags(removeNames);
    if (toRemove.error)
        return { success: false, error: toRemove.error };
    const toAdd = resolveTags(addNames);
    if (toAdd.error)
        return { success: false, error: toAdd.error };
    const notReady = approvalError(newTags(t, toAdd.tags), args.note !== undefined ? args.note : t.note);
    if (notReady)
        return { success: false, error: notReady };
    if (args.writesNote === true) {
        const review = approvalTagId();
        const inUse = noteInUse(t, args.force, !toRemove.tags.some(function (x) { return x.id.primaryKey === review; }));
        if (inUse)
            return { success: false, error: inUse };
    }
    // Remove first (idempotent), then add
    toRemove.tags.forEach(function (tag) { t.removeTag(tag); });
    toAdd.tags.forEach(function (tag) { t.addTag(tag); });
    const result = {
        success: true,
        task: {
            id: t.id.primaryKey,
            name: t.name,
            tags: t.tags.map(function (tag) { return tag.name; })
        }
    };
    if (warnings.length > 0)
        result.warnings = warnings;
    return result;
}
// === TAGS ===
function getTags(_args) {
    function buildTree(tagList) {
        const result = [];
        tagList.forEach(function (t) {
            if (t.status === Tag.Status.Dropped)
                return;
            result.push({
                id: t.id.primaryKey,
                name: t.name,
                status: t.status === Tag.Status.Active ? 'active' : 'on-hold',
                children: t.children.length > 0 ? buildTree(t.children) : [],
                activeTaskCount: t.remainingTasks.length
            });
        });
        return result;
    }
    return { success: true, tags: buildTree(tags) };
}
// === TAGGED (first-class tag query) ===
/**
 * getTaggedTasks — all tasks carrying a tag, grouped by containing project with
 * per-project completed/total progress. Uncapped by default (pass limit to cap).
 * The generic tag-listing primitive that `list someday-maybe --tag` used to stand in for.
 */
function getTaggedTasks(args) {
    const tagName = args['tag'] || args['name'] || null;
    const activeOnly = args['activeOnly'] === true;
    const limit = args['limit'] || 0; // 0 = uncapped
    if (!tagName)
        return { success: false, error: 'Missing required arg: tag' };
    const tag = resolveTag(tagName);
    if (!tag)
        return { success: false, error: 'Tag not found: ' + tagName };
    // remainingTasks = incomplete; tasks = every task carrying the tag.
    const source = activeOnly ? tag.remainingTasks : tag.tasks;
    const groups = {};
    let totalTasks = 0;
    let completedTasks = 0;
    source.forEach(function (t) {
        if (limit > 0 && totalTasks >= limit)
            return;
        if (t.effectivelyDropped || t.taskStatus === Task.Status.Dropped)
            return;
        const projName = t.containingProject ? t.containingProject.name
            : (t.inInbox ? '(inbox)' : '(no project)');
        if (!groups[projName])
            groups[projName] = { project: projName, total: 0, completed: 0, tasks: [] };
        const done = t.completed || t.effectivelyCompleted || t.taskStatus === Task.Status.Completed;
        groups[projName].total++;
        if (done) {
            groups[projName].completed++;
            completedTasks++;
        }
        totalTasks++;
        groups[projName].tasks.push(normalizeTask(t));
    });
    const groupList = Object.keys(groups).map(function (k) { return groups[k]; });
    return {
        success: true,
        tag: tag.name,
        tagId: tag.id.primaryKey,
        activeOnly: activeOnly,
        projectCount: groupList.length,
        taskCount: totalTasks,
        completed: completedTasks,
        total: totalTasks,
        truncated: limit > 0 && totalTasks >= limit,
        groups: groupList
    };
}
// === CREATE BATCH ===
function createBatch(args) {
    const items = args.items;
    const results = [];
    items.forEach(function (item) {
        try {
            results.push(createTask(item));
        }
        catch (e) {
            results.push({ success: false, error: String(e) });
        }
    });
    const created = results.filter(function (r) { return r.success; }).length;
    return { success: true, results: results, created: created, failed: items.length - created };
}
// === PERSPECTIVE RULES ===
function resolveIds(obj) {
    if (Array.isArray(obj))
        return obj.map(resolveIds);
    if (obj && typeof obj === 'object') {
        const out = {};
        for (const k of Object.keys(obj)) {
            if (k === 'actionWithinFocus') {
                out[k] = obj[k].map(function (id) {
                    const f = Folder.byIdentifier(id);
                    if (f)
                        return '[' + f.name + '](omnifocus:///folder/' + id + ')';
                    const p = Project.byIdentifier(id);
                    if (p)
                        return '[' + p.name + '](omnifocus:///task/' + id + ')';
                    return id;
                });
            }
            else if (k === 'actionHasAnyOfTags' || k === 'actionHasAllOfTags') {
                out[k] = obj[k].map(function (id) {
                    const t = Tag.byIdentifier(id);
                    return t ? '[' + t.name + '](omnifocus:///tag/' + id + ')' : id;
                });
            }
            else {
                out[k] = resolveIds(obj[k]);
            }
        }
        return out;
    }
    return obj;
}
function getPerspectiveRules(args) {
    const name = args.name || null;
    const perspectives = name
        ? (function () { const p = Perspective.Custom.byName(name); return p ? [p] : []; })()
        : Perspective.Custom.all;
    if (name && perspectives.length === 0) {
        return { success: false, error: 'Perspective not found: ' + name };
    }
    const result = {};
    perspectives.forEach(function (p) {
        result[p.name] = resolveIds(p.archivedFilterRules);
    });
    return { success: true, rules: result };
}
// === DUMP ===
function dumpDatabase(args) {
    // No cap unless asked: `limit` cuts the list and the result says so (truncated, totalTasks).
    const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : Infinity;
    const withNotes = args.notes === true;
    const activeTasks = [];
    let totalTasks = 0;
    flattenedTasks.forEach(function (t) {
        if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
            return;
        if (t.effectivelyCompleted || t.effectivelyDropped)
            return;
        totalTasks++;
        if (activeTasks.length >= limit)
            return;
        const item = {
            id: t.id.primaryKey,
            name: t.name,
            project: t.containingProject ? t.containingProject.name : null,
            flagged: t.flagged,
            dueDate: t.dueDate ? t.dueDate.toISOString() : null,
            deferDate: t.deferDate ? t.deferDate.toISOString() : null,
            tags: t.tags.map(function (tag) { return tag.name; }),
            estimatedMinutes: t.estimatedMinutes
        };
        if (withNotes)
            item.note = t.note || null;
        activeTasks.push(item);
    });
    const activeProjects = [];
    flattenedProjects.forEach(function (p) {
        if (effectiveStatus(p) !== Project.Status.Active)
            return;
        const row = {
            id: p.id.primaryKey,
            name: p.name,
            folder: p.parentFolder ? p.parentFolder.name : null,
            flagged: p.flagged,
            dueDate: p.dueDate ? p.dueDate.toISOString() : null,
            taskCount: p.flattenedTasks.length,
            sequential: p.sequential
        };
        if (withNotes)
            row.note = p.note || null;
        activeProjects.push(row);
    });
    const perspectiveNames = Perspective.Custom.all.map(function (p) {
        return p.name;
    });
    const result = {
        success: true,
        taskCount: activeTasks.length,
        projectCount: activeProjects.length,
        tasks: activeTasks,
        projects: activeProjects,
        perspectives: perspectiveNames
    };
    if (activeTasks.length < totalTasks) {
        result.truncated = true;
        result.totalTasks = totalTasks;
    }
    return result;
}
// === STATS ===
/** Version of the installed Attache plug-in, so the CLI can warn when it lags the source. */
function installedPluginVersion() {
    try {
        const p = PlugIn.find('com.totallytools.omnifocus.attache', null);
        return p ? p.version.versionString : null;
    }
    catch (_) {
        return null;
    }
}
function getStats(_args) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart.getTime() + 86400000);
    let inbox_count = 0;
    let flagged = 0;
    let overdue = 0;
    let totalActive = 0;
    let withEstimate = 0;
    let plannedToday = 0;
    inbox.forEach(function (t) {
        if (isRemaining(t))
            inbox_count++;
    });
    flattenedTasks.forEach(function (t) {
        if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
            return;
        if (t.effectivelyCompleted || t.effectivelyDropped)
            return;
        totalActive++;
        if (isFlaggedTask(t))
            flagged++;
        if (t.dueDate && t.dueDate < todayStart)
            overdue++;
        if (t.estimatedMinutes != null && t.estimatedMinutes > 0)
            withEstimate++;
        try {
            if (t.plannedDate && t.plannedDate >= todayStart && t.plannedDate < todayEnd)
                plannedToday++;
        }
        catch (_) { }
    });
    let projectCount = 0;
    let reviewOverdue = 0;
    flattenedProjects.forEach(function (p) {
        if (effectiveStatus(p) !== Project.Status.Active)
            return;
        projectCount++;
        if (p.nextReviewDate && p.nextReviewDate < todayStart)
            reviewOverdue++;
    });
    return {
        success: true,
        inbox: inbox_count,
        flagged: flagged,
        overdue: overdue,
        activeProjects: projectCount,
        activeTasks: totalActive,
        reviewOverdue: reviewOverdue,
        plannedToday: plannedToday,
        withEstimate: withEstimate,
        pluginVersion: installedPluginVersion()
    };
}
/** TypeScript declarations (argument and return types) from the running OmniFocus; read-only. */
function getApi(args) {
    const filter = typeof args['filter'] === 'string' ? args['filter'] : '';
    const a = app;
    if (typeof a.getTypeScriptDeclarations !== 'function') {
        return { success: false, error: 'getTypeScriptDeclarations needs OmniFocus 4.9 or newer' };
    }
    return { success: true, declarations: a.getTypeScriptDeclarations(filter) };
}
// === CLARITY + STALLED (GTD intelligence — Phase 5) ===
function clarityScore(t) {
    let score = 100;
    if (!t.estimatedMinutes)
        score -= 30;
    if (t.tags.length === 0)
        score -= 20;
    if (t.name.length < 10)
        score -= 20;
    if (!t.containingProject)
        score -= 30;
    return Math.max(0, score);
}
function assessClarity(args) {
    const limit = parseInt(args['limit'] || '10');
    const tasks = flattenedTasks;
    const results = tasks
        .filter(function (t) { return !t.completed && t.taskStatus === Task.Status.Available; })
        .map(function (t) {
        return { id: t.id.primaryKey, name: t.name, score: clarityScore(t) };
    })
        .sort(function (a, b) { return a.score - b.score; })
        .slice(0, limit);
    return { success: true, tasks: results };
}
function stalledProjects(args) {
    const daysSince = parseInt(args['days'] || '14');
    const cutoff = new Date(Date.now() - daysSince * 86400000);
    const projects = flattenedProjects;
    const stalled = projects
        .filter(function (p) { return effectiveStatus(p) === Project.Status.Active; })
        .filter(function (p) {
        const hasNextAction = p.flattenedTasks.some(isActionable);
        return !hasNextAction || (p.modified !== null && p.modified < cutoff);
    })
        .map(function (p) {
        return { id: p.id.primaryKey, name: p.name, taskCount: p.flattenedTasks.length };
    });
    return { success: true, projects: stalled };
}
// === HEALTH ===
function getHealth(args) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // Inbox: remaining tasks in inbox
    const inboxTasks = [];
    inbox.forEach(function (t) {
        if (isRemaining(t))
            inboxTasks.push(normalizeTask(t));
    });
    // Overdue: past due date, not completed/dropped
    const overdueTasks = [];
    // Flagged: remaining + flagged, without project root tasks
    const flaggedTasks = [];
    flattenedTasks.forEach(function (t) {
        if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
            return;
        if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
            return;
        if (t.dueDate && t.dueDate < todayStart) {
            overdueTasks.push(normalizeTask(t));
        }
        if (isFlaggedTask(t)) {
            flaggedTasks.push(normalizeTask(t));
        }
    });
    return {
        success: true,
        inbox: { count: inboxTasks.length, tasks: inboxTasks },
        overdue: { count: overdueTasks.length, tasks: overdueTasks },
        flagged: { count: flaggedTasks.length, tasks: flaggedTasks },
    };
}
// === D6.2 — GTD-ESSENTIAL QUERIES (System Map convention-dependent) ===
/**
 * listWaitingFor — tasks with the waitingTag, optionally filtered by age.
 * @requires SystemMap.conventions.waitingTag (caller passes via args.tag)
 */
function listWaitingFor(args) {
    const tagName = args['tag'];
    if (!tagName)
        return { success: false, error: 'Missing required arg: tag (resolve from SystemMap.conventions.waitingTag)' };
    const limit = args['limit'] || 100;
    const ageThresholdDays = args['ageThresholdDays'] || 0;
    const tag = resolveTag(tagName);
    if (!tag)
        return { success: false, error: 'Tag not found: ' + tagName };
    const cutoff = ageThresholdDays > 0 ? new Date(Date.now() - ageThresholdDays * 86400000) : null;
    const results = [];
    tag.remainingTasks.forEach(function (t) {
        if (results.length >= limit)
            return;
        if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
            return;
        if (t.effectivelyCompleted || t.effectivelyDropped || t.completed)
            return;
        if (cutoff && t.modified && t.modified >= cutoff)
            return;
        results.push(normalizeTask(t));
    });
    return { success: true, tag: tagName, ageThresholdDays: ageThresholdDays, count: results.length, tasks: results };
}
/**
 * listSomedayMaybe — tasks in the somedayTag, or all tasks under projects in the somedayFolder.
 * @requires SystemMap.conventions.somedayTag AND/OR SystemMap.conventions.somedayFolder
 */
function listSomedayMaybe(args) {
    const tagName = args['tag'];
    const folderName = args['folder'];
    if (!tagName && !folderName) {
        return { success: false, error: 'Missing required arg: at least one of tag or folder (resolve from SystemMap.conventions.{somedayTag, somedayFolder})' };
    }
    const limit = args['limit'] || 100;
    const results = [];
    const seenIds = {};
    if (tagName) {
        const tag = resolveTag(tagName);
        if (!tag)
            return { success: false, error: 'Tag not found: ' + tagName };
        tag.remainingTasks.forEach(function (t) {
            if (results.length >= limit)
                return;
            if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
                return;
            if (t.effectivelyCompleted || t.effectivelyDropped)
                return;
            const idKey = t.id.primaryKey;
            if (seenIds[idKey])
                return;
            seenIds[idKey] = true;
            results.push(normalizeTask(t));
        });
    }
    if (folderName) {
        const folder = flattenedFolders.byName(folderName);
        if (folder) {
            folder.flattenedProjects.forEach(function (p) {
                if (results.length >= limit)
                    return;
                if (effectiveStatus(p) !== Project.Status.Active && effectiveStatus(p) !== Project.Status.OnHold)
                    return;
                p.flattenedTasks.forEach(function (t) {
                    if (results.length >= limit)
                        return;
                    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped)
                        return;
                    if (t.effectivelyCompleted || t.effectivelyDropped)
                        return;
                    const idKey = t.id.primaryKey;
                    if (seenIds[idKey])
                        return;
                    seenIds[idKey] = true;
                    results.push(normalizeTask(t));
                });
            });
        }
    }
    return { success: true, count: results.length, tasks: results };
}
/**
 * listNeglectedProjects — active projects not modified in N days (default 30).
 * No System Map dependency (date-based only).
 */
function listNeglectedProjects(args) {
    const daysSinceModified = args['daysSinceModified'] || 30;
    const cutoff = new Date(Date.now() - daysSinceModified * 86400000);
    const limit = args['limit'] || 50;
    const results = [];
    flattenedProjects.forEach(function (p) {
        if (results.length >= limit)
            return;
        if (effectiveStatus(p) !== Project.Status.Active)
            return;
        if (p.modified && p.modified >= cutoff)
            return;
        const ageDays = p.modified ? Math.floor((Date.now() - p.modified.getTime()) / 86400000) : null;
        results.push({
            id: p.id.primaryKey,
            name: p.name,
            folder: p.parentFolder ? p.parentFolder.name : null,
            modified: p.modified ? p.modified.toISOString() : null,
            daysSinceModified: ageDays,
            taskCount: p.flattenedTasks.length
        });
    });
    return { success: true, daysSinceModified: daysSinceModified, count: results.length, projects: results };
}
/**
 * liveTagNames — the tag names of the live project behind a completed or dropped copy of a repeating project.
 * OmniFocus names such a copy `<liveId>.<digits>` and freezes its tags at completion time. Undefined when the
 * id has no such suffix, or the live project is gone.
 */
function liveTagNames(p) {
    const m = /^(.+)\.\d+$/.exec(p.id.primaryKey);
    if (!m)
        return undefined;
    const live = Project.byIdentifier(m[1]);
    return live ? live.tags.map(function (tag) { return tag.name; }) : undefined;
}
/** `{ liveTags }` for a project copy, nothing otherwise. */
function liveTagsField(p) {
    const t = liveTagNames(p);
    return t ? { liveTags: t } : {};
}
/**
 * projectTagsField — `{ projectTags }`: the tags of the project holding a task, plus those of its live project
 * when it is a copy of a repeating project. Cached per project, so a day of tasks costs one lookup per project.
 */
function makeProjectTagsField() {
    const cache = {};
    return function (t) {
        const p = t.containingProject;
        if (!p)
            return {};
        const key = p.id.primaryKey;
        if (!cache[key]) {
            cache[key] = p.tags.map(function (tag) { return tag.name; }).concat(liveTagNames(p) || []);
        }
        return { projectTags: cache[key] };
    };
}
/**
 * listRecentlyCompleted — tasks completed since the given date (and before `untilDate`, if given).
 * Optionally groups results by tag for "What did I accomplish?" reports.
 * `includeProjects` adds the projects completed in the same window. Project root tasks are not tasks.
 */
function listRecentlyCompleted(args) {
    const sinceDateStr = args['sinceDate'];
    const untilDateStr = args['untilDate'];
    const groupByTag = args['groupByTag'];
    const includeProjects = args['includeProjects'];
    const limit = args['limit'] || 200;
    const since = sinceDateStr ? parseDate(sinceDateStr) : new Date(Date.now() - 7 * 86400000);
    const until = untilDateStr ? parseDate(untilDateStr) : null;
    const projectTagsOf = makeProjectTagsField();
    const results = [];
    flattenedTasks.forEach(function (t) {
        if (results.length >= limit)
            return;
        if (t.project)
            return;
        if (t.taskStatus !== Task.Status.Completed)
            return;
        if (!t.completionDate || t.completionDate < since)
            return;
        if (until && t.completionDate >= until)
            return;
        results.push({
            id: t.id.primaryKey,
            name: t.name,
            project: t.containingProject ? t.containingProject.name : null,
            completionDate: t.completionDate.toISOString(),
            tags: t.tags.map(function (tag) { return tag.name; }),
            repeating: !!t.repetitionRule,
            ...projectTagsOf(t)
        });
    });
    if (groupByTag) {
        const grouped = {};
        results.forEach(function (r) {
            if (!r.tags || r.tags.length === 0) {
                if (!grouped['(untagged)'])
                    grouped['(untagged)'] = [];
                grouped['(untagged)'].push(r);
                return;
            }
            r.tags.forEach(function (tagName) {
                if (!grouped[tagName])
                    grouped[tagName] = [];
                grouped[tagName].push(r);
            });
        });
        return { success: true, since: since.toISOString(), count: results.length, grouped: grouped };
    }
    const out = { success: true, since: since.toISOString(), count: results.length, tasks: results };
    if (includeProjects) {
        const projects = [];
        flattenedProjects.forEach(function (p) {
            if (!p.completionDate || p.completionDate < since)
                return;
            if (until && p.completionDate >= until)
                return;
            projects.push({
                id: p.id.primaryKey,
                name: p.name,
                completionDate: p.completionDate.toISOString(),
                folder: p.parentFolder ? p.parentFolder.name : null,
                tags: p.tags.map(function (tag) { return tag.name; }),
                ...liveTagsField(p)
            });
        });
        out['projects'] = projects;
    }
    return out;
}
/**
 * listDropped — tasks and projects dropped in [sinceDate, untilDate) by their own dropDate.
 * A task dropped only because its project or folder was dropped has no dropDate of its own and is left out.
 */
function listDropped(args) {
    const sinceDateStr = args['sinceDate'];
    const untilDateStr = args['untilDate'];
    const limit = args['limit'] || 1000;
    const since = sinceDateStr ? parseDate(sinceDateStr) : new Date(Date.now() - 86400000);
    const until = untilDateStr ? parseDate(untilDateStr) : null;
    const inWindow = function (d) {
        return !!d && d >= since && (!until || d < until);
    };
    const projectTagsOf = makeProjectTagsField();
    const tasks = [];
    flattenedTasks.forEach(function (t) {
        if (tasks.length >= limit)
            return;
        if (t.project)
            return;
        if (!inWindow(t.dropDate))
            return;
        tasks.push({
            id: t.id.primaryKey,
            name: t.name,
            project: t.containingProject ? t.containingProject.name : null,
            dropDate: t.dropDate.toISOString(),
            tags: t.tags.map(function (tag) { return tag.name; }),
            repeating: !!t.repetitionRule,
            ...projectTagsOf(t)
        });
    });
    const projects = [];
    flattenedProjects.forEach(function (p) {
        if (!inWindow(p.dropDate))
            return;
        projects.push({
            id: p.id.primaryKey,
            name: p.name,
            dropDate: p.dropDate.toISOString(),
            folder: p.parentFolder ? p.parentFolder.name : null,
            tags: p.tags.map(function (tag) { return tag.name; }),
            ...liveTagsField(p)
        });
    });
    return { success: true, since: since.toISOString(), count: tasks.length, tasks: tasks, projects: projects };
}
/**
 * dayRecord — the facts of one local day, for the daily note. The plug-in's End of Day action and
 * `ofo end-of-day` both call this. `linkVault` adds the link that runs the "End of Day" macro there.
 */
function dayRecord(args) {
    const date = args['date'];
    if (!date || !eod.isDay(date))
        return { success: false, error: 'date must be YYYY-MM-DD' };
    const { since, until } = eod.dayBounds(date);
    const window = { sinceDate: since, untilDate: until, includeProjects: true, limit: 100000 };
    const done = listRecentlyCompleted({ action: 'ofo-list-recently-completed', ...window });
    const drops = listDropped({ action: 'ofo-list-dropped', ...window });
    const record = eod.buildRecord(date, {
        tasks: done['tasks'], projects: done['projects'],
        droppedTasks: drops['tasks'], droppedProjects: drops['projects'],
    }, args['excludeTags']);
    const vault = args['linkVault'];
    return { success: true, record, ...(vault ? { link: eod.endOfDayLink(vault, record) } : {}) };
}
/**
 * listProjectsForReview — active or on-hold projects whose nextReviewDate ≤ beforeDate (default now).
 */
function listProjectsForReview(args) {
    const beforeDateStr = args['beforeDate'];
    const before = beforeDateStr ? new Date(beforeDateStr) : new Date();
    const limit = args['limit'] || 0; // 0 = no limit
    const results = [];
    let total = 0;
    flattenedProjects.forEach(function (p) {
        const st = effectiveStatus(p);
        if (st !== Project.Status.Active && st !== Project.Status.OnHold)
            return;
        if (!p.nextReviewDate || p.nextReviewDate > before)
            return;
        total++;
        if (limit && results.length >= limit)
            return;
        results.push({
            id: p.id.primaryKey,
            name: p.name,
            folder: p.parentFolder ? p.parentFolder.name : null,
            ...reviewFields(p),
            status: String(p.status)
        });
    });
    return { success: true, beforeDate: before.toISOString(), count: results.length, total: total, truncated: results.length < total, projects: results };
}
/** Projects whose own status is On Hold (only the project's own status is checked, so a project under a dropped folder is still listed). */
function listOnHoldProjects(_args) {
    const results = [];
    flattenedProjects.forEach(function (p) {
        if (p.status !== Project.Status.OnHold)
            return;
        results.push({ id: p.id.primaryKey, name: p.name, folder: p.parentFolder ? p.parentFolder.name : null });
    });
    return { success: true, count: results.length, projects: results };
}
// === D6.2 — PROJECT LIFECYCLE ===
/**
 * markProjectReviewed — set lastReviewDate (default: now). OmniFocus advances nextReviewDate
 * automatically based on reviewInterval.
 */
function markProjectReviewed(args) {
    const id = args['id'];
    if (!id)
        return { success: false, error: 'Missing required arg: id' };
    const reviewDateStr = args['reviewDate'];
    const p = Project.byIdentifier(id);
    if (!p)
        return { success: false, error: 'Project not found: ' + id };
    const reviewDate = reviewDateStr ? new Date(reviewDateStr) : new Date();
    p.lastReviewDate = reviewDate;
    return {
        success: true,
        project: {
            id: p.id.primaryKey,
            name: p.name,
            lastReviewDate: p.lastReviewDate ? p.lastReviewDate.toISOString() : null,
            nextReviewDate: p.nextReviewDate ? p.nextReviewDate.toISOString() : null
        }
    };
}
/**
 * listFolders — folder hierarchy as a tree. Optionally includes projects under each folder.
 */
function listFolders(args) {
    const includeProjects = args['includeProjects'];
    function buildTree(folderList) {
        const result = [];
        folderList.forEach(function (f) {
            if (f.status === Folder.Status.Dropped)
                return;
            const node = {
                id: f.id.primaryKey,
                name: f.name,
                children: f.folders.length > 0 ? buildTree(f.folders) : []
            };
            if (includeProjects) {
                node.projects = f.projects.map(function (p) {
                    return {
                        id: p.id.primaryKey,
                        name: p.name,
                        status: String(p.status),
                        taskCount: p.flattenedTasks.length
                    };
                });
            }
            result.push(node);
        });
        return result;
    }
    return { success: true, folders: buildTree(folders) };
}
/**
 * createProject — create a project at root or inside a named folder.
 * Status mapping (Project.Status):
 *   'active'    → Project.Status.Active   (default for new projects)
 *   'onHold'    → Project.Status.OnHold
 *   'completed' → Project.Status.Done     (OmniFocus uses "Done" not "Completed")
 *   'dropped'   → Project.Status.Dropped
 */
function createProject(args) {
    const name = args['name'];
    if (!name)
        return { success: false, error: 'Missing required arg: name' };
    let location = null;
    if (args['folder']) {
        let folder = flattenedFolders.byName(args['folder']);
        if (!folder && args['createMissing'] === true) {
            folder = new Folder(args['folder'], null);
        }
        if (!folder)
            return { success: false, error: 'Folder not found: ' + args['folder'] };
        location = folder.ending;
    }
    const p = new Project(name, location);
    if (args['note'])
        p.note = args['note'];
    if (args['sequential'] !== undefined)
        p.sequential = args['sequential'];
    if (args['flagged'])
        p.flagged = true;
    if (args['due'])
        p.dueDate = parseDate(args['due']);
    if (args['defer'])
        p.deferDate = parseDate(args['defer']);
    if (args['reviewInterval']) {
        const err = setReviewInterval(p, args['reviewInterval']);
        if (err)
            return { success: false, error: err };
    }
    return {
        success: true,
        project: {
            id: p.id.primaryKey,
            name: p.name,
            folder: p.parentFolder ? p.parentFolder.name : null,
            sequential: p.sequential,
            status: String(p.status)
        }
    };
}
// === PROJECT FROM TEMPLATE ===
/** The distinct names between « and » in a text, in order. */
function placeholderNames(text) {
    const names = [];
    (text.match(/«[^«»]+»/g) || []).forEach(function (m) {
        const name = m.slice(1, -1);
        if (names.indexOf(name) < 0)
            names.push(name);
    });
    return names;
}
/** Fill « » names in an item's name and note. The note is edited through Text ranges, so its links and styles stay. */
function fillPlaceholders(item, values) {
    const noteText = item.noteText;
    Object.keys(values).forEach(function (name) {
        const marker = '«' + name + '»';
        const value = values[name];
        if (item.name.indexOf(marker) >= 0)
            item.name = item.name.split(marker).join(value);
        // Ends: a value can't contain « or » (checked by the caller).
        for (let r = noteText.find(marker); r; r = noteText.find(marker))
            noteText.replace(r, new Text(value, noteText.styleForRange(r)));
    });
}
const TEMPLATE_FOLDER_RE = /^\$FOLDER=(.*)(?:\n|$)/m;
/**
 * Copy a template project (the Templates plug-in's format: « » names, a $FOLDER= line in the note), fill its
 * names and start it active. Every check runs before the copy. Names in the project's own name or note need a
 * value; names found only in its tasks may stay (`unfilled`). $OPTIONAL, $DUE= and $DEFER= are refused: only
 * the plug-in handles those.
 */
function projectFromTemplate(args) {
    const found = resolveProject(args['template']);
    if (found.error)
        return { success: false, error: found.error };
    const template = found.project;
    const values = (args['values'] || {});
    const taskText = template.flattenedTasks.map(function (t) { return t.name + '\n' + (t.note || ''); }).join('\n');
    const note = template.note || '';
    const marker = /\$(?:OPTIONAL|DUE=|DEFER=)/.exec(note + '\n' + taskText);
    if (marker)
        return { success: false, error: 'This template uses ' + marker[0] + ', which only the Templates plug-in supports; create it from the Automation menu' };
    const required = placeholderNames(template.name + '\n' + note);
    const known = placeholderNames(template.name + '\n' + note + '\n' + taskText);
    const missing = required.filter(function (n) { return values[n] === undefined; });
    if (missing.length > 0)
        return { success: false, error: 'Template needs a value for: ' + missing.join(', ') + ' (pass --fill "NAME=value"; an empty value is allowed)' };
    for (const n of Object.keys(values)) {
        if (known.indexOf(n) < 0)
            return { success: false, error: 'Template has no «' + n + '» (it has: ' + (known.join(', ') || 'none') + ')' };
        if (/[«»]/.test(values[n]))
            return { success: false, error: 'A value cannot contain « or »: ' + n };
    }
    const line = TEMPLATE_FOLDER_RE.exec(note);
    const toRoot = args['root'] === true;
    const folderRef = args['folder'] || (line ? line[1].trim() : '');
    if (!toRoot && !folderRef)
        return { success: false, error: 'The template names no $FOLDER=; pass --folder or --root' };
    const folder = toRoot ? null : resolveFolder(folderRef);
    if (!toRoot && !folder)
        return { success: false, error: 'Folder not found: ' + folderRef };
    const p = duplicateSections([template], folder ? folder.ending : library.ending)[0];
    try {
        const noteText = p.noteText;
        const folderLine = line ? noteText.find(line[0]) : null;
        if (folderLine)
            noteText.remove(folderLine);
        fillPlaceholders(p, values);
        p.flattenedTasks.forEach(function (t) { fillPlaceholders(t, values); });
        p.status = Project.Status.Active;
        // The copy carries the template's review date, often years old: start from today.
        p.nextReviewDate = reviewDateFrom(new Date(), p.reviewInterval);
    }
    catch (e) {
        deleteObject(p);
        return { success: false, error: 'Filling the copy failed, so it was removed: ' + String(e instanceof Error ? e.message : e) };
    }
    return {
        success: true,
        project: { id: p.id.primaryKey, name: p.name, folder: p.parentFolder ? p.parentFolder.name : null, ...reviewFields(p) },
        unfilled: known.filter(function (n) { return values[n] === undefined; })
    };
}
/** The local midnight one review interval after `from`. */
function reviewDateFrom(from, interval) {
    const n = interval.steps;
    const y = from.getFullYear(), m = from.getMonth(), d = from.getDate();
    switch (String(interval.unit)) {
        case 'days': return new Date(y, m, d + n);
        case 'weeks': return new Date(y, m, d + 7 * n);
        case 'months': return new Date(y, m + n, d);
        default: return new Date(y + n, m, d);
    }
}
/**
 * updateProject — mutate any combination of name / note / status / folder / sequential / due / defer.
 * Status mapping documented in createProject above.
 */
/**
 * A project's status as OmniFocus treats it: a project inside a dropped folder is dropped,
 * even though its own status still says Active.
 */
function effectiveStatus(p) {
    for (let f = p.parentFolder; f; f = f.parent) {
        if (f.status === Folder.Status.Dropped)
            return Project.Status.Dropped;
    }
    return p.status;
}
/**
 * Project by id, or by exact name among projects that aren't completed or dropped.
 * A name matching several projects is an error, never a guess (a stale repeat copy
 * shares its name with the live project).
 */
function resolveProject(ref) {
    const byId = Project.byIdentifier(ref);
    if (byId)
        return { project: byId };
    const matches = flattenedProjects.filter(function (p) {
        const st = effectiveStatus(p);
        return p.name === ref && st !== Project.Status.Done && st !== Project.Status.Dropped;
    });
    if (matches.length === 1)
        return { project: matches[0] };
    if (matches.length === 0)
        return { error: 'Project not found (or completed/dropped): ' + ref };
    return { error: 'Project name "' + ref + '" matches ' + matches.length + ' projects; pass an id: ' +
            matches.map(function (p) { return p.id.primaryKey; }).join(', ') };
}
const REVIEW_UNITS = ['days', 'weeks', 'months', 'years'];
/**
 * Omni Automation's pattern: read the ReviewInterval object, change it, assign it back
 * (assigning a plain object does nothing). Returns an error message, or null.
 */
function setReviewInterval(p, spec) {
    const s = spec;
    const steps = Number(s.steps);
    let unit = String(s.unit || '').toLowerCase();
    if (unit && unit.charAt(unit.length - 1) !== 's')
        unit += 's';
    if (!(steps > 0) || REVIEW_UNITS.indexOf(unit) === -1) {
        return 'Invalid review interval: ' + String(s.steps) + ' ' + String(s.unit) + ' (e.g. 1 week, 2 weeks, 1 month)';
    }
    const ri = p.reviewInterval;
    ri.steps = steps;
    ri.unit = unit;
    p.reviewInterval = ri;
    return null;
}
function reviewFields(p) {
    const ri = p.reviewInterval;
    return {
        reviewInterval: ri ? { steps: ri.steps, unit: String(ri.unit) } : null,
        nextReviewDate: p.nextReviewDate ? p.nextReviewDate.toISOString() : null,
        lastReviewDate: p.lastReviewDate ? p.lastReviewDate.toISOString() : null
    };
}
function updateProject(args) {
    const id = args['id'];
    if (!id)
        return { success: false, error: 'Missing required arg: id' };
    const p = Project.byIdentifier(id);
    if (!p)
        return { success: false, error: 'Project not found: ' + id };
    if (writesNote(args)) {
        const inUse = noteInUse(p, args['force'], false);
        if (inUse)
            return { success: false, error: inUse };
    }
    let sectionResult = null;
    if (args['noteSection'] !== undefined) {
        if (args['noteText'] === undefined)
            return { success: false, error: '--note-section needs --text' };
        sectionResult = applyNoteSection(p, args['noteSection'], args['noteText'], args['create'] === true);
        if (sectionResult.error)
            return { success: false, error: sectionResult.error };
    }
    if (args['name'] !== undefined)
        p.name = args['name'];
    let noteWarning = null;
    if (args['note'] !== undefined)
        noteWarning = applyNote(p, args['note'], false, args['plainNote'] === true);
    if (args['noteAppend'] !== undefined)
        noteWarning = applyNote(p, args['noteAppend'], true, args['plainNote'] === true) || noteWarning;
    if (args['flagged'] !== undefined)
        p.flagged = args['flagged'];
    if (args['sequential'] !== undefined)
        p.sequential = args['sequential'];
    if (args['singleActions'] !== undefined)
        p.containsSingletonActions = args['singleActions'];
    if (args['completeWithLastAction'] !== undefined)
        p.completedByChildren = args['completeWithLastAction'];
    if (args['due'] !== undefined)
        p.dueDate = args['due'] === null ? null : parseDate(args['due']);
    if (args['defer'] !== undefined)
        p.deferDate = args['defer'] === null ? null : parseDate(args['defer']);
    if (args['status'] !== undefined) {
        const statusStr = String(args['status']).toLowerCase().replace(/[-_]/g, '');
        if (statusStr === 'active')
            p.status = Project.Status.Active;
        else if (statusStr === 'onhold')
            p.status = Project.Status.OnHold;
        else if (statusStr === 'completed' || statusStr === 'done')
            p.status = Project.Status.Done;
        else if (statusStr === 'dropped')
            p.status = Project.Status.Dropped;
        else
            return { success: false, error: 'Invalid status: ' + args['status'] + ' (expected active|onHold|completed|dropped)' };
    }
    if (args['reviewInterval'] !== undefined) {
        const err = setReviewInterval(p, args['reviewInterval']);
        if (err)
            return { success: false, error: err };
    }
    // Set after the interval: changing the interval can recompute nextReviewDate.
    if (args['nextReview'] !== undefined) {
        p.nextReviewDate = args['nextReview'] === null ? null : parseDate(args['nextReview']);
    }
    // Move to root when --root is passed, or when --folder is set to empty string.
    const moveToRoot = args['root'] === true || args['folder'] === '';
    if (moveToRoot) {
        moveSections([p], library.ending);
    }
    else if (args['folder'] !== undefined && args['folder'] !== null) {
        const folderName = args['folder'];
        let folder = flattenedFolders.byName(folderName);
        if (!folder && args['createMissing'] === true) {
            folder = new Folder(folderName, null);
        }
        if (!folder)
            return { success: false, error: 'Folder not found: ' + folderName };
        moveSections([p], folder.ending);
    }
    return {
        success: true,
        project: {
            id: p.id.primaryKey,
            name: p.name,
            folder: p.parentFolder ? p.parentFolder.name : null,
            status: String(p.status),
            sequential: p.sequential,
            singleActions: p.containsSingletonActions,
            completeWithLastAction: p.completedByChildren,
            ...reviewFields(p)
        },
        ...(noteWarning ? { noteWarning } : {}),
        ...sectionFields(sectionResult, args['noteSection'])
    };
}
// === FOLDER MUTATION ===
/** Resolve a folder by primaryKey id first, then by name. */
function resolveFolder(idOrName) {
    const byId = Folder.byIdentifier(idOrName);
    if (byId)
        return byId;
    return flattenedFolders.byName(idOrName);
}
function folderSummary(f) {
    return {
        id: f.id.primaryKey,
        name: f.name,
        parent: f.parent ? f.parent.name : null
    };
}
/** createFolder — create a folder at root or inside a named/id'd parent folder. */
function createFolder(args) {
    const name = args['name'];
    if (!name)
        return { success: false, error: 'Missing required arg: name' };
    let position = null;
    const parentRef = args['parent'] || null;
    if (parentRef) {
        const parent = resolveFolder(parentRef);
        if (!parent)
            return { success: false, error: 'Parent folder not found: ' + parentRef };
        position = parent.ending;
    }
    const f = new Folder(name, position);
    return { success: true, folder: folderSummary(f) };
}
/** renameFolder — rename a folder resolved by id or name. */
function renameFolder(args) {
    const ref = args['id'] || args['folder'];
    const newName = args['name'];
    if (!ref)
        return { success: false, error: 'Missing required arg: id (or folder name to resolve)' };
    if (!newName)
        return { success: false, error: 'Missing required arg: name (the new name)' };
    const f = resolveFolder(ref);
    if (!f)
        return { success: false, error: 'Folder not found: ' + ref };
    f.name = newName;
    return { success: true, folder: folderSummary(f) };
}
/** moveFolder — reparent a folder under another folder, or to root (--root). */
function moveFolder(args) {
    const ref = args['id'] || args['folder'];
    if (!ref)
        return { success: false, error: 'Missing required arg: id (or folder name to resolve)' };
    const f = resolveFolder(ref);
    if (!f)
        return { success: false, error: 'Folder not found: ' + ref };
    const moveToRoot = args['root'] === true || args['parent'] === '';
    if (moveToRoot) {
        moveSections([f], library.ending);
    }
    else {
        const parentRef = args['parent'];
        if (!parentRef)
            return { success: false, error: 'Provide --parent <name|id> or --root' };
        const parent = resolveFolder(parentRef);
        if (!parent)
            return { success: false, error: 'Parent folder not found: ' + parentRef };
        if (parent.id.primaryKey === f.id.primaryKey) {
            return { success: false, error: 'Cannot move a folder into itself' };
        }
        moveSections([f], parent.ending);
    }
    return { success: true, folder: folderSummary(f) };
}
function attacheLibrary(name) {
    const p = PlugIn.find('com.totallytools.omnifocus.attache', null);
    if (!p)
        throw new Error('Attache plug-in not installed');
    return p.library(name);
}
/** Project Health (analyzeHierarchy): --folder <name|id> (default every folder), --depth folders|folders-projects|complete. */
async function aiCheckAnalyzeHierarchy(args, report) {
    const depth = typeof args['depth'] === 'string' && args['depth'] ? args['depth'] : 'folders-projects';
    if (['folders', 'folders-projects', 'complete'].indexOf(depth) === -1) {
        throw new Error('Unknown depth: ' + depth + ' (use folders, folders-projects or complete)');
    }
    const folderRef = typeof args['folder'] === 'string' ? args['folder'] : '';
    const includeSubfolders = args['includeSubfolders'] !== false;
    let folder = null;
    if (folderRef) {
        folder = resolveFolder(folderRef);
        if (!folder)
            throw new Error('Folder not found: ' + folderRef);
    }
    report.scope = { folder: folder ? folder.name : 'All Folders', depth, includeSubfolders };
    const analysis = attacheLibrary('hierarchyAnalysis');
    report.window = attacheLibrary('foundationModelsUtils').contextSize();
    const parsed = analysis.parseScope(folder, depth, includeSubfolders);
    const run = await analysis.runBatches(parsed, depth, function (entry, index) {
        const row = {
            n: index + 1,
            level: entry.batch.level,
            promptChars: entry.promptChars,
            ms: entry.ms,
            ok: !entry.error,
        };
        if (entry.error)
            row.error = entry.error;
        else
            row.summary = analysis.summarizeAnalysis(entry.batch.level, entry.analysis);
        report.batches.push(row);
    });
    report.promptCharBudget = run.budget;
}
function actionHookRunner(actionId) {
    return async function (args, report) {
        const plugin = PlugIn.find('com.totallytools.omnifocus.attache', null);
        const action = plugin ? plugin.action(actionId) : null;
        if (!action || typeof action.aiCheck !== 'function') {
            throw new Error(actionId + ' has no aiCheck hook in the installed plug-in: install the plug-in that matches this CLI (ofo bundle install Attache).');
        }
        const fm = attacheLibrary('foundationModelsUtils');
        report.window = fm.contextSize();
        const hookArgs = {};
        if (typeof args['project'] === 'string')
            hookArgs['project'] = args['project'];
        if (typeof args['depth'] === 'string')
            hookArgs['depth'] = args['depth'];
        report.scope = hookArgs;
        let outcome;
        let hookError;
        const calls = await fm.recordCalls(async function () {
            try {
                outcome = await action.aiCheck(hookArgs);
            }
            catch (e) {
                hookError = String(e instanceof Error ? e.message : e);
                throw e;
            }
        });
        calls.forEach(function (c, i) {
            const row = { n: i + 1, level: 'model-call', promptChars: c.promptChars, ms: c.ms, ok: c.ok };
            if (c.error)
                row.error = c.error;
            report.batches.push(row);
        });
        if (outcome && outcome.summary)
            report.summary = outcome.summary;
        if (outcome && outcome.answer)
            report.answer = outcome.answer;
        // The call answered but the answer is unusable: the batch failed, whatever the model call itself reported
        // (the call it names with problemCall, 1-based; the last one otherwise)
        if (outcome && outcome.problem && report.batches.length > 0) {
            const named = outcome.problemCall !== undefined ? report.batches[outcome.problemCall - 1] : undefined;
            const failed = named ?? report.batches[report.batches.length - 1];
            failed.ok = false;
            failed.error = outcome.problem;
        }
        // A hook that threw before or between calls: the failure is real even when every recorded call was ok
        if (hookError !== undefined && calls.every(function (c) { return c.ok; }))
            throw new Error(hookError);
        if (calls.length === 0)
            throw new Error('The action made no model call' + (report.summary ? ' (' + report.summary + ')' : ''));
    };
}
/** AI actions `ofo ai check` can run. Add an action by writing a runner above, or an aiCheck hook in its script, and listing it here. */
const AI_CHECK_RUNNERS = {
    analyzeHierarchy: aiCheckAnalyzeHierarchy,
    weeklyReview: actionHookRunner('weeklyReview'),
    reviewAssist: actionHookRunner('reviewAssist'),
    discoverSystem: actionHookRunner('discoverSystem'),
    dailyReview: actionHookRunner('dailyReview'),
    monthlyReview: actionHookRunner('monthlyReview'),
    horizonsReview: actionHookRunner('horizonsReview'),
    processInbox: actionHookRunner('processInbox'),
    analyzeSelected: actionHookRunner('analyzeSelected'),
};
/** Compile every action's response schema inside OmniFocus (LanguageModel.Schema.fromJSON); no model call. */
function aiCheckSchemas() {
    try {
        const lib = attacheLibrary('aiSchemas');
        return { success: true, pluginVersion: installedPluginVersion(), schemas: lib.compileAll(), probes: lib.compileProbes() };
    }
    catch (e) {
        return { success: false, error: String(e instanceof Error ? e.message : e) };
    }
}
async function aiCheck(args) {
    if (args['schemas'] === true)
        return aiCheckSchemas();
    const target = typeof args['target'] === 'string' ? args['target'] : '';
    const runner = AI_CHECK_RUNNERS[target];
    if (!runner) {
        return { success: false, error: 'Unknown AI action: ' + (target || '(none)'), supported: Object.keys(AI_CHECK_RUNNERS) };
    }
    const startedAt = Date.now();
    const report = { target, scope: {}, batches: [] };
    let error;
    try {
        await runner(args, report);
    }
    catch (e) {
        error = String(e instanceof Error ? e.message : e);
    }
    const result = { success: true, pluginVersion: installedPluginVersion(), ...report, elapsedMs: Date.now() - startedAt };
    if (error !== undefined)
        result.error = error;
    return result;
}
// === DISPATCH ===
/** Most actions answer at once; ofo-ai-check answers with a Promise, which the AppleScript channel waits for. */
function dispatch(args) {
    switch (args.action) {
        case 'ofo-info': return getTask(args);
        case 'ofo-complete': return completeTask(args);
        case 'ofo-complete-and-wait': return completeAndWait(args);
        case 'ofo-drop': return dropTask(args);
        case 'ofo-delete': return deleteTask(args);
        case 'ofo-create': return createTask(args);
        case 'ofo-update': return updateTask(args);
        case 'ofo-move': return moveTask(args);
        case 'ofo-search': return searchTasks(args);
        case 'ofo-list': return listTasks(args);
        case 'ofo-perspective': return getPerspective(args);
        case 'ofo-perspective-configure': return configurePerspective(args);
        case 'ofo-perspective-rules': return getPerspectiveRules(args);
        case 'ofo-tag': return tagTask(args);
        case 'ofo-tags': return getTags(args);
        case 'ofo-tagged': return getTaggedTasks(args);
        case 'ofo-similar': return findSimilar(args);
        case 'ofo-project-facts': return getProjectFacts(args);
        case 'ofo-create-batch': return createBatch(args);
        case 'ofo-dump': return dumpDatabase(args);
        case 'ofo-stats': return getStats(args);
        case 'ofo-api': return getApi(args);
        case 'ofo-clarity': return assessClarity(args);
        case 'ofo-stalled': return stalledProjects(args);
        case 'ofo-health': return getHealth(args);
        // D6.2 — GTD-essential queries
        case 'ofo-list-waiting-for': return listWaitingFor(args);
        case 'ofo-list-someday-maybe': return listSomedayMaybe(args);
        case 'ofo-list-neglected-projects': return listNeglectedProjects(args);
        case 'ofo-list-recently-completed': return listRecentlyCompleted(args);
        case 'ofo-list-dropped': return listDropped(args);
        case 'ofo-day-record': return dayRecord(args);
        case 'ofo-list-projects-for-review': return listProjectsForReview(args);
        case 'ofo-list-on-hold-projects': return listOnHoldProjects(args);
        // D6.2 — project lifecycle
        case 'ofo-mark-project-reviewed': return markProjectReviewed(args);
        case 'ofo-list-folders': return listFolders(args);
        case 'ofo-create-project': return createProject(args);
        case 'ofo-project-from-template': return projectFromTemplate(args);
        case 'ofo-update-project': return updateProject(args);
        // Folder mutation
        case 'ofo-create-folder': return createFolder(args);
        case 'ofo-rename-folder': return renameFolder(args);
        case 'ofo-move-folder': return moveFolder(args);
        case 'ofo-ai-check': return aiCheck(args);
        default: {
            // Exhaustiveness check: TypeScript will error here if a new OfoAction
            // is added to the union in ofo-types.ts / ofo-core-ambient.d.ts but
            // not handled in this switch.
            const _exhaustive = args.action;
            return { success: false, error: 'Unknown action: ' + _exhaustive };
        }
    }
}

  lib.normalizeTask = normalizeTask;
  lib.getTask = getTask;
  lib.completeTask = completeTask;
  lib.completeAndWait = completeAndWait;
  lib.dropTask = dropTask;
  lib.createTask = createTask;
  lib.updateTask = updateTask;
lib.noteFields = noteFields;
  lib.searchTasks = searchTasks;
  lib.listTasks = listTasks;
  lib.getPerspective = getPerspective;
  lib.configurePerspective = configurePerspective;
  lib.tagTask = tagTask;
  lib.getTags = getTags;
  lib.getTaggedTasks = getTaggedTasks;
  lib.findSimilar = findSimilar;
lib.getProjectFacts = getProjectFacts;
  lib.createBatch = createBatch;
  lib.getPerspectiveRules = getPerspectiveRules;
  lib.dumpDatabase = dumpDatabase;
  lib.getStats = getStats;
  lib.assessClarity = assessClarity;
  lib.stalledProjects = stalledProjects;
  lib.getHealth = getHealth;
  // D6.2 — GTD-essential queries (System Map convention-dependent)
  lib.listWaitingFor = listWaitingFor;
  lib.listSomedayMaybe = listSomedayMaybe;
  lib.listNeglectedProjects = listNeglectedProjects;
  lib.listRecentlyCompleted = listRecentlyCompleted;
  lib.listDropped = listDropped;
  lib.dayRecord = dayRecord;
  lib.listProjectsForReview = listProjectsForReview;
  // D6.2 — Project lifecycle
  lib.markProjectReviewed = markProjectReviewed;
  lib.listFolders = listFolders;
  lib.createProject = createProject;
  lib.projectFromTemplate = projectFromTemplate;
  lib.updateProject = updateProject;
  // Folder mutation
  lib.createFolder = createFolder;
  lib.renameFolder = renameFolder;
  lib.moveFolder = moveFolder;
  lib.aiCheck = aiCheck;
  lib.dispatch = dispatch;
  return lib;
})();
