/**
 * Clarify Tasks - Omni Automation Plug-In
 *
 * For each selected task (1-5): find which shared fields its note is missing (no AI), show one form with
 * those fields, and write what the user keeps into the note. The on-device model only drafts text for
 * empty fields, and only when the note says something to draft from. The fields and their meaning:
 * docs/reference/note-template.md.
 *
 * What a task needs depends on its kind:
 *   - action:   Outcome, Done when, Next
 *   - decision: Outcome, Response (the options); never drafted, the model can't know them
 *
 * A task with no outcome and nearly no note gets one question first; the drafts build on the answer.
 * "Suggest Steps…" is offered for actions that have an outcome and no sub-tasks yet.
 *
 * Works without Apple Intelligence: the forms are then empty and no steps are offered.
 */

;(() => {
  const SYSTEM_MAP_TASK_NAME = "Attache System Map";
  const EXPECTED_SCHEMA_VERSION = 1;
  const MAX_STEPS = 7
  const MIN_NOTE_CHARS = 40   // below this a draft only repeats the task's name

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
      const ai = { on: fmUtils.isAvailable(), fmUtils: fmUtils }

      const lines = []
      for (const task of tasks) lines.push(await clarifyTask(task, ofoCore, ai))
      if (ai.error) lines.push(fmUtils.unavailableLine(ai.error))

      const steppable = ai.on ? tasks.filter((t) => wantsSteps(t, ofoCore)) : []
      const alert = new Alert('Clarify Tasks', lines.join('\n'))
      alert.addOption('Done')
      if (steppable.length > 0) alert.addOption('Suggest Steps…')
      if ((await alert.show()) === 1) await suggestSteps(steppable, applyForm, ofoCore, fmUtils)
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

  function wantsSteps(task, ofoCore) {
    const fields = ofoCore.noteFields(task.note)
    return kindOf(task, fields) === 'action' && !!fields.Outcome && task.children.length === 0
  }

  /** Ask for one task's missing fields and save the answers. Returns its line for the summary. */
  async function clarifyTask(task, ofoCore, ai) {
    let missing = missingFields(task, ofoCore)
    if (missing.length === 0) return `${task.name}: has every field.`
    const saved = []

    if (missing[0] === 'Outcome' && (task.note || '').trim().length < MIN_NOTE_CHARS) {
      const answer = await askFields(task, ['Outcome'], {}, missing.length > 1 ? 'Next' : 'Save')
      if (!answer || !answer.Outcome) return `${task.name}: skipped.`
      saveFields(task, answer, ofoCore)
      saved.push('Outcome')
      missing = missing.slice(1)
    }
    if (missing.length > 0) {
      const answers = await askFields(task, missing, await draftFields(task, missing, ofoCore, ai), 'Save')
      if (answers) {
        saveFields(task, answers, ofoCore)
        saved.push(...Object.keys(answers))
      }
    }
    return saved.length > 0 ? `${task.name}: added ${saved.join(', ')}.` : `${task.name}: nothing added.`
  }

  /** One text box per field, holding its draft. Returns the filled-in ones by field, or null on Cancel. */
  async function askFields(task, names, drafts, confirmLabel) {
    const form = new Form()
    names.forEach((name) => form.addField(new Form.Field.String(name, FIELD_LABELS[name], drafts[name] || '')))
    let result
    try {
      result = await form.show(task.name, confirmLabel)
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

  /** Drafts for the missing fields, by field name; {} when AI is off, fails, or none of them can be drafted. */
  async function draftFields(task, missing, ofoCore, ai) {
    if (!ai.on || ai.error || !missing.some((name) => DRAFT_KEYS[name])) return {}
    try {
      return usefulDrafts(await askDrafts(task, ai.fmUtils), missing, task, ofoCore)
    } catch (e) {
      console.error(e)
      ai.error = e   // the forms still work; the summary says why they were empty
      return {}
    }
  }

  /** The model call behind the drafts: the parsed answer. Shared by the action and `ofo ai check analyzeSelected`. */
  async function askDrafts(task, fmUtils) {
    const session = fmUtils.createSession(
      'You fill in the missing fields of a to-do item. Use only facts written in the item. ' +
      'Be concrete and brief. Never invent names, dates, numbers or tools.'
    )
    const prompt = `TO-DO ITEM\n${taskContext(task, fmUtils)}\n\nWrite each field for this item. If the item does not say enough for a field, make it an empty string.`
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
    const roles = ['agentTag', 'reviewTag', 'waitingTag', 'feedbackTag'].map((k) => conventions[k])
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

  /** What the model is told about a task. A note can be any length: keep it to a quarter of the prompt budget. */
  function taskContext(task, fmUtils) {
    const lines = [`Name: ${task.name}`]
    if (task.containingProject) lines.push(`Project: ${task.containingProject.name}`)
    if (task.note) lines.push(`Note: ${task.note.slice(0, Math.floor(fmUtils.promptCharBudget('analysis') / 4))}`)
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
