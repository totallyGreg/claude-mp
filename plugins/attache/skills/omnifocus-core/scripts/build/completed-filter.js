/**
 * Pure tag filter for `ofo completed-today --exclude-routine`.
 * No OmniFocus, no I/O: unit-testable under plain node.
 *
 * Filters by tag only. A repeat rule alone is not a signal: repeating clones have their
 * own ids, and real work (a 30-day key expiry) repeats too.
 */
export const DEFAULT_EXCLUDE_TAG = 'Maintain🔁';
/** True for routine work: carries the exclusion tag. */
export function isRoutine(t, excludeTag = DEFAULT_EXCLUDE_TAG) {
    return (t.tags || []).includes(excludeTag);
}
/** Drop routine items. */
export function excludeRoutine(items, excludeTag = DEFAULT_EXCLUDE_TAG) {
    return items.filter((t) => !isRoutine(t, excludeTag));
}
