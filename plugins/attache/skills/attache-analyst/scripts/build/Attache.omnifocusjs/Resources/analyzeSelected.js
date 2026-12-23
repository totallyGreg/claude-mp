/**
 * AI Selected Task Analyzer - Omni Automation Plug-In
 *
 * Analyzes selected tasks (1-5) using Apple Foundation Models to provide
 * detailed per-task analysis including clarity scoring, improvements, tags,
 * priority recommendations, and missing information.
 *
 * SYSTEM MAP TAG CATEGORIZATION (v2.13.0+)
 *
 * When the System Map is present and current, tag suggestions are sourced
 * from semantically-categorized lists (sm.tags.categories.contexts /
 * energy / duration / areas) so the AI picks ONE context AND ONE energy
 * (different categories) rather than two mutually-exclusive contexts.
 * Falls back to a flat list of existing tags when the map is missing or
 * stale — the no-invention constraint still holds either way.
 *
 * people / status / uncategorized are DELIBERATELY EXCLUDED from
 * suggestion-time (user-managed; AI shouldn't auto-assign Waiting:Sarah
 * or @hold without explicit signal). Same pattern as processInbox's AI
 * pre-fill (commit 59957f7).
 *
 * Requirements:
 * - OmniFocus 4.8+
 * - macOS 26+
 * - Apple Silicon (M1 or later)
 */

