/**
 * `ofo project audit`: what in a project no longer matches reality. Pure: the plug-in's `ofo-project-facts` action
 * reads the project once, the CLI adds pull request states (with --prs), and these rules judge
 * them. No OmniFocus, no I/O.
 */

export interface FactTask {
  id: string;
  name: string;
  /** The enclosing action group's ID; null directly in the project. */
  parentId: string | null;
  state: 'open' | 'completed' | 'dropped';
  tagIds: string[];
  /** Plain note text (links read `name <url>`); open tasks only. */
  note: string;
  completionDate: string | null;
  completeWithLastAction: boolean;
  /** Why an open approval's note is no decision block; absent when it is one, or the task is no approval. */
  approvalProblem?: string;
}

export interface Facts {
  project: { id: string; name: string; note: string };
  tasks: FactTask[];
  /** Every task or project a note links to; null when OmniFocus has none with that ID. */
  linked: Record<string, { name: string; state: FactTask['state'] } | null>;
  /** Open tasks with similar names: [id, id, score]. */
  similar: Array<[string, string, number]>;
  /** The System Map's whose-move tags (agent, review, action, waiting) as IDs; empty when the map holds none. */
  moveTagIds: string[];
  /** True when the map has a reviewTag, so approvals were checked. */
  reviewRole: boolean;
}

export interface AuditOptions {
  /** PR URL → state from gh (MERGED, OPEN, CLOSED), null when unreadable; absent: pull requests were not checked. */
  prStates?: Record<string, string | null>;
}

export interface Finding {
  rule: 'group-done' | 'group-stays-open' | 'stale-now' | 'waits-on-closed' | 'duplicate-section' | 'whose-move' | 'approval-block' | 'similar' | 'pr-merged';
  id: string;
  name: string;
  problem: string;
  command?: string;
}

export interface Audit { findings: Finding[]; checked: number; notChecked: string[] }

/** Older notes say State and Next action (docs/reference/note-template.md). */
const CURRENT: Record<string, string> = { 'State': 'Now', 'Next action': 'Next' };
const LABEL = /^\s*(?:\*\*)?(Outcome|Why|Done when|Not in scope|Now|State|Next action|Next|Response|Feedback|Then|Source|Verify|Decision|I recommend|What changes|Risk|Look at|To answer|Path|Branch)(?: \([^)\n]*\))?:(?:\*\*)?/;
/** A line opening with --- starts background kept from elsewhere, with its own sections. */
const SEPARATOR = /^\s*---/;
const WAITS = /\b(waits? (on|for)|waiting (on|for)|blocked(:| on| by| until)|depends on)/i;
const OF_LINK = /omnifocus:\/\/\/(?:task|project)\/([\w.-]*\w)/g;
const PR_LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;
/** Sections that cite where a task came from: a merged pull request there says nothing about the task. */
const CITING = ['Source', 'Why', 'Not in scope'];

interface Line { section: string; block: number; text: string; label: boolean }

function lines(note: string): Line[] {
  let section = '', block = 0;
  return note.split('\n').map(function(text) {
    if (SEPARATOR.test(text)) { section = ''; block++; return { section, block, text, label: false }; }
    const m = LABEL.exec(text);
    if (m) section = CURRENT[m[1]!] ?? m[1]!;
    return { section, block, text, label: !!m };
  });
}

/** Section labels that appear twice in one block. */
export function duplicateSections(note: string): string[] {
  const seen = new Set<string>(), twice = new Set<string>();
  for (const l of lines(note)) {
    if (!l.label) continue;
    const key = l.block + ' ' + l.section;
    if (seen.has(key)) twice.add(l.section);
    seen.add(key);
  }
  return [...twice];
}

/**
 * IDs a note says it is waiting on or doing next: links under Now or Next (up to an inline `Then:`), and links in any
 * sentence that says it waits or is blocked. Links elsewhere (Source, Then, history) are normal.
 */
export function awaitedLinks(note: string): string[] {
  const out = new Set<string>();
  for (const l of lines(note)) {
    const current = l.section === 'Now' || l.section === 'Next';
    const scope = current ? l.text.split(/\bThen\b[^:.]{0,20}:/)[0]! : '';
    const waiting = l.text.split(/(?<=\.)\s+/).filter((s) => WAITS.test(s)).join(' ');
    for (const m of (scope + ' ' + waiting).matchAll(OF_LINK)) out.add(m[1]!);
  }
  return [...out];
}

/** Pull requests a note links outside its citing sections. */
export function prLinks(note: string): string[] {
  const out = new Set<string>();
  for (const l of lines(note)) {
    if (CITING.includes(l.section)) continue;
    for (const m of l.text.matchAll(PR_LINK)) out.add(m[0]);
  }
  return [...out];
}

function localDay(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/** The newest date written in the note's Now section; null without one. */
function nowDate(note: string): string | null {
  const text = lines(note).filter((l) => l.section === 'Now' && l.block === 0).map((l) => l.text).join('\n');
  const dates = text.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  return dates ? dates.sort().at(-1)! : null;
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length]!;
}

/**
 * Two names that differ in one word and nothing else (Morning and Evening Ritual, v1 and v2, Decide: and Apply:) name
 * different things. A one-word difference that is a typo (login, logon) or any other change (an inserted word) still
 * counts as a match.
 */
export function differByOneWord(a: string, b: string): boolean {
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const x = words(a), y = words(b);
  if (x.length !== y.length) return false;
  const at = x.flatMap((w, i) => (w === y[i] ? [] : [i]));
  if (at.length !== 1) return false;
  const [p, q] = [x[at[0]!]!, y[at[0]!]!];
  return /\d/.test(p + q) || editDistance(p, q) > 2;
}

