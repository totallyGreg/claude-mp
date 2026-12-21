/**
 * Pure parts of `ofo ai-check <action> [--folder X] [--depth D]`: argument parsing and the verdict. No OmniFocus, no I/O (the CLI injects those): unit-testable.
 */

export interface AiCheckRequest {
  target: string;
  /** --schemas: compile every action's response schema inside OmniFocus, no model call. */
  schemas: boolean;
  folder?: string;
  depth?: string;
  /** --project <id>: the project reviewAssist looks at. */
  project?: string;
  includeSubfolders: boolean;
  timeoutMs: number;
}

export interface AiCheckBatchRow { n?: number; level?: string; promptChars?: number; ms?: number; ok?: boolean; summary?: string; error?: string }

export interface SchemaRow { name: string; ok: boolean; error?: string }

export interface AiCheckSnapshot {
  success: boolean;
  error?: string;
  batches?: AiCheckBatchRow[];
  schemas?: SchemaRow[];
  summary?: string;
  [key: string]: unknown;
}

export const DEFAULT_AI_CHECK_TIMEOUT_S = 300;

/** The request, or the message to show when the arguments are wrong. */
export function parseAiCheckArgs(args: string[]): AiCheckRequest | string {
  if (args.length === 1 && args[0] === '--schemas') return { target: '', schemas: true, includeSubfolders: true, timeoutMs: 60_000 };
  const target = args[0];
  if (!target || target.startsWith('--')) return 'Usage: ofo ai-check --schemas | ofo ai-check <action> [--folder <name|id>] [--depth D] [--project <id>] [--no-subfolders] [--timeout <seconds>]';
  const req: AiCheckRequest = { target, schemas: false, includeSubfolders: true, timeoutMs: DEFAULT_AI_CHECK_TIMEOUT_S * 1000 };
  for (let i = 1; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--folder' || a === '--depth' || a === '--timeout' || a === '--project') {
      const value = args[++i];
      if (value === undefined || value.startsWith('--')) return a + ' needs a value';
      if (a === '--folder') req.folder = value;
      else if (a === '--project') req.project = value;
      else if (a === '--depth') req.depth = value;
      else {
        const seconds = Number(value);
        if (!(seconds > 0)) return '--timeout needs a number of seconds';
        req.timeoutMs = seconds * 1000;
      }
    } else if (a === '--no-subfolders') {
      req.includeSubfolders = false;
    } else {
      return 'Unknown flag: ' + a;
    }
  }
  return req;
}

/** Did the check pass: no schema was rejected, or (for an action) it ran at least one batch and none threw. */
export function verdict(snap: AiCheckSnapshot): { ok: boolean; batches: number; failedBatches: number; firstError: string | null } {
  if (snap.schemas) {
    const rejected = snap.schemas.filter(function(r) { return !r.ok; });
    return {
      ok: snap.success && !snap.error && snap.schemas.length > 0 && rejected.length === 0,
      batches: snap.schemas.length,
      failedBatches: rejected.length,
      firstError: rejected.length > 0 ? rejected[0]!.name + ': ' + (rejected[0]!.error ?? 'rejected') : (snap.error ?? null),
    };
  }
  const batches = snap.batches ?? [];
  const failed = batches.filter(function(b) { return !b.ok; });
  const firstError = failed.length > 0 ? (failed[0]!.error ?? 'batch failed') : (snap.error ?? null);
  return {
    ok: snap.success && !snap.error && batches.length > 0 && failed.length === 0,
    batches: batches.length,
    failedBatches: failed.length,
    firstError,
  };
}

/** App name from `lsappinfo info -only name <asn>` output: the first quoted string ("Ghostty" ASN:0x0-0x1: (in front)). */
export function parseLsappinfoName(text: string): string | null {
  const m = /"([^"]+)"/.exec(text);
  return m ? m[1]! : null;
}

/** Frontmost app before and after. `unchanged` is null, not true, when either was not measured. */
export function frontmostReport(before: string | null, after: string | null): { before: string | null; after: string | null; measured: boolean; unchanged: boolean | null } {
  const measured = before !== null && after !== null;
  return { before, after, measured, unchanged: measured ? before === after : null };
}
