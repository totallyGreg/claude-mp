// Test helpers that need no OmniFocus.
//  loadCore(globals): ofo-core.ts transpiled in memory, run against fake OmniFocus globals.
//  runCli(args, answer): the built ofo CLI with a stand-in `osascript` first on PATH; returns the dispatch payload it sent.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadCore(globals = {}) {
  const src = readFileSync(join(root, 'src', 'ofo-core.ts'), 'utf-8');
  const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const names = Object.keys(globals);
  return new Function('app', ...names, js + '\nreturn { dispatch, noteFields };')({}, ...names.map((n) => globals[n]));
}

export function runCli(args, answer = { success: true }) {
  const dir = mkdtempSync(join(tmpdir(), 'ofo-fake-'));
  const seen = join(dir, 'seen.txt');
  const shim = join(dir, 'osascript');
  writeFileSync(shim, `#!/bin/sh\nprintf '%s' "$2" > '${seen}'\nprintf '%s' '${JSON.stringify(answer)}'\n`);
  chmodSync(shim, 0o755);
  let out = '', code = 0;
  try {
    out = execFileSync('node', [join(root, 'build', 'ofo-cli.js'), ...args], {
      encoding: 'utf-8', env: { ...process.env, PATH: dir + ':' + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) { out = String(e.stdout || '') + String(e.stderr || ''); code = e.status; }
  let payload = null;
  try {
    const script = readFileSync(seen, 'utf-8').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    payload = JSON.parse(/var args = (\{.*?\});\n/s.exec(script)[1]);
  } catch { /* nothing was sent */ }
  return { payload, out, code };
}
