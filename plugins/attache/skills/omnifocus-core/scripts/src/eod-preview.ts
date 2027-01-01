/**
 * What `ofo end-of-day --print` and `--markdown` show: a plain listing of the record. The note's own
 * layout comes from the vault's "Closed Today" template, applied by the QuickAdd macro.
 */
import { listBlock, scalarBlock } from './frontmatter.js';
import { mdLiteral } from './md-literal.js';
import type { Closed, EodRecord } from './eod.js';

/** The properties the macro writes, as YAML lines. */
export function renderKeys(rec: EodRecord): string {
  const blocks = [listBlock('wins', rec.wins), scalarBlock('completed_count', rec.completed_count)];
  if (rec.projects_completed) blocks.push(listBlock('projects_completed', rec.projects_completed));
  if (rec.dropped_count !== undefined) blocks.push(scalarBlock('dropped_count', rec.dropped_count));
  if (rec.projects_dropped_count !== undefined) blocks.push(scalarBlock('projects_dropped_count', rec.projects_dropped_count));
  return blocks.map((b) => b.lines.join('\n')).join('\n');
}

export function renderClosed(rec: EodRecord): string {
  if (!rec.closed.length) return '### Closed today\nnone';
  const groups = new Map<string, Closed[]>();
  for (const c of rec.closed) groups.set(c.project, [...(groups.get(c.project) ?? []), c]);
  return '### Closed today\n' + [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([p, cs]) => [`**${mdLiteral(p)} (${cs.length})**`, ...cs.map((c) => `- ${c.time} · [${mdLiteral(c.task)}](omnifocus:///task/${c.id})`)].join('\n'))
    .join('\n\n');
}
