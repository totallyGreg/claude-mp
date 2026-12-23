/**
 * The ofo naming rule (#300, decided 2026-12-23): bare verbs act on tasks; every other noun is `ofo <noun> <verb>`;
 * a plural noun lists. `canonical` turns a public name into the internal command the dispatcher runs, so each old
 * name keeps working as a hidden alias (it already is its internal command). Pure: unit-testable under plain node.
 */
/** Public `<noun> <verb>` → internal command, for nouns whose verbs had hyphenated or top-level names. */
const TWO_WORD = {
    bundle: { install: 'bundle-install' },
    trigger: { install: 'trigger-install' },
    ai: { check: 'ai-check' },
    perspective: { show: 'perspective', rules: 'perspective-rules', set: 'perspective-configure' },
};
/** Internal command and its arguments for argv (without the program name). */
export function canonical(argv) {
    // Old names for installing the Attache OmniFocus bundle (an .omnifocusjs macOS bundle): `plugin install`, `plugin-install`.
    if (argv[0] === 'plugin-install')
        return ['bundle-install', 'Attache', ...argv.slice(1)];
    if (argv[0] === 'plugin' && argv[1] === 'install')
        return ['bundle-install', 'Attache', ...argv.slice(2)];
    const [noun, verb, ...rest] = argv;
    if (noun === undefined)
        return argv;
    const mapped = verb !== undefined ? TWO_WORD[noun]?.[verb] : undefined;
    if (mapped)
        return [mapped, ...rest];
    if (noun === 'projects' && verb === 'stalled')
        return ['stalled', ...rest];
    if (noun === 'list' && verb === 'tagged')
        return ['tagged', ...rest];
    if (noun === 'project' && verb === 'mark-reviewed')
        return ['project', 'review', ...rest];
    return argv;
}
/** `--since today` (and `--until today`): today's local date, which the plug-in reads as local midnight. */
export function sinceWord(word, now = new Date()) {
    if (word !== 'today')
        return word;
    const p = (n) => String(n).padStart(2, '0');
    return now.getFullYear() + '-' + p(now.getMonth() + 1) + '-' + p(now.getDate());
}
