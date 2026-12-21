/**
 * Pure tag filter for `ofo completed-today --exclude-routine`.
 * No OmniFocus, no I/O: unit-testable under plain node.
 *
 * Filters by tag only. A repeat rule alone is not a signal: repeating clones have their
 * own ids, and real work (a 30-day key expiry) repeats too.
 */

export interface CompletedItem {
  id?: string;
  name: string;
  project?: string | null;
  tags?: string[];
}

export const DEFAULT_EXCLUDE_TAG = 'Maintain🔁';

/** True for routine work: carries the exclusion tag. */
export function isRoutine(t: CompletedItem, excludeTag: string = DEFAULT_EXCLUDE_TAG): boolean {
  return (t.tags || []).includes(excludeTag);
}

/** Drop routine items. */
export function excludeRoutine<T extends CompletedItem>(items: T[], excludeTag: string = DEFAULT_EXCLUDE_TAG): T[] {
  return items.filter((t) => !isRoutine(t, excludeTag));
}
