/**
 * Pure tag filter for `ofo completed-today --exclude-routine`.
 * No OmniFocus, no I/O: unit-testable under plain node.
 *
 * Filters by tag only. A repeat rule alone is not a signal: repeating clones have their
 * own ids, and real work (a 30-day key expiry) repeats too.
 */
/** Marks recurring checklists. Maintain♾️ is upkeep work (a key rotation) and belongs in history. */
export const DEFAULT_EXCLUDE_TAG = 'Routine🔁';
const asList = (t) => (Array.isArray(t) ? t : [t]);
/** True for routine work: carries any exclusion tag: itself, through its live project, or through the project holding it. */
export function isRoutine(t, excludeTag = DEFAULT_EXCLUDE_TAG) {
    const wanted = asList(excludeTag);
    return [...(t.tags || []), ...(t.liveTags || []), ...(t.projectTags || [])].some((x) => wanted.includes(x));
}
/** Drop routine items. */
export function excludeRoutine(items, excludeTag = DEFAULT_EXCLUDE_TAG) {
    return items.filter((t) => !isRoutine(t, excludeTag));
}
/** Tag names in an `ofo tags` tree (children included). */
export function tagNames(tree) {
    return tree.flatMap((t) => [t.name, ...tagNames((t.children ?? []))]);
}
/** One warning line per exclusion tag that does not exist in OmniFocus (it can exclude nothing). */
export function missingTagWarnings(known, wanted) {
    return asList(wanted).filter((t) => !known.includes(t)).map((t) => `routine tag ${t} not found; nothing excluded`);
}
