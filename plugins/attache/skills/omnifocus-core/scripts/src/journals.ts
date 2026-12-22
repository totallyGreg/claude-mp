/**
 * The daily and weekly notes are made by the Obsidian Journals plugin, so ofo reads that plugin's config
 * (`.obsidian/plugins/journals/data.json`) at run time: which journal, where its notes live, what they are called,
 * which template makes them and which frontmatter fields Journals fills. A note ofo creates then gets what Journals adds
 * to a note it creates (journal key, date fields, `{{…}}` variables) and nothing is hard-coded about the vault.
 * Pure text in, text out; the vault is reached only through `io.read`.
 */
import { setScalar } from './frontmatter.js';
import { isoWeekOf } from './weekly.js';

export type JournalType = 'day' | 'week';
export const JOURNALS_CONFIG = '.obsidian/plugins/journals/data.json';
export const DEFAULT_JOURNAL: Record<JournalType, string> = { day: '☀️Periodic daily', week: '☀️Periodic weekly' };
const ENV_JOURNAL: Record<JournalType, string> = { day: 'OFO_JOURNAL_DAILY', week: 'OFO_JOURNAL_WEEKLY' };

/** The journal's name: the flag, else the OFO_JOURNAL_DAILY / OFO_JOURNAL_WEEKLY variable, else the default. */
export const journalName = (type: JournalType, flag?: string, env: NodeJS.ProcessEnv = process.env): string =>
  flag || env[ENV_JOURNAL[type]] || DEFAULT_JOURNAL[type];

export interface Journal {
  name: string; type: JournalType; dateFormat: string; folder: string; nameTemplate: string; template: string;
  dateField: string; startDateField: string; endDateField: string; addStartDate: boolean; addEndDate: boolean;
}
/** The span a note covers (ISO dates): one day for a day note, Monday..Sunday for a week note. */
export interface Period { start: string; end: string }

const str = (v: unknown, what: string, name: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`The Journals config has no ${what} for the journal "${name}".`);
  return v;
};

/** The named journal out of the config text, checked to be of `type`. Throws a message that says what to fix. */
export function parseJournal(text: string | null, name: string, type: JournalType, vault: string): Journal {
  if (text === null) throw new Error(`No Journals config at ${JOURNALS_CONFIG} in vault "${vault}", so the ${type} note's folder, name and template are unknown. Enable the Journals plugin there or pass --vault.`);
  let cfg: { journals?: Record<string, Record<string, unknown>> };
  try { cfg = JSON.parse(text); } catch (e) { throw new Error(`The Journals config in vault "${vault}" is not valid JSON: ${e instanceof Error ? e.message : String(e)}`); }
  const all = Object.values(cfg.journals ?? {}).filter((j) => j && typeof j === 'object');
  const j = all.find((x) => x['name'] === name);
  if (!j) throw new Error(`The Journals config in vault "${vault}" has no journal "${name}" (it has: ${all.map((x) => String(x['name'])).join(', ') || 'none'}). Name the ${type} journal with --journal or ${ENV_JOURNAL[type]}.`);
  const kind = (j['write'] as { type?: string } | undefined)?.type;
  if (kind !== type) throw new Error(`The journal "${name}" writes ${kind ?? 'an unknown kind of'} notes, not ${type} notes.`);
  const fm = (j['frontmatter'] ?? {}) as Record<string, unknown>;
  const templates = Array.isArray(j['templates']) ? j['templates'] as unknown[] : [];
  return {
    name, type,
    dateFormat: str(j['dateFormat'], 'dateFormat', name),
    folder: str(j['folder'], 'folder', name),
    nameTemplate: str(j['nameTemplate'], 'nameTemplate', name),
    template: str(templates[0], 'template', name),
    dateField: str(fm['dateField'], 'frontmatter dateField', name),
    startDateField: str(fm['startDateField'], 'frontmatter startDateField', name),
    endDateField: str(fm['endDateField'], 'frontmatter endDateField', name),
    addStartDate: fm['addStartDate'] === true,
    addEndDate: fm['addEndDate'] === true,
  };
}

export function loadJournal(io: { read(note: string): string | null }, name: string, type: JournalType, vault: string): Journal {
  return parseJournal(io.read(JOURNALS_CONFIG), name, type, vault);
}

export const dayPeriod = (date: string): Period => ({ start: date, end: date });

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const p2 = (n: number): string => String(n).padStart(2, '0');
const ordinal = (n: number): string => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
const TOKENS = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|d|GGGG|GG|WW|W|ww|w|Q/g;

/** moment-style formatting of an ISO date for the tokens Journals notes use; week tokens are ISO weeks, `[…]` is literal. */
export function formatDate(iso: string, fmt: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const dow = new Date(y, m - 1, d).getDay();
  const week = isoWeekOf(iso); // 2026-W53
  const wy = week.slice(0, 4), wn = Number(week.slice(6));
  return fmt.replace(TOKENS, (tok, lit?: string) => {
    if (lit !== undefined) return lit;
    switch (tok) {
      case 'YYYY': return String(y); case 'YY': return String(y).slice(2);
      case 'MMMM': return MONTHS[m - 1] as string; case 'MMM': return (MONTHS[m - 1] as string).slice(0, 3);
      case 'MM': return p2(m); case 'M': return String(m);
      case 'DD': return p2(d); case 'D': return String(d); case 'Do': return ordinal(d);
      case 'dddd': return DAYS[dow] as string; case 'ddd': return (DAYS[dow] as string).slice(0, 3); case 'd': return String(dow);
      case 'GGGG': return wy; case 'GG': return wy.slice(2);
      case 'WW': case 'ww': return p2(wn); case 'W': case 'w': return String(wn);
      case 'Q': return String(Math.ceil(m / 3));
      default: return tok;
    }
  });
}

const VARS = /\{\{(date|start_date|end_date|journal_name)(?::([^{}]*))?\}\}/g;

/** Render the Journals variables `{{date[:FMT]}}`, `{{start_date[:FMT]}}`, `{{end_date[:FMT]}}`, `{{journal_name}}`; others are left as they are. `date` is the period's first day. */
export function renderVars(text: string, j: Journal, p: Period): string {
  return text.replace(VARS, (_m, v: string, fmt?: string) => {
    if (v === 'journal_name') return j.name;
    const iso = v === 'end_date' ? p.end : p.start;
    return formatDate(iso, fmt ?? (v === 'date' ? j.dateFormat : 'YYYY-MM-DD'));
  });
}

/** Where Journals puts the note for the period: folder + nameTemplate, rendered, plus `.md`. */
export const journalNotePath = (j: Journal, p: Period): string => `${renderVars(j.folder, j, p)}/${renderVars(j.nameTemplate, j, p)}.md`;

const yamlScalar = (s: string): string => /(: | #)|^[-?:,[\]{}#&*!|>'"%@`]|\s$/.test(s) ? JSON.stringify(s) : s;

/** What Journals adds to a note it creates: its variables rendered, the `journal` key, the date field, and the start/end fields when the journal asks for them. */
export function applyJournal(note: string, j: Journal, p: Period): string {
  let out = setScalar(renderVars(note, j, p), 'journal', yamlScalar(j.name));
  out = setScalar(out, j.dateField, p.start);
  if (j.addStartDate) out = setScalar(out, j.startDateField, p.start);
  if (j.addEndDate) out = setScalar(out, j.endDateField, p.end);
  return out;
}
