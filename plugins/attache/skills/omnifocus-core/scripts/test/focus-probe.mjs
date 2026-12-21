#!/usr/bin/env node
// focus-probe.mjs — runs one ofo call and reports: did OmniFocus ever become frontmost,
// did the general clipboard change, and how long the call took.
// Usage: node focus-probe.mjs <transport: url|applescript> <ofo args...>
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '..', 'build', 'ofo-cli.js');
const [transport, ...ofoArgs] = process.argv.slice(2);

const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const front = () => (sh('lsappinfo', ['info', '-only', 'name', sh('lsappinfo', ['front']).trim()]).match(/^"([^"]*)"/) || [])[1] || '?';
const clip = () => createHash('sha1').update(sh('pbpaste', [])).digest('hex').slice(0, 10);
const changeCount = () => sh('swift', [join(here, 'pbchange.swift')]).trim();

const startFront = front();
const clipBefore = clip(), ccBefore = changeCount();
const seen = new Set([startFront]);
const t0 = Date.now();
const child = spawn('node', [cli, ...ofoArgs], { env: { ...process.env, OFO_TRANSPORT: transport }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '', err = '', done = false;
child.stdout.on('data', d => out += d); child.stderr.on('data', d => err += d);
const finished = new Promise(r => child.on('close', r));
finished.then(() => { done = true; });
const ms = () => Date.now() - t0;
while (!done) { seen.add(front()); await new Promise(r => setTimeout(r, 50)); }
const elapsed = ms();
await new Promise(r => setTimeout(r, 300)); seen.add(front());
const clipAfter = clip(), ccAfter = changeCount();
console.log(JSON.stringify({
  call: ofoArgs.join(' '), transport, ms: elapsed,
  startFront, appsSeenFrontmost: [...seen],
  omnifocusBecameFront: seen.has('OmniFocus') && startFront !== 'OmniFocus',
  clipboardHashChanged: clipBefore !== clipAfter, changeCountDelta: Number(ccAfter) - Number(ccBefore),
  resultHash: createHash('sha1').update(out).digest('hex').slice(0, 10), resultBytes: out.length,
  resultHead: out.slice(0, 80), stderr: err.slice(0, 200),
}));
