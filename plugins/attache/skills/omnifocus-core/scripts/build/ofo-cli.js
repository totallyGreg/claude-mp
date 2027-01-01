#!/usr/bin/env node
/**
 * ofo-cli.ts — OmniFocus CLI via plugin library + omnijs-run URL.
 *
 * Replaces the bash+python3 ofo wrapper. Parses arguments, constructs
 * the omnijs-run URL with the stable stub script, and polls pasteboard
 * for the JSON result.
 */
import { execSync, execFileSync } from 'child_process';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { excludeRoutine, DEFAULT_EXCLUDE_TAG, tagNames, missingTagWarnings } from './completed-filter.js';
import { flaggedProjects } from './flagged-projects.js';
import { checkTagLinks, liveTagNames } from './tag-links.js';
import { takeShapeFlags, shapeResult, helpFor, doneWhen, nextTask } from './shape.js';
import { canonical, sinceWord } from './verbs.js';
import { transport, transportName, buildDispatchScript, buildInlineScript, buildSyncScript, syncWhenFree, isWriteCall, TransportTimeout, EXIT_OUTCOME_UNKNOWN } from './ofo-transport.js';
import { runTriggerInstall, defaultUuid } from './trigger-install.js';
import { pluginDirCandidates, installedCopies, attacheCopies, ofoCoreCopies, readCopy, bundleProblems, readManifest, installPlan, runInstall } from './plugin-install.js';
import { buildRecord, dayBounds, localDate, renderKeys, renderSection, currentSection } from './eod.js';
import { writeDay, dailyNote, previewDay, introducedLint, lintHeader } from './eod-write.js';
import { openVault } from './eod-vault.js';
import { summarizeDay, renderSummaryCallout, summaryForWrite } from './eod-summary.js';
import { buildWeekRecord, weekRange, weekKeysOf, mergeWeekNote, closedBlock, CLOSED_HEADING, WEEK_SECTION, isoWeekOf, isoWeekRange, rangeBounds } from './weekly.js';
import { writeWeek, weeklyNote } from './weekly-write.js';
import { digestProject } from './project-digest.js';
import { reviewLoad } from './review-load.js';
import { auditProject, prLinks } from './project-audit.js';
import { expandRoles, mergeUserSet, applySet, ROLE_KEYS } from './system-map.js';
import { parseAiCheckArgs, verdict, frontmostReport, parseLsappinfoName } from './ai-check.js';
const ATTACHE_PLUGIN_ID_DISPATCH = 'com.totallytools.omnifocus.attache';
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const VERSION = '2.0.0';
// --- Helpers ---
function die(message) {
    process.stderr.write(JSON.stringify({ success: false, error: message }) + '\n');
    process.exit(1);
}
/** A verb called without what it needs: the usage line as JSON, then that verb's help, all on stderr; exit 1. */
function usageDie(verb, usage) {
    process.stderr.write(JSON.stringify({ success: false, error: usage }) + '\n');
    const text = helpFor(helpText(), verb);
    if (text)
        process.stderr.write(text + '\n');
    process.exit(1);
}
function checkOmniFocus() {
    try {
        execSync('pgrep -x OmniFocus', { stdio: 'ignore' });
    }
    catch {
        die('OmniFocus is not running');
    }
}
function parseOmniFocusUrl(input) {
    if (input.startsWith('omnifocus:///')) {
        const path = input.slice('omnifocus:///'.length);
        const slashIndex = path.indexOf('/');
        return slashIndex >= 0 ? path.slice(slashIndex + 1) : path;
    }
    return input;
}
function detectTypeFromUrl(input) {
    if (input.startsWith('omnifocus:///project/'))
        return 'project';
    if (input.startsWith('omnifocus:///tag/'))
        return 'tag';
    return 'task';
}
/** Source manifest version of the Attache plug-in this CLI was built with. */
function sourcePluginVersion() {
    try {
        const manifest = join(__dirname, '..', '..', '..', 'attache-analyst', 'assets', 'Attache.omnifocusjs', 'manifest.json');
        return JSON.parse(readFileSync(manifest, 'utf-8')).version ?? null;
    }
    catch {
        return null;
    }
}
/** -1 / 0 / 1; "2.19" equals "2.19.0". */
function compareVersions(a, b) {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d !== 0)
            return d < 0 ? -1 : 1;
    }
    return 0;
}
const DEPLOY_HINT = 'Install the matching Attache bundle: run `ofo bundle install Attache` (no build needed: the bundle ships with ofo) and click Install or Replace in OmniFocus, then rerun `ofo stats`.';
/** Global output options (--fields, --brief, --only-*), set once from argv; null = unshaped. */
let SHAPE = null;
/** Timeout for this run's OmniFocus calls: --timeout S, else 60 s for the verbs that read a lot, else the channel's 15 s. */
let TIMEOUT_MS;
/** True when this run changes data: a timeout then means the write may still land (exit 75). Set from argv. */
let WRITE_CALL = false;
const HEAVY_VERBS = new Set(['tagged', 'list', 'dump', 'search', 'perspective', 'projects', 'completed', 'dropped', 'next', 'similar']);
/** Write a verb's JSON result, shaped when --fields/--brief/--only-* were given. */
function emit(result) {
    if (SHAPE) {
        try {
            const obj = typeof result === 'string' ? JSON.parse(result) : result;
            process.stdout.write(JSON.stringify(shapeResult(obj, SHAPE)));
            return;
        }
        catch { /* not JSON: write as is */ }
    }
    process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result));
}
/** An "unknown action" or missing plug-in answer, with the command that installs the right one. */
function withPluginHint(result) {
    const stale = /"Unknown action/.test(result);
    // The never-changing stub (ofo-stub.js) still says "Run: npm run deploy"; the hint corrects it.
    if (stale || /Attache plug-?in not installed/.test(result)) {
        try {
            const parsed = JSON.parse(result);
            parsed['hint'] = (stale ? 'The installed Attache plug-in is older than this CLI. ' : 'OmniFocus has no Attache plug-in. ') + DEPLOY_HINT;
            return parsed;
        }
        catch { /* fall through */ }
    }
    return result;
}
function runAction(action, args) {
    const result = withPluginHint(runActionCapture(action, args));
    // A hinted answer is an error: written as is, never shaped.
    if (typeof result === 'string')
        emit(result);
    else
        process.stdout.write(JSON.stringify(result));
}
/** Tag arguments of an action: `@role` becomes the tag the System Map holds for it. The map is read once per run, and only when a role is used. */
function expandTagRoles(args) {
    const out = { ...args };
    try {
        for (const k of ['tags', 'add', 'remove']) {
            if (Array.isArray(out[k]))
                out[k] = expandRoles(out[k], conventionsFor(out[k]));
        }
        if (typeof out['tag'] === 'string')
            out['tag'] = expandRoles([out['tag']], conventionsFor([out['tag']]))[0];
        if (Array.isArray(out['items'])) {
            out['items'] = out['items'].map(it => Array.isArray(it['tags']) ? { ...it, tags: expandRoles(it['tags'], conventionsFor(it['tags'])) } : it);
        }
    }
    catch (e) {
        die(e instanceof Error ? e.message : String(e));
    }
    return out;
}
/** The map's conventions, read only when one of the refs is a role (null: no map). */
function conventionsFor(refs) {
    if (!refs.some(r => /^@[A-Za-z]+$/.test(r.trim())))
        return {};
    const map = cachedSystemMap();
    if (!map)
        die('System Map not found; run: ofo system-map --refresh, then ofo system-map --set feedbackTag=<tag id, link or name>');
    return (map.conventions ?? {});
}
function runActionCapture(action, args, timeoutMs) {
    const stubPath = join(__dirname, 'ofo-stub.js');
    let stub;
    try {
        stub = readFileSync(stubPath, 'utf-8');
    }
    catch {
        die('Stub script not found: ' + stubPath);
    }
    const argJson = JSON.stringify({ action, ...expandTagRoles(args) });
    return sendAction(stub, argJson, timeoutMs ?? TIMEOUT_MS);
}
/** Send one dispatch through the selected transport; exit with a JSON error on failure. */
function sendAction(stub, argJson, timeoutMs) {
    try {
        return transport({
            urlScript: stub,
            argJson,
            returnScript: buildDispatchScript(ATTACHE_PLUGIN_ID_DISPATCH, argJson),
            ...(timeoutMs !== undefined ? { timeoutMs } : {}),
            write: WRITE_CALL,
        });
    }
    catch (e) {
        process.stdout.write(JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) }));
        process.exit(e instanceof TransportTimeout && e.write ? EXIT_OUTCOME_UNKNOWN : 1);
    }
}
// --- Commands ---
/** Sync once after a set of changes, and wait for the result. */
function cmdSync(args) {
    if (args.length > 0)
        die('Usage: ofo sync');
    if (transportName() === 'url')
        die('ofo sync needs the AppleScript channel; unset OFO_TRANSPORT.');
    try {
        const run = () => transport({ urlScript: '', returnScript: buildSyncScript(), timeoutMs: TIMEOUT_MS ?? 60_000 });
        emit(syncWhenFree(run, () => { execFileSync('sleep', ['3']); }));
    }
    catch (e) {
        die(e instanceof Error ? e.message : String(e));
    }
}
function cmdInfo(args) {
    if (args.length < 1)
        die('Usage: ofo info <id|omnifocus-url>');
    const id = parseOmniFocusUrl(args[0]);
    const type = detectTypeFromUrl(args[0]);
    // A bare project id resolves as its root task, with folder/status/sequential null (#300 P6): try it as a project first.
    if (!/^omnifocus:/i.test(args[0])) {
        const raw = runActionCapture('ofo-info', { id, type: 'project' });
        try {
            if (JSON.parse(raw).success) {
                emit(withDoneWhen(raw));
                return;
            }
        }
        catch { /* fall through */ }
    }
    emit(withDoneWhen(runActionCapture('ofo-info', { id, type })));
}
/** Add the note's parsed 'Done when:' lines to info's task or project as doneWhen (#300 P7). */
function withDoneWhen(raw) {
    try {
        const r = JSON.parse(raw);
        for (const key of ['task', 'project']) {
            const one = r[key];
            if (!one || typeof one !== 'object')
                continue;
            one['doneWhen'] = doneWhen(one['note']);
            // The plug-in stringifies project status as "[object Project.Status: Active]"; keep the name only.
            if (typeof one['status'] === 'string')
                one['status'] = one['status'].replace(/^\[object [\w.]+: (\w+)\]$/, '$1');
        }
        return JSON.stringify(r);
    }
    catch {
        return raw;
    }
}
function cmdComplete(args) {
    const usage = 'Usage: ofo complete <id|omnifocus-url> [--await [NAME] [--tag TAG]]';
    if (args.length < 1)
        die(usage);
    const id = parseOmniFocusUrl(args[0]);
    let wait = false, name = '', tag = '';
    for (let i = 1; i < args.length; i++) {
        if (args[i] === '--await') {
            wait = true;
            if (args[i + 1] !== undefined && !args[i + 1].startsWith('--'))
                name = args[++i];
        }
        else if (args[i] === '--tag')
            tag = args[++i] || '';
        else
            die('Unknown option: ' + args[i]);
    }
    if (!wait && tag)
        die(usage);
    if (!wait) {
        runAction('ofo-complete', { id });
        return;
    }
    // Its own action: an older plug-in answers "Unknown action" instead of completing without a follow-up.
    runAction('ofo-complete-and-wait', { id, tag: tag || '@waiting', ...(name ? { name } : {}) });
}
function cmdDrop(args) {
    if (args.length < 1)
        die('Usage: ofo drop <id|omnifocus-url> [--all] [--force]');
    const id = parseOmniFocusUrl(args[0]);
    let allOccurrences = false;
    let force = false;
    for (let i = 1; i < args.length; i++) {
        if (args[i] === '--all')
            allOccurrences = true;
        else if (args[i] === '--force')
            force = true;
        else
            die('Unknown option: ' + args[i]);
    }
    runAction('ofo-drop', { id, allOccurrences, force });
}
function cmdDelete(args) {
    if (args.length < 1)
        die('Usage: ofo delete <id|omnifocus-url> [--force]');
    const id = parseOmniFocusUrl(args[0]);
    let force = false;
    for (let i = 1; i < args.length; i++) {
        if (args[i] === '--force')
            force = true;
        else
            die('Unknown option: ' + args[i]);
    }
    runAction('ofo-delete', { id, force });
}
// --- Stdin Helpers ---
function readStdin() {
    if (process.stdin.isTTY)
        return null;
    try {
        const data = readFileSync(0, 'utf-8').trim();
        return data || null;
    }
    catch {
        return null;
    }
}
function parseStdinInput(raw) {
    // Try JSON first
    try {
        return JSON.parse(raw);
    }
    catch {
        // Plain text: first line = name, rest = note
        const lines = raw.split('\n');
        const name = lines[0].trim();
        const note = lines.slice(1).join('\n').trim();
        if (!name)
            die('No input received from stdin');
        const result = { name };
        if (note)
            result.note = note;
        return result;
    }
}
/** --before/--after/--top/--bottom, shared by create and move: refuse a missing anchor or flags that can't go together. */
function checkPlacement(o, usage) {
    for (const k of ['before', 'after']) {
        if (k in o && !o[k])
            die('--' + k + ' needs a value. ' + usage);
    }
    if (['before', 'after', 'top', 'bottom'].filter(k => k in o).length > 1)
        die('Give only one of --before, --after, --top, --bottom. ' + usage);
    if (('before' in o || 'after' in o) && ('parent' in o || 'project' in o))
        die('--before/--after cannot be combined with --parent/--project. ' + usage);
}
/**
 * Create, then apply --repeat through update (the plug-in's create has no repeat; #300). One JSON result.
 * A placement flag answered without `order` was ignored by an old bundle: say so (#329).
 */