;(() => {
  const SYSTEM_MAP_TASK_NAME = "Attache System Map";
  const EXPECTED_SCHEMA_VERSION = 1;

  function section(title) {
    return `── ${title}`;
  }

  const action = new PlugIn.Action(async function (selection, sender) {
    // Load foundationModelsUtils library first
    const fmUtils = this.plugIn.library('foundationModelsUtils')

    // Check availability IMMEDIATELY before doing anything else
    if (!fmUtils.isAvailable()) {
      fmUtils.showUnavailableAlert()
      return
    }

    try {
      if (!this.plugIn.library('preferencesManager').hasPreferences()) {
        console.log('No cached preferences. Run System Setup to enable.')
      }

      // Validation
      const tasks = selection.tasks

      if (tasks.length === 0) {
        throw new Error('Please select at least one task to analyze.')
      }

      // Limit to 5 tasks to avoid long processing times
      if (tasks.length > 5) {
        throw new Error(
          'Please select 5 or fewer tasks. AI analysis can take time for multiple tasks.'
        )
      }

      // AI Analysis - session may be invalid
      const session = analysisSession(fmUtils)

      // Collect the user's existing tag taxonomy so we can constrain the AI's
      // tag suggestions to tags that already exist. Without this constraint the
      // AI invents new tags every call, producing unbounded tag sprawl over
      // time. (User feedback on v2.5.0; design principle: automated actions
      // use the user's existing organization, not invented structure.)
      const { existingTagsByName, categorizedTags } = tagContext(fmUtils)

      const results = []

      let failure = null
      for (const task of tasks) {
        let analysis
        try {
          analysis = await askAnalysis(task, session, categorizedTags, fmUtils)
        } catch (e) {
          console.error(e)
          failure = e
          break   // the tasks analysed so far still show below
        }

        // Defence-in-depth: even with prompt + schema-description constraint,
        // the model can still hallucinate tags. Post-filter to only tags that
        // actually exist in the user's OF database (case-insensitive match,
        // re-mapped to the canonical case). This is the user-visible safety
        // net — the apply-path never offers a tag the user didn't define.
        analysis.suggestedTags = constrainTagsToExisting(
          analysis.suggestedTags,
          existingTagsByName
        )

        // Coerce estimatedMinutes to a Number even though the schema
        // declares `type: 'integer'` — Foundation Models has been observed
        // to ignore type hints under load (the schema constrains INTENT,
        // not OUTPUT). Task.estimatedMinutes is strict ("requires a Number,
        // but was passed value of type String"); this normalizer is the
        // user-visible safety net. Every downstream consumer below sees
        // a Number or null. See AGENTS.md G1 + G6 for the full pattern.
        analysis.estimatedMinutes = coerceEstimateMinutes(analysis.estimatedMinutes)

        results.push({
          task: task,
          analysis: analysis,
        })
      }

      if (failure) await new Alert('Analyze Selected', fmUtils.unavailableLine(failure)).show()
      if (results.length === 0) return

      // Display Results (with apply-path)
      const applyForm = this.plugIn.library('applyForm')
      const ofoCore = this.plugIn.library('ofoCore')
      await displayResults(results, applyForm, ofoCore)
    } catch (err) {
      new Alert(err.name, err.message).show()
      console.error(err)
    }
  })

  /**
   * The model call for one task: the parsed answer, before any post-filtering. Throws when the call or the parse fails.
   * Shared by the action and `ofo ai check analyzeSelected`.
   */
  async function askAnalysis(task, session, categorizedTags, fmUtils) {
    const taskContext = buildTaskContext(task, fmUtils)
    const schema = fmUtils.schema('analyzeSelected')

      // Craft the prompt. Tag section prefers semantic categorization from
      // the System Map (gives the AI signal to pick across categories rather
      // than within one) and falls back to a flat list when the map is
      // unavailable. Either way the no-invention constraint holds — a
      // downstream post-filter (constrainTagsToExisting) drops anything the
      // model hallucinated.
      const tagListSection = buildTagSection(categorizedTags)

      const prompt = `Analyze this OmniFocus task and provide structured feedback:

TASK DETAILS:
${taskContext}

${tagListSection}

Please analyze:
1. How clear and actionable is this task? (Rate 1-10)
2. Would a different task name be clearer? If yes, suggest one.
3. What 2-3 tags from the EXISTING TAGS sections above would be most relevant? Prefer one tag per category (one context, one energy, etc.) — different categories. Do NOT invent new tags — if no existing tags fit, return an empty array.
4. What priority should this have? (high/medium/low)
5. How long might this take? (in minutes — propose a whole number; if the task currently has no estimate, ALWAYS suggest one even if uncertain, because a starting point the user can adjust is more useful than blank.)
6. What specific improvements would make this task better?
7. What information is missing that would help complete this task?

Be specific and practical in your suggestions.`

    const response = await session.respondWithSchema(prompt, schema, fmUtils.generationOptions('analysis'))
    return JSON.parse(response)
  }

  function analysisSession(fmUtils) {
    return fmUtils.createSession(
      "You are a GTD productivity coach. Be concise and direct. Use specific GTD " +
      "vocabulary: next actions, projects, contexts. Focus on what is actionable right now."
    )
  }

  /** The user's existing tags (canonical case by lowercase name) and the System Map's categorized tag list. */
  function tagContext(fmUtils) {
    const existingTagNames = collectExistingTagNames()
    const existingTagsByName = {}
    existingTagNames.forEach(n => { existingTagsByName[n.toLowerCase()] = n })
    return { existingTagsByName, categorizedTags: collectCategorizedTags(loadSystemMapSoft(), existingTagNames, fmUtils) }
  }

  // Helper Functions

  /**
   * Collect every tag name in the user's OmniFocus database (walks the tag
   * tree recursively so nested tags are included). Returns canonical-case
   * names in document order, deduped. Dropped tags are excluded.
   */
  function collectExistingTagNames() {
    const out = []
    const seen = {}
    function walk(tagList) {
      tagList.forEach(t => {
        if (t.status === Tag.Status.Dropped) return
        if (!seen[t.name]) {
          seen[t.name] = true
          out.push(t.name)
        }
        if (t.children && t.children.length > 0) {
          walk(t.children)
        }
      })
    }
    walk(tags) // top-level OF global
    return out
  }

  /**
   * Soft-load the System Map for tag categorization. Mirrors
   * processInbox v2.12.0's soft-load (commit 59957f7) — null on missing
   * / corrupt / stale rather than hard-blocking, because flat-list
   * fallback still works and the no-invention constraint still holds.
   *
   * NOTE: this helper is duplicated in processInbox.js. When a third
   * consumer needs it (likely the next AI-driven action), extract to a
   * shared library (`Resources/tagTaxonomy.js`) and have both call it.
   * AGENTS.md design principle 3 sets the 3-consumer threshold for
   * extraction; we're at 2.
   */
  function loadSystemMapSoft() {
    const candidates = flattenedTasks.filter(t => t.name === SYSTEM_MAP_TASK_NAME)
    if (candidates.length === 0) return null
    let sm
    try {
      sm = JSON.parse(candidates[0].note || "{}")
    } catch (e) { return null }
    if (typeof sm.schemaVersion !== "number") return null
    if (sm.schemaVersion < EXPECTED_SCHEMA_VERSION) return null
    return sm
  }

  /**
   * Pull categorized tag names from the System Map's tags.categories.*
   * (contexts / energy / duration / areas). `existingTagNames` is passed
   * as the flat-list fallback when the map is missing or didn't categorize
   * a given category.
   *
   * DELIBERATELY EXCLUDES people / status / uncategorized — those are
   * user-managed; AI shouldn't auto-assign Waiting:Sarah or @hold without
   * explicit signal. Same exclusion as processInbox v2.12.0.
   */
  function collectCategorizedTags(sm, existingTagNames, fmUtils) {
    // The tag lists may use half the prompt; each of the four categories a quarter of that.
    // The most-used tags (by available task count) stay when a list has to be cut.
    const share = Math.floor(fmUtils.promptCharBudget('analysis') / 2)
    const bound = (names, charShare) => fmUtils.boundList(names, tagUse, charShare)
    const result = {
      contexts: [],
      energy: [],
      duration: [],
      areas: [],
      flat: bound(existingTagNames || [], share)
    }
    if (!sm || !sm.tags || !sm.tags.categories) return result
    const cats = sm.tags.categories
    const perCategory = Math.floor(share / 4)
    result.contexts = bound(extractCategoryNames(cats.contexts), perCategory)
    result.energy = bound(extractCategoryNames(cats.energy), perCategory)
    result.duration = bound(extractCategoryNames(cats.duration), perCategory)
    result.areas = bound(extractCategoryNames(cats.areas), perCategory)
    return result
  }

  /** How much a tag is used: its available tasks. */
  function tagUse(name) {
    const tag = flattenedTags.byName(name)
    return tag && tag.availableTasks ? tag.availableTasks.length : 0
  }

  function extractCategoryNames(catList) {
    if (!Array.isArray(catList)) return []
    return catList
      .map(entry => entry && entry.name)
      .filter(name => typeof name === "string" && name.length > 0)
      .filter(name => flattenedTags.byName(name) !== null) // user-deleted-since-refresh
  }

  /**
   * Build the EXISTING TAGS prompt section. Prefers categorized layout
   * when the System Map gave us one; falls back to flat list when not.
   * The categorized form gives the AI semantic signal to pick across
   * categories (one context AND one energy) rather than within one
   * (two mutually-exclusive contexts).
   */
  function buildTagSection(cats) {
    const sections = []
    if (cats.contexts.length > 0) sections.push(`CONTEXTS (pick 0-1, where the task happens): ${cats.contexts.join(", ")}`)
    if (cats.energy.length > 0)   sections.push(`ENERGY   (pick 0-1, effort needed):      ${cats.energy.join(", ")}`)
    if (cats.duration.length > 0) sections.push(`DURATION (pick 0-1, how long):           ${cats.duration.join(", ")}`)
    if (cats.areas.length > 0)    sections.push(`AREAS    (pick 0-1, life area):          ${cats.areas.join(", ")}`)

    if (sections.length > 0) {
      return "EXISTING TAGS (choose ONLY from these — never invent):\n" + sections.join("\n")
    }

    // Fallback: flat list (System Map missing or didn't categorize).
    if (cats.flat.length === 0) {
      return "EXISTING TAGS: (none configured — return empty suggestedTags array)"
    }
    return "EXISTING TAGS (choose ONLY from this list — never invent):\n" + cats.flat.join(", ")
  }

  /**
   * Coerce the AI's estimatedMinutes value to a positive integer or null.
   *
   * Even with `schema: { type: 'integer' }` on the field, FM has been
   * observed to return strings (the schema is a constraint on intent,
   * not a guarantee on output). Task.estimatedMinutes is strict
   * ("requires a Number, but was passed value of type String"); this is
   * the dispatch-site safety net. Returns null for empty / invalid /
   * non-positive values (downstream truthiness guards then just-work —
   * null short-circuits the apply prompt).
   *
   * See AGENTS.md G6 for the general parse-time-normalization pattern.
   */
  function coerceEstimateMinutes(value) {
    if (value === null || value === undefined || value === '') return null
    const n = Number(value)
    if (!Number.isFinite(n) || n <= 0) return null
    return Math.round(n)
  }

  /**
   * Filter AI-suggested tag names down to those that actually exist in the
   * user's OmniFocus tag list. Case-insensitive comparison; the returned
   * names are remapped to canonical case (so dispatch via tagTask
   * always matches the right Tag object via flattenedTags.byName).
   *
   * This is the user-visible "no invented tags" gate: even if the model
   * ignores the prompt constraint, hallucinated tags are dropped before
   * they reach displayResults or the apply-path form.
   */
  function constrainTagsToExisting(suggestedTags, existingTagsByName) {
    if (!Array.isArray(suggestedTags)) return []
    const out = []
    const used = {}
    suggestedTags.forEach(raw => {
      if (typeof raw !== 'string') return
      const key = raw.trim().toLowerCase()
      if (!key) return
      const canonical = existingTagsByName[key]
      if (!canonical) return
      if (used[canonical]) return
      used[canonical] = true
      out.push(canonical)
    })
    return out
  }

  /**
   * Build comprehensive context about a task for AI analysis
   */
  function buildTaskContext(task, fmUtils) {
    const lines = []

    lines.push(`Name: ${task.name}`)

    if (task.note) {
      // A note can be any length: keep it to a quarter of the prompt budget so it can't overflow the window
      lines.push(`Note: ${task.note.slice(0, Math.floor(fmUtils.promptCharBudget('analysis') / 4))}`)
    }

    if (task.containingProject) {
      lines.push(`Project: ${task.containingProject.name}`)
    }

    if (task.tags.length > 0) {
      lines.push(`Current Tags: ${task.tags.map((t) => t.name).join(', ')}`)
    }

    if (task.dueDate) {
      const dueStr = task.dueDate.toLocaleDateString()
      lines.push(`Due Date: ${dueStr}`)
    }

    if (task.deferDate) {
      const deferStr = task.deferDate.toLocaleDateString()
      lines.push(`Defer Date: ${deferStr}`)
    }

    if (task.estimatedMinutes) {
      lines.push(`Current Estimate: ${task.estimatedMinutes} minutes`)
    }

    lines.push(`Flagged: ${task.flagged ? 'Yes' : 'No'}`)

    return lines.join('\n')
  }

  /**
   * Display analysis results in a formatted alert
   */
  async function displayResults(results, applyForm, ofoCore) {
    let message = ''

    results.forEach((result, index) => {
      const { task, analysis } = result

      if (index > 0) message += '\n\n' + '─'.repeat(44) + '\n\n'

      message += `${section(task.name)}\n\n`

      // Clarity score
      message += `Clarity Score: ${analysis.clarity}/10\n`

      // Suggested improvements
      if (analysis.suggestedName) {
        message += `\nSuggested Name:\n→ ${analysis.suggestedName}\n`
      }

      // Priority and estimate
      message += `\nPriority: ${analysis.priority.toUpperCase()}\n`
      if (analysis.estimatedMinutes) {
        message += `Est. Time: ${analysis.estimatedMinutes} minutes\n`
      }

      // Tags
      if (analysis.suggestedTags && analysis.suggestedTags.length > 0) {
        message += `\nSuggested Tags:\n`
        analysis.suggestedTags.forEach((tag) => {
          message += `  · ${tag}\n`
        })
      }

      // Improvements
      if (analysis.improvements && analysis.improvements.length > 0) {
        message += `\nImprovements:\n`
        analysis.improvements.forEach((improvement) => {
          message += `  · ${improvement}\n`
        })
      }

      // Missing info
      if (analysis.missingInfo && analysis.missingInfo.length > 0) {
        message += `\nMissing Information:\n`
        analysis.missingInfo.forEach((info) => {
          message += `  · ${info}\n`
        })
      }
    })

    // Show results — offer Apply Changes when libs are available and at least
    // one task has a structured suggestion that can be dispatched via ofoCore.
    const anyApplyable = results.some(hasApplyableChanges)
    const alert = new Alert('Clarify Tasks', message)
    alert.addOption('Copy to Clipboard')
    if (anyApplyable && applyForm && ofoCore) {
      alert.addOption('Apply Changes…')
    }
    alert.addOption('Done')

    const buttonIndex = await alert.show()
    if (buttonIndex === 0) {
      // Copy to clipboard
      Pasteboard.general.string = message
    } else if (anyApplyable && applyForm && ofoCore && buttonIndex === 1) {
      await applyChanges(results, applyForm, ofoCore)
    }
  }

  /**
   * Are any of the AI's suggestions for this task actually applyable?
   * (i.e., differ from the current task state).
   */
  function hasApplyableChanges(result) {
    const { task, analysis } = result
    if (analysis.suggestedName && analysis.suggestedName !== task.name) return true
    if (analysis.estimatedMinutes && analysis.estimatedMinutes !== task.estimatedMinutes) return true
    if (analysis.suggestedTags && analysis.suggestedTags.length > 0) {
      const existing = task.tags.map((t) => t.name)
      if (analysis.suggestedTags.some((t) => existing.indexOf(t) === -1)) return true
    }
    const priority = (analysis.priority || '').toLowerCase()
    if (priority === 'high' && !task.flagged) return true
    return false
  }

  /**
   * Walk each task with applyable suggestions, show per-task confirmation Form,
   * dispatch accepted changes via ofoCore. Surface a summary alert at the end.
   */
  async function applyChanges(results, applyForm, ofoCore) {
    let appliedCount = 0
    let skippedCount = 0
    const issues = []

    for (const result of results) {
      const { task, analysis } = result
      if (!hasApplyableChanges(result)) continue

      const changes = []

      if (analysis.suggestedName && analysis.suggestedName !== task.name) {
        changes.push({
          key: 'name',
          label: `Rename to: "${analysis.suggestedName}"`,
        })
      }

      if (analysis.estimatedMinutes && analysis.estimatedMinutes !== task.estimatedMinutes) {
        const currentEst = task.estimatedMinutes
          ? ` (currently ${task.estimatedMinutes} min)`
          : ''
        changes.push({
          key: 'estimate',
          label: `Set estimate: ${analysis.estimatedMinutes} min${currentEst}`,
        })
      }

      let newTags = []
      if (analysis.suggestedTags && analysis.suggestedTags.length > 0) {
        const existing = task.tags.map((t) => t.name)
        newTags = analysis.suggestedTags.filter((t) => existing.indexOf(t) === -1)
        if (newTags.length > 0) {
          changes.push({
            key: 'tags',
            label: `Add tags: ${newTags.join(', ')}`,
          })
        }
      }

      const priority = (analysis.priority || '').toLowerCase()
      if (priority === 'high' && !task.flagged) {
        changes.push({
          key: 'flag',
          label: 'Flag as high priority',
        })
      }

      if (changes.length === 0) continue

      const decision = await applyForm.confirmApply({
        itemName: task.name,
        changes: changes,
      })

      if (decision.cancelled || !applyForm.anyAccepted(decision)) {
        skippedCount++
        continue
      }

      // Single updateTask call for name/estimate/flag
      const updateArgs = { id: task.id.primaryKey }
      let hasUpdate = false
      if (decision.apply.name) {
        updateArgs.name = analysis.suggestedName
        hasUpdate = true
      }
      if (decision.apply.estimate) {
        updateArgs.estimate = analysis.estimatedMinutes
        hasUpdate = true
      }
      if (decision.apply.flag) {
        updateArgs.flagged = true
        hasUpdate = true
      }
      if (hasUpdate) {
        const upd = ofoCore.updateTask(updateArgs)
        if (!upd.success) {
          issues.push(`${task.name}: ${upd.error || 'updateTask failed'}`)
          continue
        }
      }

      // Separate tagTask call (additive, preserves existing tags)
      if (decision.apply.tags && newTags.length > 0) {
        const tagRes = ofoCore.tagTask({ id: task.id.primaryKey, add: newTags })
        if (!tagRes.success) {
          issues.push(`${task.name} (tags): ${tagRes.error || 'tagTask failed'}`)
          continue
        }
        if (tagRes.warnings && tagRes.warnings.length > 0) {
          tagRes.warnings.forEach((w) => issues.push(`${task.name}: ${w}`))
        }
      }

      appliedCount++
    }

    let summary = `Applied changes to ${appliedCount} task${appliedCount === 1 ? '' : 's'}.`
    if (skippedCount > 0) {
      summary += `\nSkipped ${skippedCount}.`
    }
    if (issues.length > 0) {
      summary += `\n\nIssues:\n  · ${issues.join('\n  · ')}`
    }
    new Alert('Clarify Tasks — Apply Summary', summary).show()
  }

  // Require tasks selected AND macOS 26+ for Apple Foundation Models
  // `ofo ai check analyzeSelected [--project <id>]`: the analysis of one task, nothing applied.
  // The task is the first open one in the project, or the first available inbox task without --project.
  action.aiCheck = async function (args) {
    const installed = PlugIn.find('com.totallytools.omnifocus.attache', null)
    const fmUtils = installed.library('foundationModelsUtils')
    let pool = inbox
    if (args.project) {
      const project = Project.byIdentifier(String(args.project))
      if (!project) throw new Error('Project not found: ' + args.project)
      pool = project.flattenedTasks
    }
    const task = pool.find(t => !t.completed && !t.dropped)
    if (!task) return { summary: 'no open task to analyze: the action makes no model call' }
    const answer = await askAnalysis(task, analysisSession(fmUtils), tagContext(fmUtils).categorizedTags, fmUtils)
    return installed.library('aiSchemas').outcome('analyzeSelected', answer, `"${task.name}": clarity ${answer && answer.clarity}`)
  }

  action.validate = function (selection, sender) {
    return (
      selection.tasks.length > 0 &&
      Device.current.operatingSystemVersion.atLeast(new Version('26'))
    )
  }

  return action
})()
