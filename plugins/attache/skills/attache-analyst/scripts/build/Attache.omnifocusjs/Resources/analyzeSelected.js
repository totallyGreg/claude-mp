/**
 * Clarify Tasks - Omni Automation Plug-In
 *
 * For the selected tasks (1-5): find which shared fields each note is missing (no AI), have the on-device
 * model infer them from the task and its surroundings (note, project, neighbouring tasks, tags), and show
 * everything in one summary. "Add All" writes it to the notes; "Edit…" opens one form per task, already
 * filled in. Nothing is saved before one of those. The fields: docs/reference/note-template.md.
 *
 * What a task needs depends on its kind:
 *   - action:   Outcome, Done when, Next
 *   - decision: Outcome, Response (the options); Response is never inferred, the model can't know the options
 *
 * The summary also offers steps, for actions that have an outcome and no sub-tasks yet.
 * Without Apple Intelligence the summary lists what is missing, and Edit… opens empty forms.
 */

;(() => {
  const SYSTEM_MAP_TASK_NAME = "Attache System Map";
  const EXPECTED_SCHEMA_VERSION = 1;
  const MAX_STEPS = 7

  const FIELD_LABELS = {
    Outcome: 'Outcome: what is true when it is done',
    'Done when': 'Done when: how you will check it',
    Next: 'Next: the one next move',
    Response: 'Response: the options, and what follows each',
  }
  const NEEDS = { action: ['Outcome', 'Done when', 'Next'], decision: ['Outcome', 'Response'] }
  const DRAFT_KEYS = { Outcome: 'outcome', 'Done when': 'doneWhen', Next: 'next' }

  const action = new PlugIn.Action(async function (selection, sender) {
    try {
      this.plugIn.library('selectionEdits').save(selection)
      const tasks = selection.tasks
      if (tasks.length === 0) throw new Error('Please select at least one task to clarify.')
      if (tasks.length > 5) throw new Error('Please select 5 or fewer tasks.')

      const fmUtils = this.plugIn.library('foundationModelsUtils')
      const ofoCore = this.plugIn.library('ofoCore')
      const applyForm = this.plugIn.library('applyForm')
      const aiOn = fmUtils.isAvailable()

      const items = []
      for (const task of tasks) {
        const item = { task: task, missing: missingFields(task, ofoCore), drafts: {}, error: null }
        if (aiOn && item.missing.some((name) => DRAFT_KEYS[name])) {
          try {
            item.drafts = usefulDrafts(await askDrafts(task, fmUtils), item.missing, task, ofoCore)
          } catch (e) {
            console.error(e)
            item.error = e   // one refused task must not stop the others
          }
        }
        items.push(item)
      }

      const choice = await showSummary(items, aiOn, ofoCore, fmUtils)
      if (choice === 'Cancel' || choice === 'Done') return
      for (const { task, missing, drafts } of items) {
        if (missing.length === 0) continue
        saveFields(task, (choice === 'Edit…' ? await askFields(task, missing, drafts) : drafts) || {}, ofoCore)
      }
      if (choice.endsWith('Suggest Steps…')) {
        await suggestSteps(tasks.filter((t) => wantsSteps(t, ofoCore)), applyForm, ofoCore, fmUtils)
      }
    } catch (err) {
      new Alert(err.name, err.message).show()
      console.error(err)
    }
  })

  /** A decision, judged by the wording: the Decide tag marks a mindset, not a kind of task. */
  function kindOf(task, fields) {
    const asksToChoose = /^(decide|choose|pick|select|approve|consider|which|whether|should)\b/i.test(task.name.trim())
    return asksToChoose || fields.Response !== undefined ? 'decision' : 'action'
  }

  /** The fields this task's kind needs and its note doesn't hold. */
  function missingFields(task, ofoCore) {
    const fields = ofoCore.noteFields(task.note)
    return NEEDS[kindOf(task, fields)].filter((name) => !fields[name])
  }

  /** An action with an outcome (in its note, or about to be added) and no sub-tasks. */
  function wantsSteps(task, ofoCore, drafts) {
    const fields = ofoCore.noteFields(task.note)
    return kindOf(task, fields) === 'action' && !!(fields.Outcome || (drafts || {}).Outcome) && task.children.length === 0
  }

  /** The one summary: every task with its inferred fields. Returns the label of the button pressed. */
  async function showSummary(items, aiOn, ofoCore, fmUtils) {
    const text = items.map(({ task, missing, drafts, error }) => {
      const lines = missing.map((name) => `${name}: ${drafts[name] || (DRAFT_KEYS[name] ? '(empty)' : '(yours to write)')}`)
      if (missing.length === 0) lines.push('Has every field.')
      if (error) lines.push(fmUtils.unavailableLine(error))
      return [`── ${task.name}`].concat(lines).join('\n')
    }).join('\n\n')
    const inferred = items.some(({ drafts }) => Object.keys(drafts).length > 0)
    const steps = aiOn && items.some(({ task, drafts }) => wantsSteps(task, ofoCore, drafts))
    const incomplete = items.some(({ missing }) => missing.length > 0)

    const buttons = []
    if (inferred) buttons.push('Add All')
    if (steps) buttons.push(inferred ? 'Add All, then Suggest Steps…' : 'Suggest Steps…')
    if (incomplete) buttons.push('Edit…', 'Cancel')
    else buttons.unshift('Done')
    const alert = new Alert('Clarify Tasks', text)
    buttons.forEach((label) => alert.addOption(label))
    return buttons[await alert.show()]
  }

  /** One text box per field, holding its draft. Returns the filled-in ones by field, or null on Cancel. */
  async function askFields(task, names, drafts) {
    const form = new Form()
    names.forEach((name) => form.addField(new Form.Field.String(name, FIELD_LABELS[name], drafts[name] || '')))
    let result
    try {
      result = await form.show(task.name, 'Save')
    } catch (e) {
      return null   // some builds reject on Cancel (AGENTS.md G3)
    }
    if (!result) return null
    const answers = {}
    names.forEach((name) => {
      const text = (result.values[name] || '').trim()
      if (text) answers[name] = text
    })
    return answers
  }

  /** Write each answer as its own section; the rest of the note stays as it is. Throws when a write fails. */
  function saveFields(task, answers, ofoCore) {
    Object.keys(answers).forEach((name) => {
      const res = ofoCore.updateTask({ id: task.id.primaryKey, noteSection: name, noteText: answers[name], create: true })
      if (!res.success) throw new Error(`${task.name}: could not save ${name}. ${res.error || ''}`)
    })
  }

  /** The model call that infers the fields: the parsed answer. Shared by the action and `ofo ai check analyzeSelected`. */
  async function askDrafts(task, fmUtils) {
    const session = fmUtils.createSession(
      'You complete a to-do item from its title and surroundings, the way its owner would. ' +
      'Infer what is most likely meant. Write plainly and briefly. Never invent names, dates, prices or numbers.'
    )
    const prompt = `TO-DO ITEM\n${taskContext(task, fmUtils)}\n\nFill in outcome, doneWhen and next for the item with this title.`
    return JSON.parse(await session.respondWithSchema(prompt, fmUtils.schema('analyzeSelected'), fmUtils.generationOptions('analysis')))
  }

  /** Keep the drafts that say something: not empty, and not the task's name, a field it has, or another draft over again. */
  function usefulDrafts(answer, missing, task, ofoCore) {
    const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const has = ofoCore.noteFields(task.note)
    const seen = [task.name].concat(Object.keys(has).map((k) => has[k])).map(plain)
    const out = {}
    missing.forEach((name) => {
      const raw = answer && answer[DRAFT_KEYS[name]]
      const text = typeof raw === 'string' ? raw.trim() : ''
      if (!text || seen.includes(plain(text))) return
      seen.push(plain(text))
      out[name] = text
    })
    return out
  }

  /** The model call behind "Suggest Steps…": the parsed answer. Throws when the call or the parse fails. */
  async function askSteps(task, fmUtils) {
    const session = fmUtils.createSession('You break a to-do item into sub-tasks. Be concrete and direct.')
    const prompt = `Break this OmniFocus task into sub-tasks:

TASK DETAILS:
${taskContext(task, fmUtils)}

List 2 to ${MAX_STEPS} sub-tasks in the order to do them. Write each as a full phrase that makes sense on its own in a to-do list: a verb and exactly what it acts on, for example "Call the plumber about the kitchen leak", never a single word like "Call". Use only what the task says; do not invent names, dates or places.`
    return JSON.parse(await session.respondWithSchema(prompt, fmUtils.schema('taskSteps'), fmUtils.generationOptions('analysis')))
  }

  /** The steps worth offering: real text, no repeats, at most MAX_STEPS. */
  function cleanSteps(steps) {
    const seen = {}
    const out = []
    ;(Array.isArray(steps) ? steps : []).forEach((raw) => {
      const step = typeof raw === 'string' ? raw.trim() : ''
      if (!step || seen[step.toLowerCase()]) return
      seen[step.toLowerCase()] = true
      out.push(step)
    })
    return out.slice(0, MAX_STEPS)
  }

  /**
   * IDs of the parent's tags that its steps should carry, so they show beside it in tag views. The System
   * Map's role tags (whose turn it is, feedback) say something about the parent alone, so they stay off.
   */
  function stepTags(task) {
    const conventions = (loadSystemMapSoft() || {}).conventions || {}
    const roles = ['agentTag', 'reviewTag', 'actionTag', 'waitingTag', 'feedbackTag'].map((k) => conventions[k])
    return task.tags
      .filter((t) => !roles.includes(t.id.primaryKey) && !roles.includes(t.name))
      .map((t) => t.id.primaryKey)
  }

  /** For each task: ask for steps, show them unticked, add the ticked ones as sub-tasks. */
  async function suggestSteps(tasks, applyForm, ofoCore, fmUtils) {
    const lines = []
    for (const task of tasks) {
      let steps
      try {
        steps = cleanSteps((await askSteps(task, fmUtils)).steps)
      } catch (e) {
        console.error(e)
        lines.push(`${task.name}: ${fmUtils.unavailableLine(e)}`)
        break
      }
      if (steps.length === 0) {
        lines.push(`${task.name}: no steps suggested.`)
        continue
      }
      let decision
      try {
        decision = await applyForm.confirmApply({
          itemName: task.name,
          title: 'Add Steps',
          confirmLabel: 'Add Ticked',
          changes: steps.map((step, i) => ({ key: 'step' + i, label: step, enabled: false })),
        })
      } catch (e) {
        decision = { cancelled: true, apply: {} }   // some builds reject on Cancel (AGENTS.md G3)
      }
      const chosen = decision.cancelled ? [] : steps.filter((_, i) => decision.apply['step' + i])
      const failed = []
      const tags = stepTags(task)
      chosen.forEach((name) => {
        const made = ofoCore.createTask({ name: name, parent: task.id.primaryKey, tags: tags })
        if (!made.success) failed.push(`${name}: ${made.error || 'createTask failed'}`)
      })
      lines.push(`${task.name}: added ${chosen.length - failed.length} of ${steps.length} steps.`)
      failed.forEach((f) => lines.push(`  · ${f}`))
    }
    await new Alert('Clarify Tasks — Steps', lines.join('\n')).show()
  }

  /** The System Map, or null when it is missing, corrupt or too old. Duplicated in processInbox.js. */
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
   * What the model is told about a task. A bare title says little, so its project and neighbours matter most.
   * Each part has its own share of the prompt budget, so a long note can't crowd out the rest.
   */
  function taskContext(task, fmUtils) {
    const budget = fmUtils.promptCharBudget('analysis')
    const cut = (text, share) => text.slice(0, Math.floor(budget * share))
    const project = task.containingProject
    const group = task.parent && !(project && task.parent.id.primaryKey === project.task.id.primaryKey) ? task.parent : null
    const around = (task.parent ? task.parent.children : [])
      .filter((t) => t.id.primaryKey !== task.id.primaryKey && !t.completed && !t.dropped).map((t) => t.name)
    const near = fmUtils.boundList(around, () => 0, Math.floor(budget / 8))

    const lines = [`Title: ${task.name}`]
    if (task.note) lines.push(`Note: ${cut(task.note, 1 / 4)}`)
    if (project) lines.push(`Project: ${project.name}`)
    if (project && project.note) lines.push(`About the project: ${cut(project.note, 1 / 8)}`)
    if (group) lines.push(`Part of: ${group.name}`)
    if (group && group.note) lines.push(`About that group: ${cut(group.note, 1 / 8)}`)
    if (near.length > 0) lines.push(`Tasks beside it: ${near.join('; ')}`)
    if (task.tags.length > 0) lines.push(`Tags: ${task.tags.map((t) => t.name).join(', ')}`)
    return lines.join('\n')
  }

  // `ofo ai check analyzeSelected [--project <id>]`: the drafts and the steps of one task, nothing saved.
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
    if (!task) return { summary: 'no open task to clarify: the action makes no model call' }
    const draftsAnswer = await askDrafts(task, fmUtils)
    const stepsAnswer = await askSteps(task, fmUtils)
    const aiSchemas = installed.library('aiSchemas')
    const drafts = aiSchemas.outcome('analyzeSelected', draftsAnswer, '')
    const steps = aiSchemas.outcome('taskSteps', stepsAnswer, '')
    const useful = Object.keys(usefulDrafts(draftsAnswer, NEEDS.action, task, installed.library('ofoCore'))).length
    const problems = [['drafts', drafts.problem], ['steps', steps.problem]].filter(([, p]) => p)
    return {
      summary: `"${task.name}": ${useful} useful drafts; ${cleanSteps(stepsAnswer && stepsAnswer.steps).length} steps`,
      answer: { keys: drafts.answer.keys.concat(steps.answer.keys), chars: drafts.answer.chars + steps.answer.chars },
      problem: problems.length ? problems.map(([name, p]) => `${name}: ${p}`).join('; ') : null,
      problemCall: problems.length ? (drafts.problem ? 1 : 2) : undefined,
    }
  }

  action.validate = function (selection, sender) {
    return selection.tasks.length > 0
  }

  return action
})()
