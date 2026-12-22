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
  /** Tags of the live project behind a completed or dropped copy of a repeating project (id `<live>.<n>`). */
  liveTags?: string[];
  /** For a task: the tags of its project, and of that project's live project when it is a copy. */
  projectTags?: string[];
}

/** Marks recurring checklists. Maintain♾️ is upkeep work (a key rotation) and belongs in history. */
export const DEFAULT_EXCLUDE_TAG = 'Routine🔁';

type Tags = string | string[];
const asList = (t: Tags): string[] => (Array.isArray(t) ? t : [t]);

/** True for routine work: carries any exclusion tag: itself, through its live project, or through the project holding it. */
export function isRoutine(t: CompletedItem, excludeTag: Tags = DEFAULT_EXCLUDE_TAG): boolean {
  const wanted = asList(excludeTag);
  return [...(t.tags || []), ...(t.liveTags || []), ...(t.projectTags || [])].some((x) => wanted.includes(x));
}

/** Drop routine items. */
export function excludeRoutine<T extends CompletedItem>(items: T[], excludeTag: Tags = DEFAULT_EXCLUDE_TAG): T[] {
  return items.filter((t) => !isRoutine(t, excludeTag));
}

/** Tag names in an `ofo tags` tree (children included). */
export function tagNames(tree: Array<{ name: string; children?: unknown[] }>): string[] {
  return tree.flatMap((t) => [t.name, ...tagNames((t.children ?? []) as Array<{ name: string; children?: unknown[] }>)]);
}

/** One warning line per exclusion tag that does not exist in OmniFocus (it can exclude nothing). */
export function missingTagWarnings(known: string[], wanted: Tags): string[] {
  return asList(wanted).filter((t) => !known.includes(t)).map((t) => `routine tag ${t} not found; nothing excluded`);
}
