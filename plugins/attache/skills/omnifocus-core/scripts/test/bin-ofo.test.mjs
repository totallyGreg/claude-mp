// plugins/attache/bin/ofo (on the Bash tool's PATH while the plugin is enabled) runs this version's CLI from any directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const binDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'bin');

test('bin/ofo is executable and runs the CLI when found on PATH, from another directory', () => {
  accessSync(join(binDir, 'ofo'), constants.X_OK);
  const r = spawnSync('ofo', ['help'], { encoding: 'utf8', cwd: tmpdir(), env: { ...process.env, PATH: binDir + ':' + process.env.PATH } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ofo -- OmniFocus CLI/);
});
