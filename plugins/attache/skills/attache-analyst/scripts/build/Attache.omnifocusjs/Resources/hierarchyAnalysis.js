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
        for (let i = 0; i < batches.length; i++) {
            const batch = batches[i];
            const entry = { batch: batch, promptChars: 0, ms: 0 };
            const started = Date.now();
            try {
                const prompt = batcher.generatePromptForBatch(batch);
                entry.promptChars = prompt.length;
                const schema = batcher.getSchemaForLevel(batch.level);
                // A session keeps every earlier prompt and answer in its context window, and each batch is
                // sized to fill the whole window, so every batch gets its own session.
                const session = fmUtils.createSession();
                const response = await session.respondWithSchema(prompt, schema, fmUtils.generationOptions("report"));
                let parsed;
                try {
                    parsed = JSON.parse(response);
                }
                catch (parseErr) {
                    throw new Error("Model answer is not valid JSON (" + String(response).length + " chars, ends: "
                        + JSON.stringify(String(response).slice(-60)) + "): " + parseErr.message);
                }
                entry.analysis = batcher.normalizeAnalysis(batch.level, parsed);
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
    // ──────── Aggregation and report ────────
    /**
     * Aggregate insights from all batch results
     */
    function aggregateInsights(results, parsedData, depthLevel, folderParser) {
        const insights = {
            timestamp: new Date().toISOString(),
            depthLevel: depthLevel,
            totalFolders: 0,
            totalProjects: 0,
            totalTasks: 0
        };
        // Calculate totals
        if (parsedData.folders) {
            const metrics = folderParser.aggregateMetrics(parsedData.folders);
            insights.totalFolders = metrics.totalFolders;
            insights.totalProjects = metrics.totalProjects;
            insights.totalTasks = metrics.totalTasks;
            insights.overallCompletionRate = metrics.overallCompletionRate;
        }
        // How many batches failed, and why: a failed batch must show in the report
        insights.batches = lib.failures(results);
        // Aggregate only the batches the model answered; nothing is computed from a failed one
        const answered = level => (results[level] || []).filter(r => !r.error);
        if (answered("folder").length > 0) {
            insights.organizationalHealth = aggregateFolderInsights(answered("folder"));
        }
        if (answered("project").length > 0) {
            insights.flowAndBottlenecks = aggregateProjectInsights(answered("project"));
        }
        if (answered("task").length > 0) {
            insights.workloadDistribution = aggregateTaskInsights(answered("task"));
        }
        // Calculate GTD alignment score
        insights.gtdAlignmentScore = calculateGTDScore(insights);
        return insights;
    }
    /**
     * Aggregate folder-level insights from multiple batches
     */
    function aggregateFolderInsights(folderResults) {
        const allStrengths = [];
        const allWeaknesses = [];
        const allFolderInsights = [];
        const allRecommendations = [];
        let avgScore = 0;
        folderResults.forEach(result => {
            if (result.error)
                return;
            const analysis = result.analysis;
            avgScore += analysis.organizationalHealth.score || 0;
            if (analysis.organizationalHealth.strengths) {
                allStrengths.push(...analysis.organizationalHealth.strengths);
            }
            if (analysis.organizationalHealth.weaknesses) {
                allWeaknesses.push(...analysis.organizationalHealth.weaknesses);
            }
            if (analysis.folderInsights) {
                allFolderInsights.push(...analysis.folderInsights);
            }
            if (analysis.recommendations) {
                allRecommendations.push(...analysis.recommendations);
            }
        });
        avgScore = folderResults.length > 0 ? avgScore / folderResults.length : 0;
        return {
            score: Math.round(avgScore * 10) / 10,
            strengths: [...new Set(allStrengths)], // Remove duplicates
            weaknesses: [...new Set(allWeaknesses)],
            folderInsights: allFolderInsights,
            recommendations: [...new Set(allRecommendations)]
        };
    }
    /**
     * Aggregate project-level insights from multiple batches
     */
    function aggregateProjectInsights(projectResults) {
        let totalHealthy = 0;
        let totalStalled = 0;
        const allBottlenecks = [];
        const allPriorityProjects = [];
        projectResults.forEach(result => {
            if (result.error)
                return;
            const analysis = result.analysis;
            totalHealthy += analysis.flowAnalysis.healthyFlowCount || 0;
            totalStalled += analysis.flowAnalysis.stalledCount || 0;
            if (analysis.bottlenecks) {
                allBottlenecks.push(...analysis.bottlenecks);
            }
            if (analysis.priorityProjects) {
                allPriorityProjects.push(...analysis.priorityProjects);
            }
        });
        return {
            healthyProjects: totalHealthy,
            stalledProjects: totalStalled,
            bottlenecks: allBottlenecks,
            priorityProjects: allPriorityProjects
        };
    }
    /**
     * Aggregate task-level insights from multiple batches
     */
    function aggregateTaskInsights(taskResults) {
        let totalOverloaded = 0;
        let totalManageable = 0;
        const allQualityIssues = [];
        const allNextActions = [];
        taskResults.forEach(result => {
            if (result.error)
                return;
            const analysis = result.analysis;
            if (analysis.workloadAssessment.isOverloaded) {
                totalOverloaded++;
            }
            else {
                totalManageable++;
            }
            if (analysis.taskQualityIssues) {
                allQualityIssues.push(...analysis.taskQualityIssues);
            }
            if (analysis.nextActionRecommendations) {
                allNextActions.push(...analysis.nextActionRecommendations);
            }
        });
        return {
            overloadedProjects: totalOverloaded,
            manageableProjects: totalManageable,
            taskQualityIssues: allQualityIssues,
            nextActionRecommendations: allNextActions
        };
    }
    /**
     * Calculate overall GTD alignment score
     */
    function calculateGTDScore(insights) {
        let score = 0;
        let factors = 0;
        // Factor 1: Organizational health
        if (insights.organizationalHealth) {
            score += insights.organizationalHealth.score;
            factors++;
        }
        // Factor 2: Project flow (healthy vs stalled ratio)
        if (insights.flowAndBottlenecks) {
            const total = insights.flowAndBottlenecks.healthyProjects + insights.flowAndBottlenecks.stalledProjects;
            if (total > 0) {
                const flowScore = (insights.flowAndBottlenecks.healthyProjects / total) * 10;
                score += flowScore;
                factors++;
            }
        }
        // Factor 3: Workload balance
        if (insights.workloadDistribution) {
            const total = insights.workloadDistribution.overloadedProjects + insights.workloadDistribution.manageableProjects;
            if (total > 0) {
                const workloadScore = (insights.workloadDistribution.manageableProjects / total) * 10;
                score += workloadScore;
                factors++;
            }
        }
        // No score from nothing: null when no part of the analysis was answered
        return factors > 0 ? Math.round((score / factors) * 10) / 10 : null;
    }
    /**
     * Generate Markdown report from aggregated insights
     */
    function generateReport(insights, depthLevel, folderName) {
        const lines = [];
        // Header
        lines.push("# OmniFocus Hierarchical Analysis Report");
        lines.push("");
        lines.push(`**Generated:** ${new Date().toLocaleString()}`);
        lines.push(`**Scope:** ${folderName}`);
        lines.push(`**Depth:** ${depthLevel}`);
        lines.push("");
        lines.push("---");
        lines.push("");
        // Failed AI batches come first: the numbers below cover only the batches that were answered
        if (insights.batches && insights.batches.failed > 0) {
            lines.push(`> ⚠️ **${sibling("foundationModelsUtils").unavailableLine(insights.batches.firstError)}** (${insights.batches.failed} of ${insights.batches.total} AI batches failed)`);
            lines.push(`> The findings below cover only the ${insights.batches.total - insights.batches.failed} batches that were answered.`);
            lines.push("");
        }
        // Executive Summary
        lines.push("## Executive Summary");
        lines.push("");
        if (insights.gtdAlignmentScore === null) {
            lines.push("**Overall GTD Alignment Score:** not available (the model answered no batch)");
        }
        else {
            lines.push(`**Overall GTD Alignment Score:** ${insights.gtdAlignmentScore}/10`);
        }
        lines.push("");
        lines.push(`**Scope:**`);
        lines.push(`- Total Folders: ${insights.totalFolders}`);
        lines.push(`- Total Projects: ${insights.totalProjects}`);
        if (depthLevel === "complete") {
            lines.push(`- Total Tasks: ${insights.totalTasks}`);
        }
        if (insights.overallCompletionRate !== undefined) {
            lines.push(`- Overall Completion Rate: ${insights.overallCompletionRate}%`);
        }
        lines.push("");
        // Key Findings
        lines.push(`**Key Findings:**`);
        if (insights.organizationalHealth) {
            lines.push(`- Organizational Health: ${insights.organizationalHealth.score}/10`);
        }
        if (insights.flowAndBottlenecks) {
            lines.push(`- Stalled Projects: ${insights.flowAndBottlenecks.stalledProjects}`);
            lines.push(`- Healthy Projects: ${insights.flowAndBottlenecks.healthyProjects}`);
        }
        if (insights.workloadDistribution) {
            lines.push(`- Overloaded Projects: ${insights.workloadDistribution.overloadedProjects}`);
        }
        lines.push("");
        lines.push("---");
        lines.push("");
        // 1. Organizational Health (Folders)
        if (insights.organizationalHealth) {
            lines.push("## 1. Organizational Health (Folders)");
            lines.push("");
            lines.push(`**Score:** ${insights.organizationalHealth.score}/10`);
            lines.push("");
            if (insights.organizationalHealth.strengths.length > 0) {
                lines.push("**Strengths:**");
                insights.organizationalHealth.strengths.forEach(s => {
                    lines.push(`- ✅ ${s}`);
                });
                lines.push("");
            }
            if (insights.organizationalHealth.weaknesses.length > 0) {
                lines.push("**Concerns:**");
                insights.organizationalHealth.weaknesses.forEach(w => {
                    lines.push(`- ⚠️ ${w}`);
                });
                lines.push("");
            }
            if (insights.organizationalHealth.recommendations.length > 0) {
                lines.push("**Recommendations:**");
                insights.organizationalHealth.recommendations.forEach((r, i) => {
                    lines.push(`${i + 1}. ${r}`);
                });
                lines.push("");
            }
            lines.push("---");
            lines.push("");
        }
        // 2. Flow & Bottlenecks (Projects)
        if (insights.flowAndBottlenecks) {
            lines.push("## 2. Flow & Bottlenecks (Projects)");
            lines.push("");
            lines.push(`**Healthy Projects:** ${insights.flowAndBottlenecks.healthyProjects}`);
            lines.push(`**Stalled Projects:** ${insights.flowAndBottlenecks.stalledProjects}`);
            lines.push("");
            if (insights.flowAndBottlenecks.bottlenecks.length > 0) {
                lines.push("### Bottlenecks Detected:");
                lines.push("");
                insights.flowAndBottlenecks.bottlenecks.forEach((b, i) => {
                    lines.push(`**${i + 1}. ${b.projectName}** (ID: ${b.projectId})`);
                    lines.push(`- Issue: ${b.issue}`);
                    if (b.daysStalled) {
                        lines.push(`- Days Stalled: ${b.daysStalled}`);
                    }
                    lines.push(`- Recommendation: ${b.recommendation}`);
                    lines.push("");
                });
            }
            if (insights.flowAndBottlenecks.priorityProjects.length > 0) {
                lines.push("### Priority Projects:");
                lines.push("");
                insights.flowAndBottlenecks.priorityProjects.forEach((p, i) => {
                    const urgencyEmoji = p.urgency === "High" ? "🔴" : p.urgency === "Medium" ? "🟡" : "🟢";
                    lines.push(`**${i + 1}. ${p.projectName}** ${urgencyEmoji} ${p.urgency} Urgency`);
                    lines.push(`- ${p.reason}`);
                    lines.push("");
                });
            }
            lines.push("---");
            lines.push("");
        }
        // 3. Workload Distribution (Tasks)
        if (insights.workloadDistribution) {
            lines.push("## 3. Workload Distribution (Tasks)");
            lines.push("");
            lines.push(`**Overloaded Projects:** ${insights.workloadDistribution.overloadedProjects}`);
            lines.push(`**Manageable Projects:** ${insights.workloadDistribution.manageableProjects}`);
            lines.push("");
            if (insights.workloadDistribution.taskQualityIssues.length > 0) {
                lines.push("### Task Quality Issues:");
                lines.push("");
                const issueCount = Math.min(10, insights.workloadDistribution.taskQualityIssues.length);
                for (let i = 0; i < issueCount; i++) {
                    const issue = insights.workloadDistribution.taskQualityIssues[i];
                    lines.push(`**${i + 1}. "${issue.taskName}"**`);
                    lines.push(`- Issue: ${issue.issue}`);
                    lines.push(`- Improvement: ${issue.improvement}`);
                    lines.push("");
                }
                if (insights.workloadDistribution.taskQualityIssues.length > 10) {
                    lines.push(`_...and ${insights.workloadDistribution.taskQualityIssues.length - 10} more issues_`);
                    lines.push("");
                }
            }
            if (insights.workloadDistribution.nextActionRecommendations.length > 0) {
                lines.push("### Recommended Next Actions:");
                lines.push("");
                const actionCount = Math.min(5, insights.workloadDistribution.nextActionRecommendations.length);
                for (let i = 0; i < actionCount; i++) {
                    const action = insights.workloadDistribution.nextActionRecommendations[i];
                    lines.push(`**${i + 1}. ${action.suggestedNextAction}**`);
                    lines.push(`- ${action.reasoning}`);
                    lines.push("");
                }
            }
            lines.push("---");
            lines.push("");
        }
        // Footer
        lines.push("---");
        lines.push("");
        lines.push("_Generated by Attache_");
        lines.push("");
        lines.push("_Powered by Apple Foundation Models (on-device AI)_");
        return lines.join("\n");
    }
    lib.aggregateInsights = aggregateInsights;
    lib.generateReport = generateReport;
    /**
     * Folder to preselect from what the user has selected in OmniFocus: a selected folder first,
     * else the parent folder of a selected project, else of a selected task's project.
     * @param {Object} selection - the action's selection
     * @param {Array} knownFolders - folders the form offers (folderParser.getAllFolders())
     * @returns {Folder|null} a folder from knownFolders, or null for "All Folders"
     */
    lib.folderFromSelection = function (selection, knownFolders) {
        const offered = (folder) => (folder && knownFolders.some(f => f.folder === folder)) ? folder : null;
        if (selection.folders && selection.folders.length > 0) {
            const chosen = offered(selection.folders[0]);
            if (chosen) {
                return chosen;
            }
        }
        const project = (selection.projects && selection.projects.length > 0)
            ? selection.projects[0]
            : ((selection.tasks && selection.tasks.length > 0) ? selection.tasks[0].containingProject : null);
        return project ? offered(project.parentFolder) : null;
    };
    return lib;
})();
