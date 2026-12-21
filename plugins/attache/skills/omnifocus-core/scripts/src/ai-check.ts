/**
 * Pure parts of `ofo ai-check <action> [--folder X] [--depth D]`: argument parsing, polling a job
 * until it finishes, and the verdict. No OmniFocus, no I/O (the CLI injects those): unit-testable.
 */

export interface AiCheckRequest {
  target: string;
  folder?: string;
  depth?: string;
  includeSubfolders: boolean;
  timeoutMs: number;
}

export interface AiCheckBatchRow { n?: number; level?: string; promptChars?: number; ms?: number; ok?: boolean; summary?: string; error?: string }

export interface AiCheckSnapshot {
  success: boolean;
  error?: string;
  jobId?: string;
  state?: 'running' | 'done' | 'failed';
  batches?: AiCheckBatchRow[];
  expectedBatches?: number;
  [key: string]: unknown;
}

export const DEFAULT_AI_CHECK_TIMEOUT_S = 300;

/** The request, or the message to show when the arguments are wrong. */
export function parseAiCheckArgs(args: string[]): AiCheckRequest | string {
  const target = args[0];
  if (!target || target.startsWith('--')) return 'Usage: ofo ai-check <action> [--folder <name|id>] [--depth folders|folders-projects|complete] [--no-subfolders] [--timeout <seconds>]';
  const req: AiCheckRequest = { target, includeSubfolders: true, timeoutMs: DEFAULT_AI_CHECK_TIMEOUT_S * 1000 };
  for (let i = 1; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--folder' || a === '--depth' || a === '--timeout') {
      const value = args[++i];
      if (value === undefined || value.startsWith('--')) return a + ' needs a value';
      if (a === '--folder') req.folder = value;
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

/** Poll until the job leaves "running" or the time is up; the last snapshot is returned either way. */
export function pollJob(
  start: AiCheckSnapshot,
  poll: (jobId: string) => AiCheckSnapshot,
  sleep: (ms: number) => void,
  now: () => number,
  timeoutMs: number,
  intervalMs = 1500,
): AiCheckSnapshot {
  let snap = start;
  const deadline = now() + timeoutMs;
  while (snap.success && snap.state === 'running' && snap.jobId) {
    if (now() >= deadline) return { ...snap, timedOut: true };
    sleep(intervalMs);
    snap = poll(snap.jobId);
  }
  return snap;
}

/** Did the check pass: the job finished, ran at least one batch, and no batch threw. */
export function verdict(snap: AiCheckSnapshot): { ok: boolean; batches: number; failedBatches: number; firstError: string | null } {
  const batches = snap.batches ?? [];
  const failed = batches.filter(function(b) { return !b.ok; });
  const firstError = failed.length > 0 ? (failed[0]!.error ?? 'batch failed') : (snap.error ?? null);
  return {
    ok: snap.success && snap.state === 'done' && batches.length > 0 && failed.length === 0,
    batches: batches.length,
    failedBatches: failed.length,
    firstError,
  };
}
