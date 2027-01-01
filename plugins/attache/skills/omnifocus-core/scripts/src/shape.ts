/**
 * Output shaping and note parsing for agent callers (#300). Pure: no OmniFocus, no I/O, unit-testable under plain node.
 *
 * Read verbs return full JSON (a project's search is ~19 KB); callers used to pipe it through jq. These options
 * cut it down in the CLI, so the installed plug-in needs no update.
 */

export interface Shape {
  /** Keep only these keys on each listed item. */
  fields?: string[];
  /** Keep id, name, status (taskStatus or status), project and flagged (and an audit finding's rule). */
  brief?: boolean;
  onlyFlagged?: boolean;
  /** Keep items carrying this tag (exact name). */
  onlyTag?: string;
  /** Keep items whose taskStatus or status is one of these (case-insensitive: next, available, blocked, ...). */
  onlyStatus?: string[];
}

export const BRIEF_FIELDS = ['rule', 'id', 'name', 'taskStatus', 'status', 'project', 'flagged'];

/** The lists a read verb returns, by the key it uses. */
const LIST_KEYS = ['tasks', 'items', 'projects', 'results', 'matches', 'findings'];

/** Global options every verb accepts, taken out of argv before the verb parses it. */
export function takeShapeFlags(argv: string[]): { rest: string[]; shape: Shape | null } {
  const shape: Shape = {};
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--fields') shape.fields = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--brief') shape.brief = true;
    else if (a === '--only-flagged') shape.onlyFlagged = true;
    else if (a === '--only-tag') shape.onlyTag = argv[++i] ?? '';
    else if (a === '--only-status') shape.onlyStatus = (argv[++i] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    else rest.push(a);
  }
  return { rest, shape: Object.keys(shape).length > 0 ? shape : null };
}

type Item = Record<string, unknown>;

function statusOf(item: Item): string {
  return String(item['taskStatus'] ?? item['status'] ?? '').toLowerCase();
}

function keep(item: Item, s: Shape): boolean {
  if (s.onlyFlagged && item['flagged'] !== true) return false;
  if (s.onlyTag !== undefined) {
    const tags = Array.isArray(item['tags']) ? (item['tags'] as unknown[]).map(String) : [];
    if (!tags.includes(s.onlyTag)) return false;
  }
  if (s.onlyStatus && s.onlyStatus.length > 0 && !s.onlyStatus.includes(statusOf(item))) return false;
  return true;
}

function pick(item: Item, fields: string[]): Item {
  const out: Item = {};
  for (const f of fields) if (f in item) out[f] = item[f];
  return out;
}

/** Filter and trim every list in a read verb's result; counts follow the filter. Other keys stay as they are. */
export function shapeResult(result: Item, s: Shape): Item {
  const out: Item = { ...result };
  const fields = s.fields ?? (s.brief ? BRIEF_FIELDS : null);
  for (const key of LIST_KEYS) {
    const list = out[key];
    if (!Array.isArray(list)) continue;
    let items = (list as unknown[]).filter((x): x is Item => typeof x === 'object' && x !== null);
    items = items.filter((x) => keep(x, s));
    out[key] = fields ? items.map((x) => pick(x, fields)) : items;
    if (typeof out['count'] === 'number') out['count'] = items.length;
  }
  // A single object (ofo info): trim it too.
  for (const key of ['task', 'project']) {
    const one = out[key];
    if (fields && one && typeof one === 'object' && !Array.isArray(one)) out[key] = pick(one as Item, fields);
  }
  return out;
}

/** Help lines for one verb (and subverb): each entry starting with `  <verb>` plus its indented continuation lines, then its "<Verb> options:" block when the help has one. */
export function helpFor(help: string, verb: string, sub?: string): string {
  const lines = help.split('\n');
  const head = sub ? `  ${verb} ${sub}` : `  ${verb}`;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const starts = line.startsWith(head) && (line.length === head.length || /[\s[<]/.test(line[head.length]!));
    if (!starts) continue;
    out.push(line);
    while (i + 1 < lines.length && /^ {6,}\S/.test(lines[i + 1]!)) out.push(lines[++i]!);
  }
  // A verb with a "<Verb> options:" block (Create, Update) gets it after its entry.
  const heading = `${verb[0]!.toUpperCase()}${verb.slice(1)} options:`;
  const at = sub ? -1 : lines.indexOf(heading);
  if (out.length && at !== -1) {
    const block = [lines[at]!];
    for (let j = at + 1; j < lines.length && lines[j]!.trim() !== ''; j++) block.push(lines[j]!);
    return out.join('\n') + '\n\n' + block.join('\n');
  }
  return out.join('\n');
}

/** A template note's label line: `Label: text` or `**Label:** text`. */
const LABEL = /^\s*(?:\*\*)?([A-Z][A-Za-z ]{1,30}?):(?:\*\*)?\s?(.*)$/;

/** The text of every `Done when:` section in a note, continuation lines joined; [] when there is none. */
export function doneWhen(note: string | null | undefined): string[] {
  if (!note) return [];
  const lines = note.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = LABEL.exec(lines[i]!);
    if (!m || m[1]!.toLowerCase() !== 'done when') continue;
    const parts = [m[2]!.trim()];
    while (i + 1 < lines.length && lines[i + 1]!.trim() !== '' && !LABEL.test(lines[i + 1]!)) parts.push(lines[++i]!.trim());
    const text = parts.filter(Boolean).join(' ');
    if (text) out.push(text);
  }
  return out;
}

export interface NextTask { id: string; name: string; taskStatus: string; flagged?: boolean; dueDate?: string | null; tags?: string[]; doneWhen: string[] }

/** The project's next task: the first Next or Available task in outline order, skipping the project's own root task. */
export function nextTask(tasks: Item[], projectId: string | null, projectName: string): NextTask | null {
  for (const t of tasks) {
    if (projectId ? t['id'] === projectId : (t['name'] === projectName && statusOf(t) === 'blocked')) continue;
    const st = statusOf(t);
    if (st !== 'next' && st !== 'available') continue;
    return {
      id: String(t['id']), name: String(t['name']), taskStatus: String(t['taskStatus'] ?? t['status']),
      flagged: t['flagged'] === true, dueDate: (t['dueDate'] as string | null) ?? null,
      tags: Array.isArray(t['tags']) ? (t['tags'] as unknown[]).map(String) : [],
      doneWhen: doneWhen(t['note'] as string | undefined),
    };
  }
  return null;
}