function createThenRepeat(createArgs, repeat) {
    const placed = ['before', 'after', 'top', 'bottom'].some(k => createArgs[k]);
    const repeats = Object.keys(repeat).length > 0;
    if (!placed && !repeats) {
        runAction('ofo-create', createArgs);
        return;
    }
    if (repeats && repeat['repeat'] === undefined)
        die('--repeat-type, --anchor and --catch-up need --repeat');
    const raw = runActionCapture('ofo-create', createArgs);
    let created;
    try {
        created = JSON.parse(raw);
    }
    catch {
        process.stdout.write(raw);
        process.exit(1);
    }
    const id = created.task?.id;
    if (!created.success || !id) {
        emit(raw);
        process.exit(1);
    }
    let result = created;
    if (repeats) {
        const upd = runActionCapture('ofo-update', { id, ...repeat });
        let updated;
        try {
            updated = JSON.parse(upd);
        }
        catch {
            updated = { success: false, error: upd };
        }
        if (!updated.success) {
            emit({ ...created, success: false, error: 'Created ' + id + ' but setting the repeat failed: ' + (updated.error ?? 'unknown error') });
            process.exit(1);
        }
        result = { ...created, task: { ...(created.task ?? {}), ...(updated.task ?? {}) } };
    }
    if (placed && !created['order']) {
        emit({ ...result, success: false, error: 'Created ' + id + ' but did not place it: the Attache bundle in OmniFocus is out of date. ' +
                'Run `ofo bundle install Attache`, then place it with `ofo move ' + id + '`; do not create it again.' });
        process.exit(1);
    }
    emit(result);
}
function cmdCreate(args) {
    // Parse CLI flags
    let name = '', project = '', parent = '', note = '', due = '', defer_ = '', tags = '', estimate = '', plannedDate = '';
    let flagged = false;
    let plainNote = false;
    const repeat = {};
    const place = {};
    const usage = 'Usage: ofo create --name "Task name" [--project P | --parent <id>] [--top | --bottom | --before <id> | --after <id>] [--tags t1,t2] [--due YYYY-MM-DD]';
    let i = 0;
    while (i < args.length) {
        switch (args[i]) {
            case '--plain-note':
                plainNote = true;
                break;
            case '--name':
                name = args[++i] || '';
                break;
            case '--project':
                project = args[++i] || '';
                break;
            case '--parent':
                parent = parseOmniFocusUrl(args[++i] || '');
                break;
            case '--top':
                place['top'] = true;
                break;
            case '--bottom':
                place['bottom'] = true;
                break;
            case '--before':
                place['before'] = parseOmniFocusUrl(args[++i] || '');
                break;
            case '--after':
                place['after'] = parseOmniFocusUrl(args[++i] || '');
                break;
            case '--note':
                note = args[++i] || '';
                break;
            case '--due':
                due = args[++i] || '';
                break;
            case '--defer':
                defer_ = args[++i] || '';
                break;
            case '--tags':
                tags = args[++i] || '';
                break;
            case '--flagged':
                flagged = true;
                break;
            case '--estimate':
                estimate = args[++i] || '';
                break;
            case '--planned-date':
                plannedDate = args[++i] || '';
                break;
            case '--repeat':
                repeat['repeat'] = args[++i] || '';
                if (!repeat['repeat'])
                    die('--repeat needs an RRULE (e.g. FREQ=DAILY)');
                break;
            case '--repeat-type':
                repeat['repeatType'] = args[++i] || '';
                break;
            case '--anchor':
                repeat['anchor'] = args[++i] || '';
                break;
            case '--catch-up':
                repeat['catchUp'] = true;
                break;
            case '--no-catch-up':
                repeat['catchUp'] = false;
                break;
            default: die('Unknown option: ' + args[i]);
        }
        i++;
    }
    // Check for stdin input
    const stdinData = readStdin();
    if (stdinData) {
        const parsed = parseStdinInput(stdinData);
        // JSON array: batch create
        if (Array.isArray(parsed)) {
            if (Object.keys(place).length > 0)
                die('--top, --bottom, --before and --after place one task, not a batch.');
            // Merge CLI flags into each item
            const items = parsed.map(item => {
                const merged = { ...item };
                if (project && !merged.project)
                    merged.project = project;
                if (parent && !merged.parent)
                    merged.parent = parent;
                if (tags && !merged.tags)
                    merged.tags = tags.split(',').map(t => t.trim());
                if (due && !merged.due)
                    merged.due = due;
                if (defer_ && !merged.defer)
                    merged.defer = defer_;
                if (flagged && !merged.flagged)
                    merged.flagged = true;
                if (estimate && !merged.estimate)
                    merged.estimate = parseInt(estimate, 10);
                if (plannedDate && !merged.plannedDate)
                    merged.plannedDate = plannedDate;
                return merged;
            });
            runAction('ofo-create-batch', { items });
            return;
        }
        // JSON object or plain text: single task
        const stdinObj = parsed;
        // --name overrides stdin name; stdin text becomes note
        if (name) {
            if (!stdinObj.note && stdinObj.name) {
                stdinObj.note = stdinObj.name;
            }
            stdinObj.name = name;
        }
        // CLI flags override stdin fields
        if (project)
            stdinObj.project = project;
        if (parent)
            stdinObj.parent = parent;
        if (note)
            stdinObj.note = note;
        if (plainNote)
            stdinObj.plainNote = true;
        if (due)
            stdinObj.due = due;
        if (defer_)
            stdinObj.defer = defer_;
        if (flagged)
            stdinObj.flagged = true;
        if (estimate)
            stdinObj.estimate = parseInt(estimate, 10);
        if (plannedDate)
            stdinObj.plannedDate = plannedDate;
        if (tags)
            stdinObj.tags = tags.split(',').map(t => t.trim());
        Object.assign(stdinObj, place);
        checkPlacement(stdinObj, usage);
        createThenRepeat(stdinObj, repeat);
        return;
    }
    // No stdin: require --name
    if (!name)
        usageDie('create', usage);
    const argObj = { name };
    if (project)
        argObj.project = project;
    if (parent)
        argObj.parent = parent;
    if (note)
        argObj.note = note;
    if (plainNote)
        argObj.plainNote = true;
    if (due)
        argObj.due = due;
    if (defer_)
        argObj.defer = defer_;
    if (estimate)
        argObj.estimate = parseInt(estimate, 10);
    if (plannedDate)
        argObj.plannedDate = plannedDate;
    if (flagged)
        argObj.flagged = true;
    if (tags)
        argObj.tags = tags.split(',').map(t => t.trim());
    Object.assign(argObj, place);
    checkPlacement(argObj, usage);
    createThenRepeat(argObj, repeat);
}
function cmdUpdate(args) {
    if (args.length < 1)
        usageDie('update', 'Usage: ofo update <id> [--name N] [--due D] [--flagged|--unflag] [--sequential|--parallel] [--tags t1,t2] [--project P] [--repeat RRULE]');
    const id = parseOmniFocusUrl(args[0]);
    const argObj = { id };
    const addTags = [], removeTags = [];
    let i = 1;
    while (i < args.length) {
        switch (args[i]) {
            case '--name':
                argObj.name = args[++i] || '';
                break;
            case '--note':
                argObj.note = args[++i] || '';
                break;
            case '--note-append':
                argObj.noteAppend = args[++i] || '';
                break;
            case '--plain-note':
                argObj.plainNote = true;
                break;
            case '--note-section':
                argObj.noteSection = args[++i] || '';
                break;
            case '--text':
                argObj.noteText = args[++i] || '';
                break;
            case '--create':
                argObj.create = true;
                break;
            case '--force':
                argObj.force = true;
                break;
            case '--due': {
                const val = args[++i] || '';
                argObj.due = val === 'clear' ? null : val;
                break;
            }
            case '--defer': {
                const val = args[++i] || '';
                argObj.defer = val === 'clear' ? null : val;
                break;
            }
            case '--tags':
                argObj.tags = (args[++i] || '').split(',').map(t => t.trim());
                break;
            case '--flagged':
                argObj.flagged = true;
                break;
            case '--unflag':
                argObj.flagged = false;
                break;
            case '--add-tag':
                addTags.push(args[++i] || '');
                break;
            case '--remove-tag':
                removeTags.push(args[++i] || '');
                break;
            case '--capture': {
                const mapped = CAPTURE_MAP[(args[++i] || '').toLowerCase()];
                if (!mapped)
                    die('Unknown capture shortcut. Available: ' + Object.keys(CAPTURE_MAP).join(', '));
                addTags.push(mapped);
                break;
            }
            case '--sequential':
                argObj.sequential = true;
                break;
            case '--parallel':
                argObj.sequential = false;
                break;
            case '--complete-with-last-action':
                argObj.completeWithLastAction = true;
                break;
            case '--no-complete-with-last-action':
                argObj.completeWithLastAction = false;
                break;
            case '--estimate':
                argObj.estimate = parseInt(args[++i] || '0', 10);
                break;
            case '--repeat': {
                const val = args[++i] || '';
                if (!val)
                    die('--repeat needs an RRULE (e.g. FREQ=DAILY) or "clear"');
                argObj.repeat = val === 'clear' ? null : val;
                break;
            }
            case '--repeat-type':
                argObj.repeatType = args[++i] || '';
                break;
            case '--anchor':
                argObj.anchor = args[++i] || '';
                break;
            case '--catch-up':
                argObj.catchUp = true;
                break;
            case '--no-catch-up':
                argObj.catchUp = false;
                break;
            case '--project':
                argObj.project = args[++i] || '';
                break;
            case '--planned-date': {
                const val = args[++i] || '';
                argObj.plannedDate = val === 'clear' ? null : val;
                break;
            }
            default: die('Unknown option: ' + args[i]);
        }
        i++;
    }
    if ((argObj.noteSection !== undefined || argObj.create) && (argObj.noteSection === undefined || argObj.noteText === undefined)) {
        die('--note-section NAME needs --text TEXT (and --create needs --note-section)');
    }
    // --add-tag/--remove-tag: the tag action does it (as `ofo tag` did); alone, that is the whole update.
    if (addTags.length > 0 || removeTags.length > 0) {
        const notes = argObj.note !== undefined || argObj.noteAppend !== undefined || argObj.noteSection !== undefined;
        const tagged = runActionCapture('ofo-tag', { id, add: addTags, remove: removeTags, ...(argObj.note !== undefined ? { note: argObj.note } : {}),
            ...(notes ? { writesNote: true, ...(argObj.force ? { force: true } : {}) } : {}) });
        if (Object.keys(argObj).length === 1) {
            emit(tagged);
            return;
        }
        try {
            if (!JSON.parse(tagged).success) {
                emit(tagged);
                process.exit(1);
            }
        }
        catch {
            emit(tagged);
            process.exit(1);
        }
        if (notes)
            argObj.force = true; // the tag call checked the note; it may just have made this an approval
    }
    runAction('ofo-update', argObj);
}
function cmdMove(args) {
    const usage = 'Usage: ofo move <id|url> [<id|url> ...] (--before <id> | --after <id> | --top | --bottom) [--parent <id> | --project <id|name>]';
    const ids = [];
    const argObj = {};
    let i = 0;
    while (i < args.length) {
        const a = args[i];
        switch (a) {
            case '--before':
                argObj.before = parseOmniFocusUrl(args[++i] || '');
                break;
            case '--after':
                argObj.after = parseOmniFocusUrl(args[++i] || '');
                break;
            case '--top':
                argObj.top = true;
                break;
            case '--bottom':
                argObj.bottom = true;
                break;
            case '--parent':
                argObj.parent = parseOmniFocusUrl(args[++i] || '');
                break;
            case '--project':
                argObj.project = args[++i] || '';
                break;
            default:
                if (a.startsWith('--'))
                    die('Unknown option: ' + a + '. ' + usage);
                ids.push(parseOmniFocusUrl(a));
        }
        i++;
    }
    if (ids.length === 0)
        usageDie('move', usage);
    for (const k of ['parent', 'project']) {
        if (k in argObj && !argObj[k])
            die('--' + k + ' needs a value. ' + usage);
    }
    checkPlacement(argObj, usage);
    const positions = ['before', 'after', 'top', 'bottom'].filter(k => k in argObj).length;
    if ('parent' in argObj && 'project' in argObj)
        die('Give --parent or --project, not both. ' + usage);
    if (positions === 0 && !('parent' in argObj) && !('project' in argObj))
        usageDie('move', usage);
    argObj.ids = ids;
    runAction('ofo-move', argObj);
}
function cmdSearch(args) {
    const usage = 'Usage: ofo search <query> [--project NAME]';
    const payload = {};
    const words = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--project')
            payload['project'] = args[++i] || '';
        else
            words.push(args[i]);
    }
    if (words.length === 0)
        die(usage);
    payload['query'] = words.join(' ');
    runAction('ofo-search', payload);
}
function cmdSimilar(args) {
    const usage = 'Usage: ofo similar <name> | --id <id|url> [--min 0.5] [--limit N]';
    const payload = {};
    const words = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--id')
            payload['id'] = parseOmniFocusUrl(args[++i] || '');
        else if (args[i] === '--min')
            payload['min'] = parseFloat(args[++i] || '0.5');
        else if (args[i] === '--limit')
            payload['limit'] = parseInt(args[++i] || '20', 10);
        else
            words.push(args[i]);
    }
    if (!payload['id'] && words.length === 0)
        die(usage);
    if (words.length)
        payload['query'] = words.join(' ');
    runAction('ofo-similar', payload);
}
function cmdList(args) {
    const filter = args[0] || 'inbox';
    if (!['inbox', 'flagged', 'today', 'overdue', 'due-soon', 'deferred-soon', 'waiting-for', 'someday-maybe'].includes(filter)) {
        die('Unknown filter: ' + filter + '. Use: inbox, flagged, today, overdue, due-soon [N], deferred-soon [N], waiting-for, someday-maybe');
    }
    if (filter === 'due-soon' || filter === 'deferred-soon') {
        const days = args[1] ? parseInt(args[1], 10) : 7;
        if (isNaN(days) || days < 1)
            die(filter + ' requires a positive number of days (e.g. ofo list ' + filter + ' 3)');
        runAction('ofo-list', { filter, days });
        return;
    }
    // D6.3 + D7.5 — waiting-for and someday-maybe need conventions from explicit flag → System Map
    if (filter === 'waiting-for') {
        let tag = null;
        let ageThresholdDays = 0;
        for (let i = 1; i < args.length; i++) {
            if (args[i] === '--tag')
                tag = args[++i] || null;
            else if (args[i] === '--days')
                ageThresholdDays = parseInt(args[++i] || '0', 10);
        }
        if (!tag) {
            tag = resolveSystemMapConvention('waitingTag');
            if (!tag)
                die('No --tag provided and SystemMap.conventions.waitingTag is not set. Run: ofo system-map --refresh');
        }
        runAction('ofo-list-waiting-for', { tag, ageThresholdDays });
        return;
    }
    if (filter === 'someday-maybe') {
        let tag = null;
        let folder = null;
        for (let i = 1; i < args.length; i++) {
            if (args[i] === '--tag')
                tag = args[++i] || null;
            else if (args[i] === '--folder')
                folder = args[++i] || null;
        }
        if (!tag && !folder) {
            tag = resolveSystemMapConvention('somedayTag');
            folder = resolveSystemMapConvention('somedayFolder');
            if (!tag && !folder)
                die('No --tag or --folder provided and SystemMap.conventions.{somedayTag, somedayFolder} are not set. Run: ofo system-map --refresh');
        }
        const payload = {};
        if (tag)
            payload['tag'] = tag;
        if (folder)
            payload['folder'] = folder;
        runAction('ofo-list-someday-maybe', payload);
        return;
    }
    runAction('ofo-list', { filter });
}
/**
 * D7.5 — read a convention field from the cached System Map task note.
 * Returns null on missing/corrupt map or missing field; caller decides error UX.
 */
