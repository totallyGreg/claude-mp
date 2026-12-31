/**
 * Output shaping and note parsing for agent callers (#300). Pure: no OmniFocus, no I/O, unit-testable under plain node.
 *
 * Read verbs return full JSON (a project's search is ~19 KB); callers used to pipe it through jq. These options
 * cut it down in the CLI, so the installed plug-in needs no update.
 */
export const BRIEF_FIELDS = ['rule', 'id', 'name', 'taskStatus', 'status', 'project', 'flagged'];
/** The lists a read verb returns, by the key it uses. */
const LIST_KEYS = ['tasks', 'items', 'projects', 'results', 'matches', 'findings'];
/** Global options every verb accepts, taken out of argv before the verb parses it. */
export function takeShapeFlags(argv) {
    const shape = {};
    const rest = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--fields')
            shape.fields = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        else if (a === '--brief')
            shape.brief = true;
        else if (a === '--only-flagged')
            shape.onlyFlagged = true;
        else if (a === '--only-tag')
            shape.onlyTag = argv[++i] ?? '';
        else if (a === '--only-status')
            shape.onlyStatus = (argv[++i] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        else
            rest.push(a);
    }
    return { rest, shape: Object.keys(shape).length > 0 ? shape : null };
}
function statusOf(item) {
    return String(item['taskStatus'] ?? item['status'] ?? '').toLowerCase();
}
function keep(item, s) {
    if (s.onlyFlagged && item['flagged'] !== true)
        return false;
    if (s.onlyTag !== undefined) {
        const tags = Array.isArray(item['tags']) ? item['tags'].map(String) : [];
        if (!tags.includes(s.onlyTag))
            return false;
    }
    if (s.onlyStatus && s.onlyStatus.length > 0 && !s.onlyStatus.includes(statusOf(item)))
        return false;
    return true;
}
function pick(item, fields) {
    const out = {};
    for (const f of fields)
        if (f in item)
            out[f] = item[f];
    return out;
}
/** Filter and trim every list in a read verb's result; counts follow the filter. Other keys stay as they are. */
export function shapeResult(result, s) {
    const out = { ...result };
    const fields = s.fields ?? (s.brief ? BRIEF_FIELDS : null);
    for (const key of LIST_KEYS) {
        const list = out[key];
        if (!Array.isArray(list))
            continue;
        let items = list.filter((x) => typeof x === 'object' && x !== null);
        items = items.filter((x) => keep(x, s));
        out[key] = fields ? items.map((x) => pick(x, fields)) : items;
        if (typeof out['count'] === 'number')
            out['count'] = items.length;
    }
    // A single object (ofo info): trim it too.
    for (const key of ['task', 'project']) {
        const one = out[key];
        if (fields && one && typeof one === 'object' && !Array.isArray(one))
            out[key] = pick(one, fields);
    }
    return out;
}
/** Help lines for one verb (and subverb): each entry starting with `  <verb>` plus its indented continuation lines, then its "<Verb> options:" block when the help has one. */
export function helpFor(help, verb, sub) {
    const lines = help.split('\n');
    const head = sub ? `  ${verb} ${sub}` : `  ${verb}`;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const starts = line.startsWith(head) && (line.length === head.length || /[\s[<]/.test(line[head.length]));
        if (!starts)
            continue;
        out.push(line);
        while (i + 1 < lines.length && /^ {6,}\S/.test(lines[i + 1]))
            out.push(lines[++i]);
    }
    // A verb with a "<Verb> options:" block (Create, Update) gets it after its entry.
    const heading = `${verb[0].toUpperCase()}${verb.slice(1)} options:`;
    const at = sub ? -1 : lines.indexOf(heading);
    if (out.length && at !== -1) {
        const block = [lines[at]];
        for (let j = at + 1; j < lines.length && lines[j].trim() !== ''; j++)
            block.push(lines[j]);
        return out.join('\n') + '\n\n' + block.join('\n');
    }
    return out.join('\n');
}
/** A template note's label line: `Label: text` or `**Label:** text`. */
const LABEL = /^\s*(?:\*\*)?([A-Z][A-Za-z ]{1,30}?):(?:\*\*)?\s?(.*)$/;
/** The text of every `Done when:` section in a note, continuation lines joined; [] when there is none. */
export function doneWhen(note) {
    if (!note)
        return [];
    const lines = note.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const m = LABEL.exec(lines[i]);
        if (!m || m[1].toLowerCase() !== 'done when')
            continue;
        const parts = [m[2].trim()];
        while (i + 1 < lines.length && lines[i + 1].trim() !== '' && !LABEL.test(lines[i + 1]))
            parts.push(lines[++i].trim());
        const text = parts.filter(Boolean).join(' ');
        if (text)
            out.push(text);
    }
    return out;
}
/** The project's next task: the first Next or Available task in outline order, skipping the project's own root task. */
export function nextTask(tasks, projectId, projectName) {
    for (const t of tasks) {
        if (projectId ? t['id'] === projectId : (t['name'] === projectName && statusOf(t) === 'blocked'))
            continue;
        const st = statusOf(t);
        if (st !== 'next' && st !== 'available')
            continue;
        return {
            id: String(t['id']), name: String(t['name']), taskStatus: String(t['taskStatus'] ?? t['status']),
            flagged: t['flagged'] === true, dueDate: t['dueDate'] ?? null,
            tags: Array.isArray(t['tags']) ? t['tags'].map(String) : [],
            doneWhen: doneWhen(t['note']),
        };
    }
    return null;
}
