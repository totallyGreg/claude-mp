// Every relative import of build/ofo-cli.js, followed transitively, must be tracked by git:
// an installed plug-in gets only tracked files, so an ignored build file breaks ofo at import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const build = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'build');

/** Relative import targets of a built file, followed transitively; returns absolute paths. */
export function closure(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf-8');
    for (const m of src.matchAll(/(?:^|\s|\})from\s+['"](\.{1,2}\/[^'"]+)['"]|import\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|^\s*import\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) {
      visit(resolve(dirname(file), m[1] ?? m[2] ?? m[3]));
    }
  };
  visit(entry);
  return [...seen];
}

export function untracked(files) {
  return files.filter((f) => {
    try { execFileSync('git', ['ls-files', '--error-unmatch', f], { stdio: 'ignore', cwd: dirname(f) }); return false; } catch { return true; }
  });
}

test('every file build/ofo-cli.js imports (transitively) is tracked by git', () => {
  const files = closure(join(build, 'ofo-cli.js'));
  assert.ok(files.length > 5, 'found the import closure');
  assert.deepEqual(untracked(files), [], 'untracked build files imported by ofo-cli.js: git add them');
});

test('the check catches an untracked import (red proof)', () => {
  const probe = join(build, 'zz-untracked-probe.js');
  assert.deepEqual(untracked([probe]), [probe]);
});

test('ofo <verb> --help prints that verb\'s help, never runs it (no OmniFocus needed)', () => {
  const help = (...args) => execFileSync('node', [join(build, 'ofo-cli.js'), ...args], { encoding: 'utf-8' });
  assert.match(help('weekly-review', '--help'), /^  weekly-review \[--week/);
  assert.match(help('end-of-day', '--help'), /^  end-of-day /);
  // #300: a noun's verb used to take --help as its id ("Project not found: --help")
  const pu = help('project', 'update', '--help');
  assert.match(pu, /^  project update <id>/);
  assert.doesNotMatch(pu, /project create/);
  assert.match(help('bundle', 'install', '--help'), /^  bundle install /);
});
