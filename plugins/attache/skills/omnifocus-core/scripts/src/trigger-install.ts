/**
 * `ofo trigger-install`: set up the outside-Claude triggers for end of day and the weekly review.
 *   1. copy the launcher (scripts/attache-trigger) to ~/.local/bin/attache-trigger, backing up a different one;
 *   2. generate the two Shortcuts (a Run Shell Script action that calls the launcher, then Show Notification with its one line);
 *   3. sign them with `shortcuts sign --mode people-who-know-me` into ~/Library/Caches/ofo/shortcuts/;
 *   4. say how to import them: `open <file>` shows Shortcuts' "Add Shortcut" sheet, one click each.
 * It imports nothing itself (--open runs the `open` commands). The home folder, the shortcuts binary and `open` come in as
 * `env`, so tests run the whole flow in a fake HOME with a stubbed `shortcuts`.
 */
import { copyFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';

/** The Shortcut names are the contract with the plug-in actions (assets/Attache.omnifocusjs endOfDayRecord.js, weeklyRecord.js). */
export const SHORTCUTS = [
  { kind: 'end-of-day', name: 'Attache End of Day' },
  { kind: 'weekly-review', name: 'Attache Weekly Review' },
] as const;
export type TriggerKind = typeof SHORTCUTS[number]['kind'];

export const LAUNCHER_NAME = 'attache-trigger';

export interface TriggerEnv {
  home: string;
  launcherSource: string;
  shortcutsBin: string;
  /** Run a command; throws with its stderr on failure. */
  run(cmd: string, args: string[]): void;
  uuid(): string;
  now(): Date;
}

type PlistValue = string | boolean | number | PlistValue[] | { [k: string]: PlistValue };

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function plistXml(v: PlistValue, pad = ''): string {
  if (typeof v === 'string') return `${pad}<string>${esc(v)}</string>\n`;
  if (typeof v === 'boolean') return `${pad}<${v}/>\n`;
  if (typeof v === 'number') return `${pad}<integer>${v}</integer>\n`;
  if (Array.isArray(v)) return `${pad}<array>\n${v.map((x) => plistXml(x, pad + '  ')).join('')}${pad}</array>\n`;
  const body = Object.keys(v).map((k) => `${pad}  <key>${esc(k)}</key>\n${plistXml(v[k] as PlistValue, pad + '  ')}`).join('');
  return `${pad}<dict>\n${body}${pad}</dict>\n`;
}

/** The Shortcut as an unsigned plist: Run Shell Script (the launcher), then Show Notification with its output. */
export function shortcutPlist(kind: TriggerKind, name: string, scriptUuid: string, notifyUuid: string): string {
  const wf: PlistValue = {
    WFWorkflowClientVersion: '2900',
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowName: name,
    WFWorkflowIcon: { WFWorkflowIconStartColor: 2846468607, WFWorkflowIconGlyphNumber: 59511 },
    WFWorkflowTypes: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowImportQuestions: [],
    WFWorkflowActions: [
      { WFWorkflowActionIdentifier: 'is.workflow.actions.runshellscript', WFWorkflowActionParameters: {
        UUID: scriptUuid, Shell: '/bin/zsh', InputMode: 'as arguments', ShowWhenRun: false,
        Script: `exec "$HOME/.local/bin/${LAUNCHER_NAME}" ${kind}` } },
      { WFWorkflowActionIdentifier: 'is.workflow.actions.notification', WFWorkflowActionParameters: {
        UUID: notifyUuid, WFNotificationActionTitle: 'Attache', WFNotificationActionSound: false,
        WFNotificationActionBody: { WFSerializationType: 'WFTextTokenString', Value: {
          string: '\uFFFC', attachmentsByRange: { '{0, 1}': { Type: 'ActionOutput', OutputName: 'Shell Script Result', OutputUUID: scriptUuid } } } } } },
    ],
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${plistXml(wf)}</plist>\n`;
}

const stamp = (d: Date): string => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);

export interface TriggerResult {
  success: true;
  dryRun?: true;
  launcher: { path: string; state: 'installed' | 'unchanged' | 'updated'; backup?: string };
  shortcuts: { name: string; file: string }[];
  open: string[];
  next: string;
}

export function runTriggerInstall(env: TriggerEnv, opts: { printOnly: boolean; open: boolean }): TriggerResult {
  if (!existsSync(env.launcherSource)) throw new Error('The launcher is missing from this install: ' + env.launcherSource);
  const dest = join(env.home, '.local', 'bin', LAUNCHER_NAME);
  const outDir = join(env.home, 'Library', 'Caches', 'ofo', 'shortcuts');
  const files = SHORTCUTS.map((s) => ({ ...s, file: join(outDir, `${s.name}.shortcut`) }));

  const src = readFileSync(env.launcherSource);
  const had = existsSync(dest);
  const same = had && readFileSync(dest).equals(src);
  const state: TriggerResult['launcher']['state'] = !had ? 'installed' : same ? 'unchanged' : 'updated';
  const backup = state === 'updated' ? `${dest}.bak-${stamp(env.now())}` : undefined;

  const result: TriggerResult = {
    success: true,
    launcher: { path: dest, state, ...(backup ? { backup } : {}) },
    shortcuts: files.map((f) => ({ name: f.name, file: f.file })),
    open: files.map((f) => `open "${f.file}"`),
    next: 'Run each open command and click Add Shortcut in Shortcuts (once each; tick Settings > Advanced > Allow Running Scripts if it asks). Then Siri runs them by name, and the OmniFocus End of Day / Weekly Review actions open them.',
  };
  if (opts.printOnly) return { ...result, dryRun: true };

  mkdirSync(join(env.home, '.local', 'bin'), { recursive: true });
  if (state !== 'unchanged') {
    if (backup) copyFileSync(dest, backup);
    copyFileSync(env.launcherSource, dest);
  }
  chmodSync(dest, 0o755);

  mkdirSync(outDir, { recursive: true });
  for (const f of files) {
    const unsigned = `${f.file}.unsigned`;
    writeFileSync(unsigned, shortcutPlist(f.kind, f.name, env.uuid().toUpperCase(), env.uuid().toUpperCase()));
    try { env.run(env.shortcutsBin, ['sign', '--mode', 'people-who-know-me', '--input', unsigned, '--output', f.file]); }
    finally { rmSync(unsigned, { force: true }); }
    if (!existsSync(f.file)) throw new Error(`shortcuts sign produced no file for ${f.name}`);
  }
  if (opts.open) for (const f of files) env.run('open', [f.file]);
  return result;
}

export const defaultUuid = (): string => randomUUID();
