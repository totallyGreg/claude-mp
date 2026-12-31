import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDispatchScript, buildSyncScript, buildAppleScript, buildInlineScript, transportName, explainAppleScriptError } from '../build/ofo-transport.js';

const ID = 'com.totallytools.omnifocus.attache';

test('transportName defaults to applescript, url only on exact switch', () => {
  assert.equal(transportName({}), 'applescript');
  assert.equal(transportName({ OFO_TRANSPORT: 'applescript' }), 'applescript');
  assert.equal(transportName({ OFO_TRANSPORT: 'url' }), 'url');
  assert.equal(transportName({ OFO_TRANSPORT: 'bogus' }), 'applescript');
});

test('AppleScript failure names the cause and OFO_TRANSPORT=url as the opt-in fallback', () => {
  const msg = explainAppleScriptError({ message: 'Command failed', stderr: 'execution error: boom (-600)' }, {});
  assert.ok(msg.includes('boom (-600)'));
  assert.ok(msg.includes('OFO_TRANSPORT=url'));
});

test('Apple Events -1743 gets the Automation permission hint naming the terminal app', () => {
  const e = { message: 'x', stderr: 'execution error: Not authorized to send Apple events to OmniFocus. (-1743)' };
  const msg = explainAppleScriptError(e, { TERM_PROGRAM: 'Ghostty' });
  assert.ok(msg.includes('Allow Ghostty to control OmniFocus in System Settings > Privacy & Security > Automation'));
  assert.ok(msg.includes('OFO_TRANSPORT=url'));
  assert.ok(explainAppleScriptError(e, {}).includes('your terminal app'));
});

test('timeout is reported as no answer, with the fallback', () => {
  const msg = explainAppleScriptError({ message: 'timed out', killed: true, signal: 'SIGTERM' }, {});
  assert.ok(msg.includes('no answer'));
  assert.ok(msg.includes('OFO_TRANSPORT=url'));
});

test('dispatch script embeds args as a JSON literal and returns, never touches Pasteboard', () => {
  const nasty = { action: 'ofo-search', query: 'say "hi" \\ it\'s\n`${x}` 🤖</script>' };
  const js = buildDispatchScript(ID, JSON.stringify(nasty));
  assert.ok(!js.includes('Pasteboard'));
  assert.ok(js.includes('p.library("ofoCore").dispatch(args)') && js.includes('return JSON.stringify(r)'));
  const m = js.match(/var args = (.*);\n/);
  assert.deepEqual(JSON.parse(m[1]), nasty);
  // the whole script must still be valid JavaScript
  assert.doesNotThrow(() => new Function(js));
});

test('a write never saves the document itself (OmniFocus then warns that another application changed its file)', () => {
  assert.ok(!/\.save\(/.test(buildDispatchScript(ID, '{}')));
});

test('sync waits for the result and reports a failure', async () => {
  const run = (sync) => Promise.resolve(new Function('document', 'return ' + buildSyncScript())({ sync })).then(JSON.parse);
  const ok = await run(() => Promise.resolve(true));
  assert.equal(ok.success, true);
  assert.equal(ok.synced, true);
  assert.deepEqual(await run(() => Promise.reject(new Error('offline'))), { success: false, error: 'Sync failed: Error: offline' });
});

test('AppleScript wrapper escapes backslashes and quotes, does not activate', () => {
  const js = 'var a = "x\\ny";';
  const as = buildAppleScript(js);
  assert.ok(!/activate/.test(as));
  assert.ok(as.includes('evaluate javascript "var a = \\"x\\\\ny\\";"'));
});

test('inline script shim returns what the body assigns to Pasteboard', () => {
  const body = `(() => { Pasteboard.general.string = JSON.stringify({ok:1}); })()`;
  const out = new Function('return ' + buildInlineScript(body))();
  assert.equal(out, '{"ok":1}');
});
