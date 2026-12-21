/**
 * Hierarchy Analysis Library
 *
 * The AI pipeline behind Project Health (analyzeHierarchy): parse the folder
 * hierarchy, batch it to fit the model's window, ask the on-device model one
 * batch at a time. The action and `ofo ai-check` both call these functions,
 * so the headless check exercises exactly what the action runs.
 *
 * Usage (in OmniFocus plugin):
 *   const analysis = this.plugIn.library("hierarchyAnalysis");
 *   const parsed = analysis.parseScope(folderOrNull, "folders-projects", true);
 *   const run = await analysis.runBatches(parsed, "folders-projects");
 *
 * @version 1.0.0
 */
(() => {
    var lib = new PlugIn.Library(new Version("1.0"));
    const PLUGIN_ID = "com.totallytools.omnifocus.attache";
    function sibling(name) {
        return PlugIn.find(PLUGIN_ID, null).library(name);
    }
    /** Text of whatever was thrown: "Name: message", or its string form when it has no message. */
    lib.errorText = function (err) {
        if (err && err.message) {
            return (err.name && err.name !== "Error" ? err.name + ": " : "") + err.message;
        }
        return String(err);
    };
    /**
     * Parse the hierarchy to the depth the analysis needs.
     * @param {Folder|null} folder - starting folder, or null for every folder
     * @param {string} depthLevel - "folders" | "folders-projects" | "complete"
     * @param {boolean} includeSubfolders
     * @returns {{folders: Array, projects: Array}}
     */
    lib.parseScope = function (folder, depthLevel, includeSubfolders) {
        const folderParser = sibling("folderParser");
        const includeProjects = depthLevel === "folders-projects" || depthLevel === "complete";
        const parsedData = { folders: [], projects: [] };
        if (!folder) {
            parsedData.folders = folderParser.parseAllFolders(includeProjects);
        }
        else {
            parsedData.folders = [folderParser.parseFolder(folder, 0, includeSubfolders, includeProjects)];
        }
        // Complete depth also parses each project's tasks
        if (depthLevel === "complete") {
            const projectParser = sibling("projectParser");
            const taskParser = sibling("taskParser");
            const collectProjects = (parsedFolder) => {
                if (parsedFolder.projects) {
                    parsedFolder.projects.forEach(projectSummary => {
                        const project = flattenedProjects.find(p => p.id.primaryKey === projectSummary.id);
                        if (project) {
                            const parsedProject = projectParser.parseProject(project, true);
                            if (parsedProject.tasks) {
                                parsedProject.tasks = parsedProject.tasks.map(task => {
                                    const fullTask = flattenedTasks.find(t => t.id.primaryKey === task.id);
                                    return fullTask ? taskParser.parseTask(fullTask) : task;
                                });
                            }
                            parsedData.projects.push(parsedProject);
                        }
                    });
                }
                if (parsedFolder.subfolders) {
                    parsedFolder.subfolders.forEach(collectProjects);
                }
            };
            parsedData.folders.forEach(collectProjects);
        }
        return parsedData;
    };
    /**
     * Batch the parsed hierarchy and ask the model about each batch.
     * A batch that throws is recorded with its error and the run goes on.
     * @param {Object} parsedData - from parseScope
     * @param {string} depthLevel
     * @param {Function} [onBatch] - called as onBatch(entry, index, total) after each batch
     * @returns {Promise<{batches: Array, results: Object, budget: number}>}
     *   results[level] holds {batch, promptChars, ms, analysis?, error?} per batch
     */
    lib.runBatches = async function (parsedData, depthLevel, onBatch) {
        const fmUtils = sibling("foundationModelsUtils");
        const batcher = sibling("hierarchicalBatcher");
        const budget = fmUtils.promptCharBudget("report");
        const batches = batcher.batchByLevel(parsedData, depthLevel, budget);
        const results = { folder: [], project: [], task: [] };
        if (batches.length === 0) {
            return { batches: batches, results: results, budget: budget };
        }
        const session = fmUtils.createSession();
        for (let i = 0; i < batches.length; i++) {
            const batch = batches[i];
            const entry = { batch: batch, promptChars: 0, ms: 0 };
            const started = Date.now();
            try {
                const prompt = batcher.generatePromptForBatch(batch);
                entry.promptChars = prompt.length;
                const schema = batcher.getSchemaForLevel(batch.level);
                const response = await session.respondWithSchema(prompt, schema, fmUtils.generationOptions("report"));
                try {
                    entry.analysis = JSON.parse(response);
                }
                catch (parseErr) {
                    throw new Error("Model answer is not valid JSON (" + String(response).length + " chars, ends: "
                        + JSON.stringify(String(response).slice(-60)) + "): " + parseErr.message);
                }
            }
            catch (err) {
                console.error("Error processing " + batch.level + " batch:", err);
                entry.error = lib.errorText(err);
            }
            entry.ms = Date.now() - started;
            results[batch.level].push(entry);
            if (onBatch) {
                onBatch(entry, i, batches.length);
            }
        }
        return { batches: batches, results: results, budget: budget };
    };
    /** How many batches threw, and the first error text. */
    lib.failures = function (results) {
        let failed = 0;
        let total = 0;
        let firstError = null;
        ["folder", "project", "task"].forEach(level => {
            (results[level] || []).forEach(entry => {
                total++;
                if (entry.error) {
                    failed++;
                    if (firstError === null) {
                        firstError = entry.error;
                    }
                }
            });
        });
        return { total: total, failed: failed, firstError: firstError };
    };
    /** One line on what the model answered for a batch, from the fields the report reads. */
    lib.summarizeAnalysis = function (level, analysis) {
        const n = (list) => (Array.isArray(list) ? list.length : 0);
        if (!analysis) {
            return "no answer";
        }
        if (level === "folder") {
            const health = analysis.organizationalHealth || {};
            return "score " + health.score + "/10, " + n(health.strengths) + " strengths, "
                + n(health.weaknesses) + " weaknesses, " + n(analysis.recommendations) + " recommendations";
        }
        if (level === "project") {
            const flow = analysis.flowAnalysis || {};
            return (flow.healthyFlowCount || 0) + " healthy, " + (flow.stalledCount || 0) + " stalled, "
                + n(analysis.bottlenecks) + " bottlenecks, " + n(analysis.priorityProjects) + " priority projects";
        }
        const workload = analysis.workloadAssessment || {};
        return (workload.isOverloaded ? "overloaded" : "manageable") + ", " + n(analysis.taskQualityIssues)
            + " quality issues, " + n(analysis.nextActionRecommendations) + " next actions";
    };
    return lib;
})();
