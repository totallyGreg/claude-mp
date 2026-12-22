/**
 * AI Schemas Library
 *
 * One place for the response schema of every Attache AI action, so `ofo ai-check --schemas`
 * can compile each of them inside OmniFocus (LanguageModel.Schema.fromJSON), with no model call.
 * Actions get a compiled schema through foundationModelsUtils.schema(name).
 *
 * Rules fromJSON enforces (found with `ofo ai-check`, 2026-12-21; the offline guard is
 * omnifocus-core/scripts/test/schema-spec.test.mjs):
 *   - every object schema with `properties` has a `name`, nested ones included;
 *   - a list of free text is foundationModelsUtils.stringListSchema(), never arrayOf {constant}.
 *
 * @version 1.0.0
 */
(() => {
    var lib = new PlugIn.Library(new Version("1.0"));
    const PLUGIN_ID = "com.totallytools.omnifocus.attache";
    function sibling(name) {
        return PlugIn.find(PLUGIN_ID, null).library(name);
    }
    // The structures reviewAssist may propose; reviewAssist.js keeps the same list (a test pins them equal).
    const REVIEW_STRUCTURE_KINDS = ["keep", "single-actions", "folder", "split", "someday"];
    lib.REVIEW_STRUCTURE_KINDS = REVIEW_STRUCTURE_KINDS;
    // Spec builders for the action scripts. The hierarchy and discovery specs live next to their
    // prompts (hierarchicalBatcher, systemDiscovery); specs() gathers them all.
    const own = {
        analyzeSelected: () => ({
            name: 'task-analysis-schema',
            properties: [
                {
                    name: 'clarity',
                    description: 'How clear and actionable the task is (1-10)',
                },
                {
                    name: 'suggestedName',
                    description: 'Improved task name if current one could be clearer',
                    isOptional: true,
                },
                {
                    name: 'suggestedTags',
                    description: '2-3 relevant tags chosen ONLY from the user\'s existing tag list (provided in the prompt). Do not invent new tags.',
                    schema: { arrayOf: { type: 'string' } },
                },
                {
                    name: 'priority',
                    description: 'Suggested priority level (high, medium, or low)',
                },
                {
                    // schema: { type: 'integer' } restored per AGENTS.md G1 correction
                    // (commit 4a5e353) — `integer` IS documented in omni-automation.com
                    // schema spec; only `number` is unsupported. coerceEstimateMinutes
                    // (G6) remains as runtime defence in depth because FM doesn't
                    // always honor schema type hints under load.
                    name: 'estimatedMinutes',
                    description: 'Estimated time to complete in minutes (whole number, e.g. 15, 30, 60, 90). ALWAYS propose a value when the task currently has no estimate — better to suggest something the user can adjust than to leave it blank.',
                    isOptional: true,
                    schema: { type: 'integer' },
                },
                {
                    name: 'improvements',
                    description: 'Specific suggestions for improving the task',
                    schema: { arrayOf: { type: 'string' } },
                },
                {
                    name: 'missingInfo',
                    description: 'Information that would help complete this task',
                    isOptional: true,
                    schema: { arrayOf: { type: 'string' } },
                },
            ],
        }),
        dailyReview: () => ({
            name: "daily-review-schema",
            properties: [
                {
                    name: "completedCelebration",
                    description: "Brief acknowledgment of what was accomplished"
                },
                {
                    name: "topNextActions",
                    description: "Top 3 specific next actions to take now",
                    schema: {
                        arrayOf: {
                            name: "next-action",
                            properties: [
                                { name: "task" },
                                { name: "reason" }
                            ]
                        },
                        maximumElements: 3
                    }
                },
                {
                    name: "overdueAdvice",
                    description: "Triage advice for overdue items",
                    isOptional: true
                },
                {
                    name: "systemHealth",
                    schema: {
                        name: "health-enum",
                        anyOf: [
                            { constant: "in-control" },
                            { constant: "manageable" },
                            { constant: "overwhelmed" }
                        ]
                    }
                },
                {
                    name: "workloadNote",
                    description: "One sentence honest workload assessment"
                }
            ]
        }),
        horizonsReview: () => ({
            name: "reflection-prompt",
            properties: [
                { name: "question", description: "One thoughtful reflection question (single sentence)" }
            ]
        }),
        monthlyReview: () => ({
            name: "area-coaching",
            properties: [
                {
                    name: "health",
                    description: "One of: healthy / needs-attention / retire-candidate"
                },
                {
                    name: "observation",
                    description: "One-sentence observation about this Area's state"
                },
                {
                    name: "recommendation",
                    description: "One concrete recommendation (sentence, action-oriented)"
                }
            ]
        }),
        processInbox: () => ({
            name: "inbox-clarify",
            properties: [
                { name: "action", description: "One of: drop / complete / project / clarify" },
                { name: "rename", description: "Clearer task name, or empty string", isOptional: true },
                {
                    name: "tags",
                    description: "1-3 tag names from EXISTING TAGS — empty array if none fit",
                    schema: { arrayOf: { type: "string" } }
                },
                { name: "reasoning", description: "One short sentence explaining the action + tag choice" }
            ]
        }),
        reviewAssist: () => ({
            name: 'review-assist-schema',
            properties: [
                { name: 'summary' },
                { name: 'nextAction', isOptional: true },
                { name: 'structure', schema: { name: 'review-structure-enum', anyOf: REVIEW_STRUCTURE_KINDS.map(k => ({ constant: k })) } },
                { name: 'structureReason', isOptional: true },
                {
                    name: 'suggestions',
                    schema: {
                        arrayOf: {
                            name: 'suggestion',
                            properties: [
                                { name: 'index', schema: { type: 'integer' } },
                                { name: 'kind', schema: { name: 'review-kind-enum', anyOf: [
                                            { constant: 'rename' }, { constant: 'estimate' }, { constant: 'likely-done' }, { constant: 'drop-stale' }
                                        ] } },
                                { name: 'name', isOptional: true },
                                { name: 'minutes', isOptional: true, schema: { type: 'integer' } },
                                { name: 'reason', isOptional: true }
                            ]
                        },
                        maximumElements: 8
                    }
                }
            ]
        }),
        // Waiting-for review: W# indexes the model picks out of the list it was shown
        weeklyReviewWaiting: () => ({
            name: "waiting-insight-schema",
            properties: [
                { name: "summary" },
                { name: "notWaiting", schema: { arrayOf: { type: "integer" }, maximumElements: 20 } },
                { name: "chase", schema: { arrayOf: { type: "integer" }, maximumElements: 3 } }
            ]
        }),
        // Priorities for the coming week: up to three one-sentence strings
        weeklyReviewPriorities: () => ({
            name: "weekly-priorities-schema",
            properties: [{ name: "priorities", schema: { arrayOf: { type: "string" }, maximumElements: 3 } }]
        })
    };
    /** Every action's schema spec, by name. */
    lib.specs = function () {
        const batcher = sibling("hierarchicalBatcher");
        const all = {};
        Object.keys(own).forEach(name => { all[name] = own[name](); });
        all.hierarchyFolder = batcher.folderSpec();
        all.hierarchyProject = batcher.projectSpec();
        all.hierarchyTask = batcher.taskSpec();
        all.systemDiscovery = sibling("systemDiscovery").discoverySpec();
        return all;
    };
    /**
     * What is wrong with a parsed model answer, or null. Judged by the schema's required (non-optional)
     * top-level properties: one missing, or every one empty, means the action would show nothing real.
     * @param {string} name - schema name, as foundationModelsUtils.schema(name)
     * @param {Object} answer - the parsed answer
     * @returns {string|null}
     */
    lib.answerProblem = function (name, answer) {
        const spec = own[name] ? own[name]() : this.specs()[name];
        if (!spec) {
            throw new Error("No schema named " + name);
        }
        if (!answer || typeof answer !== "object" || Array.isArray(answer)) {
            return "no answer from the model";
        }
        const required = spec.properties.filter(p => !p.isOptional).map(p => p.name);
        const missing = required.filter(k => answer[k] === undefined || answer[k] === null);
        if (missing.length > 0) {
            return "answer is missing " + missing.join(", ") + " (keys: " + (Object.keys(answer).join(", ") || "none") + ")";
        }
        const isEmpty = v => (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
        if (required.length > 0 && required.every(k => isEmpty(answer[k]))) {
            return "answer is empty (keys: " + Object.keys(answer).join(", ") + ")";
        }
        return null;
    };
    /**
     * What an action's aiCheck hook returns: the summary line, the answer's shape, and its problem.
     * @param {string} name - schema name
     * @param {Object} answer - the parsed answer
     * @param {string} summary
     * @returns {{summary: string, answer: {keys: string[], chars: number}, problem: string|null}}
     */
    lib.outcome = function (name, answer, summary) {
        const isObject = answer && typeof answer === "object";
        return {
            summary: summary,
            answer: { keys: isObject ? Object.keys(answer) : [], chars: JSON.stringify(answer === undefined ? null : answer).length },
            problem: this.answerProblem(name, answer)
        };
    };
    /** Compiled schema for an action script. Throws with fromJSON's own message when the spec is invalid. */
    lib.compile = function (name) {
        const specs = this.specs();
        if (!specs[name]) {
            throw new Error("No schema named " + name);
        }
        return LanguageModel.Schema.fromJSON(specs[name]);
    };
    /** Compile every spec; one {name, ok, error?} each. No model call. */
    lib.compileAll = function () {
        const specs = this.specs();
        return Object.keys(specs).map(name => {
            try {
                LanguageModel.Schema.fromJSON(specs[name]);
                return { name: name, ok: true };
            }
            catch (err) {
                return { name: name, ok: false, error: (err && err.message) ? err.message : String(err) };
            }
        });
    };
    // Candidate ways to type a number or boolean property. Nothing documents them in omnifocus.d.ts, so
    // `ofo ai-check --schemas` reports which ones this OmniFocus accepts; use only ones that report ok.
    // Result on OmniFocus 4.9 / 2.48.0: integer, integer with minimum/maximum and the enum are ok;
    // number and boolean are rejected ("Unrecognized type"). Schemas use integer (bounded) and anyOf constants.
    const probes = {
        "type: integer": { name: "probe", properties: [{ name: "n", schema: { type: "integer" } }] },
        "type: number": { name: "probe", properties: [{ name: "n", schema: { type: "number" } }] },
        "type: boolean": { name: "probe", properties: [{ name: "b", schema: { type: "boolean" } }] },
        "integer with minimum and maximum": { name: "probe", properties: [{ name: "n", schema: { type: "integer", minimum: 1, maximum: 10 } }] },
        "enum of constants (documented)": { name: "probe", properties: [{ name: "e", schema: { name: "probe-enum", anyOf: [{ constant: "high" }, { constant: "low" }] } }] }
    };
    /** Compile the typing candidates; one {name, ok, error?} each. */
    lib.compileProbes = function () {
        return Object.keys(probes).map(name => {
            try {
                LanguageModel.Schema.fromJSON(probes[name]);
                return { name: name, ok: true };
            }
            catch (err) {
                return { name: name, ok: false, error: (err && err.message) ? err.message : String(err) };
            }
        });
    };
    return lib;
})();
