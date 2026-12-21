import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDispatchScript, buildAppleScript, buildInlineScript, transportName } from '../build/ofo-transport.js';

const ID = 'com.totallytools.omnifocus.attache';

test('transportName defaults to url, applescript only on exact switch', () => {
  assert.equal(transportName({}), 'url');
  assert.equal(transportName({ OFO_TRANSPORT: 'applescript' }), 'applescript');
  assert.equal(transportName({ OFO_TRANSPORT: 'bogus' }), 'url');
});

test('dispatch script embeds args as a JSON literal and returns, never touches Pasteboard', () => {
  const nasty = { action: 'ofo-search', query: 'say "hi" \\ it\'s\n`${x}` 🤖</script>' };
  const js = buildDispatchScript(ID, JSON.stringify(nasty));
  assert.ok(!js.includes('Pasteboard'));
  assert.ok(js.includes('return JSON.stringify(p.library("ofoCore").dispatch(args))'));
  const m = js.match(/var args = (.*);\n/);
  assert.deepEqual(JSON.parse(m[1]), nasty);
  // the whole script must still be valid JavaScript
  assert.doesNotThrow(() => new Function(js));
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