function resolveSystemMapConvention(field) {
    const v = cachedSystemMap()?.conventions?.[field];
    return typeof v === 'string' ? v : null;
}
let SYSTEM_MAP_CACHE;
/** The System Map from its task note, read once per invocation; null when missing or corrupt. */
function cachedSystemMap() {
    if (SYSTEM_MAP_CACHE !== undefined)
        return SYSTEM_MAP_CACHE;
    const script = `(() => {
  const tasks = ${findMapJs()};
  if (tasks.length === 0) { Pasteboard.general.string = JSON.stringify({success:false, error:"missing"}); return; }
  Pasteboard.general.string = JSON.stringify({success:true, note: tasks[0].note || "{}", taskId: tasks[0].id.primaryKey});
})()`;
    const raw = runInlineScript(script);
    try {
        const wrap = JSON.parse(raw);
        rememberMapId(wrap.taskId);
        SYSTEM_MAP_CACHE = wrap.success ? JSON.parse(wrap.note) : null;
    }
    catch {
        SYSTEM_MAP_CACHE = null;
    }
    return SYSTEM_MAP_CACHE ?? null;
}
function cmdPerspective(args) {
    if (args.length < 1)
        die('Usage: ofo perspective <name> [--id ID] [--limit N]');
    const payload = {};
    const nameParts = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--id') {
            payload['id'] = args[++i] || '';
        }
        else if (args[i] === '--limit') {
            payload['limit'] = parseInt(args[++i] || '0', 10);
        }
        else {
            nameParts.push(args[i]);
        }
    }
    if (payload['id'] === undefined)
        payload['name'] = nameParts.join(' ');
    runAction('ofo-perspective', payload);
}
function cmdTagged(args) {
    if (args.length < 1)
        die('Usage: ofo list tagged <tag> [--active-only] [--limit N]');
    const payload = {};
    const nameParts = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--active-only')
            payload['activeOnly'] = true;
        else if (args[i] === '--limit')
            payload['limit'] = parseInt(args[++i] || '0', 10);
        else
            nameParts.push(args[i]);
    }
    if (nameParts.length === 0)
        die('Usage: ofo list tagged <tag> [--active-only] [--limit N]');
    payload['tag'] = nameParts.join(' ');
    runAction('ofo-tagged', payload);
}
function cmdFolder(args) {
    const sub = args[0];
    if (!sub)
        die('Usage: ofo folder <create|rename|move> [args]');
    if (sub === 'create') {
        let name = '', parent = '';
        for (let i = 1; i < args.length; i++) {
            switch (args[i]) {
                case '--name':
                    name = args[++i] || '';
                    break;
                case '--parent':
                    parent = args[++i] || '';
                    break;
                default: die('Unknown flag: ' + args[i]);
            }
        }
        if (!name)
            die('Usage: ofo folder create --name "Name" [--parent "Parent"]');
        const payload = { name };
        if (parent)
            payload['parent'] = parent;
        runAction('ofo-create-folder', payload);
        return;
    }
    if (sub === 'rename') {
        const ref = args[1];
        if (!ref)
            die('Usage: ofo folder rename <id|name> --name "New Name"');
        let newName = '';
        for (let i = 2; i < args.length; i++) {
            if (args[i] === '--name')
                newName = args[++i] || '';
            else
                die('Unknown flag: ' + args[i]);
        }
        if (!newName)
            die('--name is required');
        runAction('ofo-rename-folder', { id: ref, name: newName });
        return;
    }
    if (sub === 'move') {
        const ref = args[1];
        if (!ref)
            die('Usage: ofo folder move <id|name> --parent "Parent" | --root');
        const payload = { id: ref };
        for (let i = 2; i < args.length; i++) {
            switch (args[i]) {
                case '--parent':
                    payload['parent'] = args[++i] || '';
                    break;
                case '--root':
                    payload['root'] = true;
                    break;
                default: die('Unknown flag: ' + args[i]);
            }
        }
        if (payload['parent'] === undefined && payload['root'] === undefined) {
            die('Provide --parent <name|id> or --root');
        }
        runAction('ofo-move-folder', payload);
        return;
    }
    die('Unknown folder subcommand: ' + sub + ' (try: create, rename, move)');
}
function cmdPerspectiveRules(args) {
    const name = args.join(' ') || null;
    runAction('ofo-perspective-rules', name ? { name } : {});
}
// --- Tag Commands ---
const CAPTURE_MAP = {
    question: 'Question❓',
    discontent: 'Discontent⁉️',
    decide: 'Decide😤',
    routine: 'Routine🔁',
    evening: 'Evening🕕',
};
function cmdTag(args) {
    if (args.length < 1)
        die('Usage: ofo tag <id> --add "Tag" --remove "Tag" --capture <shortcut>');
    const id = parseOmniFocusUrl(args[0]);
    const addTags = [];
    const removeTags = [];
    let i = 1;
    while (i < args.length) {
        switch (args[i]) {
            case '--add':
                addTags.push(args[++i] || '');
                break;
            case '--remove':
                removeTags.push(args[++i] || '');
                break;
            case '--capture': {
                const shortcut = (args[++i] || '').toLowerCase();
                const mapped = CAPTURE_MAP[shortcut];
                if (!mapped)
                    die(`Unknown capture shortcut: ${shortcut}. Available: ${Object.keys(CAPTURE_MAP).join(', ')}`);
                addTags.push(mapped);
                break;
            }
            default: die('Unknown option: ' + args[i]);
        }
        i++;
    }
    if (addTags.length === 0 && removeTags.length === 0) {
        die('At least one --add, --remove, or --capture flag is required');
    }
    runAction('ofo-tag', { id, add: addTags, remove: removeTags });
}
function cmdPerspectiveConfigure(args) {
    let name = '', id = '', rules = '', aggregation = '';
    let i = 0;
    while (i < args.length) {
        switch (args[i]) {
            case '--name':
                name = args[++i] || '';
                break;
            case '--id':
                id = args[++i] || '';
                break;
            case '--rules':
                rules = args[++i] || '';
                break;
            case '--aggregation':
                aggregation = args[++i] || '';
                break;
            default: die('Unknown option: ' + args[i]);
        }
        i++;
    }
    if (!name && !id)
        die('Usage: ofo perspective set --name "Name" --rules \'[...]\'');
    if (!rules && !aggregation)
        die('At least one of --rules or --aggregation is required');
    const argObj = {};
    if (name)
        argObj.name = name;
    if (id)
        argObj.id = id;
    if (rules) {
        try {
            argObj.rules = JSON.parse(rules);
        }
        catch {
            die('Invalid JSON for --rules: ' + rules);
        }
    }
    if (aggregation)
        argObj.aggregation = aggregation;
    runAction('ofo-perspective-configure', argObj);
}
function cmdCompletedToday(args) {
    let markdown = false;
    let dropRoutine = false;
    let excludeTag = DEFAULT_EXCLUDE_TAG;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--markdown')
            markdown = true;
        else if (arg === '--exclude-routine')
            dropRoutine = true;
        else if (arg === '--exclude-tag') {
            excludeTag = args[++i] || '';
            if (!excludeTag)
                die('--exclude-tag requires a tag name');
        }
        else
            die('Unknown option: ' + arg);
    }
    // Use a synchronous approach: call runAction which writes to stdout,
    // but we need to intercept the result for post-processing.
    // Override stdout to capture the perspective result.
    const perspectiveName = 'Completed Today';
    const stubPath = join(__dirname, 'ofo-stub.js');
    let stub;
    try {
        stub = readFileSync(stubPath, 'utf-8');
    }
    catch {
        die('Stub script not found: ' + stubPath);
    }
    const argJson = JSON.stringify({ action: 'ofo-perspective', name: perspectiveName });
    const rawResult = sendAction(stub, argJson);
    let data;
    try {
        data = JSON.parse(rawResult);
    }
    catch {
        process.stdout.write(rawResult);
        return;
    }
    if (!data.success) {
        process.stdout.write(rawResult);
        return;
    }
    const items = data.items || [];
    // Filter out Routine🔁 tagged tasks
    const withoutLegacy = items.filter((t) => !t.tags || !t.tags.includes('Routine🔁'));
    // Opt-in: drop tasks carrying the exclusion tag. Default output is unchanged.
    const filtered = dropRoutine ? excludeRoutine(withoutLegacy, excludeTag) : withoutLegacy;
    // Categorize by capture tags
    const questions = [];
    const discontents = [];
    const decisions = [];
    const tasks = [];
    for (const t of filtered) {
        const tagList = t.tags || [];
        if (tagList.includes('Question❓'))
            questions.push(t);
        else if (tagList.includes('Discontent⁉️'))
            discontents.push(t);
        else if (tagList.includes('Decide😤'))
            decisions.push(t);
        else
            tasks.push(t);
    }
    if (markdown) {
        const lines = [];
        if (filtered.length === 0) {
            lines.push('No completions logged today.');
        }
        else {
            lines.push('## Completed Today');
            lines.push('');
            if (tasks.length > 0) {
                lines.push('### Tasks');
                for (const t of tasks) {
                    const proj = t.project ? ` (${t.project})` : '';
                    lines.push(`- ${t.name}${proj}`);
                }
                lines.push('');
            }
            if (questions.length > 0) {
                lines.push('### Questions Answered');
                for (const t of questions) {
                    const proj = t.project ? ` (${t.project})` : '';
                    lines.push(`- ${t.name}${proj}`);
                }
                lines.push('');
            }
            if (discontents.length > 0) {
                lines.push('### Discontents Resolved');
                for (const t of discontents) {
                    const proj = t.project ? ` (${t.project})` : '';
                    lines.push(`- ${t.name}${proj}`);
                }
                lines.push('');
            }
            if (decisions.length > 0) {
                lines.push('### Decisions Made');
                for (const t of decisions) {
                    const proj = t.project ? ` (${t.project})` : '';
                    lines.push(`- ${t.name}${proj}`);
                }
                lines.push('');
            }
        }
        process.stdout.write(lines.join('\n'));
    }
    else {
        process.stdout.write(JSON.stringify({
            success: true,
            date: new Date().toISOString().slice(0, 10),
            totalCompleted: filtered.length,
            tasks,
            questions,
            discontents,
            decisions
        }));
    }
}
function cmdTags(args) {
    if (args.length === 0) {
        runAction('ofo-tags', {});
        return;
    }
    const at = args[1];
    if (args[0] !== '--check-links' || !at || args.length > 2)
        die('Usage: ofo tags [--check-links <file.md|folder>]');
    const raw = runActionCapture('ofo-tags', {});
    let tree;
    try {
        tree = JSON.parse(raw);
    }
    catch {
        die('Unreadable answer from OmniFocus: ' + raw.slice(0, 200));
    }
    if (!tree.success) {
        emit(raw);
        process.exit(1);
    }
    try {
        emit({ ...checkTagLinks(at, liveTagNames(tree)) });
    }
    catch (e) {
        die(e instanceof Error ? e.message : String(e));
    }
}
function cmdDump(args) {
    const payload = {};
    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--notes':
                payload['notes'] = true;
                break;
            case '--limit': {
                const n = Number(args[++i]);
                if (!Number.isInteger(n) || n < 1)
                    die('--limit needs a whole number of 1 or more');
                payload['limit'] = n;
                break;
            }
            default: die('Unknown flag: ' + args[i]);
        }
    }
    runAction('ofo-dump', payload);
}
function cmdStats() {
    const raw = runActionCapture('ofo-stats', {});
    let stats;
    try {
        stats = JSON.parse(raw);
    }
    catch {
        process.stdout.write(raw);
        return;
    }
    const installed = stats['pluginVersion'];
    const source = sourcePluginVersion();
    if (source)
        stats['pluginSourceVersion'] = source;
    if (source && (!installed || compareVersions(installed, source) < 0)) {
        // Plug-ins before 2.20.0 don't report a version at all, so a missing one is stale too.
        stats['pluginWarning'] = 'Installed Attache plug-in ' + (installed || '(older than 2.20.0)') +
            ' is older than source ' + source + '. ' + DEPLOY_HINT;
    }
    // Copies OmniFocus loads side by side: the version above comes from only one of them.
    const copies = installedCopies(pluginDirCandidates(homedir()));
    const attache = attacheCopies(copies), stale = ofoCoreCopies(copies);
    if (attache.length > 1) {
        stats['pluginCopies'] = attache.map(function (c) { return { path: c.path, version: c.version, placeholder: c.placeholder }; });
        stats['pluginCopiesWarning'] = attache.length + ' Attache plug-ins are installed; OmniFocus loads each one. Keep the one in the iCloud Plug-Ins folder, remove the others in OmniFocus (Automation > Configure).';
    }
    if (stale.length > 0)
        stats['staleOfoCore'] = stale.map(function (c) { return c.path; });
    process.stdout.write(JSON.stringify(stats));
}
/** Attache skill dir holding the plug-in sources and its shipped build (same layout in the repo and the plugin cache). */
const ATTACHE_ANALYST_DIR = join(__dirname, '..', '..', '..', 'attache-analyst');
/** Where the replaced bundle is kept: outside Plug-Ins, or OmniFocus would load the backup as a plug-in too. */
const PLUGIN_BACKUP_DIR = join(homedir(), 'Library', 'Caches', 'ofo', 'plugin-backups');
/** Plug-in version OmniFocus reports. A timeout throws (the install stops); any other failure reads as "not yet" (null). */
function reportedPluginVersion() {
    const argJson = JSON.stringify({ action: 'ofo-stats' });
    let raw;
    try {
        raw = transport({ urlScript: readFileSync(join(__dirname, 'ofo-stub.js'), 'utf-8'), argJson, returnScript: buildDispatchScript(ATTACHE_PLUGIN_ID_DISPATCH, argJson), timeoutMs: 90000 });
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/timed out|timeout|-1712/i.test(msg))
            throw new Error(msg);
        return null;
    }
    try {
        return JSON.parse(raw).pluginVersion ?? null;
    }
    catch {
        return null;
    }
}
function sleepSeconds(s) { execFileSync('sleep', [String(s)]); }
function processRunning() {
    try {
        execFileSync('pgrep', ['-x', 'OmniFocus'], { stdio: 'ignore' });
        return true;
    }
    catch {
        return false;
    }
}
/** Ask iCloud to download a placeholder bundle and wait up to 30 s; stop if it is still a placeholder. */
function downloadPlaceholder(c) {
    process.stderr.write('ofo bundle install: iCloud has not downloaded ' + c.path + '; downloading it first\n');
    try {
        execFileSync('brctl', ['download', c.path], { stdio: 'ignore' });
    }
    catch { /* checked below */ }
    for (let waited = 0; waited < 30; waited += 2) {
        if (!readCopy(c.path).placeholder)
            return;
        sleepSeconds(2);
    }
    die('iCloud has not downloaded ' + c.path + ' after 30 s, so OmniFocus cannot load it either. Open that folder in Finder ' +
        '(or run `brctl download "' + c.path + '"`), wait for the download, then rerun. Installing now would add a second Attache.');
}
const REAL_INSTALL_ENV = {
    quit: () => { try {
        execFileSync('pkill', ['-TERM', '-x', 'OmniFocus'], { stdio: 'ignore' });
    }
    catch { /* not running */ } },
    isRunning: processRunning,
    sleep: sleepSeconds,
    open: () => { execFileSync('open', ['-g', '-a', 'OmniFocus']); },
    pluginVersion: reportedPluginVersion,
    log: (step) => { process.stderr.write('ofo bundle install: ' + step + '\n'); },
};
/**
 * Install a shipped OmniFocus bundle (today only Attache): open it; OmniFocus shows Install, or Replace when the manifest
 * version is newer. A dev checkout without the shipped bundle builds it first. --print: dry run.
 * --dev-swap (development only, for iterating without the dialog): quit OmniFocus, back up and swap the bundle in the
 * Plug-Ins folder that holds the installed copy, reopen, wait for the new version. --target <dir> names that folder.
 */
