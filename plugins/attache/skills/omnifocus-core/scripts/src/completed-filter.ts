/**
 * Pure filter/dedupe helpers for `ofo completed-today`.
 * No OmniFocus, no I/O: unit-testable under plain node.
 */

export interface CompletedItem {
  id?: string;
  name: string;
  project?: string | null;
  tags?: string[];
  /** Task's own repeat rule string, or null/absent. */
  repetitionRule?: string | null;
  /** True when a parent task or the containing project repeats. */
  inRepeating?: boolean;
}

export const DEFAULT_EXCLUDE_TAG = 'Maintain🔁';

/** Keep the first item per id; items without an id are kept as-is. */
export function dedupeById<T extends { id?: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((t) => {
    if (!t.id) return true;
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

/** True for routine work: carries the exclusion tag, repeats itself, or sits under something that repeats. */
export function isRoutine(t: CompletedItem, excludeTag: string = DEFAULT_EXCLUDE_TAG): boolean {
  return (t.tags || []).includes(excludeTag) || !!t.repetitionRule || t.inRepeating === true;
}

/** Drop routine items. */
export function excludeRoutine<T extends CompletedItem>(items: T[], excludeTag: string = DEFAULT_EXCLUDE_TAG): T[] {
  return items.filter((t) => !isRoutine(t, excludeTag));
}
