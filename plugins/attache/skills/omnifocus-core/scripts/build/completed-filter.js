/**
 * Pure filter/dedupe helpers for `ofo completed-today`.
 * No OmniFocus, no I/O: unit-testable under plain node.
 */
export const DEFAULT_EXCLUDE_TAG = 'Maintain🔁';
/** Keep the first item per id; items without an id are kept as-is. */
export function dedupeById(items) {
    const seen = new Set();
    return items.filter((t) => {
        if (!t.id)
            return true;
        if (seen.has(t.id))
            return false;
        seen.add(t.id);
        return true;
    });
}
/** True for routine work: carries the exclusion tag, repeats itself, or sits under something that repeats. */
export function isRoutine(t, excludeTag = DEFAULT_EXCLUDE_TAG) {
    return (t.tags || []).includes(excludeTag) || !!t.repetitionRule || t.inRepeating === true;
}
/** Drop routine items. */
export function excludeRoutine(items, excludeTag = DEFAULT_EXCLUDE_TAG) {
    return items.filter((t) => !isRoutine(t, excludeTag));
}