function pluginVersion() {
    try {
        return JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', '.claude-plugin', 'plugin.json'), 'utf-8')).version ?? 'unknown';
    }
    catch {
        return 'unknown';
    }
}
function cmdTriggerInstall(args) {
    let printOnly = false, open = false;
    let dev;
    for (const a of args) {
        if (a === '--print')
            printOnly = true;
        else if (a === '--open')
            open = true;
        else if (a === '--dev')
            dev = 'on';
        else if (a === '--no-dev')
            dev = 'off';
        else
            die('Unknown flag: ' + a);
    }
    try {
        const result = runTriggerInstall({
            home: process.env['OFO_HOME'] || homedir(),
            stubSource: join(__dirname, '..', 'attache-trigger-stub'),
            version: pluginVersion(),
            ofoPath: join(__dirname, '..', 'ofo'),
            shortcutsBin: process.env['OFO_SHORTCUTS_BIN'] || 'shortcuts',
            run(cmd, cmdArgs) {
                try {
                    execFileSync(cmd, cmdArgs, { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf-8' });
                }
                catch (e) {
                    const err = e;
                    throw new Error(`${cmd} ${cmdArgs.slice(0, 1).join(' ')} failed: ${(err.stderr || err.message).trim()}`);
                }
            },
            uuid: defaultUuid,
            now: () => new Date(),
        }, { printOnly, open, ...(dev ? { dev } : {}) });
        process.stdout.write(JSON.stringify(result) + '\n');
    }
    catch (e) {
        die(e instanceof Error ? e.message : String(e));
    }
}
/** The OmniFocus bundles ofo ships (macOS .omnifocusjs bundles), by name. */
const SHIPPED_BUNDLES = { attache: 'Attache.omnifocusjs' };
function cmdBundleInstall(args) {
    let printOnly = false, devSwap = false, target = null, name = null;
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (!a.startsWith('-') && name === null)
            name = a;
        else if (a === '--print')
            printOnly = true;
        else if (a === '--open') { /* the default since 13.10.0; kept so old instructions still work */ }
        else if (a === '--dev-swap')
            devSwap = true;
        else if (a === '--target') {
            target = args[++i] ?? null;
            if (!target)
                die('--target needs a Plug-Ins folder');
        }
        else
            die('Unknown flag: ' + a);
    }
    if (target && !devSwap)
        die('--target only applies to --dev-swap');
    const list = Object.values(SHIPPED_BUNDLES).map(function (f) { return f.replace(/\.omnifocusjs$/, ''); });
    if (name === null) {
        process.stdout.write(JSON.stringify({ success: true, bundles: list, usage: 'ofo bundle install <name> [--print]' }));
        return;
    }
    const file = SHIPPED_BUNDLES[name.replace(/\.omnifocusjs$/i, '').toLowerCase()];
    if (!file)
        die('No bundle named ' + JSON.stringify(name) + '. ofo ships: ' + list.join(', '));
    const bundle = join(ATTACHE_ANALYST_DIR, 'scripts', 'build', file);
    const buildScript = join(ATTACHE_ANALYST_DIR, 'scripts', 'build-attache.sh');
    let source = 'shipped';
    if (!existsSync(bundle)) {
        if (!existsSync(buildScript))
            die('No Attache.omnifocusjs at ' + bundle + ' and no build script to make one.');
        source = 'built';
        if (!printOnly) {
            try {
                execFileSync('bash', [buildScript], { stdio: ['ignore', 'ignore', 'inherit'] });
            }
            catch {
                die('Building the plug-in failed (needs node and tsc); see the output above.');
            }
        }
    }
    const version = readManifest(bundle)?.version ?? null;
    const result = { success: true, bundle, source, version };
    // Installing is opening the bundle: OmniFocus's own dialog places it, or offers Replace when the manifest
    // version is newer than the installed one. ofo reads no Plug-Ins folder and never quits OmniFocus.
    if (!devSwap) {
        result['wouldRun'] = ['open', bundle];
        if (printOnly) {
            result['dryRun'] = true;
            if (source === 'built')
                result['note'] = 'The bundle is not shipped here; a real run builds it first.';
            process.stdout.write(JSON.stringify(result));
            return;
        }
        try {
            execFileSync('open', [bundle]);
        }
        catch {
            die('Could not open ' + bundle);
        }
        delete result['wouldRun'];
        result['next'] = 'In OmniFocus, click Install or Replace (restart OmniFocus if it asks), then run `ofo stats`: pluginVersion must equal pluginSourceVersion.';
        process.stdout.write(JSON.stringify(result));
        return;
    }
    // --dev-swap: a development shortcut for iterating without clicking the dialog each build. Not an install route.
    const dirs = target ? [target] : pluginDirCandidates(homedir());
    let copies = installedCopies(dirs);
    const waiting = attacheCopies(copies).filter(function (c) { return c.placeholder; });
    if (waiting.length > 0) {
        if (printOnly)
            result['placeholders'] = waiting.map(function (c) { return c.path; });
        else {
            for (const c of waiting)
                downloadPlaceholder(c);
            copies = installedCopies(dirs);
        }
    }
    const attache = attacheCopies(copies);
    if (attache.length > 1)
        die('Found ' + attache.length + ' Attache plug-ins, and OmniFocus loads each one: ' +
            attache.map(function (c) { return c.path + ' (' + (c.version ?? 'version unknown') + ')'; }).join('; ') +
            '. Remove the extras in OmniFocus (Automation > Configure), then rerun.');
    const installed = attache[0];
    if (!installed)
        die('--dev-swap needs an installed Attache to replace; install it once with `ofo bundle install Attache`.');
    const pluginsDir = dirname(installed.path);
    const options = { bundle, pluginsDir, backupDir: PLUGIN_BACKUP_DIR, bundleName: basename(installed.path) };
    result['pluginsDir'] = pluginsDir;
    result['backupDir'] = PLUGIN_BACKUP_DIR;
    if (printOnly) {
        result['dryRun'] = true;
        result['steps'] = installPlan(options);
        result['bundleProblems'] = existsSync(bundle) ? bundleProblems(bundle) : ['bundle not built yet'];
        process.stdout.write(JSON.stringify(result));
        return;
    }
    try {
        const done = runInstall(options, REAL_INSTALL_ENV, new Date().toISOString().replace(/[:.]/g, '-'));
        result['installedVersion'] = done.installedVersion;
        result['backup'] = done.backup;
        process.stdout.write(JSON.stringify(result));
    }
    catch (e) {
        process.stdout.write(JSON.stringify({ ...result, success: false, error: e instanceof Error ? e.message : String(e) }));
        process.exit(1);
    }
}
function cmdApi(args) {
    const raw = runActionCapture('ofo-api', args.length ? { filter: args.join(' ') } : {});
    let res;
    try {
        res = JSON.parse(raw);
    }
    catch {
        process.stdout.write(raw);
        process.exit(1);
    }
    if (res.success && typeof res.declarations === 'string') {
        process.stdout.write(res.declarations.endsWith('\n') ? res.declarations : res.declarations + '\n');
        return;
    }
    const unknown = /Unknown action/.test(raw);
    process.stdout.write(JSON.stringify(unknown ? { ...res, hint: 'The installed Attache plug-in is older than this CLI. ' + DEPLOY_HINT } : res));
    process.exit(1);
}
/** Name of the frontmost app (lsappinfo: no permission prompt), or null when it cannot be read. */
function frontmostApp() {
    try {
        const asn = execFileSync('lsappinfo', ['front'], { encoding: 'utf-8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (!asn)
            return null;
        return parseLsappinfoName(execFileSync('lsappinfo', ['info', '-only', 'name', asn], { encoding: 'utf-8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }));
    }
    catch {
        return null;
    }
}
function parseSnapshot(raw) {
    try {
        return JSON.parse(raw);
    }
    catch {
        return { success: false, error: 'OmniFocus answered with something that is not JSON: ' + raw.slice(0, 200) };
    }
}
/**
 * Run an Attache AI action's pipeline headless and print per-batch results as JSON.
 * Read-only; one AppleScript call that waits for the model; goes through the background channel, so the frontmost app must not change (reported).
 */
function cmdAiCheck(args) {
    const req = parseAiCheckArgs(args);
    if (typeof req === 'string')
        die(req);
    const before = frontmostApp();
    const payload = req.schemas ? { schemas: true } : { target: req.target, includeSubfolders: req.includeSubfolders };
    if (req.folder !== undefined)
        payload['folder'] = req.folder;
    if (req.depth !== undefined)
        payload['depth'] = req.depth;
    if (req.project !== undefined)
        payload['project'] = req.project;
    if (transportName() !== 'applescript')
        die('ai-check needs the AppleScript channel (it waits for the model); unset OFO_TRANSPORT.');
    // One call does the whole run: each channel call gets a fresh JavaScript context, so a job cannot outlive its call.
    const snap = parseSnapshot(runActionCapture('ofo-ai-check', payload, req.timeoutMs));
    const frontmost = frontmostReport(before, frontmostApp());
    const v = verdict(snap);
    const unknownAction = /Unknown action: ofo-ai-check/.test(String(snap.error));
    process.stdout.write(JSON.stringify({
        ...snap,
        ...(unknownAction ? { hint: 'The installed Attache plug-in is older than this CLI. ' + DEPLOY_HINT } : {}),
        verdict: v,
        frontmost,
    }, null, 2) + '\n');
    process.exit(v.ok && frontmost.unchanged !== false ? 0 : 1);
}
function cmdClarity(args) {
    let limit = '10';
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--limit')
            limit = args[++i] || '10';
    }
    runAction('ofo-clarity', { limit });
}
function cmdStalled(args) {
    let days = '14';
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--days')
            days = args[++i] || '14';
    }
    runAction('ofo-stalled', { days });
}
function cmdHealth() {
    runAction('ofo-health', {});
}
function helpText() {
    return (`ofo -- OmniFocus CLI via plugin library

Usage: ofo <command> [arguments]

Commands:
  info <id|url>                     Task or project details as JSON (a bare project id gives the project's fields);
                                    doneWhen: the note's 'Done when:' lines; a task also shows children (id, name, taskStatus)
                                    and parent ({id, name} of its action group, null in a project or the inbox)
  complete <id|url> [--await [NAME] [--tag TAG]]
                                    Mark a task as complete. --await first creates a follow-up after it in the same project
                                    (default name "Waiting on reply: <task>", tag @waiting) that links back; if that fails,
                                    nothing is completed
  drop <id|url> [--all] [--force]  Drop single occurrence (--all stops repeating; refuses to
                                    end a project's last action unless --force)
  delete <id|url> [--force]         Delete ONE task for good (its subtasks go too; undo only in OmniFocus). Refuses projects,
                                    folders and tags, and a project's last action when it completes with its last action
                                    unless --force. Prefer drop; ask the user first
  create --name "..." [options]     Create a new task (also accepts stdin)
  update <id|url> [options]         Update task properties
                                    --project takes a project id or exact name (create too);
                                    a name shared by several projects is an error
  move <id|url> [<id|url> ...] (--before <id> | --after <id> | --top | --bottom)
       [--parent <id> | --project <id|name>]
                                    Reorder tasks, or reparent them into an action group.
                                    Several ids move together in the order given.
                                    --before/--after <id>  place next to that task
                                    --top/--bottom         start/end of the container: --parent task,
                                                           --project, else the task's current one
                                    --parent <id> or --project <x> alone = --bottom of it
                                    --before/--after cannot combine with --parent/--project
  search <query> [--project NAME]   Search active tasks by name or note
  similar <name> | --id <id> [--min 0.5] [--limit N]
                                    Active tasks with similar names (word overlap), for duplicates
  list <filter>                     List tasks by filter
  tags                              List all tags as JSON hierarchy
  tags --check-links <file|folder>  Compare the text of omnifocus:///tag/ links in markdown with the live tag names (reads only):
                                    renamed (the ID is live under another name) and missing (no such tag)
  list tagged <tag> [--active-only] [--limit N]   Tasks carrying a tag, grouped by project with progress (uncapped)
  perspectives                      Custom perspective names
  perspective show <name> [--id ID] [--limit N]   A custom perspective's items (evaluates its filter rules)
  perspective rules [name]          Filter rules of one custom perspective, or of all
  perspective set [options]         Set filter rules on a perspective
  dump [--notes] [--limit N]        Full database snapshot (active tasks, projects, perspectives) as JSON
                                    All active tasks by default; --notes adds each task's and project's note; --limit N cuts the
                                    task list and then truncated: true and totalTasks say so.
                                    Project rows carry sequential (boolean), as ofo info does
  sync                              Sync now and wait for the result: once, after a set of changes
  stats                             Counts: inbox, flagged, overdue, projects, tasks, reviewOverdue, plannedToday,
                                    withEstimate; plugin version, with a warning if the installed plug-in is stale
  api [filter]                      TypeScript declarations (argument and return types) from the running OmniFocus (4.9+);
                                    raw text, optional filter matches class names or docs
  ai check --schemas                Compile every AI action's response schema inside OmniFocus (no model call); run after each install
  ai check <action> [--folder <name|id>] [--depth D] [--project <id>] [--no-subfolders] [--timeout S]
                                    Run an Attache AI action's pipeline with no dialogs (read-only, background): per batch
                                    its level, prompt size, error or a summary of the answer. Actions: analyzeHierarchy, weeklyReview, reviewAssist (--project <id>), discoverSystem, dailyReview, monthlyReview, horizonsReview, processInbox, analyzeSelected (--project <id> or the first inbox task)
  bundle install [<name>] [--print] Open a shipped OmniFocus bundle (.omnifocusjs) in OmniFocus: click Install or Replace
                                    (Replace when its manifest version is newer). 'ofo bundle install Attache' installs the
                                    plug-in ofo talks to; no name lists the bundles ofo ships. Reads no Plug-Ins folder, never
                                    quits OmniFocus. --print: show the path, open nothing
  trigger install [--print] [--open] [--dev|--no-dev] Set up the OmniFocus-button and Siri triggers for end of day and the weekly review: copies the launcher stub to
                                    ~/.local/bin/attache-trigger (a different one is backed up; the stub runs the newest Attache's launcher), builds the two Shortcuts ("Attache End of Day",
                                    "Attache Weekly Review") and signs them into ~/Library/Caches/ofo/shortcuts/, then prints the open commands
                                    that import them (one click each in Shortcuts). --open: run them. --print: show the plan, change nothing.
                                    --dev: write ~/.config/attache/trigger.env so the launcher uses THIS ofo (a clone, or a release not yet in
                                    the plugin cache): the Shortcuts can be tested before release. --no-dev removes that line again.
  clarity [--limit N]               Tasks with lowest clarity score (no estimate/tags/project); default limit 10
  projects stalled [--days N]              Active projects with no available next action or not modified in N days (default 14)
  health                            System health: inbox, overdue (with Catch Up metadata), flagged — single call
  completed [--since <date|today>] [--until <date|today>] [--by-tag] [--projects] [--exclude-routine [--exclude-tag NAME]]
                                    Tasks completed since date (before --until, exclusive); --by-tag groups by tag (gtd-coach "what did you accomplish?");
                                    --projects adds the projects completed in the window; --exclude-routine drops tasks and projects tagged Routine🔁 (--exclude-tag NAME, repeatable, overrides).
                                    A bare YYYY-MM-DD is local midnight. Each task carries tags and repeating.
  dropped [--since <date>] [--until <date>] [--exclude-routine [--exclude-tag NAME]]   Tasks and projects dropped in the window (default: last 24h). Only items whose own
                                    dropDate is in the window: tasks dropped via their project or folder are left out.
  end-of-day [--date YYYY-MM-DD] [--json|--markdown|--print] [--write [--create]] [--vault NAME] [--journal NAME] [--exclude-tag NAME]... [--summarize [--keep-summary]] [--agent-summary FILE [--agent-name NAME]]
                                    The day's history for the daily note (default: today, vault Notes). Non-routine tasks completed
                                    (not tagged Routine🔁; --exclude-tag NAME, repeatable, overrides), projects completed, tasks/projects dropped. --json: the record;
                                    --markdown: the Evening Wind Down section; --print (default): the keys and section --write would
                                    leave, merged with the current note. --write: through the archivist's vault-write; keys replaced in
                                    place, section merged (a human Summary, Ran overnight, Needs you tomorrow, Usage are kept), reruns
                                    change nothing. --create: make a missing note the way the Obsidian Journals plugin would: its folder, name and template come from the
                                    plugin's config (--journal NAME or OFO_JOURNAL_DAILY, default ☀️Periodic daily), then the journal key, date fields and
                                    {{date}} variables are filled. Never edits files itself.
                                    --summarize: the Summary callout ("> [!ai]- Summary · by: Apple Foundation Models") gets a headline and up to
                                    three highlights from Apple's on-device model (/usr/bin/fm), prompted from the record only; if fm fails the callout
                                    says "AI unavailable: <error>" and the write still lands. --agent-summary FILE: the caller's own markdown (e.g.
                                    Claude's) goes in the same callout under "> **<NAME>:**" (--agent-name, default agent). With either flag the
                                    callout is replaced as a whole (fm output varies, so a rerun may rewrite it); without them it is kept untouched.
                                    --keep-summary (with --summarize): a Summary that already has real text (not "none yet", not "AI unavailable") is
                                    kept and fm is not asked, so a rerun from the OmniFocus button or Siri writes nothing.
  weekly-review [--week YYYY-Www | --date YYYY-MM-DD] [--json|--print] [--write [--create]] [--vault NAME] [--journal NAME] [--exclude-tag NAME]...
                                    The week's OmniFocus numbers for the weekly note (default: the current ISO week, vault Notes).
                                    Range: the note's journal-start-date..journal-end-date inclusive (else the ISO week Monday..Sunday, said on stderr).
                                    Writes four keys, plus the week's completed tasks as links ("- [Task](omnifocus:///task/ID)") under
                                    "### Closed this week" in "## ✅ Weekly Review" (the section is added when missing; its other text is kept).
                                    Keys: completed_count, dropped_count, projects_dropped_count, projects_completed
                                    ("YYYY-MM-DD · Project"); routine (Routine🔁) work is left out; a key with no source stays absent, a real
                                    zero is 0. --json: the record; --print (default): the keys as --write would leave them, merged with the
                                    note (read-only); --write: through vault-write, keys replaced in place, only Closed this week replaced in the body, reruns change
                                    nothing. --create: make a missing note the way the Obsidian Journals plugin would: folder, name and
                                    template from the plugin's config (--journal NAME or OFO_JOURNAL_WEEKLY, default ☀️Periodic weekly), then the
                                    journal key, the date fields the journal asks for (the Monday, the Sunday) and the {{date}} variables
                                    filled from the week, not from today. Without --create a missing note is an error. Never edits files itself.
  folders [--with-projects]         Folder hierarchy as tree; optionally include projects under each folder
  folder create --name "..." [--parent NAME]     Create a folder (at root or inside a parent)
  folder rename <id|name> --name "..."           Rename a folder
  folder move <id|name> --parent NAME | --root   Reparent a folder (or move to top level)
  projects flagged                  Flagged active projects (id, name, folder, dueDate, taskCount)
  projects on-hold                  Projects whose own status is On Hold (id, name, folder)
  projects neglected [--days N]     Active projects not modified in N days (default 30)
  projects review [--before <ISO>]  Active/onHold projects whose nextReviewDate ≤ before date (default now)
  projects review --load [--weeks N]  Reviews per coming week (default 8) at the current intervals, each repeated at its interval:
                                    weeks:[{week (Monday), n}], overdue, projects, onHold, steadyPerWeek (the load once nothing is late),
                                    noInterval. One read. Overdue ones count in the first week.
  project next <id|name>            The project's next task (first Next/Available in order), compact, with doneWhen
  project tasks <id|name>           The project's remaining tasks in order, with dates (use --brief / --fields)
  project audit <id|name> [--prs]   What no longer matches reality, with a fix when one is safe: finished groups still open,
                                    groups that won't close with their last step, a stale Now, waits on closed tasks, doubled
                                    sections, whose-move tags, approvals without a decision block, duplicate names; --prs asks gh
                                    for merged pull requests. notChecked lists what was skipped. Changes nothing.
  project digest <id|name> [--prs]  What a review needs in one read: review interval and days since the last review, open count by status,
                                    the next step (or noNext), groups with their next step, tasks untouched for a year (age as data, not a
                                    finding), the open tasks oldest-idle first (capped, tasksTruncated says so), and the audit's findings.
                                    Changes nothing.
  project mark-reviewed <id> [--date <ISO>]  Mark project as reviewed (sets lastReviewDate; advances nextReviewDate)
  project create --name "..." (--folder NAME | --root) [--sequential|--parallel] [--note] [--due] [--defer] [--review-every N <unit>]
  project create --template <id|name> [--fill "NAME=value" ...] [--folder NAME | --root]
                                    Copy a template project: fills its « » names, uses its $FOLDER= line unless --folder or --root is given,
                                    and starts it active with a fresh review date. A missing name is an error that lists it;
                                    names used only in tasks may stay and come back as unfilled
  project update <id> [--name|--note|--note-append|--note-section NAME --text TEXT [--create]|--plain-note|--force|--status|--folder|--root|--create-missing|--due|--defer|--sequential|--parallel|--flagged|--unflag|
                    --single-actions|--not-single-actions|--review-every N <days|weeks|months|years>|--next-review YYYY-MM-DD]
                                    --next-review staggers reviews (set it after the interval)
                                    Status values: active | onHold | completed | dropped
                                    --complete-with-last-action: the project completes when its last action does (info shows completeWithLastAction)
                                    --note-append adds to the project's note, keeping its rich text
                                    --note-section NAME --text TEXT rewrites only the NAME: section of the note in place (links and bold elsewhere stay);
                                    --create appends the section when the note has none
                                    --force changes the note even though the project is selected in OmniFocus
                                    --root moves the project to top level; --create-missing auto-creates a missing --folder
  system-map [flags]                Inspect or refresh the Attache System Map (per D7.2 schema v1).
                                    Flags: --show (human summary), --json (raw JSON, default),
                                           --roles (JSON: the current tag name of each role),
                                           --refresh [--depth quick|full] (re-discover + write to task note),
                                           --drift-check (returns {stale, reasons, ageDays}),
                                           --validate (check against schema v1 required fields),
                                           --set <key>=<tag id, link or name> (repeatable; stores the tag's ID; --refresh keeps it).
                                    Tag roles: feedbackTag, agentTag, reviewTag, actionTag, waitingTag. Any tag argument takes @feedback,
                                    @agent, @review or @waiting: ofo swaps in the tag ID the System Map holds for the role.
                                    A role the map lacks is an error naming the --set command that fixes it.
                                    Env: ATTACHE_MAP_MAX_AGE_DAYS (default 30) — drift-check age threshold.
  help                              Show this help

Filters for 'list':
  inbox                      Inbox tasks
  flagged                    Flagged active tasks
  today                      Due today, flagged, or planned today
  overdue                    Past due date
  due-soon [N]               Due in next N days (default 7)
  deferred-soon [N]          Active tasks whose defer date falls in the next N days (default 7), soonest first
  tagged <tag> [--active-only] [--limit N]   Tasks carrying a tag, grouped by project
  waiting-for [--tag NAME] [--days N]  Tasks tagged as Waiting For. If --tag omitted,
                             resolves from SystemMap.conventions.waitingTag (D7.5).
  someday-maybe [--tag NAME] [--folder NAME]  Tasks in Someday/Maybe tag or folder.
                             If both omitted, resolves from SystemMap.conventions.{somedayTag,somedayFolder}.

Output options (any read verb):
  --fields a,b,c            Keep only these keys on each listed item (and on info's task/project)
  --brief                   Keep id, name, status (taskStatus|status), project, flagged (audit findings: rule, id, name)
  --only-flagged            Keep flagged items
  --only-tag NAME           Keep items carrying this tag
  --only-status next,available   Keep items with one of these statuses
  --timeout S               Seconds to wait for OmniFocus (default 15; 60 for tagged, list, dump, search, perspective, projects, completed, dropped, next, similar)

Create options:
  --name "Task name"        Task name (required)
  --project "Project"       Target project (ignored if --parent given)
  --parent <id|url>         Nest under an existing task (becomes action-group child)
  --top | --bottom          First or last in the parent, project or inbox (default: last)
  --before <id> | --after <id>  Next to that task, in its container (not with --parent/--project)
                            With a placement flag the reply has order: the sibling order
  --tags "tag1,tag2"        Comma-separated tags
  --due YYYY-MM-DD          Due date
  --defer YYYY-MM-DD        Defer date
  --note "Note text"        Task note (template notes get bold labels in OmniFocus)
  --plain-note              Write the note as plain text
  --flagged                 Flag the task
  --estimate N              Estimated minutes
  --planned-date YYYY-MM-DD Planned date (Forecast scheduling)
  --repeat RRULE [--repeat-type T] [--anchor A] [--catch-up|--no-catch-up]   Repeat, as in update (applied right after create)

Update options:
  --name "New name"         Change task name
  --due YYYY-MM-DD|clear    Set or clear due date
  --defer YYYY-MM-DD|clear  Set or clear defer date
  --tags "tag1,tag2"        Replace all tags
  --flagged                 Flag the task
  --unflag                  Clear the flag
  --add-tag NAME            Add a tag (repeatable); --remove-tag NAME removes one
  --capture <shortcut>      Add a capture tag: question, discontent, decide, routine, evening
  --sequential              Make this task's children run sequentially (action group)
  --parallel                Make this task's children run in parallel
  --complete-with-last-action | --no-complete-with-last-action
                            A task with children completes when its last child does (or not)
  --note "Note text"        Set task note (template notes get bold labels; --note-append keeps the style)
  --plain-note              Write --note/--note-append as plain text
  --note-section NAME --text TEXT [--create]  Rewrite only the NAME: section (Now, Next, ...) of the note in place;
                            --create appends it when missing; errors if absent or repeated
  --force                   Change the note even though the item is selected in OmniFocus or is an open approval.
                            Only when the user asked for the edit; without it ofo refuses and changes nothing
  --estimate N              Set estimated minutes
  --planned-date YYYY-MM-DD|clear  Set or clear planned date
  --repeat RRULE|clear      Set or clear the repeat (e.g. FREQ=DAILY, FREQ=WEEKLY;INTERVAL=2)
  --repeat-type T           Regularly | FromCompletion | None (default: keep current)
  --anchor A                DeferDate | DueDate | PlannedDate (default: keep current; a new
                            repeat uses DeferDate when the task has no due date)
  --catch-up | --no-catch-up  Skip missed occurrences when resolving

Tag arguments (--tags, --add-tag, --remove-tag, tag --add/--remove, list tagged, --tag) take a tag ID, an
  omnifocus:///tag/ link or a name. Prefer the ID: names change. An unknown tag is an error.

Exit codes:
  0 ok; 1 error; 75 a write (create, update, move, complete, drop, delete, tag, project create/update)
  got no answer from OmniFocus in time: the outcome is unknown, the write may still land.
  Run ofo search before retrying. Reads that time out exit 1.

Stdin support (create):
  echo "Task name" | ofo create              Plain text: first line = name, rest = note
  echo '{"name":"X"}' | ofo create           JSON object with task fields
  echo '[{"name":"A"},...]' | ofo create     JSON array for batch creation
  Flags (--project, --parent, --tags) merge with stdin; --name overrides stdin name
  Build an action group: feed N items with the same --parent <id>, then
    ofo update <parent-id> --sequential

Perspective-configure options:
  --name "Name"             Perspective to configure (by name)
  --id "ID"                 Perspective to configure (by ID)
  --rules '[...]'           JSON array of filter rule objects
  --aggregation all|any|none  Filter aggregation mode

Completed-today options:
  --markdown                Output as markdown (default: JSON)
  --exclude-routine         Drop tasks carrying the tag NAME (tag only: a repeat rule alone is not routine)
  --exclude-tag NAME        Tag marking routine work for --exclude-routine (default Routine🔁; repeatable on completed, dropped, end-of-day)
  Queries "Completed Today" perspective, excludes Routine🔁,
  categorizes by Question❓, Discontent⁉️, Decide😤 tags.
  Markdown of the day: ofo end-of-day --markdown

URL handling:
  All commands accept omnifocus:// URLs:
    ofo info omnifocus:///task/abc123
    ofo complete omnifocus:///project/def456

Prerequisites:
  - OmniFocus must be running
  - The Attache bundle must be installed in OmniFocus (ofo bundle install Attache)
  - First command triggers a one-time approval dialog
`);
}
function cmdHelp() { process.stdout.write(helpText()); }
/** `ofo <verb> [sub] --help`: only that verb's lines (the full help when nothing matches). */
function cmdVerbHelp(verb, args) {
    const sub = args[0] && !args[0].startsWith('-') ? args[0] : undefined;
    const text = (sub && helpFor(helpText(), verb, sub)) || helpFor(helpText(), verb) || helpText();
    process.stdout.write(text.endsWith('\n') ? text : text + '\n');
}
// --- Main ---
// --- D7.3 — System Map CLI ---
const ATTACHE_PLUGIN_ID = 'com.totallytools.omnifocus.attache';
const SYSTEM_MAP_TASK_NAME = 'Attache System Map';
/** Where ofo remembers the map task's ID: listing every task to find it by name takes seconds, fetching by ID a millisecond. */
const MAP_ID_FILE = join(process.env['XDG_CACHE_HOME'] || join(homedir(), '.cache'), 'attache', 'system-map-task-id');
/** JS (inside OmniFocus): the map's task in an array, or an empty one. A remembered ID counts only if the name still matches. */
function findMapJs() {
    let id = '';
    try {
        id = readFileSync(MAP_ID_FILE, 'utf-8').trim();
    }
    catch { /* not remembered yet */ }
    const name = JSON.stringify(SYSTEM_MAP_TASK_NAME);
    return `(() => { const t = Task.byIdentifier(${JSON.stringify(id)}); return t && t.name === ${name} ? [t] : flattenedTasks.filter(x => x.name === ${name}); })()`;
}
function rememberMapId(id) {
    if (typeof id !== 'string')
        return;
    try {
        mkdirSync(dirname(MAP_ID_FILE), { recursive: true });
        writeFileSync(MAP_ID_FILE, id);
    }
    catch { /* only a speed-up */ }
}
const EXPECTED_SCHEMA_VERSION = 1;
const DEFAULT_MAX_AGE_DAYS = 30;
/**
 * Run an inline omnijs-run script and return its pasteboard output.
 * Same polling pattern as runAction() but takes the script body inline
 * (not the ofo-stub.js). Used for system-map operations that cross
 * libraries (ofoCore + systemDiscovery).
 */
function runInlineScript(scriptBody) {
    try {
        return transport({ urlScript: scriptBody, returnScript: buildInlineScript(scriptBody) });
    }
    catch (e) {
        die((e instanceof Error ? e.message : String(e)) + ' (system-map)');
    }
}
/** Write the map into the System Map task's note, creating the task when missing. */
function writeSystemMap(map) {
    const script = `(() => {
  const existing = ${findMapJs()};
  let task;
  if (existing.length > 0) { task = existing[0]; } else { task = new Task(${JSON.stringify(SYSTEM_MAP_TASK_NAME)}, inbox.ending); }
  task.note = ${JSON.stringify(JSON.stringify(map))};
  Pasteboard.general.string = JSON.stringify({success:true, taskId: task.id.primaryKey});
})()`;
    const r = JSON.parse(runInlineScript(script));
    if (!r.success)
        die(r.error ?? 'Could not write the System Map');
    return { taskId: r.taskId };
}
/** JS (inside OmniFocus): a tag by ID, omnifocus:///tag/ link or name; same rule as ofo-core's resolveTag. */
const FIND_TAG_JS = `const findTag = (ref) => { const id = String(ref).replace(/^omnifocus:\\/\\/\\/tag\\//, ''); return Tag.byIdentifier(id) || flattenedTags.byName(id) || null; };`;
/** ofo system-map --set key=<tag id, link or name>: store the tag's ID as that role's tag. */
function setRoles(sets) {
    const script = `(() => {
  ${FIND_TAG_JS}
  const refs = ${JSON.stringify(sets)};
  const tags = {};
  for (const k of Object.keys(refs)) { const t = findTag(refs[k]); tags[k] = t ? { id: t.id.primaryKey, name: t.name } : null; }
  const tasks = ${findMapJs()};
  Pasteboard.general.string = JSON.stringify({success:true, note: tasks.length > 0 ? (tasks[0].note || "{}") : null, tags: tags});
})()`;
    const r = JSON.parse(runInlineScript(script));
    for (const [k, ref] of Object.entries(sets))
        if (!r.tags[k])
            die('Tag not found: ' + ref + ' (for ' + k + ')');
    if (r.note === null)
        die('System Map not found; run: ofo system-map --refresh, then repeat --set');
    let map;
    try {
        map = JSON.parse(r.note);
    }
    catch {
        die('System Map task note is not valid JSON. Run: ofo system-map --refresh');
    }
    const ids = {};
    for (const k of Object.keys(sets))
        ids[k] = r.tags[k].id;
    const updated = applySet(map, ids);
    writeSystemMap(updated);
    process.stdout.write(JSON.stringify({ success: true, set: Object.fromEntries(Object.keys(sets).map(k => [k, r.tags[k]])) }) + '\n');
}
function cmdSystemMap(args) {
    let mode = 'json';
    let depth = 'full';
    const sets = {};
    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--show':
                mode = 'show';
                break;
            case '--refresh':
                mode = 'refresh';
                break;
            case '--drift-check':
                mode = 'drift-check';
                break;
            case '--validate':
                mode = 'validate';
                break;
            case '--json':
                mode = 'json';
                break;
            case '--roles':
                mode = 'roles';
                break;
            case '--depth':
                depth = args[++i] || 'full';
                break;
            case '--set': {
                const pair = args[++i] || '';
                const eq = pair.indexOf('=');
                const key = pair.slice(0, eq), value = pair.slice(eq + 1);
                if (eq < 1 || !value)
                    die('--set needs <key>=<tag id, link or name>. Keys: ' + ROLE_KEYS.join(', '));
                if (!ROLE_KEYS.includes(key))
                    die('Unknown System Map key: ' + key + '. Keys: ' + ROLE_KEYS.join(', '));
                sets[key] = value;
                mode = 'set';
                break;
            }
            default: die('Unknown flag: ' + args[i] + '. Usage: ofo system-map [--show|--refresh|--drift-check|--validate|--json|--roles|--set key=tag] [--depth quick|full]');
        }
    }
    if (mode === 'set') {
        setRoles(sets);
        return;
    }
    if (mode === 'refresh') {
        // Discover in OmniFocus, merge the keys the user set (--set) from the old note, then write the note.
        const script = `(() => {
  const p = PlugIn.find(${JSON.stringify(ATTACHE_PLUGIN_ID)});
  if (!p) { Pasteboard.general.string = JSON.stringify({success:false, error:"Attache plugin not installed"}); return; }
  const lib = p.library("systemDiscovery");
  if (!lib) { Pasteboard.general.string = JSON.stringify({success:false, error:"systemDiscovery library not found in the Attache bundle (run: ofo bundle install Attache)"}); return; }
  let map;
  try { map = lib.discoverSystem({depth: ${JSON.stringify(depth)}}); }
  catch (e) { Pasteboard.general.string = JSON.stringify({success:false, error:"discoverSystem threw: " + String(e)}); return; }
  const existing = ${findMapJs()};
  Pasteboard.general.string = JSON.stringify({success:true, map: map, oldNote: existing.length > 0 ? (existing[0].note || null) : null});
})()`;
        const found = JSON.parse(runInlineScript(script));
        if (!found.success) {
            process.stdout.write(JSON.stringify(found));
            process.exit(1);
        }
        let oldMap = null;
        try {
            oldMap = found.oldNote ? JSON.parse(found.oldNote) : null;
        }
        catch { /* unreadable old note: nothing to keep */ }
        const map = mergeUserSet(oldMap, found.map);
        const written = writeSystemMap(map);
        process.stdout.write(JSON.stringify({ success: true, refreshed: true, taskId: written.taskId, schemaVersion: map.schemaVersion, generatedAt: map.generatedAt, discoveryMode: map.discoveryMode, conventions: map.conventions, durationModel: map.durationModel }));
        return;
    }
    // For show/drift-check/validate/json: first read the map from the task note.
    const readScript = `(() => {
  const tasks = ${findMapJs()};
  if (tasks.length === 0) { Pasteboard.general.string = JSON.stringify({success:false, error:"System Map not found. Run: ofo system-map --refresh"}); return; }
  const task = tasks[0];
  const note = task.note || "{}";
  // Also collect live counts for drift detection
  const liveTagCount = flattenedTags.length;
  const liveTopLevelFolderCount = folders.length;
  // Role tags: the current name of each tag a role points to (null when the tag is gone)
  ${FIND_TAG_JS}
  const roleNames = {};
  try {
    const c = JSON.parse(note).conventions || {};
    for (const k of ${JSON.stringify(ROLE_KEYS)}) { if (c[k]) { const t = findTag(c[k]); roleNames[k] = t ? t.name : null; } }
  } catch (e) {}
  Pasteboard.general.string = JSON.stringify({success:true, note: note, liveTagCount: liveTagCount, liveTopLevelFolderCount: liveTopLevelFolderCount, taskId: task.id.primaryKey, roleNames: roleNames});
})()`;
    const readResult = runInlineScript(readScript);
    let readData;
    try {
        readData = JSON.parse(readResult);
    }
    catch {
        die('Failed to parse OmniFocus response: ' + readResult.slice(0, 200));
    }
    if (!readData.success) {
        process.stdout.write(readResult);
        process.exit(1);
    }
    rememberMapId(readData.taskId);
    if (mode === 'roles') {
        process.stdout.write(JSON.stringify(readData.roleNames) + '\n');
        return;
    }
    let map;
    try {
        map = JSON.parse(readData.note);
    }
    catch {
        process.stdout.write(JSON.stringify({ success: false, error: 'System Map task note is not valid JSON. Run: ofo system-map --refresh' }));
        process.exit(1);
    }
    if (mode === 'json' || mode === 'show') {
        if (mode === 'json') {
            process.stdout.write(JSON.stringify(map, null, 2));
            return;
        }
        // Human-readable summary
        const ageDays = map.generatedAt
            ? Math.floor((Date.parse(new Date().toISOString()) - Date.parse(map.generatedAt)) / 86400000)
            : '?';
        const lines = [
            'Attache System Map',
            '==================',
            `Schema version:    ${map.schemaVersion ?? '(legacy, pre-D7.2)'}`,
            `Attache version:   ${map.attacheVersion ?? '?'}`,
            `Generated at:      ${map.generatedAt ?? map.discoveredAt ?? '?'} (${ageDays} days ago)`,
            `Discovery mode:    ${map.discoveryMode ?? '?'} (depth: ${map.discoveryDepth ?? map.discoveryMode ?? '?'})`,
            `Duration model:    ${map.durationModel ?? '?'}`,
            '',
            'Tag roles (use @feedback, @agent, @review, @action, @waiting; set with: ofo system-map --set <key>=<tag>):',
            ...ROLE_KEYS.map(k => {
                const v = map.conventions?.[k];
                const name = readData.roleNames?.[k];
                return `  ${(k + ':').padEnd(14)}${v ? v + (name ? ` (${name})` : ' (tag not found)') : '(none)'}`;
            }),
            '',
            'Conventions:',
            `  waitingTag:        ${map.conventions?.waitingTag ?? '(none)'}`,
            `  somedayTag:        ${map.conventions?.somedayTag ?? '(none)'}`,
            `  somedayFolder:     ${map.conventions?.somedayFolder ?? '(none)'}`,
            `  waitingForFolder:  ${map.conventions?.waitingForFolder ?? '(none)'}`,
            `  defaultContextTag: ${map.conventions?.defaultContextTag ?? '(none)'}`,
            '',
            `Folders: ${map.structure?.totalFolders ?? '?'} total, ${map.structure?.topLevelFolders?.length ?? '?'} top-level`,
            `Projects: ${map.projects?.total ?? '?'} (${map.projects?.active ?? '?'} active, ${map.projects?.stalled ?? '?'} stalled)`,
            map.tasks ? `Tasks: ${map.tasks.active ?? '?'} active (${map.tasks.inInbox ?? '?'} in inbox)` : 'Tasks: (quick mode, no task data)',
            `Tags: ${map.tags?.totalTags ?? '?'} total (${map.tags?.taxonomyStyle ?? '?'})`,
        ];
        process.stdout.write(lines.join('\n') + '\n');
        return;
    }
    if (mode === 'validate') {
        const errors = [];
        if (map.schemaVersion !== EXPECTED_SCHEMA_VERSION) {
            errors.push(`schemaVersion: expected ${EXPECTED_SCHEMA_VERSION}, got ${map.schemaVersion}`);
        }
        const requiredTopLevel = ['attacheVersion', 'generatedAt', 'discoveryMode', 'discoveryDepth', 'conventions', 'tags', 'structure', 'projects'];
        for (const field of requiredTopLevel) {
            if (!(field in map))
                errors.push(`missing required field: ${field}`);
        }
        if (map.conventions) {
            const reqConventions = ['waitingTag', 'somedayTag', 'somedayFolder', 'waitingForFolder', 'defaultContextTag'];
            for (const c of reqConventions) {
                if (!(c in map.conventions))
                    errors.push(`missing required field: conventions.${c}`);
            }
        }
        if (errors.length === 0) {
            process.stdout.write(JSON.stringify({ valid: true, schemaVersion: map.schemaVersion }) + '\n');
            return;
        }
        process.stdout.write(JSON.stringify({ valid: false, errors }) + '\n');
        process.exit(1);
    }
    if (mode === 'drift-check') {
        const maxAgeDays = parseInt(process.env['ATTACHE_MAP_MAX_AGE_DAYS'] || String(DEFAULT_MAX_AGE_DAYS), 10);
        const reasons = [];
        if (map.schemaVersion !== EXPECTED_SCHEMA_VERSION) {
            reasons.push(`schema-stale: map v${map.schemaVersion}, current schema v${EXPECTED_SCHEMA_VERSION}`);
        }
        const generatedAt = map.generatedAt || map.discoveredAt;
        let ageDays = 0;
        if (generatedAt) {
            ageDays = Math.floor((Date.parse(new Date().toISOString()) - Date.parse(generatedAt)) / 86400000);
            if (ageDays > maxAgeDays)
                reasons.push(`age-stale: refreshed ${ageDays} days ago (threshold ${maxAgeDays}d)`);
        }
        // Tag-count delta: sum of all tags.categories.* arrays vs current flattenedTags.length
        let mapTagCount = 0;
        if (map.tags?.categories) {
            for (const cat of Object.values(map.tags.categories)) {
                if (Array.isArray(cat))
                    mapTagCount += cat.length;
            }
        }
        const tagDelta = Math.abs(readData.liveTagCount - mapTagCount);
        const tagDeltaPct = mapTagCount > 0 ? (tagDelta / mapTagCount) * 100 : 0;
        if (tagDeltaPct > 10) {
            reasons.push(`tag-drift: ${tagDelta} tags difference (${tagDeltaPct.toFixed(1)}% drift)`);
        }
        // Folder-count delta
        const mapFolderCount = map.structure?.topLevelFolders?.length ?? 0;
        const folderDelta = Math.abs(readData.liveTopLevelFolderCount - mapFolderCount);
        const folderDeltaPct = mapFolderCount > 0 ? (folderDelta / mapFolderCount) * 100 : 0;
        if (folderDeltaPct > 10) {
            reasons.push(`folder-drift: top-level folder count changed (${folderDelta} difference)`);
        }
        // Broken convention check (rough — checks if convention tag/folder name still exists)
        // Note: full check requires another roundtrip; the live counts already give a strong signal.
        process.stdout.write(JSON.stringify({
            stale: reasons.length > 0,
            reasons,
            lastRefresh: generatedAt,
            ageDays,
        }, null, 2) + '\n');
        return;
    }
}
// --- D6.3 — Projects, project, completed, folders ---
/** `ofo project create --template <id|name>`: takes only its own flags, so nothing given is silently ignored. */
function cmdProjectFromTemplate(args) {
    let template = '', folder = '';
    let root = false;
    const values = {};
    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--template':
                template = args[++i] || '';
                break;
            case '--folder':
                folder = args[++i] || '';
                break;
            case '--root':
                root = true;
                break;
            case '--fill': {
                const pair = args[++i] || '';
                const eq = pair.indexOf('=');
                if (eq < 1)
                    die('--fill needs "NAME=value"');
                values[pair.slice(0, eq)] = pair.slice(eq + 1);
                break;
            }
            default: die('Unknown flag with --template: ' + args[i]);
        }
    }
    if (!template)
        die('Usage: ofo project create --template <id|name> [--fill "NAME=value" ...] [--folder NAME | --root]');
    if (folder && root)
        die('Give --folder or --root, not both.');
    runAction('ofo-project-from-template', { template: parseOmniFocusUrl(template), values, ...(folder ? { folder } : {}), ...(root ? { root } : {}) });
}
/** `ofo projects review --load [--weeks N]`: reviews per coming week at the current intervals. One read, changes nothing. */
function cmdReviewLoad(weeks) {
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52)
        die('--weeks takes a whole number from 1 to 52.');
    const far = new Date();
    far.setFullYear(far.getFullYear() + 10);
    const raw = runActionCapture('ofo-list-projects-for-review', { beforeDate: far.toISOString() });
    let res;
    try {
        res = JSON.parse(raw);
    }
    catch {
        process.stdout.write(raw);
        process.exit(1);
    }
    if (!res.success) {
        emit(withPluginHint(raw));
        process.exit(1);
    }
    const load = reviewLoad(res.projects ?? [], new Date().toISOString(), weeks);
    emit({ success: true, ...load, truncated: !!res.truncated,
        notChecked: ['projects with no next review date are not listed by OmniFocus, so they are not counted', 'each review is assumed done on its date; a late one shifts the weeks after it'] });
}
function cmdProjects(args) {
    const sub = args[0];
    if (!sub)
        die('Usage: ofo projects <subcommand> — try: flagged, neglected, on-hold, review');
    if (sub === 'flagged') {
        const raw = runActionCapture('ofo-dump', {});
        let dump;
        try {
            dump = JSON.parse(raw);
        }
        catch {
            process.stdout.write(raw);
            return;
        }
        emit(flaggedProjects(dump));
        return;
    }
    if (sub === 'neglected') {
        let days = 30;
        for (let i = 1; i < args.length; i++) {
            if (args[i] === '--days')
                days = parseInt(args[++i] || '30', 10);
        }
        runAction('ofo-list-neglected-projects', { daysSinceModified: days });
        return;
    }
    if (sub === 'on-hold') {
        runAction('ofo-list-on-hold-projects', {});
        return;
    }
    if (sub === 'review') {
        let before = null, load = false, weeks = 8;
        for (let i = 1; i < args.length; i++) {
            if (args[i] === '--before')
                before = args[++i] || null;
            else if (args[i] === '--load')
                load = true;
            else if (args[i] === '--weeks')
                weeks = parseInt(args[++i] || '', 10);
        }
        if (load) {
            cmdReviewLoad(weeks);
            return;
        }
        const payload = {};
        if (before)
            payload['beforeDate'] = before;
        runAction('ofo-list-projects-for-review', payload);
        return;
    }
    die('Unknown projects subcommand: ' + sub + ' (try: flagged, neglected, on-hold, review)');
}
/**
 * `ofo project next <id|name>` (#300 P2): the project's next task, compact, with its Done when lines.
 * A project id is resolved to its name (search filters by name); the project's own root task is skipped.
 */
