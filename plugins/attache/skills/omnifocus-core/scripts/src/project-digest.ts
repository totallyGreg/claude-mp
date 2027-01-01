/**
 * `ofo project digest`: what a reviewer needs to decide one project, joined from the reads `info`, `project tasks` and
 * `project audit` make. Pure: the CLI does the reads. Age is data for the reviewer, not a finding: whether a task
 * untouched for a year still matters is the user's call.
 */
import type { Audit, FactTask } from './project-audit.js';

export interface DigestRow {
  id: string;
  name: string;
  taskStatus: string;
  flagged: boolean;
  dueDate: string | null;
  added: string | null;
  modified: string | null;
}

export interface DigestInput {
  info: {
    id: string; name: string; status: string; parentFolder?: string | null; sequential?: boolean;
    reviewInterval: { steps: number; unit: string } | null; lastReviewDate: string | null; nextReviewDate: string | null;
  };
  /** The open tasks in the project's order. */
  rows: DigestRow[];
  facts: FactTask[];
  audit: Audit;
  nowIso: string;
  /** A task idle this many days counts as untouched (default 365). */
  staleDays?: number;
  /** Most tasks listed (default 50). */
  limit?: number;
}

const DAY = 86_400_000;
/** Task statuses a person can act on now. */
const ACTIONABLE = ['Available', 'Next', 'DueSoon', 'Overdue'];

export function digestProject(inp: DigestInput) {
  const now = Date.parse(inp.nowIso);
  const days = (iso: string | null) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : null);
  const stale = inp.staleDays ?? 365, limit = inp.limit ?? 50;

  const parents = new Set(inp.facts.filter((t) => t.state === 'open' && t.parentId).map((t) => t.parentId!));
  const parentOf = new Map(inp.facts.map((t) => [t.id, t.parentId]));
  const tasks = inp.rows.map((r) => ({
    id: r.id, name: r.name.slice(0, 70), status: r.taskStatus, flagged: r.flagged, group: parentOf.get(r.id) ?? null,
    isGroup: parents.has(r.id), ageDays: days(r.added), idleDays: days(r.modified),
  }));
  const leaf = (t: { id: string; status: string; isGroup: boolean }) => !t.isGroup && ACTIONABLE.includes(t.status);
  const next = tasks.find(leaf) ?? null;

  const groups = inp.rows.filter((r) => parents.has(r.id)).map((r) => ({
    id: r.id, name: r.name.slice(0, 70),
    open: inp.facts.filter((t) => t.state === 'open' && t.parentId === r.id).length,
    next: tasks.find((t) => t.group === r.id && leaf(t))?.id ?? null,
  }));

  const idle = tasks.filter((t) => !t.isGroup && t.idleDays !== null && t.idleDays >= stale).sort((a, b) => b.idleDays! - a.idleDays!);
  const byIdle = [...tasks].sort((a, b) => (b.idleDays ?? -1) - (a.idleDays ?? -1));
  const statusCounts: Record<string, number> = {};
  for (const t of tasks) statusCounts[t.status] = (statusCounts[t.status] ?? 0) + 1;
  const iv = inp.info.reviewInterval;

  return {
    project: { id: inp.info.id, name: inp.info.name, status: /Status: (\w+)\]/.exec(inp.info.status)?.[1] ?? inp.info.status, folder: inp.info.parentFolder ?? null, sequential: !!inp.info.sequential },
    review: {
      interval: iv ? iv.steps + ' ' + iv.unit : null,
      lastReviewDate: inp.info.lastReviewDate, daysSinceReview: days(inp.info.lastReviewDate),
      nextReviewDate: inp.info.nextReviewDate, daysOverdue: inp.info.nextReviewDate ? Math.max(0, days(inp.info.nextReviewDate)!) : null,
    },
    open: tasks.length,
    statusCounts,
    next: next ? { id: next.id, name: next.name } : null,
    noNext: !next,
    groups,
    untouched: { days: stale, n: idle.length, oldest: idle.slice(0, 5).map((t) => ({ id: t.id, name: t.name, idleDays: t.idleDays })) },
    tasks: byIdle.slice(0, limit),
    tasksTruncated: byIdle.length > limit,
    findings: inp.audit.findings,
    notChecked: [...inp.audit.notChecked, 'idleDays is the task\'s modified date, which a bulk edit or a tag change resets'],
  };
}
