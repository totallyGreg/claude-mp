/**
 * system-map.ts — tag roles in the Attache System Map.
 *
 * Published code names a role (@feedback, @agent, @review, @action, @waiting); each user's System Map
 * (conventions.<role>Tag) holds the ID of their tag. Pure functions: the CLI does the OmniFocus calls.
 */
/** Role → the conventions key that holds the tag ID. */
export const ROLE_KEYS = ['feedbackTag', 'agentTag', 'reviewTag', 'actionTag', 'waitingTag'];
/** "@feedback" → "feedbackTag"; null when the ref is not a role ref. Throws for an unknown role. */
export function roleKeyOf(ref) {
    const m = /^@([A-Za-z]+)$/.exec(ref.trim());
    if (!m)
        return null;
    const key = (m[1].toLowerCase() + 'Tag');
    if (!ROLE_KEYS.includes(key))
        throw new Error(`Unknown tag role ${ref}. Roles: ${ROLE_KEYS.map(k => '@' + k.replace(/Tag$/, '')).join(', ')}`);
    return key;
}
/** Replace every role ref by the tag the map holds for it; other refs pass through. Throws when a role is unset. */
export function expandRoles(refs, conventions) {
    return refs.map(ref => {
        const key = roleKeyOf(ref);
        if (!key)
            return ref;
        const value = conventions?.[key];
        if (typeof value !== 'string' || value === '') {
            throw new Error(`System Map has no ${key}; run: ofo system-map --set ${key}=<tag id, link or name>`);
        }
        return value;
    });
}
/** A refresh rewrites conventions from discovery; the keys the user set stay as they were. */
export function mergeUserSet(oldMap, fresh) {
    const old = oldMap?.conventions;
    const keys = Array.isArray(old?.['userSet']) ? old['userSet'] : [];
    if (!old || keys.length === 0)
        return fresh;
    const conventions = { ...(fresh.conventions ?? {}) };
    for (const k of keys)
        if (k in old)
            conventions[k] = old[k];
    conventions['userSet'] = keys;
    return { ...fresh, conventions };
}
/** Write role tag IDs into conventions, keeping everything else and recording them in userSet. */
export function applySet(map, ids) {
    const conventions = { ...(map.conventions ?? {}) };
    const userSet = new Set(Array.isArray(conventions['userSet']) ? conventions['userSet'] : []);
    for (const [k, id] of Object.entries(ids)) {
        conventions[k] = id;
        userSet.add(k);
    }
    conventions['userSet'] = [...userSet];
    return { ...map, conventions };
}