function cmdProjectNext(args) {
    const { id, name, tasks } = projectTasks(args, 'next');
    const task = nextTask(tasks, id, name);
    emit({ success: true, project: { id, name }, task, ...(task ? {} : { note: 'No Next or Available task: the project is finished or blocked.' }) });
}
/** `ofo project tasks <id|name>` (#300): the project's remaining tasks in outline order, without its root task. */
function cmdProjectTasks(args) {
    const { id, name, tasks } = projectTasks(args, 'tasks');
    const own = tasks.filter(function (t) { return id ? t['id'] !== id : !(t['name'] === name && String(t['taskStatus']).toLowerCase() === 'blocked'); });
    emit({ success: true, project: { id, name }, count: own.length, tasks: own });
}
/** gh's view of each linked pull request; null when gh is missing, logged out or can't see it. */
function pullStates(urls) {
    const out = {};
    for (const url of urls) {
        try {
            out[url] = execFileSync('gh', ['pr', 'view', url, '--json', 'state', '--jq', '.state'], { encoding: 'utf-8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
        }
        catch {
            out[url] = null;
        }
    }
    return out;
}
/** `ofo project audit <id|name> [--prs]`: what in the project no longer matches reality. Changes nothing. */
function cmdProjectAudit(args) {
    const prs = args.includes('--prs');
    const ref = args.filter(function (a) { return a !== '--prs'; }).join(' ').trim();
    if (!ref)
        die('Usage: ofo project audit <id|name> [--prs]');
    const raw = runActionCapture('ofo-project-facts', { id: parseOmniFocusUrl(ref) }, TIMEOUT_MS ?? 60_000);
    let facts;
    try {
        facts = JSON.parse(raw);
    }
    catch {
        process.stdout.write(raw);
        process.exit(1);
    }
    if (!facts.success) {
        emit(withPluginHint(raw));
        process.exit(1);
    }
    const open = facts.tasks.filter((t) => t.state === 'open');
    const states = prs ? pullStates([...new Set(open.flatMap((t) => prLinks(t.note)))]) : undefined;
    const audit = auditProject(facts, states ? { prStates: states } : {});
    emit({ success: true, project: { id: facts.project.id, name: facts.project.name }, checked: audit.checked, count: audit.findings.length, findings: audit.findings, notChecked: audit.notChecked });
}
/** `ofo project digest <id|name> [--prs]`: the reads a project review needs in one answer (info, tasks, audit). Changes nothing. */
function cmdProjectDigest(args) {
    const prs = args.includes('--prs');
    const ref = args.filter(function (a) { return a !== '--prs'; }).join(' ').trim();
    if (!ref)
        die('Usage: ofo project digest <id|name> [--prs]');
    const parse = function (raw) {
        try {
            return JSON.parse(raw);
        }
        catch {
            process.stdout.write(raw);
            process.exit(1);
        }
    };
    const info = parse(runActionCapture('ofo-info', { id: parseOmniFocusUrl(ref), type: 'project' }));
    if (!info.success || !info.project) {
        emit(withPluginHint(JSON.stringify(info)));
        process.exit(1);
    }
    const facts = parse(runActionCapture('ofo-project-facts', { id: info.project.id }, TIMEOUT_MS ?? 60_000));
    if (!facts.success) {
        emit(withPluginHint(JSON.stringify(facts)));
        process.exit(1);
    }
    const found = parse(runActionCapture('ofo-search', { query: '', project: info.project.name, limit: 1000 }));
    const open = facts.tasks.filter((t) => t.state === 'open');
    const states = prs ? pullStates([...new Set(open.flatMap((t) => prLinks(t.note)))]) : undefined;
    emit({ success: true, ...digestProject({ info: info.project, rows: (found.tasks ?? []).filter(function (t) { return t.id !== info.project.id; }), facts: facts.tasks, audit: auditProject(facts, states ? { prStates: states } : {}), nowIso: new Date().toISOString() }) });
}
/** Resolve a project id or exact name and return its tasks (search filters by name; an id is looked up first). */
function projectTasks(args, verb) {
    const ref = args.join(' ').trim();
    if (!ref)
        die('Usage: ofo project ' + verb + ' <id|name>');
    let id = null, name = ref;
    try {
        const p = JSON.parse(runActionCapture('ofo-info', { id: parseOmniFocusUrl(ref), type: 'project' }));
        if (p.success && p.project) {
            id = p.project.id;
            name = p.project.name;
        }
    }
    catch { /* a name, not an id */ }
    const raw = runActionCapture('ofo-search', { query: '', project: name, limit: 1000 });
    let res;
    try {
        res = JSON.parse(raw);
    }
    catch {
        process.stdout.write(raw);
        process.exit(1);
    }
    if (!res.success) {
        emit(raw);
        process.exit(1);
    }
    const tasks = res.tasks ?? [];
    if (tasks.length === 0)
        die('No project named ' + JSON.stringify(name) + ' (or it has no tasks). Names are exact; ids work too.');
    return { id, name, tasks };
}
/** `ofo perspectives`: custom perspective names (from the rules every custom perspective has). */
function cmdPerspectives() {
    const raw = runActionCapture('ofo-perspective-rules', {});
    let res;
    try {
        res = JSON.parse(raw);
    }
    catch {
        process.stdout.write(raw);
        process.exit(1);
    }
    if (!res.success) {
        emit(raw);
        process.exit(1);
    }
    const names = Object.keys(res.rules ?? {}).sort(function (a, b) { return a.localeCompare(b); });
    emit({ success: true, count: names.length, perspectives: names.map(function (n) { return { name: n }; }) });
}
function cmdProject(args) {
    const sub = args[0];
    if (!sub)
        die('Usage: ofo project <subcommand> [args] — try: next <id|name>, create, update <id>, mark-reviewed <id>');
    if (sub === 'next') {
        cmdProjectNext(args.slice(1));
        return;
    }
    if (sub === 'tasks') {
        cmdProjectTasks(args.slice(1));
        return;
    }
    if (sub === 'audit') {
        cmdProjectAudit(args.slice(1));
        return;
    }
    if (sub === 'digest') {
        cmdProjectDigest(args.slice(1));
        return;
    }
    if (sub === 'review') {
        const id = args[1];
        if (!id)
            die('Usage: ofo project mark-reviewed <id> [--date <ISO>]');
        let date = null;
        for (let i = 2; i < args.length; i++) {
            if (args[i] === '--date')
                date = args[++i] || null;
        }
        const payload = { id: parseOmniFocusUrl(id) };
        if (date)
            payload['reviewDate'] = date;
        runAction('ofo-mark-project-reviewed', payload);
        return;
    }
    if (sub === 'create') {
        if (args.includes('--template')) {
            cmdProjectFromTemplate(args.slice(1));
            return;
        }
        let name = '', folder = '', note = '', due = '', defer_ = '';
        let sequential;
        let flagged = false;
        let createMissing = false;
        let root = false;
        let reviewIntervalSteps = 0;
        let reviewIntervalUnit = 'weeks';
        for (let i = 1; i < args.length; i++) {
            switch (args[i]) {
                case '--name':
                    name = args[++i] || '';
                    break;
                case '--folder':
                    folder = args[++i] || '';
                    break;
                case '--note':
                    note = args[++i] || '';
                    break;
                case '--due':
                    due = args[++i] || '';
                    break;
                case '--defer':
                    defer_ = args[++i] || '';
                    break;
                case '--sequential':
                    sequential = true;
                    break;
                case '--parallel':
                    sequential = false;
                    break;
                case '--flagged':
                    flagged = true;
                    break;
                case '--create-missing':
                    createMissing = true;
                    break;
                case '--root':
                    root = true;
                    break;
                case '--review-every': {
                    // Format: "--review-every 1 week" or "--review-every 7 days"
                    reviewIntervalSteps = parseInt(args[++i] || '0', 10);
                    reviewIntervalUnit = args[++i] || 'weeks';
                    break;
                }
                default: die('Unknown flag: ' + args[i]);
            }
        }
        if (!name)
            die('--name is required');
        if (!folder === !root)
            die('Give --folder NAME (where the project goes) or --root (top level), exactly one.');
        const payload = { name };
        if (folder)
            payload['folder'] = folder;
        if (note)
            payload['note'] = note;
        if (due)
            payload['due'] = due;
        if (defer_)
            payload['defer'] = defer_;
        if (sequential !== undefined)
            payload['sequential'] = sequential;
        if (flagged)
            payload['flagged'] = true;
        if (createMissing)
            payload['createMissing'] = true;
        if (reviewIntervalSteps > 0)
            payload['reviewInterval'] = { steps: reviewIntervalSteps, unit: reviewIntervalUnit };
        runAction('ofo-create-project', payload);
        return;
    }
    if (sub === 'update') {
        const id = args[1];
        if (!id)
            die('Usage: ofo project update <id> [flags]');
        const payload = { id: parseOmniFocusUrl(id) };
        for (let i = 2; i < args.length; i++) {
            switch (args[i]) {
                case '--name':
                    payload['name'] = args[++i] || '';
                    break;
                case '--note':
                    payload['note'] = args[++i] || '';
                    break;
                case '--note-append':
                    payload['noteAppend'] = args[++i] || '';
                    break;
                case '--plain-note':
                    payload['plainNote'] = true;
                    break;
                case '--note-section':
                    payload['noteSection'] = args[++i] || '';
                    break;
                case '--text':
                    payload['noteText'] = args[++i] || '';
                    break;
                case '--create':
                    payload['create'] = true;
                    break;
                case '--force':
                    payload['force'] = true;
                    break;
                case '--status':
                    payload['status'] = args[++i] || '';
                    break;
                case '--folder':
                    payload['folder'] = args[++i] || '';
                    break;
                case '--root':
                    payload['root'] = true;
                    break;
                case '--create-missing':
                    payload['createMissing'] = true;
                    break;
                case '--due':
                    payload['due'] = args[++i] === 'clear' ? null : args[i];
                    break;
                case '--defer':
                    payload['defer'] = args[++i] === 'clear' ? null : args[i];
                    break;
                case '--sequential':
                    payload['sequential'] = true;
                    break;
                case '--parallel':
                    payload['sequential'] = false;
                    break;
                case '--single-actions':
                    payload['singleActions'] = true;
                    break;
                case '--not-single-actions':
                    payload['singleActions'] = false;
                    break;
                case '--complete-with-last-action':
                    payload['completeWithLastAction'] = true;
                    break;
                case '--no-complete-with-last-action':
                    payload['completeWithLastAction'] = false;
                    break;
                case '--flagged':
                    payload['flagged'] = true;
                    break;
                case '--unflag':
                    payload['flagged'] = false;
                    break;
                case '--review-every': {
                    // "--review-every 2 weeks" (unit: days|weeks|months|years, singular ok)
                    payload['reviewInterval'] = { steps: parseInt(args[++i] || '0', 10), unit: args[++i] || '' };
                    break;
                }
                case '--next-review':
                    payload['nextReview'] = args[++i] === 'clear' ? null : args[i];
                    break;
                default: die('Unknown flag: ' + args[i]);
            }
        }
        if ((payload['noteSection'] !== undefined || payload['create']) && (payload['noteSection'] === undefined || payload['noteText'] === undefined)) {
            die('--note-section NAME needs --text TEXT (and --create needs --note-section)');
        }
        runAction('ofo-update-project', payload);
        return;
    }
    die('Unknown project subcommand: ' + sub + ' (try: review, create, update)');
}
/** Warning lines for routine tags OmniFocus does not have; an unreadable tag list warns about nothing. */
function routineWarnings(excludeTags) {
    try {
        const r = JSON.parse(runActionCapture('ofo-tags', {}));
        return r.success && Array.isArray(r.tags) ? missingTagWarnings(tagNames(r.tags), excludeTags) : [];
    }
    catch {
        return [];
    }
}
function cmdCompleted(args) {
    let since = null;
    let until = null;
    let byTag = false, withProjects = false, routineOut = false;
    const excludeTags = [];
    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--since':
                since = args[++i] ? sinceWord(args[i]) : null;
                break;
            case '--until':
                until = args[++i] ? sinceWord(args[i]) : null;
                break;
            case '--by-tag':
                byTag = true;
                break;
            case '--projects':
                withProjects = true;
                break;
            case '--exclude-routine':
                routineOut = true;
                break;
            case '--exclude-tag':
                excludeTags.push(args[++i] || die('--exclude-tag requires a tag name'));
                break;
            default: die('Unknown flag: ' + args[i]);
        }
    }
    const payload = {};
    if (since)
        payload['sinceDate'] = since;
    if (until)
        payload['untilDate'] = until;
    if (byTag)
        payload['groupByTag'] = true;
    if (withProjects)
        payload['includeProjects'] = true;
    if (!routineOut) {
        runAction('ofo-list-recently-completed', payload);
        return;
    }
    const tags = excludeTags.length ? excludeTags : [DEFAULT_EXCLUDE_TAG];
    const r = JSON.parse(runActionCapture('ofo-list-recently-completed', payload));
    if (Array.isArray(r.tasks)) {
        r.tasks = excludeRoutine(r.tasks, tags);
        r.count = r.tasks.length;
    }
    if (Array.isArray(r.projects))
        r.projects = excludeRoutine(r.projects, tags);
    for (const w of routineWarnings(tags))
        process.stderr.write(w + '\n');
    process.stdout.write(JSON.stringify(r));
}
function cmdDropped(args) {
    let since = null;
    let until = null;
    let routineOut = false;
    const excludeTags = [];
    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--since':
                since = args[++i] ? sinceWord(args[i]) : null;
                break;
            case '--until':
                until = args[++i] ? sinceWord(args[i]) : null;
                break;
            case '--exclude-routine':
                routineOut = true;
                break;
            case '--exclude-tag':
                excludeTags.push(args[++i] || die('--exclude-tag requires a tag name'));
                break;
            default: die('Unknown flag: ' + args[i]);
        }
    }
    const payload = {};
    if (since)
        payload['sinceDate'] = since;
    if (until)
        payload['untilDate'] = until;
    if (!routineOut) {
        runAction('ofo-list-dropped', payload);
        return;
    }
    const tags = excludeTags.length ? excludeTags : [DEFAULT_EXCLUDE_TAG];
    const r = JSON.parse(runActionCapture('ofo-list-dropped', payload));
    if (Array.isArray(r.tasks)) {
        r.tasks = excludeRoutine(r.tasks, tags);
        r.count = r.tasks.length;
    }
    if (Array.isArray(r.projects))
        r.projects = excludeRoutine(r.projects, tags);
    for (const w of routineWarnings(tags))
        process.stderr.write(w + '\n');
    process.stdout.write(JSON.stringify(r));
}
/** What OmniFocus closed in [since, until): completed tasks and projects, dropped tasks and projects. Keys an older plug-in cannot answer stay undefined. */
function readPeriod(since, until) {
    const inRange = (iso) => iso >= since && iso < until;
    const done = JSON.parse(runActionCapture('ofo-list-recently-completed', { sinceDate: since, untilDate: until, includeProjects: true, limit: 5000 }));
    if (!done.success)
        die('Reading completed tasks failed: ' + (done.error ?? 'unknown error'));
    // An older plug-in ignores untilDate and --projects: filter the window here, and leave the keys it cannot answer absent.
    const data = { tasks: (done.tasks ?? []).filter((t) => inRange(t.completionDate)) };
    if (Array.isArray(done.projects))
        data.projects = done.projects.filter((p) => inRange(p.completionDate));
    const drops = JSON.parse(runActionCapture('ofo-list-dropped', { sinceDate: since, untilDate: until }));
    if (drops.success && Array.isArray(drops.tasks) && Array.isArray(drops.projects)) {
        data.droppedTasks = drops.tasks.filter((t) => inRange(t.dropDate));
        data.droppedProjects = drops.projects.filter((p) => inRange(p.dropDate));
    }
    const missing = [data.projects ? '' : 'projects_completed', data.droppedTasks ? '' : 'dropped_count, projects_dropped_count'].filter(Boolean);
    if (missing.length)
        process.stderr.write('note: the installed Attache plug-in is older than this CLI, so ' + missing.join(' and ') + ' are left out. ' + DEPLOY_HINT + '\n');
    return data;
}
function cmdEndOfDay(args) {
    let date = localDate(new Date());
    let mode = 'print';
    let write = false, create = false, summarize = false, keepSummary = false;
    let agentFile = '', agentName = 'agent';
    let vault = 'Notes', journal;
    const excludeTags = [];
    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--exclude-tag':
                excludeTags.push(args[++i] || die('--exclude-tag requires a tag name'));
                break;
            case '--summarize':
                summarize = true;
                break;
            case '--keep-summary':
                keepSummary = true;
                break;
            case '--agent-summary':
                agentFile = args[++i] || die('--agent-summary requires a file');
                break;
            case '--agent-name':
                agentName = args[++i] || die('--agent-name requires a name');
                break;
            case '--date':
                date = args[++i] || '';
                break;
            case '--json':
                mode = 'json';
                break;
            case '--markdown':
                mode = 'markdown';
                break;
            case '--print':
                mode = 'print';
                break;
            case '--write':
                write = true;
                break;
            case '--create':
                create = true;
                break;
            case '--vault':
                vault = args[++i] || '';
                break;
            case '--journal':
                journal = args[++i] || die('--journal requires a name');
                break;
            default: die('Unknown flag: ' + args[i]);
        }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
        die('--date must be YYYY-MM-DD');
    if (!vault)
        die('--vault needs a name');
    if (create && !write)
        die('--create only applies with --write');
    if (keepSummary && !summarize)
        die('--keep-summary only applies with --summarize');
    if (keepSummary && agentFile)
        die('--keep-summary and --agent-summary conflict: the agent summary replaces the callout');
    let agentText = '';
    if (agentFile) {
        try {
            agentText = readFileSync(agentFile, 'utf-8');
        }
        catch (e) {
            die('--agent-summary: ' + (e instanceof Error ? e.message : String(e)));
        }
        if (!agentText.trim())
            die('--agent-summary file is empty: ' + agentFile);
    }
    const { since, until } = dayBounds(date);
    const tags = excludeTags.length ? excludeTags : [DEFAULT_EXCLUDE_TAG];
    const data = readPeriod(since, until);
    const warnings = routineWarnings(tags);
    for (const w of warnings)
        process.stderr.write(w + '\n');
    const rec = buildRecord(date, data, tags);
    // Without --summarize / --agent-summary the callout is left as it is; with either, it is replaced as a whole.
    // --keep-summary: a real callout already in the note stays, and fm is not asked (the OmniFocus button and Siri rerun this).
    const makeSummary = () => {
        const fm = summarize ? summarizeDay(rec) : null;
        if (fm && !fm.ok)
            process.stderr.write('note: AI unavailable: ' + fm.error + '\n');
        return renderSummaryCallout(fm, agentText ? { name: agentName, text: agentText } : undefined);
    };
    const noteText = () => {
        try {
            const s = openVault(vault);
            try {
                return s.io.read(dailyNote(s.io, date, vault, journal).note);
            }
            finally {
                s.close();
            }
        }
        catch {
            return null;
        }
    };
    const summary = keepSummary ? summaryForWrite({ keep: true, note: noteText(), run: makeSummary }) : makeSummary();
    if (write) {
        const session = openVault(vault);
        try {
            const r = writeDay(session.io, rec, { create, vault, summary, journal });
            process.stdout.write(JSON.stringify({ success: true, vault, ...r, wrote: r.wrote.length ? r.wrote : ['nothing: already up to date'] }, null, 2) + '\n');
        }
        catch (e) {
            die(e instanceof Error ? e.message : String(e));
        }
        finally {
            session.close();
        }
        return;
    }
    if (mode === 'json') {
        process.stdout.write(JSON.stringify({ success: true, ...rec, ...(summary ? { summary } : {}) }, null, 2) + '\n');
        return;
    }
    if (mode === 'markdown') {
        process.stdout.write(renderSection(rec, null, summary));
        return;
    }
    // --print: exactly what --write would leave, merged with the current note when it can be read
    let note = '(unknown: see below)';
    let current = null, state = 'not read', lint = '';
    try {
        const session = openVault(vault);
        try {
            note = dailyNote(session.io, date, vault, journal).note;
            current = session.io.read(note);
            state = current === null ? 'missing (--write needs --create)' : 'exists';
            lint = lintHeader(introducedLint(session.io, note, current, previewDay(current, rec, summary)));
        }
        finally {
            session.close();
        }
    }
    catch (e) {
        state = 'not read: ' + (e instanceof Error ? e.message : String(e));
    }
    process.stdout.write(`${lint}${warnings.map((w) => 'warning: ' + w + '\n').join('')}note: ${vault}/${note} (${state})\n\n--- frontmatter keys (replaced in place) ---\n${renderKeys(rec)}\n\n--- section ---\n${renderSection(rec, current === null ? null : currentSection(current), summary)}`);
}
function cmdWeeklyReview(args) {
    let week = '';
    let date = '';
    let mode = 'print';
    let write = false;
    let create = false;
    let vault = 'Notes', journal;
    const excludeTags = [];
    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--exclude-tag':
                excludeTags.push(args[++i] || die('--exclude-tag requires a tag name'));
                break;
            case '--create':
                create = true;
                break;
            case '--week':
                week = args[++i] || '';
                break;
            case '--date':
                date = args[++i] || '';
                break;
            case '--json':
                mode = 'json';
                break;
            case '--print':
                mode = 'print';
                break;
            case '--write':
                write = true;
                break;
            case '--vault':
                vault = args[++i] || '';
                break;
            case '--journal':
                journal = args[++i] || die('--journal requires a name');
                break;
            default: die('Unknown flag: ' + args[i]);
        }
    }
    if (week && date)
        die('Give --week or --date, not both');
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))
        die('--date must be YYYY-MM-DD');
    if (!vault)
        die('--vault needs a name');
    if (create && !write)
        die('--create only applies with --write');
    if (!week)
        week = isoWeekOf(date || localDate(new Date()));
    try {
        isoWeekRange(week);
    }
    catch (e) {
        die(e instanceof Error ? e.message : String(e));
    }
    const session = openVault(vault);
    try {
        const note = weeklyNote(session.io, week, vault, journal).note;
        const text = session.io.read(note);
        if (text === null && !write)
            die(`The weekly note ${note} does not exist in vault "${vault}". Run again with --write --create to make it from the weekly journal's template.`);
        // a missing note is made by --write --create with the ISO week's dates, so that is the range it will hold
        const range = text === null ? { ...isoWeekRange(week), source: 'iso-week' } : weekRange(text, week);
        if (text !== null && range.source === 'iso-week')
            process.stderr.write(`note: ${week} has no usable journal-start-date/journal-end-date; using the ISO week ${range.start}..${range.end}\n`);
        const { since, until } = rangeBounds(range);
        const tags = excludeTags.length ? excludeTags : [DEFAULT_EXCLUDE_TAG];
        const data = readPeriod(since, until);
        const warnings = routineWarnings(tags);
        for (const w of warnings)
            process.stderr.write(w + '\n');
        const rec = buildWeekRecord(week, range, data, tags);
        if (write) {
            const r = writeWeek(session.io, rec, { vault, create, journal });
            process.stdout.write(JSON.stringify({ success: true, vault, ...r, wrote: r.wrote.length ? r.wrote : ['nothing: already up to date'] }, null, 2) + '\n');
        }
        else if (mode === 'json') {
            process.stdout.write(JSON.stringify({ success: true, ...rec }, null, 2) + '\n');
        }
        else {
            // --print: the four keys exactly as --write would leave them in the note (read-only)
            const cur = text; // the print path returned above for a missing note
            const lint = lintHeader(introducedLint(session.io, note, cur, mergeWeekNote(cur, rec)));
            process.stdout.write(`${lint}${warnings.map((w) => 'warning: ' + w + '\n').join('')}note: ${vault}/${note} (range ${range.start}..${range.end}, from ${range.source === 'frontmatter' ? 'the note' : 'the ISO week'})\n\n--- frontmatter keys (replaced in place) ---\n${weekKeysOf(mergeWeekNote(cur, rec))}\n\n--- ${CLOSED_HEADING} (in ${WEEK_SECTION}) ---\n${closedBlock(rec).slice(1).join('\n')}\n`);
        }
    }
    catch (e) {
        die(e instanceof Error ? e.message : String(e));
    }
    finally {
        session.close();
    }
}
function cmdFolders(args) {
    let withProjects = false;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--with-projects')
            withProjects = true;
    }
    runAction('ofo-list-folders', withProjects ? { includeProjects: true } : {});
}
const rawArgv = process.argv.slice(2);
const taken = takeShapeFlags(rawArgv);
SHAPE = taken.shape;
const publicArgv = taken.rest; // as typed: help is looked up by the public name
const argv = canonical(publicArgv); // internal command; old names are already internal (hidden aliases)
const command = argv[0] || 'help';
let commandArgs = argv.slice(1);
if (command !== 'ai-check') { // ai-check has its own --timeout
    const t = commandArgs.indexOf('--timeout');
    if (t !== -1) {
        const secs = Number(commandArgs[t + 1]);
        if (!(secs > 0))
            die('--timeout needs a number of seconds');
        TIMEOUT_MS = secs * 1000;
        commandArgs = commandArgs.filter(function (_, k) { return k !== t && k !== t + 1; });
    }
    else if (HEAVY_VERBS.has(command))
        TIMEOUT_MS = 60_000;
}
WRITE_CALL = isWriteCall(command, commandArgs);
if (command === '--version' || command === '-V') {
    process.stdout.write(`ofo ${VERSION} (TypeScript plugin library architecture)\n`);
    process.exit(0);
}
// `ofo <verb> --help` and `ofo <noun> <verb> --help` print that verb's help, never run it ("Project not found: --help").
const verbHelp = publicArgv.slice(1, 3).some(function (a) { return a === '--help' || a === '-h'; });
if (command !== 'help' && command !== '--help' && command !== '-h' && command !== 'bundle-install' && command !== 'trigger-install' && !verbHelp) {
    checkOmniFocus();
}
if (verbHelp)
    cmdVerbHelp(publicArgv[0], publicArgv.slice(1));
