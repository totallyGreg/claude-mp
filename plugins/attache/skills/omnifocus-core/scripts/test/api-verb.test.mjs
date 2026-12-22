// Run: node --test test/api-verb.test.mjs  (needs no OmniFocus, no build: transpiles src/ofo-core.ts in memory)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ofo-core.ts'), 'utf-8');
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
const load = (app) => new Function('app', js + '\nreturn { getApi, dispatch };')(app);

test('ofo-api returns the declarations for the filter and for no filter', () => {
  const calls = [];
  const { dispatch } = load({ getTypeScriptDeclarations: (f) => { calls.push(f); return 'declare class X {}'; } });
  assert.deepEqual(dispatch({ action: 'ofo-api', filter: 'LanguageModel' }), { success: true, declarations: 'declare class X {}' });
  dispatch({ action: 'ofo-api' });
  assert.deepEqual(calls, ['LanguageModel', '']);
});

test('ofo-api reports OmniFocus older than 4.9 instead of throwing', () => {
  const { getApi } = load({});
  const r = getApi({ action: 'ofo-api' });
  assert.equal(r.success, false);
  assert.match(r.error, /4\.9/);
});
