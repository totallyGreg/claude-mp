/**
 * `ofo bundle install Attache --dev-swap` (development only), without the dialog: check the bundle, quit OmniFocus, swap the bundle into the Plug-Ins
 * folder that holds the installed Attache.omnifocusjs, reopen OmniFocus, wait until it reports the new version.
 * Process control and the version read come in as `env`, so tests run the whole flow without OmniFocus.
 */
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, mkdirSync } from 'fs';
import { execFileSync } from 'child_process';
import { basename, join } from 'path';
export const BUNDLE_NAME = 'Attache.omnifocusjs';
/** Where OmniFocus 4 keeps plug-ins: the iCloud folder (synced Macs) or the app container (a Mac without iCloud sync). */
export function pluginDirCandidates(home) {
    return [
        join(home, 'Library', 'Mobile Documents', 'iCloud~com~omnigroup~OmniFocus', 'Documents', 'Plug-Ins'),
        join(home, 'Library', 'Containers', 'com.omnigroup.OmniFocus4', 'Data', 'Library', 'Application Support', 'Plug-Ins'),
    ];
}
export const ATTACHE_ID = 'com.totallytools.omnifocus.attache';
/** The CLI library plug-in merged into Attache in March 2026; a leftover copy is stale. */
export const OFO_CORE_ID = 'com.totally-tools.ofo-core';
/** Read one installed bundle's manifest; an iCloud placeholder reports placeholder: true and no identifier. */
export function readCopy(path) {
    try {
        const m = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf-8'));
        return { path, identifier: m.identifier ?? null, version: m.version ?? null, placeholder: false };
    }
    catch (e) {
        const code = e.code;
        return { path, identifier: null, version: null, placeholder: code === 'EDEADLK' };
    }
}
/** Every plug-in bundle in the folders, read by manifest (file names vary: "Attache 2.omnifocusjs"). */
export function installedCopies(dirs) {
    const out = [];
    for (const dir of dirs) {
        let names;
        try {
            names = readdirSync(dir);
        }
        catch {
            continue;
        }
        for (const name of names)
            if (name.endsWith('.omnifocusjs'))
                out.push(readCopy(join(dir, name)));
    }
    return out;
}
/** Copies that are Attache: by identifier, or a placeholder whose file name says Attache (its manifest is unreadable). */
export function attacheCopies(copies) {
    return copies.filter(function (c) { return c.identifier === ATTACHE_ID || (c.placeholder && /attache/i.test(basename(c.path))); });
}
/** The stale ofo-core plug-in, if a copy is still installed. */
export function ofoCoreCopies(copies) {
    return copies.filter(function (c) { return c.identifier === OFO_CORE_ID || /^ofo-core\.omnifocusjs$/i.test(basename(c.path)); });
}
/** The candidate folders that hold an installed Attache bundle. */
export function foldersHolding(candidates) {
    return candidates.filter(function (dir) { return existsSync(join(dir, BUNDLE_NAME)); });
}
export function readManifest(bundle) {
    try {
        return JSON.parse(readFileSync(join(bundle, 'manifest.json'), 'utf-8'));
    }
    catch {
        return null;
    }
}
/**
 * Why this bundle must not be installed, or []. Every action and library the manifest names needs its
 * Resources/<identifier>.js: OmniFocus silently drops a plug-in whose manifest names files that are not there
 * (the source folder assets/Attache.omnifocusjs has the manifest but not the compiled libraries).
 */
export function bundleProblems(bundle) {
    const manifest = readManifest(bundle);
    if (!manifest)
        return ['no readable manifest.json in ' + bundle];
    if (!manifest.version)
        return ['manifest.json has no version'];
    const resources = join(bundle, 'Resources');
    const have = existsSync(resources) ? new Set(readdirSync(resources)) : new Set();
    const missing = [];
    for (const entry of [...(manifest.actions ?? []), ...(manifest.libraries ?? [])]) {
        if (!have.has(entry.identifier + '.js'))
            missing.push(entry.identifier + '.js');
    }
    return missing.length === 0 ? [] : ['Resources is missing ' + missing.length + ' file(s) the manifest names: ' + missing.join(', ')];
}
/** The steps a real run takes, in order, for --print. */
export function installPlan(o) {
    const target = join(o.pluginsDir, o.bundleName ?? BUNDLE_NAME);
    return [
        'check the bundle: every manifest action and library has a Resources file',
        'quit OmniFocus (SIGTERM), wait until it is gone, wait 3 s',
        'back up ' + target + ' to ' + o.backupDir,
        'ditto ' + o.bundle + ' to ' + target + '.tmp, then swap it in for ' + target,
        'open -g -a OmniFocus',
        'poll the plug-in version until it matches the bundle (stops with "OmniFocus not answering" at the first timeout)',
    ];
}
function sameVersion(a, b) {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++)
        if ((pa[i] ?? 0) !== (pb[i] ?? 0))
            return false;
    return true;
}
/** Copy `from` to `to` keeping metadata, as ditto does. */
function ditto(from, to) { execFileSync('ditto', [from, to]); }
/** Back up the installed bundle, then put `bundle` in its place through a .tmp copy. Returns the backup path. */
export function swapBundle(o, stamp) {
    const name = o.bundleName ?? BUNDLE_NAME;
    const target = join(o.pluginsDir, name);
    const tmp = target + '.tmp';
    const backup = join(o.backupDir, name + '.' + stamp);
    mkdirSync(o.backupDir, { recursive: true });
    rmSync(tmp, { recursive: true, force: true });
    ditto(target, backup);
    try {
        ditto(o.bundle, tmp);
        rmSync(target, { recursive: true, force: true });
        renameSync(tmp, target);
    }
    catch (e) {
        // put the old bundle back rather than leave OmniFocus with none
        rmSync(tmp, { recursive: true, force: true });
        if (!existsSync(target))
            ditto(backup, target);
        throw e;
    }
    return backup;
}
/** Run the install. Throws an Error whose message is what to show the user. */
export function runInstall(o, env, stamp) {
    const problems = bundleProblems(o.bundle);
    if (problems.length > 0)
        throw new Error('Refusing to install ' + o.bundle + ': ' + problems.join('; '));
    const version = readManifest(o.bundle).version;
    env.log('quitting OmniFocus');
    env.quit();
    let waited = 0;
    while (env.isRunning()) {
        if (waited >= 60)
            throw new Error('OmniFocus did not quit within 60 s; nothing was changed.');
        env.sleep(1);
        waited += 1;
    }
    // Reopening right after the process is gone gave LaunchServices error -600
    env.sleep(3);
    env.log('swapping the bundle');
    const backup = swapBundle(o, stamp);
    env.log('opening OmniFocus');
    env.open();
    let reported = null;
    for (let attempt = 0; attempt < 20; attempt++) {
        try {
            reported = env.pluginVersion();
        }
        catch (e) {
            throw new Error('OmniFocus not answering (' + (e instanceof Error ? e.message : String(e)) + '). The new bundle is in place; the old one is at ' + backup + '.');
        }
        if (reported !== null && sameVersion(reported, version))
            return { backup, version, installedVersion: reported };
        env.sleep(3);
    }
    throw new Error((reported === null ? 'OmniFocus gave no plug-in version' : 'OmniFocus reports plug-in version ' + reported) + ', not ' + version + ' (after 20 tries). The bundle is in place; the old one is at ' + backup + '.');
}
