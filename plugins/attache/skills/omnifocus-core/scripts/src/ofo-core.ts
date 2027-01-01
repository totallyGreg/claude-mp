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
function parseDate(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
}

// === RICH-TEXT NOTES ===
// A note written in the task template (`Outcome: …`, `State: …`) gets bold labels and a blank
// line between fields. Any other note stays plain text. noteToRuns is pure (unit-tested under
// node, no OmniFocus); applyNote is the thin OmniFocus side. Needs OmniFocus 4.8.11+.

/** Omni Automation global; its typings are not in omnifocus.d.ts. */
declare const baseStyle: Style;
declare const document: DatabaseDocument | null;

interface NoteRun { text: string; bold?: boolean; link?: string }

const NOTE_LABELS = ['Outcome', 'Why', 'Done when', 'Not in scope', 'Now', 'Next', 'Response', 'Feedback', 'Then', 'Source', 'Reply to', 'Tracker', 'Log', 'History',
  // The decision block that opens an approval (see approvalProblem)
  'Decision', 'I recommend', 'What changes', 'Risk', 'Look at', 'To answer',
  // Older names, still read in existing notes (see LABEL_NOW)
  'State', 'Next action', 'Verify',
  // Friction reports (foundry:wtf) use these sections; listing them makes them bold and section-addressable.
  'Subject', 'Type', 'What happened', 'Expected', 'Impact', 'Fix ideas'];
/** Labels that were renamed: either name finds the section, and a new section gets the current name. */
const LABEL_NOW: { [old: string]: string } = { 'State': 'Now', 'Next action': 'Next' };
function currentLabel(name: string): string { return LABEL_NOW[name] || name; }
const NOTE_LABEL_RE = new RegExp('^(' + NOTE_LABELS.join('|') + ')(?: \\([^)\\n]*\\))?:');
const NOTE_SCHEME = '[a-z][a-z0-9+.-]*:\\/\\/';
// Alternative 1: a markdown link `[text](url)` (parentheses-free url); alternative 2: a bare URL of any scheme.
const NOTE_URL_RE = new RegExp('\\[([^\\[\\]\\n]+)\\]\\((' + NOTE_SCHEME + '[^\\s()]+)\\)|' + NOTE_SCHEME + '[^\\s)>\\]]+', 'gi');

/** Split text into plain and link runs; `[text](url)` becomes one run showing its text, bare URLs link as themselves. */
function linkRuns(text: string): NoteRun[] {
  const runs: NoteRun[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  NOTE_URL_RE.lastIndex = 0;
  while ((m = NOTE_URL_RE.exec(text)) !== null) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index) });
    if (m[2] !== undefined) {
      runs.push({ text: m[1]!, link: m[2] });
      last = m.index + m[0].length;
    } else {
      const url = m[0].replace(/[.,;:!?]+$/, '');
      runs.push({ text: url, link: url });
      last = m.index + url.length;
    }
    NOTE_URL_RE.lastIndex = last;
  }
  if (last < text.length) runs.push({ text: text.slice(last) });
  return runs;
}

/** Runs for a note, or null when it is not in template form (no line starts with a label): write it as plain text. */
function noteToRuns(note: string): NoteRun[] | null {
  const lines = note.split('\n');
  if (!lines.some(function(l) { return NOTE_LABEL_RE.test(l); })) return null;
  const blocks: string[][] = [];
  lines.forEach(function(l) {
    if (NOTE_LABEL_RE.test(l) || blocks.length === 0) blocks.push([l]);
    else blocks[blocks.length - 1]!.push(l);
  });
  const runs: NoteRun[] = [];
  blocks.forEach(function(b, i) {
    const text = b.join('\n').replace(/\s+$/, '');
    if (text === '') return;
    if (runs.length > 0) runs.push({ text: '\n\n' });
    const m = NOTE_LABEL_RE.exec(text);
    if (m) {
      runs.push({ text: m[0], bold: true });
      linkRuns(text.slice(m[0].length)).forEach(function(r) { runs.push(r); });
    } else {
      linkRuns(text).forEach(function(r) { runs.push(r); });
    }
  });
  return runs;
}

/** Build a rich Text from runs. */
function runsToText(runs: NoteRun[]): Text {
  const base: Style = baseStyle;
  const out = new Text('', base);
  runs.forEach(function(r) {
    const piece = new Text(r.text, base);
    const s = piece.styleForRange(piece.range);
    if (r.bold) s.set(Style.Attribute.FontWeight, 9);
    if (r.link) s.set(Style.Attribute.Link, URL.fromString(r.link));
    out.append(piece);
  });
  return out;
}

/**
 * Write or append a note on a Task or Project. Template notes go in as rich text unless plain is true.
 * If the rich path throws, the note is written as plain text instead and the error message is returned
 * (callers put it in `noteWarning`); null when all went well.
 */
function applyNote(obj: Task | Project, note: string, append: boolean, plain: boolean): string | null {
  const holder = obj as unknown as { note: string; noteText: Text };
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
    } else if (runs) {
      holder.noteText = runsToText(runs);
    } else {
      holder.note = note;
    }
    return null;
  } catch (e) {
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
function findNoteSection(paragraphs: string[], name: string): { matches: number; first?: { start: number; last: number; label: string } } {
  const lines = paragraphs.map(function(p) { return p.replace(/\n$/, ''); });
  let matches = 0;
  let first: { start: number; last: number; label: string } | undefined;
  lines.forEach(function(l, i) {
    const m = NOTE_LABEL_RE.exec(l);
    if (!m || currentLabel(m[1]!) !== currentLabel(name)) return;
    matches++;
    if (first) return;
    let last = i;
    for (let j = i + 1; j < lines.length && !NOTE_LABEL_RE.test(lines[j]!); j++) {
      if (lines[j]!.trim() !== '') last = j;
    }
    first = { start: i, last: last, label: m[0] };
  });
  return first ? { matches: matches, first: first } : { matches: matches };
}

/** Every labelled section of a note as {label: text}, under its current name; '' for a label with no text. Pure. */
function noteFields(note: string | null | undefined): { [label: string]: string } {
  const out: { [label: string]: string } = {};
  let open = '';
  (note || '').split('\n').forEach(function(raw) {
    const line = raw.replace(/^\*\*([^*\n]+:)\*\*/, '$1');   // a literal markdown **Label:**
    const m = NOTE_LABEL_RE.exec(line);
    if (m) open = currentLabel(m[1]!);
    if (open) out[open] = ((out[open] || '') + '\n' + (m ? line.slice(m[0].length) : line)).trim();
  });
  return out;
}

/** What an approval's decision block must answer, in order. 'Look at' is optional. */
const APPROVAL_LABELS = ['Decision', 'I recommend', 'What changes', 'Risk', 'To answer'];
const APPROVAL_MAX_WORDS = 120;

/** Why a note cannot be handed over for approval, or null: it opens with a short, complete decision block. Pure. */
function approvalProblem(note: string | null | undefined): string | null {
  const text = (note || '').replace(/\*\*/g, '').trim();
  const fields = noteFields(text);
  const missing = APPROVAL_LABELS.filter(function(l) { return !fields[l]; });
  if (fields['Feedback'] === undefined) missing.push('Feedback');
  if (missing.length > 0) return 'missing ' + missing.map(function(l) { return l + ':'; }).join(', ');
  if (!/^Decision:/.test(text)) return 'Decision: must be the first line';
  const block = text.split(/^Feedback:/m)[0]!;
  const words = block.replace(NOTE_URL_RE, function(_m, name) { return name || 'link'; }).split(/\s+/).filter(Boolean).length;
  return words > APPROVAL_MAX_WORDS ? 'the block above Feedback: has ' + words + ' words (at most ' + APPROVAL_MAX_WORDS + ')' : null;
}

/** The System Map's conventions; empty when there is no map. */
function mapConventions(): { [key: string]: string | undefined } {
  try {
    const map = (flattenedTasks as unknown as { byName(name: string): Task | null }).byName('Attache System Map');
    return JSON.parse(map!.note).conventions || {};
  } catch (_) { return {}; }
}

/** The ID of the user's approval tag (the System Map's reviewTag); null when there is no map or no role. */
function approvalTagId(): string | null {
  return mapConventions().reviewTag || null;
}

/** An error when `adding` holds the approval tag and `note` has no usable decision block. */
function approvalError(adding: Tag[], note: string | null | undefined): string | null {
  if (adding.length === 0) return null;
  const id = approvalTagId();
  const tag = adding.filter(function(t) { return t.id.primaryKey === id; })[0];
  if (!tag) return null;
  const problem = approvalProblem(note);
  return problem ? tag.name + ' needs a decision block at the top of the note: ' + problem +
    '. Layout: docs/reference/note-template.md § Approvals. If nothing needs approving, use @action. Nothing was changed.' : null;
}

/** The IDs of the tasks and projects selected in any OmniFocus window (a project and its root task share one ID). */
function selectedIds(): string[] {
  const ids: string[] = [];
  try {
    document!.windows.forEach(function(w) {
      w.selection.databaseObjects.forEach(function(o) { ids.push((o as unknown as Task).id.primaryKey); });
    });
  } catch (_) { /* no window, or none readable: nothing is being edited here */ }
  return ids;
}

/**
 * An error when a note must not be rewritten now: the item is selected, so the user may be typing in it (replacing
 * a note under the cursor lost their text and crashed OmniFocus 4.10.2 on 2026-12-31), or it is an open approval,
 * whose note is the user's to answer in. staysApproval: false when the same command takes the approval tag off.
 */
function noteInUse(obj: Task | Project, force: unknown, staysApproval: boolean): string | null {
  if (force === true) return null;
  const end = ' Nothing was changed. If the user asked for this edit, add --force.';
  if (selectedIds().indexOf(obj.id.primaryKey) >= 0) {
    return "'" + obj.name + "' is selected in OmniFocus, so the user may be typing in it. Try again later." + end;
  }
  const review = approvalTagId();
  if (staysApproval && review && !(obj as Task).completed && !(obj as Task).dropDate && obj.tags.some(function(x) { return x.id.primaryKey === review; })) {
    return "'" + obj.name + "' is an open approval: its note belongs to the user until they answer." + end;
  }
  return null;
}

function writesNote(args: OfoArgs): boolean {
  return args.note !== undefined || args.noteAppend !== undefined || args.noteSection !== undefined;
}

/** The tags of `tags` that the task does not carry yet. */
function newTags(t: Task, tags: Tag[]): Tag[] {
  return tags.filter(function(tag) { return !t.tags.some(function(x) { return x.id.primaryKey === tag.id.primaryKey; }); });
}

/**
 * Rewrite one labelled section of a Task or Project note in place, through Text ranges, so the label, the
 * blank lines and everything outside the section keep their characters and styles. With create, a missing
 * section is appended. Returns an error message, or {created}.
 */
function applyNoteSection(obj: Task | Project, name: string, text: string, create: boolean): { error?: string; created?: boolean } {
  if (NOTE_LABELS.indexOf(name) < 0) return { error: "Unknown note label '" + name + "' (known: " + NOTE_LABELS.join(', ') + ')' };
  const holder = obj as unknown as { note: string; noteText: Text };
  const noteText = holder.noteText;
  const paras = noteText.paragraphs;
  const found = findNoteSection(paras.map(function(p) { return p.string; }), name);
  if (found.matches > 1) return { error: "'" + name + ":' appears " + found.matches + ' times in the note; fix it by hand or use --note' };
  if (!found.first) {
    if (!create) return { error: "No '" + name + ":' section in the note" };
    const existing = holder.note || '';
    const sep = existing === '' ? '' : /\n\n$/.test(existing) ? '' : /\n$/.test(existing) ? '\n' : '\n\n';
    const runs: NoteRun[] = (sep ? [{ text: sep }] : []);
    runs.push({ text: currentLabel(name) + ':', bold: true });
    linkRuns(' ' + text).forEach(function(r) { runs.push(r); });
    noteText.append(runsToText(runs));
    return { created: true };
  }
  const sec = found.first;
  const ranges = noteText.ranges(TextComponent.Paragraphs, false);
  if (ranges.length !== paras.length) return { error: 'Cannot locate the section: paragraph ranges do not match the note' };
  const anchored = [Text.FindOption.Anchored];
  const labelRange = noteText.find(sec.label, anchored, ranges[sec.start]!);
  if (!labelRange) return { error: 'Cannot locate the ' + name + ': label in the note' };
  let from = labelRange.end;
  const hasSpace = noteText.find(' ', anchored, new Text.Range(from, ranges[sec.start]!.end));
  if (hasSpace) from = hasSpace.end;
  let to = ranges[sec.last]!.end;
  if (/\n$/.test(paras[sec.last]!.string)) {
    const nl = noteText.find('\n', [Text.FindOption.Backwards, Text.FindOption.Anchored], ranges[sec.last]!);
    if (nl) to = nl.start;
  }
  const runs = linkRuns((hasSpace || text === '' ? '' : ' ') + text);
  noteText.replace(new Text.Range(from, to), runsToText(runs));
  return {};
}

/** Result fields for a --note-section update: the section name, and created when --create added it. */
function sectionFields(r: { created?: boolean } | null, name: unknown): { section?: string; created?: boolean } {
  if (!r) return {};
  return r.created ? { section: name as string, created: true } : { section: name as string };
}

/** "[object Task.Status: Dropped]" → "Dropped"; Omni enums stringify with their type wrapper. */
function enumName(v: unknown): string {
  const s = String(v);
  const m = s.match(/:\s*(\w+)\]$/);
  return m ? (m[1] ?? s) : s;
}

