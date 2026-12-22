/**
 * Frontmatter key editing shared by the daily (end-of-day) and weekly (weekly-review) writers.
 * Pure text: keys are replaced in place, never appended twice; nothing outside the managed keys is touched.
 */
const q = (s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
export const scalarBlock = (key, value) => ({ key, lines: [`${key}: ${value}`] });
export function listBlock(key, items) {
    return { key, lines: items.length ? [`${key}:`, ...items.map((i) => `  - ${q(i)}`)] : [`${key}: []`] };
}
export function frontmatterEnd(lines) {
    if (lines[0]?.trim() !== '---')
        throw new Error('the note has no frontmatter on line 1');
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (end < 0)
        throw new Error('the note frontmatter is not closed');
    return end;
}
/** Index range [start, stop) of a top-level key and its block-list lines, or null. */
function keyRange(lines, end, key) {
    const start = lines.findIndex((l, i) => i > 0 && i < end && l.startsWith(key + ':') && /^[^\s-]/.test(l));
    if (start < 0)
        return null;
    let stop = start + 1;
    while (stop < end && /^(\s+\S|-\s)/.test(lines[stop]))
        stop++;
    return [start, stop];
}
/** Set a top-level scalar key (replace in place, or add before the closing ---). */
export function setScalar(note, key, value) {
    const lines = note.split('\n');
    const end = frontmatterEnd(lines);
    const r = keyRange(lines, end, key);
    const line = `${key}: ${value}`;
    if (r)
        lines.splice(r[0], r[1] - r[0], line);
    else
        lines.splice(end, 0, line);
    return lines.join('\n');
}
/** A top-level scalar's value with surrounding quotes removed, or null when the key is missing or empty. */
export function readScalar(note, key) {
    const lines = note.split('\n');
    const end = frontmatterEnd(lines);
    const r = keyRange(lines, end, key);
    if (!r)
        return null;
    const v = lines[r[0]].slice(key.length + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
    return v === '' ? null : v;
}
/** The lines the note holds for the given keys (in note order), for showing what a write would leave. */
export function extractKeys(note, keys) {
    const lines = note.split('\n');
    const end = frontmatterEnd(lines);
    return keys.flatMap((k) => { const r = keyRange(lines, end, k); return r ? lines.slice(r[0], r[1]) : []; }).join('\n');
}
/** Replace each block in place; a missing key goes after the previous managed key, else before the closing ---. */
export function mergeBlocks(note, blocks) {
    const lines = note.split('\n');
    let end = frontmatterEnd(lines);
    let anchor = end;
    for (const b of blocks) {
        const r = keyRange(lines, end, b.key);
        if (r) {
            lines.splice(r[0], r[1] - r[0], ...b.lines);
            anchor = r[0] + b.lines.length;
        }
        else {
            lines.splice(anchor, 0, ...b.lines);
            anchor += b.lines.length;
        }
        end = frontmatterEnd(lines);
    }
    return lines.join('\n');
}
