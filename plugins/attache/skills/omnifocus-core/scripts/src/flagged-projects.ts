/**
 * Pure filter for `ofo projects flagged`: the flagged projects in an `ofo-dump` result.
 * No OmniFocus, no I/O: unit-testable under plain node.
 *
 * CLI-side on purpose: the installed plug-in's dump already carries `flagged` for every active
 * project (the 500 cap applies to tasks only), so no plug-in update is needed.
 */

export interface DumpProject {
  id: string;
  name: string;
  folder?: string | null;
  dueDate?: string | null;
  taskCount?: number;
  flagged?: boolean;
}

export interface FlaggedResult {
  success: boolean;
  count?: number;
  projects?: DumpProject[];
  error?: string;
}

/** The flagged active projects, in dump order, or the dump's own error. */
export function flaggedProjects(dump: { success?: boolean; error?: string; projects?: DumpProject[] }): FlaggedResult {
  if (!dump.success) return { success: false, error: dump.error || 'ofo dump failed' };
  const projects = (dump.projects || [])
    .filter(function(p) { return p.flagged === true; })
    .map(function(p) { return { id: p.id, name: p.name, folder: p.folder ?? null, dueDate: p.dueDate ?? null, taskCount: p.taskCount ?? 0 }; });
  return { success: true, count: projects.length, projects };
}
