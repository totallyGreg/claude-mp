/**
 * Hierarchical Batcher Library for OmniFocus
 *
 * Context window management and batch creation for hierarchical AI analysis.
 * Creates level-appropriate batches with prompts and schemas for Foundation Models.
 *
 * Usage (in OmniFocus plugin):
 *   const batcher = this.plugIn.library("hierarchicalBatcher");
 *   const batches = batcher.batchByLevel(parsedData, "folders-projects");
 *
 * @version 1.0.0
 */

(() => {
    var lib = new PlugIn.Library(new Version("1.0"));

    // Batch sizing: the caller passes the character budget for one prompt's data,
    // from foundationModelsUtils.promptCharBudget(), so batches fit the window of
    // the model this Mac runs. Size is measured as the prompt prints it: inside an
    // indented array, which is larger than compact JSON.
    const MAX_TASKS_PER_PROJECT = 15;        // Limit tasks to avoid overwhelming analysis
    const NOTE_DIVISOR = 100;                // a task note gets budget/100 characters

    const PLUGIN_ID = "com.totallytools.omnifocus.attache";
    function fm() {
        return PlugIn.find(PLUGIN_ID, null).library("foundationModelsUtils");
    }

    function sizeOf(data) {
        return JSON.stringify([data], null, 2).length;
    }

    function requireBudget(charBudget) {
        if (!(charBudget > 0)) {
            throw new Error("charBudget is required: pass foundationModelsUtils.promptCharBudget(...)");
        }
        return charBudget;
    }

    /**
     * Create batches based on parsed data and depth level
     * Main entry point for batching
     * @param {Object} parsedData - Parsed hierarchy data
     * @param {string} depthLevel - "folders" | "folders-projects" | "complete"
     * @param {number} charBudget - characters of data per prompt (foundationModelsUtils.promptCharBudget)
     * @returns {Array} Array of batch objects with level, data, prompt, and schema
     */
    lib.batchByLevel = function(parsedData, depthLevel, charBudget) {
        requireBudget(charBudget);
        const batches = [];

        // Always include folder-level analysis
        const folderBatches = this.batchFoldersForAnalysis(parsedData.folders || [], charBudget);
        batches.push(...folderBatches);

        // Include project-level if requested
        if (depthLevel === "folders-projects" || depthLevel === "complete") {
            const projectBatches = this.batchProjectsForAnalysis(parsedData.folders || [], charBudget);
            batches.push(...projectBatches);
        }

        // Include task-level if complete analysis requested
        if (depthLevel === "complete") {
            const taskBatches = this.batchTasksForAnalysis(parsedData.projects || [], charBudget);
            batches.push(...taskBatches);
        }

        return batches;
    };

    /**
     * Create batches for folder-level analysis
     * Batches folder aggregate metrics to stay within context window
     * @param {Array} parsedFolders - Array of parsed folder objects
     * @param {number} charBudget - characters of data per prompt
     * @returns {Array} Array of folder batch objects
     */
    lib.batchFoldersForAnalysis = function(parsedFolders, charBudget) {
        requireBudget(charBudget);
        if (!parsedFolders || parsedFolders.length === 0) {
            return [];
        }

        const batches = [];
        let currentBatch = [];
        let currentSize = 0;

        parsedFolders.forEach(folder => {
            // Create folder summary (metrics only, no full hierarchy)
            const folderSummary = {
                name: folder.name,
                depth: folder.depth,
                health: folder.health,
                metrics: folder.metrics,
                subfolderCount: folder.subfolders ? folder.subfolders.length : 0,
                projectCount: folder.projects ? folder.projects.length : 0
            };

            const summarySize = sizeOf(folderSummary);

            // Check if adding this would exceed limit
            if (currentSize + summarySize > charBudget && currentBatch.length > 0) {
                batches.push({
                    level: "folder",
                    folders: currentBatch,
                    batchNumber: batches.length + 1
                });
                currentBatch = [];
                currentSize = 0;
            }

            currentBatch.push(folderSummary);
            currentSize += summarySize;
        });

        // Add remaining batch
        if (currentBatch.length > 0) {
            batches.push({
                level: "folder",
                folders: currentBatch,
                batchNumber: batches.length + 1
            });
        }

        return batches;
    };

    /**
     * Create batches for project-level analysis
     * Creates one batch per folder to maintain context
     * @param {Array} parsedFolders - Array of parsed folder objects with projects
     * @param {number} charBudget - characters of data per prompt
     * @returns {Array} Array of project batch objects
     */
    lib.batchProjectsForAnalysis = function(parsedFolders, charBudget) {
        requireBudget(charBudget);
        if (!parsedFolders || parsedFolders.length === 0) {
            return [];
        }

        const batches = [];

        // Process each folder separately to maintain context
        parsedFolders.forEach(folder => {
            if (!folder.projects || folder.projects.length === 0) {
                return;  // Skip folders with no projects
            }

            // If folder has many projects, split into multiple batches
            let currentBatch = [];
            let currentSize = 0;

            folder.projects.forEach(project => {
                const projectSummary = {
                    id: project.id,
                    name: project.name,
                    status: project.status,
                    type: project.type,
                    metrics: project.metrics,
                    gtdHealth: project.gtdHealth,
                    taskCount: project.taskCount || 0
                };

                const summarySize = sizeOf(projectSummary);

                // Check if we need to start a new batch
                if (currentSize + summarySize > charBudget && currentBatch.length > 0) {
                    batches.push({
                        level: "project",
                        folderName: folder.name,
                        folderHealth: folder.health,
                        projects: currentBatch,
                        batchNumber: batches.length + 1
                    });
                    currentBatch = [];
                    currentSize = 0;
                }

                currentBatch.push(projectSummary);
                currentSize += summarySize;
            });

            // Add remaining projects for this folder
            if (currentBatch.length > 0) {
                batches.push({
                    level: "project",
                    folderName: folder.name,
                    folderHealth: folder.health,
                    projects: currentBatch,
                    batchNumber: batches.length + 1
                });
            }
        });

        return batches;
    };

    /**
     * Create batches for task-level analysis
     * One batch per project, limited to max tasks
     * @param {Array} parsedProjects - Array of parsed project objects with tasks
     * @param {number} charBudget - characters of data per prompt
     * @returns {Array} Array of task batch objects
     */
    lib.batchTasksForAnalysis = function(parsedProjects, charBudget) {
        requireBudget(charBudget);
        const noteChars = Math.floor(charBudget / NOTE_DIVISOR);
        if (!parsedProjects || parsedProjects.length === 0) {
            return [];
        }

        const batches = [];

        parsedProjects.forEach(project => {
            if (!project.tasks || project.tasks.length === 0) {
                return;  // Skip projects with no tasks
            }

            // Limit tasks to prevent overwhelming analysis
            const candidates = project.tasks.slice(0, MAX_TASKS_PER_PROJECT);

            // Create task summaries (note excerpt scales with the window)
            const allSummaries = candidates.map(task => ({
                id: task.id,
                name: task.name,
                completed: task.completed,
                flagged: task.flagged,
                dueDate: task.dueDate,
                tags: task.tags,
                clarity: task.clarity,
                age: task.age,
                note: task.note ? task.note.substring(0, noteChars) : null
            }));

            // Keep as many tasks as fit the budget (at least one)
            const taskSummaries = [];
            let used = 0;
            for (const summary of allSummaries) {
                const size = sizeOf(summary);
                if (taskSummaries.length > 0 && used + size > charBudget) {
                    break;
                }
                taskSummaries.push(summary);
                used += size;
            }
            const tasksToAnalyze = taskSummaries;

            batches.push({
                level: "task",
                projectId: project.id,
                projectName: project.name,
                projectStatus: project.status,
                totalTasks: project.tasks.length,
                analyzingTasks: tasksToAnalyze.length,
                tasks: taskSummaries,
                batchNumber: batches.length + 1
            });
        });

        return batches;
    };

    /**
     * Generate GTD-aligned prompt for a batch
     * @param {Object} batch - Batch object with level and data
     * @returns {string} Prompt text for Foundation Model
     */
    lib.generatePromptForBatch = function(batch) {
        switch (batch.level) {
            case "folder":
                return this._generateFolderPrompt(batch);
            case "project":
                return this._generateProjectPrompt(batch);
            case "task":
                return this._generateTaskPrompt(batch);
            default:
                throw new Error(`Unknown batch level: ${batch.level}`);
        }
    };

    /**
     * Generate folder-level prompt (private)
     * @private
     */
    lib._generateFolderPrompt = function(batch) {
        const folderData = JSON.stringify(batch.folders, null, 2);

        return `Analyze the organizational structure of this OmniFocus folder hierarchy using GTD (Getting Things Done) principles.

FOLDERS (${batch.folders.length} folders in this batch):
${folderData}

Provide insights on:
1. **Organizational Health** - How well structured is the folder hierarchy? Is it balanced or are some folders overloaded?
2. **Folder-Level Insights** - Which specific folders need attention and why? (health, metrics, balance)
3. **Recommendations** - How to improve the organizational structure based on GTD best practices?

Focus on:
- Folder balance and distribution of work
- Clear separation of concerns
- Appropriate depth (not too flat, not too deep)
- Active vs. completed project ratios
- Areas needing consolidation or reorganization

Keep analysis actionable and specific to the folders shown.`;
    };

    /**
     * Generate project-level prompt (private)
     * @private
     */
    lib._generateProjectPrompt = function(batch) {
        const projectData = JSON.stringify(batch.projects, null, 2);

        return `Analyze the projects in folder "${batch.folderName}" (Folder Health: ${batch.folderHealth}) using GTD flow principles.

PROJECTS (${batch.projects.length} projects in this batch):
${projectData}

Provide insights on:
1. **Flow Analysis** - Which projects are moving well vs. stalled? What's the overall momentum?
2. **Bottlenecks** - Identify specific projects with issues:
   - No available next actions (stalled)
   - Overdue task accumulation (scope creep)
   - Missing context or notes (unclear outcomes)
   - Need review (30+ days since last review)
3. **Priority Projects** - Which projects need immediate attention and why? (urgency assessment)

For bottlenecks, provide:
- Project name and ID
- Specific issue description
- Days stalled (if applicable)
- Concrete recommendation to unblock

Focus on:
- GTD project health indicators
- Next action availability
- Clear completion criteria
- Review cadence
- Momentum and progress patterns

Keep recommendations specific and actionable.`;
    };

    /**
     * Generate task-level prompt (private)
     * @private
     */
    lib._generateTaskPrompt = function(batch) {
        const showingNote = batch.analyzingTasks < batch.totalTasks
            ? ` (showing ${batch.analyzingTasks} of ${batch.totalTasks} tasks)`
            : "";

        const taskData = JSON.stringify(batch.tasks, null, 2);

        return `Analyze the tasks in project "${batch.projectName}" (Status: ${batch.projectStatus}) for workload and quality${showingNote}.

TASKS:
${taskData}

Provide insights on:
1. **Workload Assessment** - Is this project overloaded? What's the task distribution? Is it realistic?
2. **Task Quality Issues** - Identify tasks with clarity problems:
   - Vague or unclear action language
   - Missing context (no tags)
   - Unclear scope or outcome
   - Questions or uncertainty in task names
3. **Next Action Recommendations** - What should be the clear, actionable next steps for this project?

For quality issues, reference specific tasks and suggest improvements.

Focus on:
- GTD next action criteria (clear, concrete, actionable)
- Task clarity and specificity
- Appropriate context tags
- Realistic time estimates
- Workload balance

Keep recommendations practical and specific to the tasks shown.`;
    };

    /**
     * Get LanguageModel.Schema for a batch level
     * @param {string} level - "folder" | "project" | "task"
     * @returns {LanguageModel.Schema} Schema object for structured output
     */
    lib.getSchemaForLevel = function(level) {
        switch (level) {
            case "folder":
                return this._getFolderSchema();
            case "project":
                return this._getProjectSchema();
            case "task":
                return this._getTaskSchema();
            default:
                throw new Error(`Unknown level: ${level}`);
        }
    };

    /**
     * Get folder-level schema (private)
     * @private
     */
    lib.folderSpec = function() {
        return {
            name: "folder-analysis-schema",
            properties: [
                {
                    name: "organizationalHealth",
                    description: "Overall assessment of folder hierarchy organization",
                    schema: {
                        name: "organizational-health",
                        properties: [
                            {
                                name: "score",
                                description: "Organizational quality score from 1-10",
                                schema: fm().integerSchema(1, 10)
                            },
                            {
                                name: "structure",
                                description: "Assessment of the folder structure (balanced, clear, etc.)"
                            },
                            {
                                name: "strengths",
                                description: "What's working well in the organization",
                                schema: fm().stringListSchema()
                            },
                            {
                                name: "weaknesses",
                                description: "What needs improvement in the organization",
                                schema: fm().stringListSchema()
                            }
                        ]
                    }
                },
                {
                    name: "folderInsights",
                    description: "Specific insights for individual folders",
                    schema: {
                        arrayOf: {
                            name: "folder-insight",
                            properties: [
                                { name: "folderName", description: "Name of the folder" },
                                { name: "health", description: "Excellent, Good, Fair, or Needs Attention" },
                                { name: "concern", description: "Specific issue or observation", isOptional: true }
                            ]
                        }
                    }
                },
                {
                    name: "recommendations",
                    description: "Actionable recommendations for improving folder organization",
                    schema: fm().stringListSchema()
                }
            ]
        };
    };

    lib._getFolderSchema = function() {
        return LanguageModel.Schema.fromJSON(this.folderSpec());
    };

    /**
     * Get project-level schema (private)
     * @private
     */
    lib.projectSpec = function() {
        return {
            name: "project-analysis-schema",
            properties: [
                {
                    name: "flowAnalysis",
                    description: "Overall project flow and momentum assessment",
                    schema: {
                        name: "flow-analysis",
                        properties: [
                            { name: "healthyFlowCount", description: "Number of projects with good momentum", schema: fm().integerSchema(0, 1000) },
                            { name: "stalledCount", description: "Number of stalled projects", schema: fm().integerSchema(0, 1000) },
                            { name: "summary", description: "Brief assessment of overall project flow" }
                        ]
                    }
                },
                {
                    name: "bottlenecks",
                    description: "Projects with specific issues blocking progress",
                    schema: {
                        arrayOf: {
                            name: "bottleneck",
                            properties: [
                                { name: "projectName", description: "Name of the project" },
                                { name: "projectId", description: "Project ID for reference" },
                                { name: "issue", description: "Specific issue: stalled, no next action, overdue accumulation, missing context, etc." },
                                { name: "daysStalled", description: "How many days the project has been stalled", isOptional: true, schema: fm().integerSchema(0, 3650) },
                                { name: "recommendation", description: "Specific action to unblock this project" }
                            ]
                        }
                    }
                },
                {
                    name: "priorityProjects",
                    description: "Projects requiring immediate attention",
                    schema: {
                        arrayOf: {
                            name: "priority-project",
                            properties: [
                                { name: "projectName", description: "Name of the project" },
                                { name: "reason", description: "Why this project needs attention now" },
                                { name: "urgency", description: "High, Medium, or Low urgency level" }
                            ]
                        }
                    }
                }
            ]
        };
    };

    lib._getProjectSchema = function() {
        return LanguageModel.Schema.fromJSON(this.projectSpec());
    };

    /**
     * Get task-level schema (private)
     * @private
     */
    lib.taskSpec = function() {
        return {
            name: "task-analysis-schema",
            properties: [
                {
                    name: "workloadAssessment",
                    description: "Assessment of task workload in this project",
                    schema: {
                        name: "workload-assessment",
                        properties: [
                            { name: "isOverloaded", description: "true if too many tasks, false if manageable", schema: fm().flagSchema("overloaded-flag") },
                            { name: "totalEstimatedHours", description: "Estimated total hours for all tasks", isOptional: true, schema: fm().integerSchema(0, 1000) },
                            { name: "distribution", description: "Description of how tasks are distributed" }
                        ]
                    }
                },
                {
                    name: "taskQualityIssues",
                    description: "Specific tasks with clarity or quality problems",
                    schema: {
                        arrayOf: {
                            name: "task-quality-issue",
                            properties: [
                                { name: "taskName", description: "Name of the task with issues" },
                                { name: "issue", description: "Specific problem: vague language, missing context, unclear scope, etc." },
                                { name: "improvement", description: "Suggested improvement for this task" }
                            ]
                        }
                    }
                },
                {
                    name: "nextActionRecommendations",
                    description: "Recommended next actions for this project",
                    schema: {
                        arrayOf: {
                            name: "next-action-recommendation",
                            properties: [
                                { name: "suggestedNextAction", description: "Clear, concrete next action" },
                                { name: "reasoning", description: "Why this should be the next action" }
                            ]
                        }
                    }
                }
            ]
        };
    };

    lib._getTaskSchema = function() {
        return LanguageModel.Schema.fromJSON(this.taskSpec());
    };

    /**
     * Turn a model answer into the shapes the report code reads: plain string lists
     * (the schema asks for [{text}]), numbers and booleans (the model sends text).
     * @param {string} level - "folder" | "project" | "task"
     * @param {Object} analysis - parsed model answer
     * @returns {Object} the same object, normalized
     */
    lib.normalizeAnalysis = function(level, analysis) {
        const utils = fm();
        if (level === "folder") {
            const health = analysis.organizationalHealth || (analysis.organizationalHealth = {});
            health.score = utils.toNumber(health.score, 0);
            health.strengths = utils.unwrapStringList(health.strengths);
            health.weaknesses = utils.unwrapStringList(health.weaknesses);
            analysis.recommendations = utils.unwrapStringList(analysis.recommendations);
        } else if (level === "project") {
            const flow = analysis.flowAnalysis || (analysis.flowAnalysis = {});
            flow.healthyFlowCount = utils.toNumber(flow.healthyFlowCount, 0);
            flow.stalledCount = utils.toNumber(flow.stalledCount, 0);
            (analysis.bottlenecks || []).forEach(b => {
                b.daysStalled = utils.toNumber(b.daysStalled, 0);
            });
        } else if (level === "task") {
            const workload = analysis.workloadAssessment || (analysis.workloadAssessment = {});
            workload.isOverloaded = utils.toBool(workload.isOverloaded);
            workload.totalEstimatedHours = utils.toNumber(workload.totalEstimatedHours, 0);
        }
        return analysis;
    };

    return lib;
})();
