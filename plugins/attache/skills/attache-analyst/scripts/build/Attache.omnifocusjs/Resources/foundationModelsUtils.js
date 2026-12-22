/**
 * Foundation Models Utility Library
 *
 * Provides helpers for working with Apple Foundation Models (LanguageModel API)
 * including availability checking, error handling, and session management.
 *
 * Usage in PlugIn.Action:
 *   const fmUtils = this.plugIn.library("foundationModelsUtils");
 *   if (!fmUtils.isAvailable()) {
 *       fmUtils.showUnavailableAlert();
 *       return;
 *   }
 */
(() => {
    var lib = new PlugIn.Library(new Version("1.0"));
    /**
     * Check if Apple Foundation Models (LanguageModel API) exists.
     * Note: This only checks if the API exists, not if it's actually usable.
     * Sessions can be created but may be invalid if Apple Intelligence is unavailable.
     *
     * @returns {boolean} True if LanguageModel API exists
     */
    lib.isAvailable = function () {
        // Check if LanguageModel exists
        if (typeof LanguageModel === 'undefined') {
            return false;
        }
        // Check if LanguageModel.Session exists
        if (typeof LanguageModel.Session === 'undefined') {
            return false;
        }
        return true;
    };
    /**
     * Get detailed error message explaining why LanguageModel is unavailable.
     * Provides specific requirements and troubleshooting steps.
     *
     * @returns {string} Detailed error message
     */
    lib.getUnavailableMessage = function () {
        const reasons = [];
        if (typeof LanguageModel === 'undefined') {
            reasons.push("LanguageModel API not found in OmniFocus");
        }
        else if (typeof LanguageModel.Session === 'undefined') {
            reasons.push("LanguageModel.Session not available");
        }
        else {
            reasons.push("Language models are not available on this system");
        }
        const message = `Apple Foundation Models Not Available\n\n` +
            `This feature requires:\n` +
            `• OmniFocus 4.8 or later\n` +
            `• macOS 26+\n` +
            `• Apple Silicon (M1 or later)\n` +
            `• Apple Intelligence enabled in System Settings\n\n` +
            `Current issue:\n${reasons.join('\n')}\n\n` +
            `Troubleshooting:\n` +
            `1. Update OmniFocus to 4.8+ if needed\n` +
            `2. Update to macOS 26+ if needed\n` +
            `3. Verify you have Apple Silicon (M1 or later)\n` +
            `4. Enable Apple Intelligence:\n` +
            `   Settings → Apple Intelligence & Siri → Turn On`;
        return message;
    };
    /**
     * Show an alert explaining why Apple Foundation Models is unavailable.
     * Uses detailed message from getUnavailableMessage().
     */
    lib.showUnavailableAlert = function () {
        const alert = new Alert("Apple Foundation Models Required", this.getUnavailableMessage());
        alert.show();
    };
    // ──────── Prompt sizing ────────
    // One place decides how much text an AI action may send. The context window
    // is shared by the instructions, the input and the answer, so every action
    // derives its limits from contextSize() instead of hard-coding characters.
    //
    // Where the numbers come from (measured 2026-12-21 on macOS 27.2.1 build 26B131, outside OmniFocus;
    // method and tables: plugins/local-inference/skills/local-inference/references/apple-fm.md):
    //   - 8192 tokens: macOS 27, read from Apple's framework: SystemLanguageModel.default.contextSize
    //     (a Swift snippet; the API is macOS 26.4+). Omni's LanguageModel API exposes no context size,
    //     so the plug-in works it out from the OS version.
    //   - 4096 tokens: macOS 26, Apple's documented size for the on-device model; not measured on this Mac.
    //   - 2.4 characters per token: `fm count-tokens` on 30 AI-action prompts (OmniFocus data, emoji tags,
    //     the real prompt templates). Prose 3.2-4.3, JSON-dense hierarchy batches 2.5-2.9 (a full-budget project
    //     batch 2.51), ids-and-flags JSON 2.38, emoji tag lists 2.8. The budget limits the data, which is JSON,
    //     so we take just under the dense end. The earlier 4 overflowed macOS 26; 3 would let a
    //     full dense-JSON batch (19.2K chars at 2.5 = ~7.7K tokens) plus reserve and answer exceed 8192.
    //   - 800 tokens reserved for the instructions: the largest fixed part measured is the project-batch
    //     prompt template (221 tokens) + its schema (313, counted as compact JSON) = 534; the other actions
    //     are system prompt (<=123) + schema (<=247) + template. 800 leaves ~250 tokens for the schema as the
    //     model serializes it, which `fm` cannot show.
    //   - Answer sizes: the maximumResponseTokens each action asked for before;
    //     'report' (1000) is new, for the two structured-report actions that set
    //     no cap (hierarchy analysis, Map System), so their answers are bounded
    //     and can be reserved. 'discovery' (2000) is for System Discovery, whose full answer
    //     (style, 10 folders, 10 tags, 5 recommendations, ~5K characters) was cut at 1000 on 2.50.0
    //     (`ofo ai-check`: answer 4370 chars, no organizationalStyle); its input list still fits the window.
    const WINDOW_MACOS_27 = 8192;
    const WINDOW_MACOS_26 = 4096;
    const CHARS_PER_TOKEN = 2.4;
    const INSTRUCTION_RESERVE_TOKENS = 800;
    const ANSWER_TOKENS = { question: 120, coaching: 250, priorities: 300, analysis: 400, review: 800, report: 1000, discovery: 2000 };
    /**
     * Context window of the on-device model, in tokens: 8192 on macOS 27 or
     * later, otherwise 4096. An unknown or unparseable OS version gets 4096,
     * the safe side.
     * @returns {number}
     */
    lib.contextSize = function () {
        try {
            if (Device.current.operatingSystemVersion.atLeast(new Version("27.0"))) {
                return WINDOW_MACOS_27;
            }
        }
        catch (e) {
            // fall through to the safe size
        }
        return WINDOW_MACOS_26;
    };
    /**
     * Characters of input an action may send, once the instructions and its
     * answer are reserved. Count everything you send except the system prompt
     * (which the reserve covers) against this.
     * @param {string} answerKind - key of ANSWER_TOKENS: question|coaching|priorities|analysis|review|report|discovery
     * @returns {number}
     */
    lib.promptCharBudget = function (answerKind) {
        const tokens = this.contextSize() - INSTRUCTION_RESERVE_TOKENS - answerTokens(answerKind);
        return Math.floor(tokens * CHARS_PER_TOKEN);
    };
    /**
     * Keep the most-used items of a list that fits `charShare` characters
     * (items joined by ", "), so a list that grows with the user's data cannot
     * grow the prompt. A list that already fits comes back unchanged; a longer
     * one comes back most-used first (ties keep their order). A character
     * outside the basic plane (an emoji) is about one token, so it weighs
     * CHARS_PER_TOKEN characters, not the 2 that JS length counts.
     * @param {string[]} items
     * @param {function(string): number} usageOf - how much an item is used (e.g. its available task count)
     * @param {number} charShare - characters of the prompt this list may use
     * @returns {string[]}
     */
    lib.boundList = function (items, usageOf, charShare) {
        const cost = (item) => {
            let weight = 2; // the ", " separator
            for (const ch of item) {
                weight += ch.codePointAt(0) > 0xFFFF ? CHARS_PER_TOKEN : 1;
            }
            return weight;
        };
        if (items.reduce((sum, item) => sum + cost(item), 0) <= charShare) {
            return items.slice();
        }
        const ranked = items.map((item, i) => ({ item, i, use: usageOf(item) }))
            .sort((a, b) => b.use - a.use || a.i - b.i);
        const kept = [];
        let used = 0;
        for (const { item } of ranked) {
            used += cost(item);
            if (used > charShare)
                break;
            kept.push(item);
        }
        return kept;
    };
    /**
     * Generation options whose answer size is one of the named sizes, so the
     * answer reserve in promptCharBudget() matches what the model may write.
     * @param {string} answerKind - key of ANSWER_TOKENS
     * @returns {LanguageModel.GenerationOptions}
     */
    lib.generationOptions = function (answerKind) {
        const opts = new LanguageModel.GenerationOptions();
        opts.maximumResponseTokens = answerTokens(answerKind);
        return opts;
    };
    /**
     * Scale a count or length that was tuned for the 8192-token window to the
     * window this Mac has (e.g. 10 items becomes 5 on macOS 26).
     * @param {number} valueFor8k
     * @returns {number}
     */
    lib.scaled = function (valueFor8k) {
        return Math.max(1, Math.floor(valueFor8k * this.contextSize() / WINDOW_MACOS_27));
    };
    function answerTokens(answerKind) {
        const tokens = ANSWER_TOKENS[answerKind];
        if (!tokens) {
            throw new Error("Unknown answer size: " + answerKind);
        }
        return tokens;
    }
    // ──────── Schema and answer helpers ────────
    // What Omni's LanguageModel.Schema.fromJSON accepts (found by running `ofo ai-check --schemas`, 2026-12-21;
    // the offline guard is omnifocus-core/scripts/test/schema-spec.test.mjs):
    //   - every schema node defines the value in exactly ONE way: properties | type | anyOf | constant | arrayOf | referenceTo
    //     (a node with only a name, or a `schema` inside an arrayOf node, is "Unknown schema definition");
    //   - every object schema with `properties` has a `name`, nested ones included;
    //   - types: {type: "integer"} (also with minimum / maximum) and {type: "string"}; "number" and "boolean" are rejected;
    //   - a list of free text is {arrayOf: {type: "string"}}, never arrayOf {constant}; a flag is an anyOf of "true" / "false".
    // A property with no `schema` is a string, so counts and scores are typed integers, and the helpers below
    // stay for answers that may still arrive as text.
    /**
     * Schema for a list of free-text strings.
     * @returns {Object} a `schema` value for a property
     */
    lib.stringListSchema = function () {
        return { arrayOf: { type: "string" } };
    };
    /**
     * Schema for an integer in a range (a score or a count).
     * @returns {Object} a `schema` value for a property
     */
    lib.integerSchema = function (minimum, maximum) {
        return { type: "integer", minimum: minimum, maximum: maximum };
    };
    /**
     * Schema for a yes/no answer: the strings "true" and "false" (booleans are rejected); read with toBool().
     * @param {string} name - unique schema name
     * @returns {Object} a `schema` value for a property
     */
    lib.flagSchema = function (name) {
        return { name: name, anyOf: [{ constant: "true" }, { constant: "false" }] };
    };
    /**
     * Plain strings from a list answer (also unwraps [{text}] and drops blanks).
     * @param {Array} list
     * @returns {string[]}
     */
    lib.unwrapStringList = function (list) {
        if (!Array.isArray(list)) {
            return [];
        }
        return list
            .map(item => (item && typeof item === "object" ? item.text : item))
            .filter(text => typeof text === "string" && text.trim() !== "");
    };
    /** Number from a model answer ("7", "7.5", 7); fallback when it is not one. */
    lib.toNumber = function (value, fallback) {
        const n = typeof value === "number" ? value : parseFloat(String(value));
        return isFinite(n) ? n : fallback;
    };
    /**
     * The one line every action shows when a model call fails, so a failure is never a quiet fallback.
     * @param {Error|string|null} err - what the model call threw
     * @returns {string} "AI unavailable: <error>"
     */
    lib.unavailableLine = function (err) {
        const text = err && err.message ? err.message : (err ? String(err) : "unknown error");
        return "AI unavailable: " + text;
    };
    /** Boolean from a model answer (true, "true", "yes"); anything else is false. */
    lib.toBool = function (value) {
        return value === true || /^(true|yes)$/i.test(String(value).trim());
    };
    /**
     * Compiled response schema of an AI action (the specs live in the aiSchemas library).
     * @param {string} name
     * @returns {LanguageModel.Schema}
     */
    lib.schema = function (name) {
        return PlugIn.find("com.totallytools.omnifocus.attache", null).library("aiSchemas").compile(name);
    };
    /**
     * Create a new LanguageModel.Session with error handling.
     * Note: Session creation may succeed but the session may be invalid.
     * Always wrap session.respondWithSchema() calls in try/catch.
     *
     * @returns {LanguageModel.Session|null} Session instance or null if API unavailable
     * @throws {Error} If session creation fails
     */
    lib.createSession = function (systemPrompt) {
        if (!this.isAvailable()) {
            throw new Error("LanguageModel API not available");
        }
        const session = systemPrompt ? new LanguageModel.Session(systemPrompt) : new LanguageModel.Session();
        return recording ? recordedSession(session) : session;
    };
    // ──────── Recording (for `ofo ai-check`) ────────
    // While recordCalls() runs an action's own code, every session it creates logs each model call:
    // prompt size, time, and the error text if the call threw. Outside recordCalls, sessions are untouched.
    let recording = null;
    function recordedSession(session) {
        return {
            respondWithSchema: async function (prompt, schema, options) {
                return logged(prompt, () => session.respondWithSchema(prompt, schema, options));
            },
            respond: async function (prompt) {
                return logged(prompt, () => session.respond(prompt));
            }
        };
    }
    async function logged(prompt, call) {
        const entry = { promptChars: String(prompt).length, ms: 0, ok: false };
        recording.push(entry);
        const started = Date.now();
        try {
            const answer = await call();
            entry.ok = true;
            entry.responseChars = String(answer).length;
            return answer;
        }
        catch (err) {
            entry.error = (err && err.message) ? err.message : String(err);
            throw err;
        }
        finally {
            entry.ms = Date.now() - started;
        }
    }
    /**
     * Run `run` and return the model calls its sessions made, in order.
     * @param {Function} run - async function that exercises an action's AI code
     * @returns {Promise<Array<{promptChars, ms, ok, responseChars?, error?}>>}
     */
    lib.recordCalls = async function (run) {
        const log = [];
        recording = log;
        try {
            await run();
        }
        catch (err) {
            // the failing call is already in the log with its error; a throw before any call is not
            if (log.length === 0 || log[log.length - 1].ok) {
                log.push({ promptChars: 0, ms: 0, ok: false, error: (err && err.message) ? err.message : String(err) });
            }
        }
        finally {
            recording = null;
        }
        return log;
    };
    /**
     * Validate action availability - use in action.validate function.
     * Note: This only checks if the API exists, not if Apple Intelligence is enabled.
     * Actions may still fail at runtime if Apple Intelligence is unavailable.
     *
     * We intentionally return true even if we can't fully validate, because:
     * 1. Session creation succeeds but sessions may be invalid
     * 2. We can't detect Apple Intelligence status without trying to use it
     * 3. Better to show good error messages than unpredictable graying out
     *
     * @returns {boolean} Always returns true - validation happens at runtime
     */
    lib.validateActionAvailability = function () {
        // Don't gray out actions - we can't reliably detect availability
        // Let the action run and show a good error message if it fails
        return true;
    };
    return lib;
})();
