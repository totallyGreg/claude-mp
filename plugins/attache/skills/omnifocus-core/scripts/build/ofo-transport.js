/**
 * ofo-transport.ts — how ofo sends a script to OmniFocus and gets the JSON answer back.
 *
 * applescript (default) `evaluate javascript` over Apple Events, answer is the return value.
 *             No activate, no clipboard: bulk work stays in the background.
 * url         OFO_TRANSPORT=url: script URL, answer through the general clipboard.
 *             Activates OmniFocus and overwrites the user's clipboard. Never a silent fallback.
 */
import { execFileSync, execSync } from 'child_process';
const PENDING = '__ofo_pending__';
const OSASCRIPT_TIMEOUT_MS = 15_000;
export function transportName(env = process.env) {
    return env.OFO_TRANSPORT === 'url' ? 'url' : 'applescript';
}
/** JS evaluated inside OmniFocus: the stub's dispatch with args embedded as a JSON literal; returns the JSON string. */
export function buildDispatchScript(pluginId, argJson) {
    return `(function () {
  var args = ${JSON.stringify(JSON.parse(argJson))};
  try {
    var p = PlugIn.find(${JSON.stringify(pluginId)});
    if (!p) return JSON.stringify({ success: false, error: "Attache plugin not installed. Run: ofo bundle install Attache" });
    var r = p.library("ofoCore").dispatch(args);
    if (r && typeof r.then === "function") {
      return r.then(function (x) { return JSON.stringify(x); }, function (e) { return JSON.stringify({ success: false, error: String(e) }); });
    }
    return JSON.stringify(r);
  } catch (e) {
    return JSON.stringify({ success: false, error: e.toString() });
  }
})()`;
}
/** Wrap a script that writes `Pasteboard.general.string = …` so the value is returned instead. */
export function buildInlineScript(body) {
    return `(function () {
  var __ofo_out = "";
  var Pasteboard = { general: { set string(v) { __ofo_out = v; } } };
  (${body.trim().replace(/;$/, '')});
  return __ofo_out;
})()`;
}
/** AppleScript source: evaluate the JS in the front document without activating the app. */
export function buildAppleScript(js, timeoutMs) {
    const esc = js.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const call = `tell application "OmniFocus"\n  tell front document\n    return evaluate javascript "${esc}"\n  end tell\nend tell`;
    // AppleScript gives up on an Apple Event after 2 minutes unless told otherwise.
    return timeoutMs === undefined ? call : `with timeout of ${Math.ceil(timeoutMs / 1000)} seconds\n${call}\nend timeout`;
}
const FALLBACK_HINT = 'Set OFO_TRANSPORT=url to use the URL channel instead (it brings OmniFocus forward and overwrites the clipboard).';
/** Message for a failed AppleScript call: why it failed, and the URL channel as the opt-in fallback. */
export function explainAppleScriptError(e, env = process.env, timeoutMs = OSASCRIPT_TIMEOUT_MS) {
    const err = e;
    const detail = (err.stderr ? String(err.stderr) : err.message || String(e)).trim();
    if (/-1743|not authori[sz]ed to send Apple events/i.test(detail)) {
        const app = env.TERM_PROGRAM || 'your terminal app';
        return `AppleScript channel: not authorized (-1743). Allow ${app} to control OmniFocus in System Settings > Privacy & Security > Automation. ${FALLBACK_HINT}`;
    }
    if (err.killed || err.signal === 'SIGTERM') {
        return `AppleScript channel: no answer from OmniFocus within ${timeoutMs / 1000}s. ${FALLBACK_HINT}`;
    }
    return `AppleScript channel failed: ${detail}. ${FALLBACK_HINT}`;
}
function viaAppleScript(js, timeoutMs = OSASCRIPT_TIMEOUT_MS) {
    try {
        const out = execFileSync('osascript', ['-e', buildAppleScript(js, timeoutMs === OSASCRIPT_TIMEOUT_MS ? undefined : timeoutMs)], {
            encoding: 'utf-8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'],
        });
        return out.replace(/\n$/, '');
    }
    catch (e) {
        throw new Error(explainAppleScriptError(e, process.env, timeoutMs));
    }
}
function viaUrl(urlQuery) {
    execSync('pbcopy', { input: PENDING, stdio: ['pipe', 'ignore', 'ignore'] });
    execSync(`open "omnifocus://localhost/omnijs-run?${urlQuery}"`, { stdio: 'ignore' });
    for (let attempt = 0; attempt < 50; attempt++) {
        execSync('sleep 0.2');
        const result = execSync('pbpaste', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
        if (result !== PENDING)
            return result;
    }
    throw new Error('Timeout waiting for OmniFocus response. Is external script execution enabled?');
}
export function transport(req, name = transportName()) {
    if (name === 'applescript')
        return req.timeoutMs === undefined ? viaAppleScript(req.returnScript) : viaAppleScript(req.returnScript, req.timeoutMs);
    let q = 'script=' + encodeURIComponent(req.urlScript);
    if (req.argJson !== undefined)
        q += '&arg=' + encodeURIComponent(req.argJson);
    return viaUrl(q);
}
