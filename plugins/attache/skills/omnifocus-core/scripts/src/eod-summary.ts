/**
 * The day's summary callout for the Evening Wind Down section: Apple's on-device model first (`fm`), then the calling agent.
 * Pure except for the default runner (the one place that spawns /usr/bin/fm); the CLI and the tests inject the runner.
 */
import { spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { release, tmpdir } from 'os';
import { join } from 'path';
import { mdLiteral, hasRealSummary, type EodRecord } from './eod.js';

export const FM_BY = 'Apple Foundation Models';
const CHARS_PER_TOKEN = 2.4;   // JSON of names and ids, per references/apple-fm.md (same as foundationModelsUtils.ts)
const RESERVE_TOKENS = 800;    // instructions, schema, system prompt
const ANSWER_TOKENS = 400;     // a headline and three highlights

/** Apple's response-schema dialect: title, type, additionalProperties, x-order, required and properties are all mandatory. */
export const SUMMARY_SCHEMA = {
  title: 'EodSummary', type: 'object', additionalProperties: false,
  'x-order': ['headline', 'highlights'], required: ['headline', 'highlights'],
  properties: {
    headline: { type: 'string', description: 'One sentence on what the day closed, from the record only' },
    highlights: { type: 'array', maxItems: 3, items: { type: 'string' }, description: 'Up to three things that stand out, from the record only' },
  },
} as const;

export const SUMMARY_INSTRUCTIONS =
  'You write the summary line of a day from the record of what was completed. Use only what the record says: ' +
  'never add tasks, projects, counts, reasons or plans. Copy project names exactly as written.\n' +
  'headline: one plain sentence on what the day was mostly about, as an outcome. Never a list of project names.\n' +
  'highlights: at most three outcomes that group several tasks or say what changed. Write your own words: never copy a task title, never start with "Next session:".\n' +
  'Example record: Tasks completed: 4. Tasks per project: Garden shed 3, Inbox 1. Tasks: Garden shed: Next session: cut the roof panels to size; Garden shed: Buy screws and hinges; Garden shed: Paint the door frame; Inbox: Reply to the council letter.\n' +
  'Example answer: {"headline":"Mostly Garden shed: the materials were bought and the panels and door frame prepared.","highlights":["The roof panels were cut and the door frame painted","Screws and hinges were bought","The council letter was answered"]}';

export interface FmSummary { headline: string; highlights: string[] }
export type SummaryResult = { ok: true; summary: FmSummary } | { ok: false; error: string };
/** Run the model: instructions, the prompt (stdin), the schema object; returns the raw stdout. Throws with a readable message. */
export type FmRunner = (req: { instructions: string; prompt: string; schema: object }) => string;

/** macOS 27 (Darwin 27) has the 8,192-token window; earlier ones 4,096 (mirrors contextSize() in foundationModelsUtils.ts). */
export function contextTokens(darwin: string = release()): number { return Number(darwin.split('.')[0]) >= 27 ? 8192 : 4096; }
export function promptCharBudget(tokens: number = contextTokens()): number { return Math.floor((tokens - RESERVE_TOKENS - ANSWER_TOKENS) * CHARS_PER_TOKEN); }

/** Mirror of boundList: keep the most-used items that fit `charShare` (an emoji weighs CHARS_PER_TOKEN, items cost their length plus a separator). */
export function boundList<T>(items: T[], text: (t: T) => string, usageOf: (t: T) => number, charShare: number): T[] {
  const cost = (t: T): number => { let w = 1; for (const ch of text(t)) w += (ch.codePointAt(0) as number) > 0xFFFF ? CHARS_PER_TOKEN : 1; return w; };
  if (items.reduce((s, t) => s + cost(t), 0) <= charShare) return items.slice();
  const ranked = items.map((t, i) => ({ t, i, use: usageOf(t) })).sort((a, b) => b.use - a.use || a.i - b.i);
  const kept: Array<{ t: T; i: number }> = [];
  let used = 0;
  for (const r of ranked) { used += cost(r.t); if (used > charShare) break; kept.push(r); }
  return kept.sort((a, b) => a.i - b.i).map((r) => r.t); // back in the day's order
}

/** The model's input: counts and wins always, the closed tasks as many as fit; what was cut is said, so the model cannot guess it. */
export function buildPrompt(rec: EodRecord, charBudget: number = promptCharBudget()): { prompt: string; omitted: number } {
  const perProject = new Map<string, number>();
  for (const c of rec.closed) perProject.set(c.project, (perProject.get(c.project) ?? 0) + 1);
  const head = [
    `Date: ${rec.date}`,
    `Tasks completed: ${rec.completed_count}`,
    ...(rec.projects_completed?.length ? ['Projects completed:', ...rec.projects_completed.map((p) => `- ${p}`)] : []),
    ...(rec.dropped_count ? [`Tasks dropped: ${rec.dropped_count}`] : []),
    ...(rec.projects_dropped_count ? [`Projects dropped: ${rec.projects_dropped_count}`] : []),
    'Tasks per project:', ...rec.wins.map((w) => `- ${w}`),
  ].join('\n');
  const tasksHead = 'Completed tasks (project: task):';
  const share = Math.max(0, charBudget - head.length - tasksHead.length - 120);
  const kept = boundList(rec.closed, (c) => `- ${c.project}: ${stripNext(c.task)}`, (c) => perProject.get(c.project) ?? 0, share);
  const omitted = rec.closed.length - kept.length;
  const lines = [head, tasksHead, ...kept.map((c) => `- ${c.project}: ${stripNext(c.task)}`)];
  if (omitted) lines.push(`(${omitted} more completed tasks are not listed; they are counted above.)`);
  return { prompt: lines.join('\n'), omitted };
}

function oneLine(s: string): string { return s.replace(/\s+/g, ' ').trim(); }

/** Ask the model for the day's summary. Never throws: a failure comes back as { ok: false, error }. */
export function summarizeDay(rec: EodRecord, run: FmRunner = runFm): SummaryResult {
  if (rec.completed_count === 0) return { ok: false, error: 'nothing closed today, so there is nothing to summarize' };
  let out: string;
  try {
    out = run({ instructions: SUMMARY_INSTRUCTIONS, prompt: buildPrompt(rec).prompt, schema: SUMMARY_SCHEMA });
  } catch (e) { return { ok: false, error: oneLine(e instanceof Error ? e.message : String(e)) || 'fm failed' }; }
  try {
    const j = JSON.parse(out) as Partial<FmSummary>;
    const headline = typeof j.headline === 'string' ? oneLine(j.headline) : '';
    const highlights = (Array.isArray(j.highlights) ? j.highlights : []).filter((h): h is string => typeof h === 'string' && oneLine(h) !== '').map(oneLine);
    const own = dropCopiedHighlights(highlights, rec).slice(0, 3);
    if (!headline) return { ok: false, error: 'fm answered without a headline' };
    return { ok: true, summary: { headline, highlights: own } };
  } catch { return { ok: false, error: 'fm did not answer with JSON: ' + oneLine(out).slice(0, 120) }; }
}

/** The real runner: /usr/bin/fm with the schema in a temp file and the record on stdin (a prompt starting with `-` would parse as an option). */
export const runFm: FmRunner = ({ instructions, prompt, schema }) => {
  const dir = mkdtempSync(join(tmpdir(), 'ofo-fm-'));
  try {
    const file = join(dir, 'schema.json');
    writeFileSync(file, JSON.stringify(schema));
    const r = spawnSync('/usr/bin/fm', ['respond', '--no-stream', '-g', '--schema', file, '-i', instructions], { input: prompt, encoding: 'utf-8', timeout: 120_000 });
    if (r.error) throw new Error(`fm could not run: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`fm exited ${r.status}: ${(r.stderr || r.stdout || '').trim().split('\n').pop()}`);
    return r.stdout;
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

/** Task titles as the model should see them: the "Next session:" prefix is noise, not content. */
export const stripNext = (s: string): string => s.replace(/^\s*next session\s*:\s*/i, '');
const key = (s: string): string => oneLine(stripNext(s)).toLowerCase().replace(/[.\s]+$/, '');

/** Post-check: drop highlights that only repeat a closed task's title (case-insensitive, "Next session:" stripped), with or without the project in front. The headline always stays. */
export function dropCopiedHighlights(highlights: string[], rec: EodRecord): string[] {
  const copies = new Set<string>();
  for (const c of rec.closed) { copies.add(key(c.task)); copies.add(key(`${c.project}: ${c.task}`)); }
  return highlights.filter((h) => !copies.has(key(h)));
}

const quote = (line: string): string => (line.trim() === '' ? '>' : '> ' + line);

/** The Summary callout: the model's part (or why it is missing), then the calling agent's own part. null when there is nothing to put in it. */
export function renderSummaryCallout(fm: SummaryResult | null, agent?: { name: string; text: string }): string | null {
  const text = agent?.text.replace(/\s+$/, '') ?? '';
  const agentName = mdLiteral(agent?.name || 'agent');
  if (!fm && !text) return null;
  const lines: string[] = [`> [!ai]- Summary · by: ${fm ? FM_BY : agentName}`];
  if (fm) {
    if (fm.ok) lines.push(`> ${mdLiteral(fm.summary.headline)}`, ...fm.summary.highlights.map((h) => `> - ${mdLiteral(h)}`));
    else lines.push(`> AI unavailable: ${mdLiteral(fm.error)}`);
  }
  if (text) {
    if (fm) lines.push('>', `> **${agentName}:**`);
    lines.push(...text.split('\n').map(quote));
  }
  return lines.join('\n');
}

/**
 * The callout a write should use. With `keep` and a real Summary already in the note, null: the note's callout stays
 * and the on-device model is not asked, so a second tap on the button changes nothing. Otherwise `run()` makes it.
 */
export function summaryForWrite(o: { keep: boolean; note: string | null; run: () => string | null }): string | null {
  return o.keep && hasRealSummary(o.note) ? null : o.run();
}
