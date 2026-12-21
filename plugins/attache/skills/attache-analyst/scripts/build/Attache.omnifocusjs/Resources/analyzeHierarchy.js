/**
 * AI Hierarchical Analyzer - Omni Automation Plug-In
 *
 * Analyzes the complete OmniFocus hierarchy with configurable depth levels,
 * composable parsers, hierarchical batching for context window management,
 * and comprehensive GTD-aligned insights.
 *
 * Features:
 * - Configurable analysis depth (folders / folders+projects / complete)
 * - Hierarchical batching to respect Foundation Model context windows
 * - GTD-aligned insights: organizational health, flow/bottlenecks, workload, review quality
 * - Markdown report generation and export
 *
 * Requirements:
 * - OmniFocus 4.8+
 * - macOS 26+
 * - Apple Silicon (M1 or later)
 */

(() => {
    const action = new PlugIn.Action(async function(selection, sender) {
        // Load foundationModelsUtils library first
        const fmUtils = this.plugIn.library("foundationModelsUtils");

        // Check availability IMMEDIATELY before doing anything else
        if (!fmUtils.isAvailable()) {
            fmUtils.showUnavailableAlert();
            return;
        }

        try {
            if (!this.plugIn.library("preferencesManager").hasPreferences()) {
                console.log("No cached preferences. Run System Setup to enable.");
            }

            // Load all required libraries
            const folderParser = this.plugIn.library("folderParser");

            // Step 1: Configuration Form
            const configForm = new Form();

            // Depth Level Selection
            // @ts-ignore — 6th arg (nullOptionTitle) is optional at runtime
            const depthField = new Form.Field.Option(
                "depthLevel",
                "Analysis Depth",
                ["folders", "folders-projects", "complete"],
                [
                    "Folders Only (Quick - organizational structure)",
                    "Folders + Projects (Standard - includes flow analysis)",
                    "Complete Hierarchy (Deep - includes task quality)"
                ],
                "folders-projects"  // Default to standard
            );
            configForm.addField(depthField);

            // Folder Selection
            const allFoldersOption = folderParser.getAllFolders();

            // Create a special marker for "All Folders" option
            const ALL_FOLDERS_MARKER = "__ALL_FOLDERS__";

            const folderOptions = [ALL_FOLDERS_MARKER, ...allFoldersOption.map(f => f.folder)];
            const folderNames = ["All Folders", ...allFoldersOption.map(f => f.name)];

            // #185 Bug 1 — Default to the selected folder, else the folder containing the selected
            // project (or task's project). Falls back to "All Folders".
            const analysis = this.plugIn.library("hierarchyAnalysis");
            let defaultFolder = folderOptions[0]; // ALL_FOLDERS_MARKER
            const fromSelection = analysis.folderFromSelection(selection, allFoldersOption);
            const preselectedFromSelection = fromSelection !== null;
            if (preselectedFromSelection) {
                defaultFolder = fromSelection;
            }

            // @ts-ignore — 6th arg (nullOptionTitle) is optional at runtime
            const folderField = new Form.Field.Option(
                "selectedFolder",
                preselectedFromSelection ? "Starting Folder (from selection)" : "Starting Folder",
                folderOptions,
                folderNames,
                defaultFolder
            );
            configForm.addField(folderField);

            // Include Subfolders
            configForm.addField(new Form.Field.Checkbox(
                "includeSubfolders",
                "Include Subfolders Recursively",
                true
            ));

            // Generate Markdown Report
            configForm.addField(new Form.Field.Checkbox(
                "generateMarkdown",
                "Generate Markdown Report",
                true
            ));

            // Export to File
            configForm.addField(new Form.Field.Checkbox(
                "exportToFile",
                "Save Report to File (vs clipboard)",
                false
            ));

            const formResult = await configForm.show("Hierarchical Analysis", "Analyze");

            // Handle form cancellation
            if (!formResult) {
                return;  // User cancelled
            }

            // Extract form values
            const depthLevel = formResult.values["depthLevel"];
            const selectedFolder = formResult.values["selectedFolder"];
            const includeSubfolders = formResult.values["includeSubfolders"];
            const generateMarkdown = formResult.values["generateMarkdown"];
            const exportToFile = formResult.values["exportToFile"];

            // Steps 2-4: parse the hierarchy, batch it, ask the model (shared with `ofo ai-check`)
            const startFolder = selectedFolder === "__ALL_FOLDERS__" ? null : selectedFolder;
            const parsedData = analysis.parseScope(startFolder, depthLevel, includeSubfolders);
            const run = await analysis.runBatches(parsedData, depthLevel);
            const results = run.results;

            if (run.batches.length === 0) {
                const alert = new Alert(
                    "No Data to Analyze",
                    "The selected scope has no data. Please select a folder with projects or tasks."
                );
                alert.show();
                return;
            }

            // Step 5: Aggregate Insights
            const aggregatedInsights = analysis.aggregateInsights(results, parsedData, depthLevel, folderParser);

            // Step 6: Generate Report
            const folderNameForReport = selectedFolder === "__ALL_FOLDERS__" ? "All Folders" : selectedFolder.name;
            const report = analysis.generateReport(aggregatedInsights, depthLevel, folderNameForReport);

            // Step 7: Display Results
            if (generateMarkdown) {
                if (exportToFile) {
                    // Export to file
                    const folderName = selectedFolder === "__ALL_FOLDERS__" ? "AllFolders" : selectedFolder.name.replace(/[^a-zA-Z0-9]/g, '_');
                    const dateStr = new Date().toISOString().split('T')[0];
                    const filename = `OmniFocus_Hierarchy_${folderName}_${dateStr}.md`;

                    const wrapper = FileWrapper.withContents(filename, Data.fromString(report));
                    const fileSaver = new FileSaver();
                    // #185 Bug 2 — FileSaver.show() throws when the user cancels
                    // the OS save panel. Treat cancellation as a silent exit; only
                    // surface genuine save failures.
                    try {
                        await fileSaver.show(wrapper);
                    } catch (saveErr) {
                        const msg = (saveErr && saveErr.message) ? saveErr.message : String(saveErr);
                        if (/cancel/i.test(msg)) {
                            console.log("FileSaver cancelled by user");
                        } else {
                            new Alert("Save failed", msg).show();
                            console.error("FileSaver error:", saveErr);
                        }
                        return;
                    }
                } else {
                    // Copy to clipboard
                    Pasteboard.general.string = report;

                    const alert = new Alert(
                        "Project Health",
                        "Markdown report copied to clipboard!"
                    );
                    alert.addOption("OK");
                    alert.show();
                }
            } else {
                // Display in alert — adds "Flag Bottlenecks…" option when the
                // analysis surfaced project bottlenecks the user can flag. This
                // is the [P] apply path for Project Health: report-only → report
                // + dispatch, using the shared applyForm helper.
                const applyForm = this.plugIn.library("applyForm");
                const ofoCore = this.plugIn.library("ofoCore");
                const flaggableBottlenecks = collectFlaggableBottlenecks(aggregatedInsights);

                const alert = new Alert("Project Health", report);
                alert.addOption("Copy to Clipboard");
                if (flaggableBottlenecks.length > 0 && applyForm && ofoCore) {
                    alert.addOption("Flag Bottlenecks…");
                }
                alert.addOption("Done");

                const buttonIndex = await alert.show();
                if (buttonIndex === 0) {
                    Pasteboard.general.string = report;
                } else if (
                    flaggableBottlenecks.length > 0
                    && applyForm
                    && ofoCore
                    && buttonIndex === 1
                ) {
                    await applyBottleneckFlags(flaggableBottlenecks, applyForm, ofoCore);
                }
            }

        } catch (err) {
            new Alert(err.name, err.message).show();
            console.error(err);
        }
    });

    // Helper Functions

    /**
     * Extract bottlenecks that can be flagged in OmniFocus (those with a
     * projectId that resolves to a real project). Drops any unflaggable
     * entries (missing projectId or already-flagged project).
     */
    function collectFlaggableBottlenecks(insights) {
        if (!insights.flowAndBottlenecks || !insights.flowAndBottlenecks.bottlenecks) {
            return [];
        }
        const flaggable = [];
        const seen = {};
        insights.flowAndBottlenecks.bottlenecks.forEach(b => {
            if (!b.projectId || seen[b.projectId]) return;
            const proj = Project.byIdentifier(b.projectId);
            if (!proj || proj.flagged) return;
            seen[b.projectId] = true;
            flaggable.push({
                projectId: b.projectId,
                projectName: b.projectName || proj.name,
                issue: b.issue || '',
                recommendation: b.recommendation || ''
            });
        });
        return flaggable;
    }

    /**
     * Walk each flaggable bottleneck, show per-project confirmation Form,
     * dispatch accepted flags via ofoCore.updateProject. Surface a summary at
     * the end. Mirrors the analyzeSelected apply-path shape so the caller flow
     * is consistent across actions.
     */
    async function applyBottleneckFlags(bottlenecks, applyForm, ofoCore) {
        let appliedCount = 0;
        let skippedCount = 0;
        const issues = [];

        for (const b of bottlenecks) {
            const issueSnippet = b.issue ? ` — ${b.issue}` : '';
            const decision = await applyForm.confirmApply({
                itemName: b.projectName,
                title: 'Flag Bottleneck',
                confirmLabel: 'Apply',
                changes: [
                    {
                        key: 'flag',
                        label: `Flag project for attention${issueSnippet}`
                    }
                ]
            });

            if (decision.cancelled || !applyForm.anyAccepted(decision)) {
                skippedCount++;
                continue;
            }

            if (decision.apply.flag) {
                const res = ofoCore.updateProject({ id: b.projectId, flagged: true });
                if (!res.success) {
                    issues.push(`${b.projectName}: ${res.error || 'updateProject failed'}`);
                    continue;
                }
                appliedCount++;
            }
        }

        let summary = `Flagged ${appliedCount} project${appliedCount === 1 ? '' : 's'}.`;
        if (skippedCount > 0) {
            summary += `\nSkipped ${skippedCount}.`;
        }
        if (issues.length > 0) {
            summary += `\n\nIssues:\n  · ${issues.join('\n  · ')}`;
        }
        new Alert('Project Health — Flag Summary', summary).show();
    }

    // Validation
    action.validate = function(selection, sender) {
        return Device.current.operatingSystemVersion.atLeast(new Version('26'));
    };

    return action;
})();
