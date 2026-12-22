/**
 * NoteIO over the archivist's `vault-write` and the Obsidian CLI, for one named vault.
 * vault-write is bound to one vault by its config (vault_path); for any other vault a temporary copy of
 * that config with vault_path swapped is passed through ARCHIVIST_LOCAL_MD, so zones and rules stay the user's.
 */
import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import type { NoteIO } from './eod-write.js';

const TEMPLATE = '900 📐Templates/910 File Templates/🌄 New Day.md';

function configPath(env: NodeJS.ProcessEnv): string {
  if (env['ARCHIVIST_LOCAL_MD']) return env['ARCHIVIST_LOCAL_MD'];
  return join(env['XDG_CONFIG_HOME'] || join(homedir(), '.config'), 'archivist', 'local.md');
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf-8', env, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string };
    const out = (err.stdout || '').trim() || (err.stderr || '').trim() || err.message;
    throw new Error(`${cmd} ${args.slice(0, 2).join(' ')} failed: ${out}`);
  }
}

export interface VaultSession { io: NoteIO; root: string; close(): void }

export function openVault(vault: string, env: NodeJS.ProcessEnv = process.env): VaultSession {
  const vw = env['VAULT_WRITE'] || 'vault-write';
  const root = realpathSync(run('obsidian', [`vault=${vault}`, 'vault', 'info=path'], env).trim());
  const cfgFile = configPath(env);
  if (!existsSync(cfgFile)) throw new Error(`No archivist config at ${cfgFile}; vault-write cannot be used.`);
  const cfg = readFileSync(cfgFile, 'utf-8');
  const m = /^vault_path:\s*(.+)$/m.exec(cfg);
  const bound = m ? realpathSync((m[1] as string).trim()) : null;

  let tmp: string | null = null;
  const vwEnv: NodeJS.ProcessEnv = { ...env };
  if (bound !== root) {
    tmp = mkdtempSync(join(tmpdir(), 'ofo-eod-'));
    const swapped = m ? cfg.replace(/^vault_path:.*$/m, `vault_path: ${root}`) : `vault_path: ${root}\n${cfg}`;
    writeFileSync(join(tmp, 'local.md'), swapped);
    vwEnv['ARCHIVIST_LOCAL_MD'] = join(tmp, 'local.md');
  }

  const io: NoteIO = {
    read(note) {
      const p = join(root, note);
      return existsSync(p) ? readFileSync(p, 'utf-8') : null;
    },
    apply(note, content, { base }) {
      if (!tmp) tmp = mkdtempSync(join(tmpdir(), 'ofo-eod-'));
      const src = join(tmp, 'content.md');
      writeFileSync(src, content);
      const args = ['apply', note, '--from', src, '--base', base];
      const out = run(vw, args, vwEnv);
      let res: { ok?: boolean; error?: string } = {};
      try { res = JSON.parse(out); } catch { /* not JSON: trust the exit code */ }
      if (res.ok === false) throw new Error('vault-write refused: ' + (res.error ?? out));
    },
    lint(note, content) {
      if (!tmp) tmp = mkdtempSync(join(tmpdir(), 'ofo-eod-'));
      const src = join(tmp, 'check.md');
      writeFileSync(src, content);
      const r = spawnSync(vw, ['check', src, '--as', note], { encoding: 'utf-8', env: vwEnv });
      let res: { ok?: boolean; errors?: string[]; detail?: string; error?: string } = {};
      try { res = JSON.parse(r.stdout); } catch { /* fall through */ }
      if (res.ok === false && Array.isArray(res.errors)) return res.errors;
      if (r.status !== 0) return [`vault-write check could not run: ${res.detail ?? res.error ?? (r.stderr || r.stdout || `exit ${r.status}`).trim()}`];
      return [];
    },
    createFromTemplate(note) {
      run('obsidian', [`vault=${vault}`, 'templater:create-from-template', `template=${TEMPLATE}`, `file=${note}`], env);
      for (let i = 0; i < 25 && !existsSync(join(root, note)); i++) execFileSync('sleep', ['0.2']);
    },
  };
  return { io, root, close: () => { if (tmp) rmSync(tmp, { recursive: true, force: true }); } };
}
