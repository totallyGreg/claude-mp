/**
 * ofo-transport.ts — how ofo sends a script to OmniFocus and gets the JSON answer back.
 *
 * url         (default) omnifocus://…/omnijs-run, answer through the general clipboard.
 *             Activates OmniFocus and overwrites the user's clipboard.
 * applescript OFO_TRANSPORT=applescript: `evaluate javascript` over Apple Events, answer is the
 *             return value. No activate, no clipboard.
 */
import { execFileSync, execSync } from 'child_process';

export type TransportName = 'url' | 'applescript';

const PENDING = '__ofo_pending__';
const OSASCRIPT_TIMEOUT_MS = 15_000;

export function transportName(env: NodeJS.ProcessEnv = process.env): TransportName {
  return env.OFO_TRANSPORT === 'applescript' ? 'applescript' : 'url';
}

/** JS evaluated inside OmniFocus: the stub's dispatch with args embedded as a JSON literal; returns the JSON string. */
export function buildDispatchScript(pluginId: string, argJson: string): string {
  return `(function () {
  var args = ${JSON.stringify(JSON.parse(argJson))};
  try {
    var p = PlugIn.find(${JSON.stringify(pluginId)});
    if (!p) return JSON.stringify({ success: false, error: "Attache plugin not installed. Run: npm run deploy" });
    return JSON.stringify(p.library("ofoCore").dispatch(args));
  } catch (e) {
    return JSON.stringify({ success: false, error: e.toString() });
  }
})()`;
}

/** Wrap a script that writes `Pasteboard.general.string = …` so the value is returned instead. */
export function buildInlineScript(body: string): string {
  return `(function () {
  var __ofo_out = "";
  var Pasteboard = { general: { set string(v) { __ofo_out = v; } } };
  (${body.trim().replace(/;$/, '')});
  return __ofo_out;
})()`;
}

/** AppleScript source: evaluate the JS in the front document without activating the app. */
export function buildAppleScript(js: string): string {
  const esc = js.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `tell application "OmniFocus"\n  tell front document\n    return evaluate javascript "${esc}"\n  end tell\nend tell`;
}

function viaAppleScript(js: string): string {
  const out = execFileSync('osascript', ['-e', buildAppleScript(js)], {
    encoding: 'utf-8', timeout: OSASCRIPT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.replace(/\n$/, '');
}

function viaUrl(urlQuery: string): string {
  execSync('pbcopy', { input: PENDING, stdio: ['pipe', 'ignore', 'ignore'] });
  execSync(`open "omnifocus://localhost/omnijs-run?${urlQuery}"`, { stdio: 'ignore' });
  for (let attempt = 0; attempt < 50; attempt++) {
    execSync('sleep 0.2');
    const result = execSync('pbpaste', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (result !== PENDING) return result;
  }
  throw new Error('Timeout waiting for OmniFocus response. Is external script execution enabled?');
}

export interface TransportRequest {
  /** URL channel: the script that writes the answer to the clipboard (stub or inline body). */
  urlScript: string;
  /** URL channel: optional &arg= payload. */
  argJson?: string;
  /** applescript channel: the script that returns the answer. */
  returnScript: string;
}

export function transport(req: TransportRequest, name: TransportName = transportName()): string {
  if (name === 'applescript') return viaAppleScript(req.returnScript);
  let q = 'script=' + encodeURIComponent(req.urlScript);
  if (req.argJson !== undefined) q += '&arg=' + encodeURIComponent(req.argJson);
  return viaUrl(q);
}
