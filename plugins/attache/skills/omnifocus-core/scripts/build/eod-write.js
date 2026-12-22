/**
 * Write the end-of-day record into a daily note through a guarded writer (the archivist's vault-write).
 * ofo never edits a vault file itself: this decides the new content, the injected NoteIO writes it.
 * Rerun-safe: keys are replaced in place, the section is merged, and nothing is written when nothing changed.
 */
import { createHash } from 'crypto';
import { SECTION_HEADING, applySection, currentSection, mergeFrontmatter, renderSection, sectionBounds, localDate } from './eod.js';
import { setScalar } from './frontmatter.js';
export const dailyNotePath = (date) => `500 ♽ Cycles/520 🌄 Days/${date.slice(0, 4)}/${date}.md`;
export const sha256 = (s) => createHash('sha256').update(s, 'utf-8').digest('hex');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The 🌄 New Day template fills Month/Quarter/Year and the Yesterday/Tomorrow line from today; correct them for `date`. */
export function fixNewDay(note, date) {
    const [y, m, d] = date.split('-').map(Number);
    const ym = date.slice(0, 7);
    let out = setScalar(note, 'journal-date', date);
    out = setScalar(out, 'Month', `"[[${ym}|${MONTHS[m - 1]}]]"`);
    out = setScalar(out, 'Quarter', `"[[${y}Q${Math.ceil(m / 3)}]]"`);
    out = setScalar(out, 'Year', `"[[${y}]]"`);
    const prev = localDate(new Date(y, m - 1, d - 1)), next = localDate(new Date(y, m - 1, d + 1));
    return out.replace(/^\[\[\d{4}-\d{2}-\d{2}\|Yesterday\]\] <=> \[\[\d{4}-\d{2}-\d{2}\|Tomorrow\]\]$/m, `[[${prev}|Yesterday]] <=> [[${next}|Tomorrow]]`);
}
const norm = (s) => s.replace(/\s+$/, '');
export function writeDay(io, rec, opts) {
    const note = dailyNotePath(rec.date);
    let text = io.read(note);
    let created = false;
    if (text === null) {
        if (!opts.create)
            throw new Error(`The daily note ${note} does not exist in vault "${opts.vault}". Run again with --create to make it from the 🌄 New Day template.`);
        io.createFromTemplate(note);
        text = io.read(note);
        if (text === null)
            throw new Error(`Creating ${note} from the 🌄 New Day template did not produce the note. Check that the template exists in vault "${opts.vault}" and Templater is enabled there.`);
        created = true;
    }
    const wrote = [];
    let next = mergeFrontmatter(text, rec);
    if (created)
        next = fixNewDay(next, rec.date);
    const hadSection = sectionBounds(next, SECTION_HEADING) !== null;
    if (!hadSection)
        next = applySection(next, renderSection(rec, null));
    if (next !== text) {
        io.apply(note, next, { base: sha256(text) });
        wrote.push(hadSection ? 'frontmatter' : 'frontmatter+section');
        text = next;
    }
    if (hadSection) {
        const cur = currentSection(text);
        const sec = renderSection(rec, cur);
        if (norm(sec) !== norm(cur)) {
            io.apply(note, sec, { base: sha256(text), section: SECTION_HEADING });
            wrote.push('section');
        }
    }
    return { note, created, wrote };
}