/** An approval (Decide:) and the step that applies it are a pair by design (docs/reference/note-template.md). */
function decideAndApply(a: string, b: string): boolean {
  const kind = (s: string) => /^\s*(Decide|Apply):/i.exec(s)?.[1]!.toLowerCase();
  const [x, y] = [kind(a), kind(b)];
  return !!x && !!y && x !== y;
}

export function auditProject(facts: Facts, opts: AuditOptions = {}): Audit {
  const findings: Finding[] = [];
  const notChecked: string[] = [];
  const add = (rule: Finding['rule'], t: { id: string; name: string }, problem: string, command?: string) =>
    findings.push({ rule, id: t.id, name: t.name, problem, ...(command ? { command } : {}) });

  const open = facts.tasks.filter((t) => t.state === 'open');
  const children = new Map<string, FactTask[]>();
  for (const t of facts.tasks) if (t.parentId) children.set(t.parentId, [...(children.get(t.parentId) ?? []), t]);

  const headers: string[] = [];
  for (const g of open) {
    const kids = children.get(g.id);
    if (!kids) continue;
    if (kids.every((k) => k.state !== 'open')) {
      add('group-done', g, 'Every step is completed or dropped but the group is open: check its Done when.');
      continue;
    }
    if (g.completeWithLastAction) continue;
    // A group with no Done when and no apply step is a standing heading; closing it with its last task would be wrong.
    const deliverable = lines(g.note).some((l) => l.label && l.section === 'Done when') || kids.some((k) => k.name.startsWith('Apply:'));
    if (deliverable) add('group-stays-open', g, 'The group will stay open after its last step.', 'ofo update ' + g.id + ' --complete-with-last-action');
    else headers.push(g.name);
  }
  if (headers.length) notChecked.push('complete-with-last-action on ' + headers.length + ' group(s) with no Done when (taken as headings): ' + headers.join('; '));

  const newest = facts.tasks.filter((t) => t.state === 'completed' && t.completionDate).map((t) => localDay(t.completionDate!)).sort().at(-1);
  const dated = nowDate(facts.project.note);
  if (!dated) notChecked.push('stale-now: the project note has no dated Now section');
  else if (newest && dated < newest) {
    add('stale-now', facts.project, 'The project note\'s Now is dated ' + dated + ', before the newest completion (' + newest + ').');
  }

  const noted = [facts.project, ...open];
  for (const t of noted) {
    for (const id of awaitedLinks(t.note)) {
      const target = facts.linked[id];
      if (target === null) add('waits-on-closed', t, 'Now or Next links to (or the note waits on) a task OmniFocus no longer has (' + id + ').');
      else if (target && target.state !== 'open' && id !== t.id) {
        add('waits-on-closed', t, 'Now or Next links to (or the note waits on) "' + target.name + '" (' + id + '), which is ' + target.state + ': rewrite it if it is out of date.');
      }
    }
    const twice = duplicateSections(t.note);
    if (twice.length) add('duplicate-section', t, 'The note has ' + twice.map((s) => s + ':').join(', ') + ' twice.');
  }

  // Managed means Attache tags most of the work: at least half the open leaf tasks carry a whose-move tag.
  const leaves = open.filter((t) => !children.has(t.id));
  const moves = (t: FactTask) => t.tagIds.filter((id) => facts.moveTagIds.includes(id)).length;
  const managed = leaves.filter((t) => moves(t) > 0).length * 2 >= leaves.length;
  if (!facts.moveTagIds.length) notChecked.push('whose-move: the System Map holds no whose-move tags');
  else {
    for (const t of open) if (moves(t) > 1) add('whose-move', t, 'The task has ' + moves(t) + ' whose-move tags; keep one.');
    const untagged = leaves.filter((t) => moves(t) === 0);
    // One finding for all of them: listed one by one they drowned everything else (50 of 55 in a real project).
    if (managed && untagged.length) add('whose-move', facts.project, untagged.length + ' task(s) have no whose-move tag (agent, review, action or waiting): ' + untagged.map((t) => t.name.slice(0, 60) + ' (' + t.id + ')').join('; ') + '.');
    else if (!managed && untagged.length) notChecked.push('missing whose-move tags: fewer than half the open tasks have one, so Attache is taken not to manage this project');
  }

  if (!facts.reviewRole) notChecked.push('approval-block: the System Map has no reviewTag');
  for (const t of open) if (t.approvalProblem) add('approval-block', t, 'Tagged as an approval but the note is no decision block: ' + t.approvalProblem + '.');

  const byId = new Map(open.map((t) => [t.id, t]));
  for (const [a, b] of facts.similar) {
    const x = byId.get(a), y = byId.get(b);
    if (x && y && !differByOneWord(x.name, y.name) && !decideAndApply(x.name, y.name)) add('similar', x, 'Looks like a duplicate of "' + y.name + '" (' + y.id + ').');
  }

  if (!opts.prStates) {
    const n = open.filter((t) => prLinks(t.note).length).length;
    if (n) notChecked.push('pull requests linked by ' + n + ' open task(s): run with --prs');
  } else {
    for (const t of open) {
      for (const url of prLinks(t.note)) {
        const state = opts.prStates[url];
        if (state === 'MERGED') add('pr-merged', t, url + ' has merged: check the task against its Done when.');
        else if (state === null || state === undefined) notChecked.push('pull request state unknown (gh): ' + url + ' on ' + t.id);
      }
    }
  }

  return { findings, checked: open.length, notChecked };
}
