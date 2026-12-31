/**
 * tag-links.ts — tag links in markdown notes against the live tags.
 *
 * A tag's ID is its identity; the text of `[name](omnifocus:///tag/ID)` is a label that goes stale when the
 * tag is renamed. Reads only: a new name can also mean a new purpose, so the user decides each change.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const TAG_LINK = /\[([^\]\n]*)\]\(omnifocus:\/\/\/tag\/([\w-]+)\)/g;

export interface TagLink { file: string; line: number; id: string; text: string; name?: string }
export interface TagLinkReport { success: true; files: number; links: number; renamed: TagLink[]; missing: TagLink[] }

/** Every tag in an `ofo tags` answer, as ID → name. */
export function liveTagNames(tree: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (typeof o['id'] === 'string' && typeof o['name'] === 'string') out.set(o['id'], o['name']);
    Object.values(o).forEach(walk);
  };
  walk(tree);
  return out;
}

/** A link's text names the tag, alone or after a prefix such as `TAG: `. */
function namesTag(text: string, name: string): boolean {
  const t = text.trim(), n = name.trim();
  return t === n || t.endsWith(': ' + n);
}

export function markdownFiles(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true }).filter(e => !e.name.startsWith('.')).flatMap(e => {
    const p = join(path, e.name);
    return e.isDirectory() ? markdownFiles(p) : e.isFile() && e.name.endsWith('.md') ? [p] : [];
  });
}

export function checkTagLinks(path: string, live: Map<string, string>): TagLinkReport {
  const report: TagLinkReport = { success: true, files: 0, links: 0, renamed: [], missing: [] };
  for (const file of markdownFiles(path)) {
    report.files++;
    readFileSync(file, 'utf-8').split('\n').forEach((text, i) => {
      for (const m of text.matchAll(TAG_LINK)) {
        report.links++;
        const link = { file, line: i + 1, id: m[2]!, text: m[1]! };
        const name = live.get(link.id);
        if (name === undefined) report.missing.push(link);
        else if (!namesTag(link.text, name)) report.renamed.push({ ...link, name });
      }
    });
  }
  return report;
}
