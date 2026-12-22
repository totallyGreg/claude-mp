// The committed Attache.omnifocusjs must match a rebuild from its sources (see check-bundle.sh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)),
  '../../../attache-analyst/scripts/check-bundle.sh');

test('committed Attache.omnifocusjs is fresh against its sources', () => {
  const r = spawnSync('bash', [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});