/** Not completed or dropped. OmniFocus calls such a task Available, Next, Blocked, DueSoon or Overdue. */
function isRemaining(t: Task): boolean {
  if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return false;
  return !(t.completed || t.effectivelyCompleted || t.effectivelyDropped);
}

/** Can be worked on now: every remaining status but Blocked. */
function isActionable(t: Task): boolean {
  const s = t.taskStatus;
  return s === Task.Status.Available || s === Task.Status.Next || s === Task.Status.DueSoon || s === Task.Status.Overdue;
}

/** A remaining flagged task; a project's root task is the project, not a task to list. */
function isFlaggedTask(t: Task): boolean {
  return t.flagged && !t.project && isRemaining(t);
}

/**
 * normalizeTask — single canonical task shape used by getTask, searchTasks, and listTasks.
 * Eliminates field-set drift across the three query functions.
 * OfoTask is declared in ofo-contract.d.ts (ambient, no import needed here).
 */
function normalizeTask(t: Task): OfoTask {
  let plannedDate: Date | null = null;
  try { plannedDate = t.plannedDate || null; } catch (_) {}
  let catchUp: boolean | null = null;
  let schedType: string | null = null;
  if (t.repetitionRule) {
    try { catchUp = t.repetitionRule.catchUpAutomatically; } catch (_) {}
    try { schedType = enumName(t.repetitionRule.scheduleType); } catch (_) {}
  }
  return {
    id: t.id.primaryKey,
    name: t.name,
    project: t.containingProject ? t.containingProject.name : null,
    tags: t.tags.map(function(tag: Tag) { return tag.name; }),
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
function computeStats(allTasks: Task[]): OfoStats {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(todayStart.getTime() + 86400000);

  let inboxCount = 0;
  inbox.forEach(function(t: Task) {
    if (t.taskStatus === Task.Status.Available) inboxCount++;
  });

  let overdue = 0, flagged = 0, dueToday = 0, totalActive = 0, withEstimate = 0, plannedToday = 0;
  allTasks.forEach(function(t: Task) {
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
    if (t.effectivelyCompleted || t.effectivelyDropped) return;
    totalActive++;
    if (t.flagged && t.taskStatus === Task.Status.Available) flagged++;
    if (t.dueDate && t.dueDate < todayStart) overdue++;
    if (t.dueDate && t.dueDate >= todayStart && t.dueDate < todayEnd) dueToday++;
    if (t.estimatedMinutes != null && t.estimatedMinutes > 0) withEstimate++;
    try {
      if (t.plannedDate && t.plannedDate >= todayStart && t.plannedDate < todayEnd) plannedToday++;
    } catch (_) {}
  });

  let activeProjects = 0, reviewOverdue = 0;
  flattenedProjects.forEach(function(p: Project) {
    if (effectiveStatus(p) !== Project.Status.Active) return;
    activeProjects++;
    if (p.nextReviewDate && p.nextReviewDate < todayStart) reviewOverdue++;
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

function getTask(args: OfoArgs): OfoResult {
  const id = args.id as string;
  const type = (args.type as string) || 'task';

  if (type === 'project') {
    const p = Project.byIdentifier(id);
    if (!p) return { success: false, error: 'Project not found: ' + id };
    let projPlannedDate: string | null = null;
    try { projPlannedDate = p.plannedDate ? p.plannedDate.toISOString() : null; } catch (_) {}
    const statusCounts: { [status: string]: number } = {};
    const droppedTasks: Array<{ id: string; name: string }> = [];
    p.flattenedTasks.forEach(function(t: Task) {
      const status = enumName(t.taskStatus);
      statusCounts[status] = (statusCounts[status] || 0) + 1;
      if (status === 'Dropped') droppedTasks.push(briefTask(t));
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
        tags: p.tags.map(function(tag: Tag) { return tag.name; }),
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
  } else if (type === 'tag') {
    const tag = Tag.byIdentifier(id);
    if (!tag) return { success: false, error: 'Tag not found: ' + id };
    const activeTasks: Task[] = [];
    tag.remainingTasks.forEach(function(t: Task) {
      if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
      if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
      activeTasks.push(t);
    });
    return {
      success: true,
      tag: {
        id: tag.id.primaryKey,
        name: tag.name,
        activeTaskCount: activeTasks.length,
        tasks: activeTasks.slice(0, 50).map(function(t: Task) {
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
  } else {
    const t = Task.byIdentifier(id);
    if (!t) return { success: false, error: 'Task not found: ' + id };
    return { success: true, task: { ...normalizeTask(t), children: childSummaries(t), parent: parentSummary(t) } };
  }
}

/** Direct children of a task: id, name, taskStatus. */
function childSummaries(t: Task): Array<{ id: string; name: string; taskStatus: string }> {
  return t.children.map(function(c: Task) {
    return { id: c.id.primaryKey, name: c.name, taskStatus: enumName(c.taskStatus) };
  });
}

/** The enclosing action group; null when the task sits directly in a project (or the inbox). */
function parentSummary(t: Task): { id: string; name: string } | null {
  const par = t.parent;
  if (!par) return null;
  // Some versions answer a project's root task for a top-level task.
  const proj = t.containingProject;
  if (proj && proj.task && proj.task.id.primaryKey === par.id.primaryKey) return null;
  return { id: par.id.primaryKey, name: par.name };
}

// === COMPLETE ===

function completeTask(args: OfoArgs): OfoResult {
  const id = args.id as string;
  const t = Task.byIdentifier(id);
  if (!t) return { success: false, error: 'Task not found: ' + id };
  t.markComplete();
  return { success: true, task: { id: t.id.primaryKey, name: t.name, completed: true } };
}

// === COMPLETE AND WAIT ===

/**
 * Create a follow-up right after a task, tagged `tag` and linking back, then complete the task.
 * The follow-up comes first: if it can't be made, nothing is completed, and a project that completes
 * with its last action stays open.
 */
function completeAndWait(args: OfoArgs): OfoResult {
  const id = args.id as string;
  const t = Task.byIdentifier(id);
  if (!t) return { success: false, error: 'Task not found: ' + id };
  if (t.project) return { success: false, error: 'That is a project; --await works on single tasks' };
  if (t.completed) return { success: false, error: 'Task is already completed: ' + t.name };
  if (!args.tag) return { success: false, error: 'Missing required arg: tag' };
  const tag = resolveTag(args.tag as string);
  if (!tag) return { success: false, error: 'Tag not found: ' + args.tag };
  const oldName = t.name;
  let next: Task;
  try {
    next = new Task((args.name as string | undefined) || 'Waiting on reply: ' + oldName, t.after);
    next.addTag(tag);
    applyNote(next, 'Source: [' + oldName.replace(/[\[\]]/g, '') + '](omnifocus:///task/' + id + ')', false, false);
  } catch (e) {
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

function dropTask(args: OfoArgs): OfoResult {
  const id = args.id as string;
  const allOccurrences = args.allOccurrences as boolean || false;
  const t = Task.byIdentifier(id);
  if (!t) return { success: false, error: 'Task not found: ' + id };
  if (allOccurrences && !t.repetitionRule) {
    return { success: false, error: 'Task is not repeating; use without --all to drop it.' };
  }
  // Ending the last remaining action of a project set to complete with its last
  // action would complete the project too; refuse unless --force.
  const proj = t.containingProject;
  const endsTask = allOccurrences || !t.repetitionRule;
  if (proj && endsTask && proj.completedByChildren && !args.force) {
    const others = proj.flattenedTasks.filter(function(x: Task) {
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
function deleteTask(args: OfoArgs): OfoResult {
  const id = args.id as string;
  if (Project.byIdentifier(id)) return { success: false, error: 'Refusing to delete a project: ofo delete removes single tasks only.' };
  if (Folder.byIdentifier(id)) return { success: false, error: 'Refusing to delete a folder: ofo delete removes single tasks only.' };
  if (Tag.byIdentifier(id)) return { success: false, error: 'Refusing to delete a tag: ofo delete removes single tasks only.' };
  const t = Task.byIdentifier(id);
  if (!t) return { success: false, error: 'Task not found: ' + id };
  if (t.project) return { success: false, error: 'Refusing to delete a project: ofo delete removes single tasks only.' };
  // Same guard as drop: deleting the last remaining action of a "complete with last action" project
  // would leave it with nothing to complete; refuse unless --force. Subtasks go with the task.
  const proj = t.containingProject;
  if (proj && proj.completedByChildren && !args.force) {
    const going: { [id: string]: boolean } = { [t.id.primaryKey]: true };
    t.flattenedChildren.forEach(function(c: Task) { going[c.id.primaryKey] = true; });
    const others = proj.flattenedTasks.filter(function(x: Task) {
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
function resolveTag(ref: string): Tag | null {
  const id = String(ref).replace(/^omnifocus:\/\/\/tag\//, '');
  return Tag.byIdentifier(id) || flattenedTags.byName(id) || null;
}

/** resolveTags — resolve every ref or fail naming the first unknown one. */
function resolveTags(refs: string[]): { tags: Tag[]; error?: string } {
  const tags: Tag[] = [];
  for (let i = 0; i < refs.length; i++) {
    const tag = resolveTag(refs[i]!);
    if (!tag) return { tags: [], error: 'Tag not found: ' + refs[i] };
    tags.push(tag);
  }
  return { tags };
}

// === PLACEMENT (create and move) ===

/** Where a task goes: the insertion location, the container, and that container's children. */
interface Place {
  location: Task.ChildInsertionLocation;
  container: { type: string; id: string; name: string };
  childrenOf: () => Task[];
}

/** The placement flags that can't go together, or null. */
function placementError(args: OfoArgs): string | null {
  const given = [args.before, args.after, args.top, args.bottom].filter(function(v) { return v !== undefined && v !== false; }).length;
  if (given > 1) return 'Give only one of --before, --after, --top, --bottom';
  if ((args.before || args.after) && (args.parent || args.project)) return '--before/--after cannot be combined with --parent/--project';
  return null;
}

function placeUnder(p: Task, atTop: boolean): Place {
  return { location: atTop ? p.beginning : p.ending, container: { type: 'task', id: p.id.primaryKey, name: p.name }, childrenOf: function() { return p.children; } };
}

function placeInProject(p: Project, atTop: boolean): Place {
  return { location: atTop ? p.task.beginning : p.task.ending, container: { type: 'project', id: p.id.primaryKey, name: p.name }, childrenOf: function() { return p.task.children; } };
}

function placeInInbox(atTop: boolean): Place {
  return { location: atTop ? inbox.beginning : inbox.ending, container: { type: 'inbox', id: '', name: 'Inbox' }, childrenOf: function() { return Array.prototype.slice.call(inbox); } };
}

/** Right before or after an anchor task, in the anchor's own container. */
function placeBeside(anchor: Task, before: boolean): Place {
  const ap = anchor.parent;
  const place = ap && !ap.project ? placeUnder(ap, false) : anchor.containingProject ? placeInProject(anchor.containingProject, false) : placeInInbox(false);
  place.location = before ? anchor.before : anchor.after;
  return place;
}

/** The anchor of --before/--after, or why it can't be one. */
function resolveAnchor(id: string): { anchor?: Task; error?: string } {
  const anchor = Task.byIdentifier(id);
  if (!anchor) return { error: 'Anchor task not found: ' + id };
  if (anchor.project) return { error: 'Anchor is a project root task: ' + id };
  return { anchor: anchor };
}

/** A container's remaining children in order, short. */
function siblingOrder(place: Place): Array<{ id: string; name: string }> {
  return Array.prototype.slice.call(place.childrenOf()).filter(isRemaining).map(briefTask);
}

function briefTask(t: Task): { id: string; name: string } { return { id: t.id.primaryKey, name: t.name }; }

// === CREATE ===

function createTask(args: OfoArgs): OfoResult {
  const conflict = placementError(args);
  if (conflict) return { success: false, error: conflict };
  const atTop = args.top === true;
  let place: Place;
  if (args.before || args.after) {
    const r = resolveAnchor((args.before || args.after) as string);
    if (r.error) return { success: false, error: r.error };
    place = placeBeside(r.anchor!, !!args.before);
  } else if (args.parent) {
    // `parent` (task ID) wins over `project` when both are supplied — nesting
    // a task under an existing parent implies that parent's containing project.
    const parentTask = Task.byIdentifier(args.parent as string);
    if (!parentTask) return { success: false, error: 'Parent task not found: ' + args.parent };
    place = placeUnder(parentTask, atTop);
  } else if (args.project) {
    const r = resolveProject(args.project as string);
    if (r.error) return { success: false, error: r.error };
    place = placeInProject(r.project!, atTop);
  } else {
    place = placeInInbox(atTop);
  }
  const placed = !!(args.before || args.after || args.top || args.bottom);
  const resolvedTags = resolveTags((args.tags as string[] | undefined) || []);
  if (resolvedTags.error) return { success: false, error: resolvedTags.error };
  const notReady = approvalError(resolvedTags.tags, args.note as string | undefined);
  if (notReady) return { success: false, error: notReady };
  const t = new Task(args.name as string, place.location);
  let noteWarning: string | null = null;
  if (args.note) noteWarning = applyNote(t, args.note as string, false, args.plainNote === true);
  if (args.flagged) t.flagged = true;
  if (args.due) t.dueDate = parseDate(args.due as string);
  if (args.defer) t.deferDate = parseDate(args.defer as string);
  if (args.estimate) t.estimatedMinutes = args.estimate as number;
  if (args.plannedDate !== undefined) {
    try { t.plannedDate = args.plannedDate === null ? null : parseDate(args.plannedDate as string); } catch (_) {}
  }
  resolvedTags.tags.forEach(function(tag: Tag) { t.addTag(tag); });
  let createPlannedDate: string | null = null;
  try { createPlannedDate = t.plannedDate ? t.plannedDate.toISOString() : null; } catch (_) {}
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

function moveTask(args: OfoArgs): OfoResult {
  const ids = (args.ids as string[] | undefined) || [];
  if (ids.length === 0) return { success: false, error: 'No task ids given' };
  const tasks: Task[] = [];
  for (const id of ids) {
    const t = Task.byIdentifier(id);
    if (!t) return { success: false, error: 'Task not found: ' + id };
    if (t.project) return { success: false, error: 'Cannot move a project root task: ' + id };
    tasks.push(t);
  }
  const movedIds = tasks.map(function(t: Task) { return t.id.primaryKey; });
  const conflict = placementError(args);
  if (conflict) return { success: false, error: conflict };
  if (args.parent && args.project) return { success: false, error: 'Give --parent or --project, not both' };
  if (!args.before && !args.after && !args.top && !args.bottom && !args.parent && !args.project) {
    return { success: false, error: 'Give one of --before, --after, --top, --bottom (or --parent/--project)' };
  }

  // Resolve the destination container and insertion location.
  let place: Place;
  const atTop = args.top === true;

  if (args.before || args.after) {
    const anchorId = (args.before || args.after) as string;
    const r = resolveAnchor(anchorId);
    if (r.error) return { success: false, error: r.error };
    if (movedIds.indexOf(r.anchor!.id.primaryKey) >= 0) return { success: false, error: 'A moved task cannot be its own anchor: ' + anchorId };
    place = placeBeside(r.anchor!, !!args.before);
  } else if (args.parent) {
    const p = Task.byIdentifier(args.parent as string);
    if (!p) return { success: false, error: 'Parent task not found: ' + args.parent };
    if (movedIds.indexOf(p.id.primaryKey) >= 0) return { success: false, error: 'A task cannot be moved into itself: ' + args.parent };
    for (let a = p.parent; a; a = a.parent) {
      if (movedIds.indexOf(a.id.primaryKey) >= 0) return { success: false, error: 'Parent is a descendant of a moved task (cycle): ' + args.parent };
    }
    place = placeUnder(p, atTop);
  } else if (args.project) {
    const r = resolveProject(args.project as string);
    if (r.error) return { success: false, error: r.error };
    place = placeInProject(r.project!, atTop);
  } else {
    // Current container: all tasks must share it.
    const keyOf = function(t: Task): string {
      if (t.parent && !t.parent.project) return 't:' + t.parent.id.primaryKey;
      if (t.containingProject) return 'p:' + t.containingProject.id.primaryKey;
      return 'inbox';
    };
    const key = keyOf(tasks[0]!);
    for (const t of tasks) {
      if (keyOf(t) !== key) return { success: false, error: 'Tasks are in different containers; pass --parent or --project' };
    }
    const t0 = tasks[0]!;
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

function updateTask(args: OfoArgs): OfoResult {
  const id = args.id as string;
  const t = Task.byIdentifier(id);
  if (!t) return { success: false, error: 'Task not found: ' + id };
  if (args.completeWithLastAction !== undefined && t.children.length === 0) {
    return { success: false, error: '--complete-with-last-action is for a task with children; this one has no children' };
  }
  // Tags first: an unknown tag or an unready approval changes nothing.
  const newSet = args.tags !== undefined ? resolveTags(args.tags as string[]) : null;
  if (newSet && newSet.error) return { success: false, error: newSet.error };
  if (newSet) {
    const notReady = approvalError(newTags(t, newSet.tags), args.note !== undefined ? args.note as string : t.note);
    if (notReady) return { success: false, error: notReady };
  }
  if (writesNote(args)) {
    const review = approvalTagId();
    const inUse = noteInUse(t, args.force, !newSet || newSet.tags.some(function(x) { return x.id.primaryKey === review; }));
    if (inUse) return { success: false, error: inUse };
  }
  let sectionResult: { error?: string; created?: boolean } | null = null;
  if (args.noteSection !== undefined) {
    if (args.noteText === undefined) return { success: false, error: '--note-section needs --text' };
    sectionResult = applyNoteSection(t, args.noteSection as string, args.noteText as string, args.create === true);
    if (sectionResult.error) return { success: false, error: sectionResult.error };
  }
  if (args.name !== undefined) t.name = args.name as string;
  let noteWarning: string | null = null;
  if (args.note !== undefined) noteWarning = applyNote(t, args.note as string, false, args.plainNote === true);
  if (args.noteAppend !== undefined) noteWarning = applyNote(t, args.noteAppend as string, true, args.plainNote === true) || noteWarning;
  if (args.flagged !== undefined) t.flagged = args.flagged as boolean;
  if (args.sequential !== undefined) t.sequential = args.sequential as boolean;
  if (args.completeWithLastAction !== undefined) t.completedByChildren = args.completeWithLastAction as boolean;
  if (args.due !== undefined) t.dueDate = args.due === null ? null : parseDate(args.due as string);
  if (args.defer !== undefined) t.deferDate = args.defer === null ? null : parseDate(args.defer as string);
  if (args.estimate !== undefined) t.estimatedMinutes = args.estimate as number;
  if (args.repeat === null) {
    t.repetitionRule = null;
  } else if (args.repeat !== undefined || args.repeatType !== undefined || args.anchor !== undefined || args.catchUp !== undefined) {
    const cur = t.repetitionRule;
    const ruleString = (args.repeat as string | undefined) ?? (cur ? cur.ruleString : undefined);
    if (!ruleString) return { success: false, error: 'Task does not repeat; give --repeat <RRULE> to add a repeat.' };
    const sched = args.repeatType !== undefined ? (Task.RepetitionScheduleType as unknown as Record<string, Task.RepetitionScheduleType>)[args.repeatType as string]
      : (cur ? cur.scheduleType : Task.RepetitionScheduleType.Regularly);
    // A new repeat anchors to the date the task actually uses: defer when it has no due date.
    const anchor = args.anchor !== undefined ? (Task.AnchorDateKey as unknown as Record<string, Task.AnchorDateKey>)[args.anchor as string]
      : (cur ? cur.anchorDateKey : (t.dueDate ? Task.AnchorDateKey.DueDate : Task.AnchorDateKey.DeferDate));
    const catchUp = args.catchUp !== undefined ? args.catchUp as boolean : (cur ? cur.catchUpAutomatically : false);
    if (!sched) return { success: false, error: 'Unknown repeat type: ' + String(args.repeatType) + ' (Regularly | FromCompletion | None)' };
    if (!anchor) return { success: false, error: 'Unknown anchor: ' + String(args.anchor) + ' (DeferDate | DueDate | PlannedDate)' };
    t.repetitionRule = new (Task.RepetitionRule as any)(ruleString, null, sched, anchor, catchUp);
  }
  if (args.plannedDate !== undefined) {
    try { t.plannedDate = args.plannedDate === null ? null : parseDate(args.plannedDate as string); } catch (_) {}
  }
  if (args.project !== undefined) {
    const projName = args.project as string;
    if (projName === 'inbox' || projName === '') {
      moveTasks([t], inbox.ending);
    } else {
      const r = resolveProject(projName);
      if (r.error) return { success: false, error: r.error };
      moveTasks([t], r.project!.task.ending);
    }
  }
  if (newSet) {
    t.clearTags();
    newSet.tags.forEach(function(tag: Tag) { t.addTag(tag); });
  }
  let updatePlannedDate: string | null = null;
  try { updatePlannedDate = t.plannedDate ? t.plannedDate.toISOString() : null; } catch (_) {}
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

function searchTasks(args: OfoArgs): OfoResult {
  const query = ((args.query as string) || '').toLowerCase();
  const limit = (args.limit as number) || 50;
  const project = ((args.project as string) || '').toLowerCase();
  const results: object[] = [];
  flattenedTasks.forEach(function(t: Task) {
    if (results.length >= limit) return;
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
    if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
    if (project && (!t.containingProject || t.containingProject.name.toLowerCase() !== project)) return;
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

function nameTokens(name: string): string[] {
  const seen: Record<string, boolean> = {};
  return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(function(w) {
    if (w.length < 2 || SIMILAR_STOPWORDS.indexOf(w) !== -1 || seen[w]) return false;
    seen[w] = true;
    return true;
  });
}

/** Jaccard over two word sets. */
function nameScore(a: string[], b: string[]): number {
  let shared = 0;
  b.forEach(function(w) { if (a.indexOf(w) !== -1) shared++; });
  return shared / (a.length + b.length - shared);
}

/** Active tasks whose names share words with a name (or a task's name): Jaccard over word sets. */
function findSimilar(args: OfoArgs): OfoResult {
  let query = (args.query as string) || '';
  let selfId: string | null = null;
  if (args.id) {
    const src = Task.byIdentifier(args.id as string);
    if (!src) return { success: false, error: 'Task not found: ' + String(args.id) };
    query = src.name;
    selfId = src.id.primaryKey;
  }
  const qTokens = nameTokens(query);
  if (qTokens.length === 0) return { success: false, error: 'Nothing to compare: the name has no words of 2+ letters.' };
  const min = (args.min as number) || 0.5;
  const limit = (args.limit as number) || 20;
  const scored: { score: number; task: OfoTask }[] = [];
  flattenedTasks.forEach(function(t: Task) {
    if (selfId && t.id.primaryKey === selfId) return;
    if (t.completed || t.effectivelyCompleted || t.effectivelyDropped) return;
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
    const tTokens = nameTokens(t.name);
    if (tTokens.length === 0) return;
    const score = nameScore(qTokens, tTokens);
    if (score >= min) scored.push({ score: Math.round(score * 100) / 100, task: normalizeTask(t) });
  });
  scored.sort(function(a, b) { return b.score - a.score; });
  const top = scored.slice(0, limit).map(function(s) { return Object.assign({ score: s.score }, s.task); });
  return { success: true, query: query, min: min, count: top.length, tasks: top };
}

// === PROJECT FACTS (ofo project audit) ===

function taskState(t: Task): 'open' | 'completed' | 'dropped' {
  if (isRemaining(t)) return 'open';
  return t.taskStatus === Task.Status.Dropped || t.effectivelyDropped ? 'dropped' : 'completed';
}

/** A task or project a note links to; null when OmniFocus has none with that ID. A project is tried first: its root task shares its ID. */
function linkedState(id: string): { name: string; state: string } | null {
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
function getProjectFacts(args: OfoArgs): OfoResult {
  const found = resolveProject(args.id as string);
  const p = found.project;
  if (!p) return { success: false, error: String(found.error) };
  const rootId = p.task.id.primaryKey;
  const review = approvalTagId();
  const links: { [id: string]: boolean } = {};
  const collect = function(note: string) {
    const re = /omnifocus:\/\/\/(?:task|project)\/([\w.-]*\w)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(note)) !== null) links[m[1]!] = true;
  };
  const words: Array<{ id: string; parentId: string | null; tokens: string[] }> = [];
  collect(p.note || '');
  const tasks = p.flattenedTasks.map(function(t: Task) {
    const id = t.id.primaryKey;
    const state = taskState(t);
    const parentId = t.parent && t.parent.id.primaryKey !== rootId ? t.parent.id.primaryKey : null;
    const note = state === 'open' ? t.note || '' : '';
    const row: { [key: string]: unknown } = {
      id: id, name: t.name, parentId: parentId, state: state, note: note,
      tagIds: t.tags.map(function(tag: Tag) { return tag.id.primaryKey; }),
      completionDate: t.completionDate ? t.completionDate.toISOString() : null,
      completeWithLastAction: t.completedByChildren
    };
    if (state === 'open') {
      collect(note);
      words.push({ id: id, parentId: parentId, tokens: nameTokens(t.name) });
      if (review && t.tags.some(function(tag: Tag) { return tag.id.primaryKey === review; })) {
        const problem = approvalProblem(t.note);
        if (problem) row.approvalProblem = problem;
      }
    }
    return row;
  });
  const linked: { [id: string]: unknown } = {};
  Object.keys(links).forEach(function(id) { linked[id] = linkedState(id); });
  // A group and its own step often share words; that is no duplicate.
  const similar: Array<[string, string, number]> = [];
  for (let i = 0; i < words.length; i++) {
    for (let j = i + 1; j < words.length; j++) {
      const a = words[i]!, b = words[j]!;
      if (a.parentId === b.id || b.parentId === a.id || a.tokens.length === 0 || b.tokens.length === 0) continue;
      const score = nameScore(a.tokens, b.tokens);
      if (score >= 0.5) similar.push([a.id, b.id, Math.round(score * 100) / 100]);
    }
  }
  const map = mapConventions();
  const moveTagIds = [map.agentTag, map.reviewTag, map.actionTag, map.waitingTag].filter(function(id) { return !!id; });
  return { success: true, project: { id: p.id.primaryKey, name: p.name, note: p.note || '' }, tasks: tasks, linked: linked, similar: similar,
    moveTagIds: moveTagIds, reviewRole: !!review };
}

// === LIST ===

function listTasks(args: OfoArgs): OfoResult {
  const filter = (args.filter as string) || 'inbox';
  const limit = (args.limit as number) || 100;
  const results: object[] = [];
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(todayStart.getTime() + 86400000);

  const taskSummary = normalizeTask;

  if (filter === 'inbox') {
    inbox.forEach(function(t: Task) {
      if (results.length >= limit) return;
      if (!isRemaining(t)) return;
      results.push(taskSummary(t));
    });
  } else if (filter === 'flagged') {
    flattenedTasks.forEach(function(t: Task) {
      if (results.length >= limit) return;
      if (isFlaggedTask(t)) {
        results.push(taskSummary(t));
      }
    });
  } else if (filter === 'today') {
    flattenedTasks.forEach(function(t: Task) {
      if (results.length >= limit) return;
      if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
      if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
      const isDueToday = t.dueDate && t.dueDate >= todayStart && t.dueDate < todayEnd;
      const isFlagged = t.flagged;
      let isPlannedToday = false;
      try { isPlannedToday = !!(t.plannedDate && t.plannedDate >= todayStart && t.plannedDate < todayEnd); } catch (_) {}
      if (isDueToday || isFlagged || isPlannedToday) {
        results.push(taskSummary(t));
      }
    });
  } else if (filter === 'overdue') {
    flattenedTasks.forEach(function(t: Task) {
      if (results.length >= limit) return;
      if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
      if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
      if (t.dueDate && t.dueDate < todayStart) {
        results.push(taskSummary(t));
      }
    });
  } else if (filter === 'due-soon') {
    const days = (args.days as number) || 7;
    const cutoff = new Date(todayStart.getTime() + days * 86400000);
    flattenedTasks.forEach(function(t: Task) {
      if (results.length >= limit) return;
      if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
      if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
      if (t.dueDate && t.dueDate >= todayStart && t.dueDate < cutoff) {
        results.push(taskSummary(t));
      }
    });
  } else if (filter === 'deferred-soon') {
    // Active tasks that become available between now and N days ahead, soonest first.
    const days = (args.days as number) || 7;
    const cutoff = new Date(now.getTime() + days * 86400000);
    const hits: Task[] = [];
    flattenedTasks.forEach(function(t: Task) {
      if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
      if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
      if (t.deferDate && t.deferDate >= now && t.deferDate <= cutoff) hits.push(t);
    });
    hits.sort(function(a: Task, b: Task) { return a.deferDate!.getTime() - b.deferDate!.getTime(); });
    hits.slice(0, limit).forEach(function(t: Task) { results.push(taskSummary(t)); });
  }

  return { success: true, filter: filter, count: results.length, tasks: results };
}

// === PERSPECTIVE ===

/** Normalize an aggregation value (string 'all'|'any'|'none' or numeric 0|1|2) → string. */
function normAggregation(val: any): 'all' | 'any' | 'none' {
  if (val === 'any' || val === 1) return 'any';
  if (val === 'none' || val === 2) return 'none';
  return 'all';
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Does a task's tag set include the given tag id-or-name? */
function taskHasTagRef(t: Task, ref: string): boolean {
  return t.tags.some(function(tag: Tag) {
    return tag.id.primaryKey === ref || tag.name === ref;
  });
}

/**
 * Evaluate one filter rule against a task.
 * Returns true/false when the rule is understood, or null when the rule key is
 * not supported (so the caller can log it and exclude it from the combination —
 * never silently drop fidelity).
 */
function evalTaskRule(t: Task, rule: any, unsupported: string[]): boolean | null {
  // Nested aggregation group: { aggregateRules, aggregateType } as OmniFocus stores it, or { rules, aggregation }
  const nested = rule && (rule.aggregateRules || rule.rules);
  if (Array.isArray(nested)) {
    const agg = normAggregation(rule.aggregation !== undefined ? rule.aggregation : rule.aggregateType);
    return evalTaskRules(t, nested, agg, unsupported);
  }
  if (!rule || typeof rule !== 'object') return null;
  if (rule.disabledRule !== undefined || rule.comment !== undefined) return null; // switched off, or a remark

  const now = new Date();
  const todayStart = startOfToday();
  const done = t.completed || t.effectivelyCompleted || t.taskStatus === Task.Status.Completed;
  const dropped = t.effectivelyDropped || t.taskStatus === Task.Status.Dropped;
  let matched = false;

  for (const key of Object.keys(rule)) {
    const v = rule[key];
    switch (key) {
      case 'aggregation': case 'aggregateType': continue; // handled at group level
      case 'actionAvailability': {
        if (v === 'available') matched = t.taskStatus === Task.Status.Available;
        else if (v === 'firstAvailable') matched = t.taskStatus === Task.Status.Available;
        else if (v === 'remaining') matched = !done && !dropped;
        else if (v === 'completed') matched = done;
        else if (v === 'dropped') matched = dropped;
        else return unsupported.push(key + '=' + v), null;
        break;
      }
      case 'actionStatus': {
        if (v === 'flagged') matched = t.flagged;
        else if (v === 'due') matched = !!t.dueDate;
        else return unsupported.push(key + '=' + v), null;
        break;
      }
      case 'actionFlagged': matched = t.flagged === (v !== false); break;
      case 'actionOverdue': matched = !done && !dropped && !!t.dueDate && t.dueDate < todayStart; break;
      case 'actionHasDueDate': matched = (!!t.dueDate) === (v !== false); break;
      case 'actionHasDeferDate': matched = (!!t.deferDate) === (v !== false); break;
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
      case 'actionHasAnyOfTags': matched = (v as string[]).some(function(r) { return taskHasTagRef(t, r); }); break;
      case 'actionHasAllOfTags': matched = (v as string[]).every(function(r) { return taskHasTagRef(t, r); }); break;
      case 'actionHasNoneOfTags': matched = !(v as string[]).some(function(r) { return taskHasTagRef(t, r); }); break;
      case 'actionHasNoTags': matched = (t.tags.length === 0) === (v !== false); break;
      case 'actionHasAnyTags': matched = (t.tags.length > 0) === (v !== false); break;
      case 'actionHasText': case 'actionMatchText': {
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
        } else {
          return unsupported.push('actionDateField:' + JSON.stringify(rule)), null;
        }
        break;
      }
      case 'actionDateIsToday': continue; // consumed by actionDateField
      case 'projectStatus': case 'actionHasProjectWithStatus': {
        const proj = t.containingProject;
        const s = String(v).toLowerCase().replace(/[-_ ]/g, '');
        if (s === 'stalled') {
          matched = !!proj && effectiveStatus(proj) === Project.Status.Active &&
            !proj.flattenedTasks.some(isActionable);
        } else if (s === 'active') matched = !!proj && effectiveStatus(proj) === Project.Status.Active;
        else if (s === 'remaining') matched = !!proj && (effectiveStatus(proj) === Project.Status.Active || effectiveStatus(proj) === Project.Status.OnHold);
        else if (s === 'onhold') matched = !!proj && effectiveStatus(proj) === Project.Status.OnHold;
        else if (s === 'dropped') matched = !!proj && effectiveStatus(proj) === Project.Status.Dropped;
        else if (s === 'completed' || s === 'done') matched = !!proj && effectiveStatus(proj) === Project.Status.Done;
        else return unsupported.push(key + '=' + v), null;
        break;
      }
      case 'actionWithinFocus': {
        const ids = v as string[];
        const proj = t.containingProject;
        matched = !!proj && ids.some(function(fid) {
          if (proj!.id.primaryKey === fid) return true;
          let f = proj!.parentFolder;
          while (f) { if (f.id.primaryKey === fid) return true; f = f.parent; }
          return false;
        });
        break;
      }
      default:
        return unsupported.push(key), null;
    }
    if (!matched) return false; // multiple keys on one rule = AND
  }
  return matched;
}

/** Combine a rule list against a task per aggregation (all/any/none). Unsupported rules are skipped + logged. */
function evalTaskRules(t: Task, rules: any[], aggregation: string, unsupported: string[]): boolean {
  const results: boolean[] = [];
  for (const rule of rules) {
    const r = evalTaskRule(t, rule, unsupported);
    if (r !== null) results.push(r);
  }
  if (results.length === 0) return true; // nothing evaluable → don't exclude
  if (aggregation === 'any') return results.some(function(x) { return x; });
  if (aggregation === 'none') return !results.some(function(x) { return x; });
  return results.every(function(x) { return x; }); // 'all'
}

function getPerspective(args: OfoArgs): OfoResult {
  const name = (args.name as string) || null;
  const id = (args.id as string) || null;
  // limit 0 (or unset) = uncapped; the old silent 100 cap is gone.
  const limit = (args.limit as number) || 0;

  let target: Perspective.Custom | null = null;
  if (id) target = Perspective.Custom.byIdentifier(id);
  else if (name) target = Perspective.Custom.byName(name);

  if (!target) return { success: false, error: 'Perspective not found: ' + (name || id) };

  const rules = (target.archivedFilterRules || []) as any[];
  const aggregation = normAggregation(target.archivedTopLevelFilterAggregation);

  // Project-output fast path: a stalled-projects perspective returns projects, not tasks.
  const isStalledProjects = rules.some(function(r: any) {
    return r.actionHasProjectWithStatus === 'stalled' || r.projectHasNoAvailableActions === true;
  }) && !rules.some(function(r: any) {
    return r.actionHasAnyOfTags || r.actionHasAllOfTags || r.actionAvailability === 'completed';
  });

  const unsupported: string[] = [];
  const results: object[] = [];
  let truncated = false;

  if (isStalledProjects) {
    flattenedProjects.forEach(function(p: Project) {
      if (limit > 0 && results.length >= limit) { truncated = true; return; }
      if (effectiveStatus(p) !== Project.Status.Active) return;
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
  } else {
    flattenedTasks.forEach(function(t: Task) {
      if (limit > 0 && results.length >= limit) { truncated = true; return; }
      if (!evalTaskRules(t, rules, aggregation, unsupported)) return;
      results.push({
        id: t.id.primaryKey, name: t.name, type: 'task',
        project: t.containingProject ? t.containingProject.name : null,
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
        flagged: t.flagged,
        taskStatus: enumName(t.taskStatus),
        tags: t.tags.map(function(tag: Tag) { return tag.name; })
      });
    });
  }

  // Deduplicate unsupported rule keys (logged, never silently dropped).
  const unsupportedUnique = unsupported.filter(function(v, i) { return unsupported.indexOf(v) === i; });

  const out: OfoResult = {
    success: true,
    perspective: target.name,
    perspectiveId: target.id.primaryKey,
    filterRules: rules,
    aggregation: aggregation,
    count: results.length,
    truncated: truncated,
    items: results
  };
  if (unsupportedUnique.length > 0) out.unsupportedRules = unsupportedUnique;
  return out;
}

// === PERSPECTIVE CONFIGURE ===

function configurePerspective(args: OfoArgs): OfoResult {
  const name = (args.name as string) || null;
  const id = (args.id as string) || null;

  let target: Perspective.Custom | null = null;
  if (id) target = Perspective.Custom.byIdentifier(id);
  else if (name) target = Perspective.Custom.byName(name);

  if (!target) return { success: false, error: 'Perspective not found: ' + (name || id) };

  const rules = args.rules as object[] | undefined;
  const aggregation = args.aggregation as string | undefined;

  if (!rules && !aggregation) {
    return { success: false, error: 'At least one of rules or aggregation is required' };
  }

  if (rules) target.archivedFilterRules = rules;
  if (aggregation) target.archivedTopLevelFilterAggregation = aggregation;

  return {
    success: true,
    perspective: target.name,
    perspectiveId: target.id.primaryKey,
    filterRules: target.archivedFilterRules,
    aggregation: target.archivedTopLevelFilterAggregation
  };
}

// === TAG ===

function tagTask(args: OfoArgs): OfoResult {
  const id = args.id as string;
  const t = Task.byIdentifier(id);
  if (!t) return { success: false, error: 'Task not found: ' + id };

  const warnings: string[] = [];
  const addNames = (args.add as string[]) || [];
  const removeNames = (args.remove as string[]) || [];

  // Check for add+remove conflict
  for (let i = 0; i < addNames.length; i++) {
    if (removeNames.indexOf(addNames[i]!) !== -1) {
      return { success: false, error: 'Cannot add and remove the same tag: ' + addNames[i] };
    }
  }

  // Resolve everything first so an unknown tag changes nothing
  const toRemove = resolveTags(removeNames);
  if (toRemove.error) return { success: false, error: toRemove.error };
  const toAdd = resolveTags(addNames);
  if (toAdd.error) return { success: false, error: toAdd.error };
  const notReady = approvalError(newTags(t, toAdd.tags), args.note !== undefined ? args.note as string : t.note);
  if (notReady) return { success: false, error: notReady };

  if (args.writesNote === true) {
    const review = approvalTagId();
    const inUse = noteInUse(t, args.force, !toRemove.tags.some(function(x) { return x.id.primaryKey === review; }));
    if (inUse) return { success: false, error: inUse };
  }

  // Remove first (idempotent), then add
  toRemove.tags.forEach(function(tag: Tag) { t.removeTag(tag); });
  toAdd.tags.forEach(function(tag: Tag) { t.addTag(tag); });

  const result: OfoResult = {
    success: true,
    task: {
      id: t.id.primaryKey,
      name: t.name,
      tags: t.tags.map(function(tag: Tag) { return tag.name; })
    }
  };
  if (warnings.length > 0) result.warnings = warnings;
  return result;
}

// === TAGS ===

function getTags(_args: OfoArgs): OfoResult {
  function buildTree(tagList: Tag[]): object[] {
    const result: object[] = [];
    tagList.forEach(function(t: Tag) {
      if (t.status === Tag.Status.Dropped) return;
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
function getTaggedTasks(args: OfoArgs): OfoResult {
  const tagName = (args['tag'] as string) || (args['name'] as string) || null;
  const activeOnly = args['activeOnly'] === true;
  const limit = (args['limit'] as number) || 0; // 0 = uncapped

  if (!tagName) return { success: false, error: 'Missing required arg: tag' };
  const tag = resolveTag(tagName);
  if (!tag) return { success: false, error: 'Tag not found: ' + tagName };

  // remainingTasks = incomplete; tasks = every task carrying the tag.
  const source: Task[] = activeOnly ? tag.remainingTasks : tag.tasks;
  const groups: Record<string, any> = {};
  let totalTasks = 0;
  let completedTasks = 0;

  source.forEach(function(t: Task) {
    if (limit > 0 && totalTasks >= limit) return;
    if (t.effectivelyDropped || t.taskStatus === Task.Status.Dropped) return;
    const projName = t.containingProject ? t.containingProject.name
      : (t.inInbox ? '(inbox)' : '(no project)');
    if (!groups[projName]) groups[projName] = { project: projName, total: 0, completed: 0, tasks: [] };
    const done = t.completed || t.effectivelyCompleted || t.taskStatus === Task.Status.Completed;
    groups[projName].total++;
    if (done) { groups[projName].completed++; completedTasks++; }
    totalTasks++;
    groups[projName].tasks.push(normalizeTask(t));
  });

  const groupList = Object.keys(groups).map(function(k) { return groups[k]; });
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

function createBatch(args: OfoArgs): OfoResult {
  const items = args.items as OfoArgs[];
  const results: OfoResult[] = [];
  items.forEach(function(item: OfoArgs) {
    try {
      results.push(createTask(item));
    } catch (e) {
      results.push({ success: false, error: String(e) });
    }
  });
  const created = results.filter(function(r: OfoResult) { return r.success; }).length;
  return { success: true, results: results, created: created, failed: items.length - created };
}

// === PERSPECTIVE RULES ===

function resolveIds(obj: any): any {
  if (Array.isArray(obj)) return obj.map(resolveIds);
  if (obj && typeof obj === 'object') {
    const out: any = {};
    for (const k of Object.keys(obj)) {
      if (k === 'actionWithinFocus') {
        out[k] = (obj[k] as string[]).map(function(id: string) {
          const f = Folder.byIdentifier(id);
          if (f) return '[' + f.name + '](omnifocus:///folder/' + id + ')';
          const p = Project.byIdentifier(id);
          if (p) return '[' + p.name + '](omnifocus:///task/' + id + ')';
          return id;
        });
      } else if (k === 'actionHasAnyOfTags' || k === 'actionHasAllOfTags') {
        out[k] = (obj[k] as string[]).map(function(id: string) {
          const t = Tag.byIdentifier(id);
          return t ? '[' + t.name + '](omnifocus:///tag/' + id + ')' : id;
        });
      } else {
        out[k] = resolveIds(obj[k]);
      }
    }
    return out;
  }
  return obj;
}

function getPerspectiveRules(args: OfoArgs): OfoResult {
  const name = (args.name as string) || null;

  const perspectives: Perspective.Custom[] = name
    ? (function() { const p = Perspective.Custom.byName(name); return p ? [p] : []; })()
    : Perspective.Custom.all;

  if (name && perspectives.length === 0) {
    return { success: false, error: 'Perspective not found: ' + name };
  }

  const result: Record<string, any> = {};
  perspectives.forEach(function(p: Perspective.Custom) {
    result[p.name] = resolveIds((p as any).archivedFilterRules);
  });

  return { success: true, rules: result };
}

// === DUMP ===

function dumpDatabase(args: OfoArgs): OfoResult {
  // No cap unless asked: `limit` cuts the list and the result says so (truncated, totalTasks).
  const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : Infinity;
  const withNotes = args.notes === true;

  const activeTasks: object[] = [];
  let totalTasks = 0;
  flattenedTasks.forEach(function(t: Task) {
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
    if (t.effectivelyCompleted || t.effectivelyDropped) return;
    totalTasks++;
    if (activeTasks.length >= limit) return;
    const item: Record<string, unknown> = {
      id: t.id.primaryKey,
      name: t.name,
      project: t.containingProject ? t.containingProject.name : null,
      flagged: t.flagged,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      deferDate: t.deferDate ? t.deferDate.toISOString() : null,
      tags: t.tags.map(function(tag: Tag) { return tag.name; }),
      estimatedMinutes: t.estimatedMinutes
    };
    if (withNotes) item.note = t.note || null;
    activeTasks.push(item);
  });

  const activeProjects: object[] = [];
  flattenedProjects.forEach(function(p: Project) {
    if (effectiveStatus(p) !== Project.Status.Active) return;
    const row: Record<string, unknown> = {
      id: p.id.primaryKey,
      name: p.name,
      folder: p.parentFolder ? p.parentFolder.name : null,
      flagged: p.flagged,
      dueDate: p.dueDate ? p.dueDate.toISOString() : null,
      taskCount: p.flattenedTasks.length,
      sequential: p.sequential
    };
    if (withNotes) row.note = p.note || null;
    activeProjects.push(row);
  });

  const perspectiveNames: string[] = Perspective.Custom.all.map(function(p: Perspective.Custom) {
    return p.name;
  });

  const result: OfoResult = {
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
function installedPluginVersion(): string | null {
  try {
    const p = PlugIn.find('com.totallytools.omnifocus.attache', null);
    return p ? p.version.versionString : null;
  } catch (_) { return null; }
}

function getStats(_args: OfoArgs): OfoResult {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const todayEnd = new Date(todayStart.getTime() + 86400000);
  let inbox_count = 0;
  let flagged = 0;
  let overdue = 0;
  let totalActive = 0;
  let withEstimate = 0;
  let plannedToday = 0;

  inbox.forEach(function(t: Task) {
    if (isRemaining(t)) inbox_count++;
  });

  flattenedTasks.forEach(function(t: Task) {
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
    if (t.effectivelyCompleted || t.effectivelyDropped) return;
    totalActive++;
    if (isFlaggedTask(t)) flagged++;
    if (t.dueDate && t.dueDate < todayStart) overdue++;
    if (t.estimatedMinutes != null && t.estimatedMinutes > 0) withEstimate++;
    try {
      if (t.plannedDate && t.plannedDate >= todayStart && t.plannedDate < todayEnd) plannedToday++;
    } catch (_) {}
  });

  let projectCount = 0;
  let reviewOverdue = 0;
  flattenedProjects.forEach(function(p: Project) {
    if (effectiveStatus(p) !== Project.Status.Active) return;
    projectCount++;
    if (p.nextReviewDate && p.nextReviewDate < todayStart) reviewOverdue++;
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
function getApi(args: OfoArgs): OfoResult {
  const filter = typeof args['filter'] === 'string' ? (args['filter'] as string) : '';
  const a = app as unknown as { getTypeScriptDeclarations?: (f: string) => string };
  if (typeof a.getTypeScriptDeclarations !== 'function') {
    return { success: false, error: 'getTypeScriptDeclarations needs OmniFocus 4.9 or newer' };
  }
  return { success: true, declarations: a.getTypeScriptDeclarations(filter) };
}

// === CLARITY + STALLED (GTD intelligence — Phase 5) ===

function clarityScore(t: Task): number {
  let score = 100;
  if (!t.estimatedMinutes) score -= 30;
  if (t.tags.length === 0) score -= 20;
  if (t.name.length < 10) score -= 20;
  if (!t.containingProject) score -= 30;
  return Math.max(0, score);
}

function assessClarity(args: OfoArgs): OfoResult {
  const limit = parseInt((args['limit'] as string) || '10');
  const tasks = flattenedTasks as Task[];
  const results = tasks
    .filter(function(t) { return !t.completed && t.taskStatus === Task.Status.Available; })
    .map(function(t) {
      return { id: t.id.primaryKey, name: t.name, score: clarityScore(t) };
    })
    .sort(function(a, b) { return a.score - b.score; })
    .slice(0, limit);
  return { success: true, tasks: results };
}

function stalledProjects(args: OfoArgs): OfoResult {
  const daysSince = parseInt((args['days'] as string) || '14');
  const cutoff = new Date(Date.now() - daysSince * 86400000);
  const projects = flattenedProjects as Project[];
  const stalled = projects
    .filter(function(p) { return effectiveStatus(p) === Project.Status.Active; })
    .filter(function(p) {
      const hasNextAction = p.flattenedTasks.some(isActionable);
      return !hasNextAction || (p.modified !== null && p.modified < cutoff);
    })
    .map(function(p) {
      return { id: p.id.primaryKey, name: p.name, taskCount: p.flattenedTasks.length };
    });
  return { success: true, projects: stalled };
}

// === HEALTH ===

function getHealth(args: OfoArgs): OfoResult {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  // Inbox: remaining tasks in inbox
  const inboxTasks: object[] = [];
  inbox.forEach(function(t: Task) {
    if (isRemaining(t)) inboxTasks.push(normalizeTask(t));
  });

  // Overdue: past due date, not completed/dropped
  const overdueTasks: object[] = [];
  // Flagged: remaining + flagged, without project root tasks
  const flaggedTasks: object[] = [];

  flattenedTasks.forEach(function(t: Task) {
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
    if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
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
function listWaitingFor(args: OfoArgs): OfoResult {
  const tagName = args['tag'] as string;
  if (!tagName) return { success: false, error: 'Missing required arg: tag (resolve from SystemMap.conventions.waitingTag)' };
  const limit = (args['limit'] as number) || 100;
  const ageThresholdDays = (args['ageThresholdDays'] as number) || 0;

  const tag = resolveTag(tagName);
  if (!tag) return { success: false, error: 'Tag not found: ' + tagName };

  const cutoff = ageThresholdDays > 0 ? new Date(Date.now() - ageThresholdDays * 86400000) : null;
  const results: object[] = [];
  tag.remainingTasks.forEach(function(t: Task) {
    if (results.length >= limit) return;
    if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
    if (t.effectivelyCompleted || t.effectivelyDropped || t.completed) return;
    if (cutoff && t.modified && t.modified >= cutoff) return;
    results.push(normalizeTask(t));
  });
  return { success: true, tag: tagName, ageThresholdDays: ageThresholdDays, count: results.length, tasks: results };
}

/**
 * listSomedayMaybe — tasks in the somedayTag, or all tasks under projects in the somedayFolder.
 * @requires SystemMap.conventions.somedayTag AND/OR SystemMap.conventions.somedayFolder
 */
function listSomedayMaybe(args: OfoArgs): OfoResult {
  const tagName = args['tag'] as string | undefined;
  const folderName = args['folder'] as string | undefined;
  if (!tagName && !folderName) {
    return { success: false, error: 'Missing required arg: at least one of tag or folder (resolve from SystemMap.conventions.{somedayTag, somedayFolder})' };
  }
  const limit = (args['limit'] as number) || 100;
  const results: object[] = [];
  const seenIds: Record<string, boolean> = {};

  if (tagName) {
    const tag = resolveTag(tagName);
    if (!tag) return { success: false, error: 'Tag not found: ' + tagName };
    tag.remainingTasks.forEach(function(t: Task) {
      if (results.length >= limit) return;
      if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
      if (t.effectivelyCompleted || t.effectivelyDropped) return;
      const idKey = t.id.primaryKey;
      if (seenIds[idKey]) return;
      seenIds[idKey] = true;
      results.push(normalizeTask(t));
    });
  }

  if (folderName) {
    const folder = flattenedFolders.byName(folderName);
    if (folder) {
      folder.flattenedProjects.forEach(function(p: Project) {
        if (results.length >= limit) return;
        if (effectiveStatus(p) !== Project.Status.Active && effectiveStatus(p) !== Project.Status.OnHold) return;
        p.flattenedTasks.forEach(function(t: Task) {
          if (results.length >= limit) return;
          if (t.taskStatus === Task.Status.Completed || t.taskStatus === Task.Status.Dropped) return;
          if (t.effectivelyCompleted || t.effectivelyDropped) return;
          const idKey = t.id.primaryKey;
          if (seenIds[idKey]) return;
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
function listNeglectedProjects(args: OfoArgs): OfoResult {
  const daysSinceModified = (args['daysSinceModified'] as number) || 30;
  const cutoff = new Date(Date.now() - daysSinceModified * 86400000);
  const limit = (args['limit'] as number) || 50;
  const results: object[] = [];
  flattenedProjects.forEach(function(p: Project) {
    if (results.length >= limit) return;
    if (effectiveStatus(p) !== Project.Status.Active) return;
    if (p.modified && p.modified >= cutoff) return;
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
function liveTagNames(p: Project): string[] | undefined {
  const m = /^(.+)\.\d+$/.exec(p.id.primaryKey);
  if (!m) return undefined;
  const live = Project.byIdentifier(m[1] as string);
  return live ? live.tags.map(function(tag: Tag) { return tag.name; }) : undefined;
}

/** `{ liveTags }` for a project copy, nothing otherwise. */
function liveTagsField(p: Project): { liveTags?: string[] } {
  const t = liveTagNames(p);
  return t ? { liveTags: t } : {};
}

/**
 * projectTagsField — `{ projectTags }`: the tags of the project holding a task, plus those of its live project
 * when it is a copy of a repeating project. Cached per project, so a day of tasks costs one lookup per project.
 */
function makeProjectTagsField(): (t: Task) => { projectTags?: string[] } {
  const cache: Record<string, string[]> = {};
  return function(t: Task) {
    const p = t.containingProject;
    if (!p) return {};
    const key = p.id.primaryKey;
    if (!cache[key]) {
      cache[key] = p.tags.map(function(tag: Tag) { return tag.name; }).concat(liveTagNames(p) || []);
    }
    return { projectTags: cache[key] };
  };
}

/**
 * listRecentlyCompleted — tasks completed since the given date (and before `untilDate`, if given).
 * Optionally groups results by tag for "What did I accomplish?" reports.
 * `includeProjects` adds the projects completed in the same window. Project root tasks are not tasks.
 */
function listRecentlyCompleted(args: OfoArgs): OfoResult {
  const sinceDateStr = args['sinceDate'] as string | undefined;
  const untilDateStr = args['untilDate'] as string | undefined;
  const groupByTag = args['groupByTag'] as boolean | undefined;
  const includeProjects = args['includeProjects'] as boolean | undefined;
  const limit = (args['limit'] as number) || 200;
  const since = sinceDateStr ? parseDate(sinceDateStr) : new Date(Date.now() - 7 * 86400000);
  const until = untilDateStr ? parseDate(untilDateStr) : null;

  const projectTagsOf = makeProjectTagsField();
  const results: any[] = [];
  flattenedTasks.forEach(function(t: Task) {
    if (results.length >= limit) return;
    if (t.project) return;
    if (t.taskStatus !== Task.Status.Completed) return;
    if (!t.completionDate || t.completionDate < since) return;
    if (until && t.completionDate >= until) return;
    results.push({
      id: t.id.primaryKey,
      name: t.name,
      project: t.containingProject ? t.containingProject.name : null,
      completionDate: t.completionDate.toISOString(),
      tags: t.tags.map(function(tag: Tag) { return tag.name; }),
      repeating: !!t.repetitionRule,
      ...projectTagsOf(t)
    });
  });

  if (groupByTag) {
    const grouped: Record<string, any[]> = {};
    results.forEach(function(r: any) {
      if (!r.tags || r.tags.length === 0) {
        if (!grouped['(untagged)']) grouped['(untagged)'] = [];
        grouped['(untagged)'].push(r);
        return;
      }
      r.tags.forEach(function(tagName: string) {
        if (!grouped[tagName]) grouped[tagName] = [];
        grouped[tagName].push(r);
      });
    });
    return { success: true, since: since.toISOString(), count: results.length, grouped: grouped };
  }
  const out: OfoResult = { success: true, since: since.toISOString(), count: results.length, tasks: results };
  if (includeProjects) {
    const projects: any[] = [];
    flattenedProjects.forEach(function(p: Project) {
      if (!p.completionDate || p.completionDate < since) return;
      if (until && p.completionDate >= until) return;
      projects.push({
        id: p.id.primaryKey,
        name: p.name,
        completionDate: p.completionDate.toISOString(),
        folder: p.parentFolder ? p.parentFolder.name : null,
        tags: p.tags.map(function(tag: Tag) { return tag.name; }),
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
function listDropped(args: OfoArgs): OfoResult {
  const sinceDateStr = args['sinceDate'] as string | undefined;
  const untilDateStr = args['untilDate'] as string | undefined;
  const limit = (args['limit'] as number) || 1000;
  const since = sinceDateStr ? parseDate(sinceDateStr) : new Date(Date.now() - 86400000);
  const until = untilDateStr ? parseDate(untilDateStr) : null;
  const inWindow = function(d: Date | null): boolean {
    return !!d && d >= since && (!until || d < until);
  };

  const projectTagsOf = makeProjectTagsField();
  const tasks: any[] = [];
  flattenedTasks.forEach(function(t: Task) {
    if (tasks.length >= limit) return;
    if (t.project) return;
    if (!inWindow(t.dropDate)) return;
    tasks.push({
      id: t.id.primaryKey,
      name: t.name,
      project: t.containingProject ? t.containingProject.name : null,
      dropDate: (t.dropDate as Date).toISOString(),
      tags: t.tags.map(function(tag: Tag) { return tag.name; }),
      repeating: !!t.repetitionRule,
      ...projectTagsOf(t)
    });
  });
  const projects: any[] = [];
  flattenedProjects.forEach(function(p: Project) {
    if (!inWindow(p.dropDate)) return;
    projects.push({
      id: p.id.primaryKey,
      name: p.name,
      dropDate: (p.dropDate as Date).toISOString(),
      folder: p.parentFolder ? p.parentFolder.name : null,
      tags: p.tags.map(function(tag: Tag) { return tag.name; }),
      ...liveTagsField(p)
    });
  });
  return { success: true, since: since.toISOString(), count: tasks.length, tasks: tasks, projects: projects };
}

/** The compiled eod.ts: build-attache.sh defines it inside the library, so the record has one definition. */
declare const eod: typeof import('./eod.js');

/**
 * dayRecord — the facts of one local day, for the daily note. The plug-in's End of Day action and
 * `ofo end-of-day` both call this. `linkVault` adds the link that runs the "End of Day" macro there.
 */
function dayRecord(args: OfoArgs): OfoResult {
  const date = args['date'] as string | undefined;
  if (!date || !eod.isDay(date)) return { success: false, error: 'date must be YYYY-MM-DD' };
  const { since, until } = eod.dayBounds(date);
  const window = { sinceDate: since, untilDate: until, includeProjects: true, limit: 100000 };
  const done = listRecentlyCompleted({ action: 'ofo-list-recently-completed', ...window });
  const drops = listDropped({ action: 'ofo-list-dropped', ...window });
  const record = eod.buildRecord(date, {
    tasks: done['tasks'] as any[], projects: done['projects'] as any[],
    droppedTasks: drops['tasks'] as any[], droppedProjects: drops['projects'] as any[],
  }, args['excludeTags'] as string[] | undefined);
  const vault = args['linkVault'] as string | undefined;
  return { success: true, record, ...(vault ? { link: eod.endOfDayLink(vault, record) } : {}) };
}

/**
 * listProjectsForReview — active or on-hold projects whose nextReviewDate ≤ beforeDate (default now).
 */
function listProjectsForReview(args: OfoArgs): OfoResult {
  const beforeDateStr = args['beforeDate'] as string | undefined;
  const before = beforeDateStr ? new Date(beforeDateStr) : new Date();
  const limit = (args['limit'] as number) || 0;   // 0 = no limit

  const results: object[] = [];
  let total = 0;
  flattenedProjects.forEach(function(p: Project) {
    const st = effectiveStatus(p);
    if (st !== Project.Status.Active && st !== Project.Status.OnHold) return;
    if (!p.nextReviewDate || p.nextReviewDate > before) return;
    total++;
    if (limit && results.length >= limit) return;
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
function listOnHoldProjects(_args: OfoArgs): OfoResult {
  const results: object[] = [];
  flattenedProjects.forEach(function(p: Project) {
    if (p.status !== Project.Status.OnHold) return;
    results.push({ id: p.id.primaryKey, name: p.name, folder: p.parentFolder ? p.parentFolder.name : null });
  });
  return { success: true, count: results.length, projects: results };
}

// === D6.2 — PROJECT LIFECYCLE ===

/**
 * markProjectReviewed — set lastReviewDate (default: now). OmniFocus advances nextReviewDate
 * automatically based on reviewInterval.
 */
function markProjectReviewed(args: OfoArgs): OfoResult {
  const id = args['id'] as string;
  if (!id) return { success: false, error: 'Missing required arg: id' };
  const reviewDateStr = args['reviewDate'] as string | undefined;
  const p = Project.byIdentifier(id);
  if (!p) return { success: false, error: 'Project not found: ' + id };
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
function listFolders(args: OfoArgs): OfoResult {
  const includeProjects = args['includeProjects'] as boolean | undefined;

  function buildTree(folderList: FolderArray | Folder[]): object[] {
    const result: object[] = [];
    folderList.forEach(function(f: Folder) {
      if (f.status === Folder.Status.Dropped) return;
      const node: any = {
        id: f.id.primaryKey,
        name: f.name,
        children: f.folders.length > 0 ? buildTree(f.folders) : []
      };
      if (includeProjects) {
        node.projects = f.projects.map(function(p: Project) {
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
function createProject(args: OfoArgs): OfoResult {
  const name = args['name'] as string;
  if (!name) return { success: false, error: 'Missing required arg: name' };

  let location: Folder.ChildInsertionLocation | null = null;
  if (args['folder']) {
    let folder = flattenedFolders.byName(args['folder'] as string);
    if (!folder && args['createMissing'] === true) {
      folder = new Folder(args['folder'] as string, null);
    }
    if (!folder) return { success: false, error: 'Folder not found: ' + args['folder'] };
    location = folder.ending;
  }

  const p = new Project(name, location);
  if (args['note']) p.note = args['note'] as string;
  if (args['sequential'] !== undefined) p.sequential = args['sequential'] as boolean;
  if (args['flagged']) p.flagged = true;
  if (args['due']) p.dueDate = parseDate(args['due'] as string);
  if (args['defer']) p.deferDate = parseDate(args['defer'] as string);
  if (args['reviewInterval']) {
    const err = setReviewInterval(p, args['reviewInterval']);
    if (err) return { success: false, error: err };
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
function placeholderNames(text: string): string[] {
  const names: string[] = [];
  (text.match(/«[^«»]+»/g) || []).forEach(function(m) {
    const name = m.slice(1, -1);
    if (names.indexOf(name) < 0) names.push(name);
  });
  return names;
}

/** Fill « » names in an item's name and note. The note is edited through Text ranges, so its links and styles stay. */
function fillPlaceholders(item: Task | Project, values: { [name: string]: string }): void {
  const noteText = (item as unknown as { noteText: Text }).noteText;
  Object.keys(values).forEach(function(name) {
    const marker = '«' + name + '»';
    const value = values[name]!;
    if (item.name.indexOf(marker) >= 0) item.name = item.name.split(marker).join(value);
    // Ends: a value can't contain « or » (checked by the caller).
    for (let r = noteText.find(marker); r; r = noteText.find(marker)) noteText.replace(r, new Text(value, noteText.styleForRange(r)));
  });
}

const TEMPLATE_FOLDER_RE = /^\$FOLDER=(.*)(?:\n|$)/m;

/**
 * Copy a template project (the Templates plug-in's format: « » names, a $FOLDER= line in the note), fill its
 * names and start it active. Every check runs before the copy. Names in the project's own name or note need a
 * value; names found only in its tasks may stay (`unfilled`). $OPTIONAL, $DUE= and $DEFER= are refused: only
 * the plug-in handles those.
 */
function projectFromTemplate(args: OfoArgs): OfoResult {
  const found = resolveProject(args['template'] as string);
  if (found.error) return { success: false, error: found.error };
  const template = found.project!;
  const values = (args['values'] || {}) as { [name: string]: string };
  const taskText = template.flattenedTasks.map(function(t: Task) { return t.name + '\n' + (t.note || ''); }).join('\n');
  const note = template.note || '';

  const marker = /\$(?:OPTIONAL|DUE=|DEFER=)/.exec(note + '\n' + taskText);
  if (marker) return { success: false, error: 'This template uses ' + marker[0] + ', which only the Templates plug-in supports; create it from the Automation menu' };

  const required = placeholderNames(template.name + '\n' + note);
  const known = placeholderNames(template.name + '\n' + note + '\n' + taskText);
  const missing = required.filter(function(n) { return values[n] === undefined; });
  if (missing.length > 0) return { success: false, error: 'Template needs a value for: ' + missing.join(', ') + ' (pass --fill "NAME=value"; an empty value is allowed)' };
  for (const n of Object.keys(values)) {
    if (known.indexOf(n) < 0) return { success: false, error: 'Template has no «' + n + '» (it has: ' + (known.join(', ') || 'none') + ')' };
    if (/[«»]/.test(values[n]!)) return { success: false, error: 'A value cannot contain « or »: ' + n };
  }

  const line = TEMPLATE_FOLDER_RE.exec(note);
  const toRoot = args['root'] === true;
  const folderRef = (args['folder'] as string | undefined) || (line ? line[1]!.trim() : '');
  if (!toRoot && !folderRef) return { success: false, error: 'The template names no $FOLDER=; pass --folder or --root' };
  const folder = toRoot ? null : resolveFolder(folderRef);
  if (!toRoot && !folder) return { success: false, error: 'Folder not found: ' + folderRef };

  const p = duplicateSections([template], folder ? folder.ending : library.ending)[0] as Project;
  try {
    const noteText = (p as unknown as { noteText: Text }).noteText;
    const folderLine = line ? noteText.find(line[0]) : null;
    if (folderLine) noteText.remove(folderLine);
    fillPlaceholders(p, values);
    p.flattenedTasks.forEach(function(t: Task) { fillPlaceholders(t, values); });
    p.status = Project.Status.Active;
    // The copy carries the template's review date, often years old: start from today.
    p.nextReviewDate = reviewDateFrom(new Date(), p.reviewInterval as unknown as { steps: number; unit: string });
  } catch (e) {
    deleteObject(p as unknown as Task);
    return { success: false, error: 'Filling the copy failed, so it was removed: ' + String(e instanceof Error ? e.message : e) };
  }
  return {
    success: true,
    project: { id: p.id.primaryKey, name: p.name, folder: p.parentFolder ? p.parentFolder.name : null, ...reviewFields(p) },
    unfilled: known.filter(function(n) { return values[n] === undefined; })
  };
}

/** The local midnight one review interval after `from`. */
function reviewDateFrom(from: Date, interval: { steps: number; unit: string }): Date {
  const n = interval.steps;
  const y = from.getFullYear(), m = from.getMonth(), d = from.getDate();
  switch (String(interval.unit)) {
    case 'days':   return new Date(y, m, d + n);
    case 'weeks':  return new Date(y, m, d + 7 * n);
    case 'months': return new Date(y, m + n, d);
    default:       return new Date(y + n, m, d);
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
function effectiveStatus(p: Project): Project.Status {
  for (let f = p.parentFolder; f; f = f.parent) {
    if (f.status === Folder.Status.Dropped) return Project.Status.Dropped;
  }
  return p.status;
}

/**
 * Project by id, or by exact name among projects that aren't completed or dropped.
 * A name matching several projects is an error, never a guess (a stale repeat copy
 * shares its name with the live project).
 */
function resolveProject(ref: string): { project?: Project; error?: string } {
  const byId = Project.byIdentifier(ref);
  if (byId) return { project: byId };
  const matches = flattenedProjects.filter(function(p: Project) {
    const st = effectiveStatus(p);
    return p.name === ref && st !== Project.Status.Done && st !== Project.Status.Dropped;
  });
  if (matches.length === 1) return { project: matches[0] };
  if (matches.length === 0) return { error: 'Project not found (or completed/dropped): ' + ref };
  return { error: 'Project name "' + ref + '" matches ' + matches.length + ' projects; pass an id: ' +
    matches.map(function(p: Project) { return p.id.primaryKey; }).join(', ') };
}

const REVIEW_UNITS = ['days', 'weeks', 'months', 'years'];

/**
 * Omni Automation's pattern: read the ReviewInterval object, change it, assign it back
 * (assigning a plain object does nothing). Returns an error message, or null.
 */
function setReviewInterval(p: Project, spec: unknown): string | null {
  const s = spec as { steps?: number; unit?: string };
  const steps = Number(s.steps);
  let unit = String(s.unit || '').toLowerCase();
  if (unit && unit.charAt(unit.length - 1) !== 's') unit += 's';
  if (!(steps > 0) || REVIEW_UNITS.indexOf(unit) === -1) {
    return 'Invalid review interval: ' + String(s.steps) + ' ' + String(s.unit) + ' (e.g. 1 week, 2 weeks, 1 month)';
  }
  const ri = p.reviewInterval as any;
  ri.steps = steps;
  ri.unit = unit;
  p.reviewInterval = ri;
  return null;
}

function reviewFields(p: Project): object {
  const ri = p.reviewInterval as any;
  return {
    reviewInterval: ri ? { steps: ri.steps, unit: String(ri.unit) } : null,
    nextReviewDate: p.nextReviewDate ? p.nextReviewDate.toISOString() : null,
    lastReviewDate: p.lastReviewDate ? p.lastReviewDate.toISOString() : null
  };
}

function updateProject(args: OfoArgs): OfoResult {
  const id = args['id'] as string;
  if (!id) return { success: false, error: 'Missing required arg: id' };
  const p = Project.byIdentifier(id);
  if (!p) return { success: false, error: 'Project not found: ' + id };
  if (writesNote(args)) {
    const inUse = noteInUse(p, args['force'], false);
    if (inUse) return { success: false, error: inUse };
  }

  let sectionResult: { error?: string; created?: boolean } | null = null;
  if (args['noteSection'] !== undefined) {
    if (args['noteText'] === undefined) return { success: false, error: '--note-section needs --text' };
    sectionResult = applyNoteSection(p, args['noteSection'] as string, args['noteText'] as string, args['create'] === true);
    if (sectionResult.error) return { success: false, error: sectionResult.error };
  }
  if (args['name'] !== undefined) p.name = args['name'] as string;
  let noteWarning: string | null = null;
  if (args['note'] !== undefined) noteWarning = applyNote(p, args['note'] as string, false, args['plainNote'] === true);
  if (args['noteAppend'] !== undefined) noteWarning = applyNote(p, args['noteAppend'] as string, true, args['plainNote'] === true) || noteWarning;
  if (args['flagged'] !== undefined) p.flagged = args['flagged'] as boolean;
  if (args['sequential'] !== undefined) p.sequential = args['sequential'] as boolean;
  if (args['singleActions'] !== undefined) p.containsSingletonActions = args['singleActions'] as boolean;
  if (args['completeWithLastAction'] !== undefined) p.completedByChildren = args['completeWithLastAction'] as boolean;
  if (args['due'] !== undefined) p.dueDate = args['due'] === null ? null : parseDate(args['due'] as string);
  if (args['defer'] !== undefined) p.deferDate = args['defer'] === null ? null : parseDate(args['defer'] as string);

  if (args['status'] !== undefined) {
    const statusStr = String(args['status']).toLowerCase().replace(/[-_]/g, '');
    if (statusStr === 'active') p.status = Project.Status.Active;
    else if (statusStr === 'onhold') p.status = Project.Status.OnHold;
    else if (statusStr === 'completed' || statusStr === 'done') p.status = Project.Status.Done;
    else if (statusStr === 'dropped') p.status = Project.Status.Dropped;
    else return { success: false, error: 'Invalid status: ' + args['status'] + ' (expected active|onHold|completed|dropped)' };
  }

  if (args['reviewInterval'] !== undefined) {
    const err = setReviewInterval(p, args['reviewInterval']);
    if (err) return { success: false, error: err };
  }
  // Set after the interval: changing the interval can recompute nextReviewDate.
  if (args['nextReview'] !== undefined) {
    p.nextReviewDate = args['nextReview'] === null ? null : parseDate(args['nextReview'] as string);
  }

  // Move to root when --root is passed, or when --folder is set to empty string.
  const moveToRoot = args['root'] === true || args['folder'] === '';
  if (moveToRoot) {
    moveSections([p], library.ending);
  } else if (args['folder'] !== undefined && args['folder'] !== null) {
    const folderName = args['folder'] as string;
    let folder = flattenedFolders.byName(folderName);
    if (!folder && args['createMissing'] === true) {
      folder = new Folder(folderName, null);
    }
    if (!folder) return { success: false, error: 'Folder not found: ' + folderName };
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
function resolveFolder(idOrName: string): Folder | null {
  const byId = Folder.byIdentifier(idOrName);
  if (byId) return byId;
  return flattenedFolders.byName(idOrName);
}

function folderSummary(f: Folder): object {
  return {
    id: f.id.primaryKey,
    name: f.name,
    parent: f.parent ? f.parent.name : null
  };
}

/** createFolder — create a folder at root or inside a named/id'd parent folder. */
function createFolder(args: OfoArgs): OfoResult {
  const name = args['name'] as string;
  if (!name) return { success: false, error: 'Missing required arg: name' };

  let position: Folder.ChildInsertionLocation | null = null;
  const parentRef = (args['parent'] as string) || null;
  if (parentRef) {
    const parent = resolveFolder(parentRef);
    if (!parent) return { success: false, error: 'Parent folder not found: ' + parentRef };
    position = parent.ending;
  }

  const f = new Folder(name, position);
  return { success: true, folder: folderSummary(f) };
}

/** renameFolder — rename a folder resolved by id or name. */
function renameFolder(args: OfoArgs): OfoResult {
  const ref = (args['id'] as string) || (args['folder'] as string);
  const newName = args['name'] as string;
  if (!ref) return { success: false, error: 'Missing required arg: id (or folder name to resolve)' };
  if (!newName) return { success: false, error: 'Missing required arg: name (the new name)' };

  const f = resolveFolder(ref);
  if (!f) return { success: false, error: 'Folder not found: ' + ref };
  f.name = newName;
  return { success: true, folder: folderSummary(f) };
}

/** moveFolder — reparent a folder under another folder, or to root (--root). */
function moveFolder(args: OfoArgs): OfoResult {
  const ref = (args['id'] as string) || (args['folder'] as string);
  if (!ref) return { success: false, error: 'Missing required arg: id (or folder name to resolve)' };

  const f = resolveFolder(ref);
  if (!f) return { success: false, error: 'Folder not found: ' + ref };

  const moveToRoot = args['root'] === true || args['parent'] === '';
  if (moveToRoot) {
    moveSections([f], library.ending);
  } else {
    const parentRef = args['parent'] as string;
    if (!parentRef) return { success: false, error: 'Provide --parent <name|id> or --root' };
    const parent = resolveFolder(parentRef);
    if (!parent) return { success: false, error: 'Parent folder not found: ' + parentRef };
    if (parent.id.primaryKey === f.id.primaryKey) {
      return { success: false, error: 'Cannot move a folder into itself' };
    }
    moveSections([f], parent.ending);
  }
  return { success: true, folder: folderSummary(f) };
}

// === AI CHECK ===
// Runs an Attache AI action's pipeline (parse → batch → on-device model) with no Form or Alert, so
// the action can be verified from the CLI. Read-only: it reads OmniFocus and writes nothing.
// The model call is async. The AppleScript channel waits for a returned Promise, so the whole run
// is ONE call and its answer is the finished report. (A start-then-poll design does not work: every
// channel call gets a fresh JavaScript context, so a second call cannot see the first one's job.)
// Each runner shares its action's library code.

interface AiCheckBatch {
  n: number;
  level: string;
  promptChars: number;
  ms: number;
  ok: boolean;
  summary?: string;
  error?: string;
}

interface AiCheckReport {
  target: string;
  /** What the action's own code reported after its model calls (action hooks only). */
  summary?: string;
  /** What the model's raw answer held (top-level keys, JSON length), so a thin answer can be told from a cut one. */
  answer?: { keys: string[]; chars: number };
  scope: Record<string, unknown>;
  window?: number;
  promptCharBudget?: number;
  batches: AiCheckBatch[];
}

interface HierarchyBatchEntry {
  batch: { level: string };
  promptChars: number;
  ms: number;
  analysis?: unknown;
  error?: string;
}

interface HierarchyAnalysisLib {
  parseScope(folder: Folder | null, depthLevel: string, includeSubfolders: boolean): unknown;
  runBatches(
    parsed: unknown, depthLevel: string,
    onBatch: (entry: HierarchyBatchEntry, index: number, total: number) => void
  ): Promise<{ batches: unknown[]; budget: number }>;
  summarizeAnalysis(level: string, analysis: unknown): string;
}

interface RecordedCall { promptChars: number; ms: number; ok: boolean; responseChars?: number; error?: string }
interface FoundationModelsLib {
  contextSize(): number;
  recordCalls(run: () => Promise<void>): Promise<RecordedCall[]>;
}

type AiCheckRunner = (args: OfoArgs, report: AiCheckReport) => Promise<void>;

function attacheLibrary<T>(name: string): T {
  const p = PlugIn.find('com.totallytools.omnifocus.attache', null);
  if (!p) throw new Error('Attache plug-in not installed');
  return p.library(name) as unknown as T;
}

/** Project Health (analyzeHierarchy): --folder <name|id> (default every folder), --depth folders|folders-projects|complete. */
async function aiCheckAnalyzeHierarchy(args: OfoArgs, report: AiCheckReport): Promise<void> {
  const depth = typeof args['depth'] === 'string' && args['depth'] ? args['depth'] : 'folders-projects';
  if (['folders', 'folders-projects', 'complete'].indexOf(depth) === -1) {
    throw new Error('Unknown depth: ' + depth + ' (use folders, folders-projects or complete)');
  }
  const folderRef = typeof args['folder'] === 'string' ? args['folder'] : '';
  const includeSubfolders = args['includeSubfolders'] !== false;
  let folder: Folder | null = null;
  if (folderRef) {
    folder = resolveFolder(folderRef);
    if (!folder) throw new Error('Folder not found: ' + folderRef);
  }
  report.scope = { folder: folder ? folder.name : 'All Folders', depth, includeSubfolders };

  const analysis = attacheLibrary<HierarchyAnalysisLib>('hierarchyAnalysis');
  report.window = attacheLibrary<FoundationModelsLib>('foundationModelsUtils').contextSize();
  const parsed = analysis.parseScope(folder, depth, includeSubfolders);
  const run = await analysis.runBatches(parsed, depth, function(entry, index) {
    const row: AiCheckBatch = {
      n: index + 1,
      level: entry.batch.level,
      promptChars: entry.promptChars,
      ms: entry.ms,
      ok: !entry.error,
    };
    if (entry.error) row.error = entry.error;
    else row.summary = analysis.summarizeAnalysis(entry.batch.level, entry.analysis);
    report.batches.push(row);
  });
  report.promptCharBudget = run.budget;
}

/**
 * Runner for an action that carries an `aiCheck` hook (see weeklyReview.js, reviewAssist.js, discoverSystem.js):
 * the hook runs the action's own AI code with no form; every model call it makes is recorded as one row.
 * Options reach the hook by name: project (reviewAssist, analyzeSelected), depth (discoverSystem).
 */
/** What an action's aiCheck hook returns: a summary line, the raw answer's shape, and what is wrong with the answer, if anything. */
interface AiHookOutcome { summary?: string; answer?: { keys: string[]; chars: number }; problem?: string | null; problemCall?: number }

function actionHookRunner(actionId: string): AiCheckRunner {
  return async function(args: OfoArgs, report: AiCheckReport): Promise<void> {
    const plugin = PlugIn.find('com.totallytools.omnifocus.attache', null);
    const action = plugin ? (plugin.action(actionId) as unknown as { aiCheck?: (a: Record<string, unknown>) => Promise<AiHookOutcome> } | null) : null;
    if (!action || typeof action.aiCheck !== 'function') {
      throw new Error(actionId + ' has no aiCheck hook in the installed plug-in: install the plug-in that matches this CLI (ofo bundle install Attache).');
    }
    const fm = attacheLibrary<FoundationModelsLib>('foundationModelsUtils');
    report.window = fm.contextSize();
    const hookArgs: Record<string, unknown> = {};
    if (typeof args['project'] === 'string') hookArgs['project'] = args['project'];
    if (typeof args['depth'] === 'string') hookArgs['depth'] = args['depth'];
    report.scope = hookArgs;
    let outcome: AiHookOutcome | undefined;
    let hookError: string | undefined;
    const calls = await fm.recordCalls(async function() {
      try { outcome = await action.aiCheck!(hookArgs); }
      catch (e) { hookError = String(e instanceof Error ? e.message : e); throw e; }
    });
    calls.forEach(function(c, i) {
      const row: AiCheckBatch = { n: i + 1, level: 'model-call', promptChars: c.promptChars, ms: c.ms, ok: c.ok };
      if (c.error) row.error = c.error;
      report.batches.push(row);
    });
    if (outcome && outcome.summary) report.summary = outcome.summary;
    if (outcome && outcome.answer) report.answer = outcome.answer;
    // The call answered but the answer is unusable: the batch failed, whatever the model call itself reported
    // (the call it names with problemCall, 1-based; the last one otherwise)
    if (outcome && outcome.problem && report.batches.length > 0) {
      const named = outcome.problemCall !== undefined ? report.batches[outcome.problemCall - 1] : undefined;
      const failed = named ?? report.batches[report.batches.length - 1]!;
      failed.ok = false;
      failed.error = outcome.problem;
    }
    // A hook that threw before or between calls: the failure is real even when every recorded call was ok
    if (hookError !== undefined && calls.every(function(c) { return c.ok; })) throw new Error(hookError);
    if (calls.length === 0) throw new Error('The action made no model call' + (report.summary ? ' (' + report.summary + ')' : ''));
  };
}

/** AI actions `ofo ai check` can run. Add an action by writing a runner above, or an aiCheck hook in its script, and listing it here. */
const AI_CHECK_RUNNERS: { [target: string]: AiCheckRunner } = {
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

interface SchemaCheck { name: string; ok: boolean; error?: string }
interface AiSchemasLib { compileAll(): SchemaCheck[]; compileProbes(): SchemaCheck[] }

/** Compile every action's response schema inside OmniFocus (LanguageModel.Schema.fromJSON); no model call. */
function aiCheckSchemas(): OfoResult {
  try {
    const lib = attacheLibrary<AiSchemasLib>('aiSchemas');
    return { success: true, pluginVersion: installedPluginVersion(), schemas: lib.compileAll(), probes: lib.compileProbes() };
  } catch (e) {
    return { success: false, error: String(e instanceof Error ? e.message : e) };
  }
}

async function aiCheck(args: OfoArgs): Promise<OfoResult> {
  if (args['schemas'] === true) return aiCheckSchemas();
  const target = typeof args['target'] === 'string' ? args['target'] : '';
  const runner = AI_CHECK_RUNNERS[target];
  if (!runner) {
    return { success: false, error: 'Unknown AI action: ' + (target || '(none)'), supported: Object.keys(AI_CHECK_RUNNERS) };
  }
  const startedAt = Date.now();
  const report: AiCheckReport = { target, scope: {}, batches: [] };
  let error: string | undefined;
  try {
    await runner(args, report);
  } catch (e) {
    error = String(e instanceof Error ? e.message : e);
  }
  const result: OfoResult = { success: true, pluginVersion: installedPluginVersion(), ...report, elapsedMs: Date.now() - startedAt };
  if (error !== undefined) result.error = error;
  return result;
}

// === DISPATCH ===

/** Most actions answer at once; ofo-ai-check answers with a Promise, which the AppleScript channel waits for. */
function dispatch(args: OfoArgs): OfoResult | Promise<OfoResult> {
  switch (args.action) {
    case 'ofo-info':        return getTask(args);
    case 'ofo-complete':    return completeTask(args);
    case 'ofo-complete-and-wait': return completeAndWait(args);
    case 'ofo-drop':        return dropTask(args);
    case 'ofo-delete':      return deleteTask(args);
    case 'ofo-create':      return createTask(args);
    case 'ofo-update':      return updateTask(args);
    case 'ofo-move':        return moveTask(args);
    case 'ofo-search':      return searchTasks(args);
    case 'ofo-list':        return listTasks(args);
    case 'ofo-perspective': return getPerspective(args);
    case 'ofo-perspective-configure': return configurePerspective(args);
    case 'ofo-perspective-rules':     return getPerspectiveRules(args);
    case 'ofo-tag':         return tagTask(args);
    case 'ofo-tags':        return getTags(args);
    case 'ofo-tagged':      return getTaggedTasks(args);
    case 'ofo-similar':     return findSimilar(args);
    case 'ofo-project-facts': return getProjectFacts(args);
    case 'ofo-create-batch': return createBatch(args);
    case 'ofo-dump':        return dumpDatabase(args);
    case 'ofo-stats':       return getStats(args);
    case 'ofo-api':         return getApi(args);
    case 'ofo-clarity':     return assessClarity(args);
    case 'ofo-stalled':     return stalledProjects(args);
    case 'ofo-health':      return getHealth(args);
    // D6.2 — GTD-essential queries
    case 'ofo-list-waiting-for':         return listWaitingFor(args);
    case 'ofo-list-someday-maybe':       return listSomedayMaybe(args);
    case 'ofo-list-neglected-projects':  return listNeglectedProjects(args);
    case 'ofo-list-recently-completed':  return listRecentlyCompleted(args);
    case 'ofo-list-dropped':             return listDropped(args);
    case 'ofo-day-record':               return dayRecord(args);
    case 'ofo-list-projects-for-review': return listProjectsForReview(args);
    case 'ofo-list-on-hold-projects':    return listOnHoldProjects(args);
    // D6.2 — project lifecycle
    case 'ofo-mark-project-reviewed':    return markProjectReviewed(args);
    case 'ofo-list-folders':             return listFolders(args);
    case 'ofo-create-project':           return createProject(args);
    case 'ofo-project-from-template':    return projectFromTemplate(args);
    case 'ofo-update-project':           return updateProject(args);
    // Folder mutation
    case 'ofo-create-folder':            return createFolder(args);
    case 'ofo-rename-folder':            return renameFolder(args);
    case 'ofo-move-folder':              return moveFolder(args);
    case 'ofo-ai-check':                 return aiCheck(args);
    default: {
      // Exhaustiveness check: TypeScript will error here if a new OfoAction
      // is added to the union in ofo-types.ts / ofo-core-ambient.d.ts but
      // not handled in this switch.
      const _exhaustive: never = args.action;
      return { success: false, error: 'Unknown action: ' + (_exhaustive as string) };
    }
  }
}
