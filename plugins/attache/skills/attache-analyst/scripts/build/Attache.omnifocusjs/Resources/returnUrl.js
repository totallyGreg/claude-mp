/**
 * Return URL Library - PlugIn.Library
 *
 * The x-success / x-error URL a plug-in action hands to Shortcuts so it can bring the user back.
 * OmniFocus rejects a bare "omnifocus:///" ("URL did not contain enough path components"), so the URL
 * always carries a path: the front window's perspective when it can be opened by URL, else Forecast.
 *
 * Usage in plugin actions:
 *   const back = encodeURIComponent(this.plugIn.library("returnUrl").forWindow());
 *
 * @version 1.0.0
 */
(() => {
    var lib = new PlugIn.Library(new Version("1.0"));
    const FALLBACK = "omnifocus:///perspective/Forecast";
    /**
     * @param {*} win - an OmniFocus Window (defaults to the front one); anything without a usable perspective falls back
     * @returns {string} an omnifocus:///perspective/<name or id> URL, never the bare scheme
     */
    lib.forWindow = function (win) {
        try {
            const doc = globalThis.document;
            const w = win !== undefined ? win : (doc && doc.windows ? doc.windows[0] : null);
            const p = w ? w.perspective : null;
            if (!p)
                return FALLBACK;
            // Custom perspectives have an identifier; built-ins only a name. Search cannot be opened by URL.
            const key = p.identifier || p.name;
            if (!key || key === "Search")
                return FALLBACK;
            return "omnifocus:///perspective/" + encodeURIComponent(key);
        }
        catch (e) {
            return FALLBACK;
        }
    };
    return lib;
})();