else
    switch (command) {
        case 'info':
            cmdInfo(commandArgs);
            break;
        case 'complete':
            cmdComplete(commandArgs);
            break;
        case 'drop':
            cmdDrop(commandArgs);
            break;
        case 'delete':
            cmdDelete(commandArgs);
            break;
        case 'create':
            cmdCreate(commandArgs);
            break;
        case 'update':
            cmdUpdate(commandArgs);
            break;
        case 'move':
            cmdMove(commandArgs);
            break;
        case 'search':
            cmdSearch(commandArgs);
            break;
        case 'perspectives':
            cmdPerspectives();
            break;
        case 'list':
            cmdList(commandArgs);
            break;
        case 'tag':
            cmdTag(commandArgs);
            break;
        case 'tags':
            cmdTags(commandArgs);
            break;
        case 'tagged':
            cmdTagged(commandArgs);
            break;
        case 'similar':
            cmdSimilar(commandArgs);
            break;
        case 'perspective':
            cmdPerspective(commandArgs);
            break;
        case 'perspective-configure':
            cmdPerspectiveConfigure(commandArgs);
            break;
        case 'perspective-rules':
            cmdPerspectiveRules(commandArgs);
            break;
        case 'completed-today':
            cmdCompletedToday(commandArgs);
            break;
        case 'dump':
            cmdDump(commandArgs);
            break;
        case 'stats':
            cmdStats();
            break;
        case 'sync':
            cmdSync(commandArgs);
            break;
        case 'api':
            cmdApi(commandArgs);
            break;
        case 'ai-check':
            cmdAiCheck(commandArgs);
            break;
        case 'bundle-install':
            cmdBundleInstall(commandArgs);
            break;
        case 'trigger-install':
            cmdTriggerInstall(commandArgs);
            break;
        case 'clarity':
            cmdClarity(commandArgs);
            break;
        case 'stalled':
            cmdStalled(commandArgs);
            break;
        case 'health':
            cmdHealth();
            break;
        // D6.3 — GTD-essential commands
        case 'projects':
            cmdProjects(commandArgs);
            break;
        case 'project':
            cmdProject(commandArgs);
            break;
        case 'completed':
            cmdCompleted(commandArgs);
            break;
        case 'dropped':
            cmdDropped(commandArgs);
            break;
        case 'end-of-day':
            cmdEndOfDay(commandArgs);
            break;
        case 'weekly-review':
            cmdWeeklyReview(commandArgs);
            break;
        case 'folders':
            cmdFolders(commandArgs);
            break;
        case 'folder':
            cmdFolder(commandArgs);
            break;
        case 'system-map':
            cmdSystemMap(commandArgs);
            break;
        case 'help':
        case '--help':
        case '-h':
            cmdHelp();
            break;
        default: die('Unknown command: ' + command + '. Run \'ofo help\' for usage.');
    }
