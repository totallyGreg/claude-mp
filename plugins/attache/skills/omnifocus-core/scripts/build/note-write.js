/**
 * Guarded whole-note writes for the weekly record (the archivist's vault-write). ofo never edits a vault file
 * itself: the caller decides the new content, the injected NoteIO writes it. The daily note is not written
 * here: the "End of Day" QuickAdd macro does that inside Obsidian.
 */
import { createHash } from 'crypto';
/** Lint errors a write of `after` over `before` would introduce (the guard ignores ones already in the note, so does this). */
export function introducedLint(io, note, before, after) {
    if (!io.lint)
        return [];
    const old = before === null ? [] : io.lint(note, before);
    const key = (m) => m.replace(/^line \d+: /, '');
    const budget = new Map();
    for (const m of old)
        budget.set(key(m), (budget.get(key(m)) ?? 0) + 1);
    return io.lint(note, after).filter((m) => { const n = budget.get(key(m)) ?? 0; if (n)
        budget.set(key(m), n - 1); return !n; });
}
export const sha256 = (s) => createHash('sha256').update(s, 'utf-8').digest('hex');
/**
 * The hash vault-write accepts as `--base` that survives a `date modified` change: it hashes the text without
 * that frontmatter key and without trailing whitespace (vault-write's stable_text; its default ignore_drift_keys).
 * Obsidian's save hook (Linter) bumps that key at any moment, so the plain sha256 would refuse a write that changed nothing else.
 */
export function stableSha(text) {
    const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).map((l) => l.replace(/\s+$/, ''));
    if (lines.length && lines[0] === '---') {
        const end = lines.indexOf('---', 1);
        if (end > 0)
            lines.splice(0, end, '---', ...lines.slice(1, end).filter((l) => !l.startsWith('date modified:')));
    }
    while (lines.length && !lines[lines.length - 1])
        lines.pop();
    return sha256(lines.join('\n') + '\n');
}
/**
 * Compute the whole new note from the text just read and write it with ONE guarded apply. When vault-write reports
 * drift (the note changed after the read, e.g. a save by Obsidian), read it again and rebuild from the fresh text, once.
 * Returns what changed (empty: nothing written).
 */
export function applyWhole(io, note, text, build) {
    for (let attempt = 0;; attempt++) {
        const { next, wrote } = build(text);
        if (norm(next) === norm(text))
            return [];
        try {
            io.apply(note, next, { base: stableSha(text) });
            return wrote;
        }
        catch (e) {
            const fresh = attempt === 0 && /\bdrift:/.test(e instanceof Error ? e.message : String(e)) ? io.read(note) : null;
            if (fresh === null)
                throw e;
            text = fresh;
        }
    }
}
const norm = (s) => s.replace(/\s+$/, '');
/**
 * The note's text, making it first when it is missing and `create` is set:
 * Templater makes it from the journal's template; the caller then runs `applyJournal` on the text it builds from
 * (inside the rebuild, so a retry after drift keeps it).
 */
export function readOrCreate(io, note, opts) {
    const text = io.read(note);
    if (text !== null)
        return { text, created: false };
    const label = opts.journal.template.split('/').pop().replace(/\.md$/, '');
    if (!opts.create)
        throw new Error(`The ${opts.kind} note ${note} does not exist in vault "${opts.vault}". Run again with --create to make it from the ${label} template.`);
    io.createFromTemplate(note, opts.journal.template);
    const made = io.read(note);
    if (made === null)
        throw new Error(`Creating ${note} from the ${label} template did not produce the note. Check that the template exists in vault "${opts.vault}" and Templater is enabled there.`);
    return { text: made, created: true };
}
/** The preview's top lines when the guard would refuse the write; '' when the text lints clean. */
export function lintHeader(errors) {
    return errors.length ? `LINT ERRORS (vault-write would refuse --write):\n${errors.map((e) => '  - ' + e).join('\n')}\n\n` : '';
}
