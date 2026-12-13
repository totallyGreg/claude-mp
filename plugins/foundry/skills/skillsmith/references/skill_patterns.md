---
last_verified: 2026-12-12
sources:
  - type: web
    url: "https://claude.com/resources/guides/the-complete-guide-to-building-skills-for-claude"
    scope: claude
    kind: article
    description: "Anthropic, The Complete Guide to Building Skills for Claude (landing page): source of the five behavioral patterns"
  - type: web
    url: "https://resources.anthropic.com/hubfs/The-Complete-Guide-to-Building-Skill-for-Claude.pdf"
    scope: claude
    kind: snapshot
    description: "Same guide, PDF: names and describes the five patterns"
  - type: web
    url: "https://agentskills.io/skill-creation/best-practices"
    scope: portable
    description: "Portable instruction patterns: calibrating control, gotchas, templates, checklists, validation loops, plan-validate-execute"
  - type: web
    url: "https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices"
    scope: claude
    description: "Claude-specific complement: degrees of freedom, conditional workflow, too-many-options anti-pattern"
  - type: web
    url: "https://platform.claude.com/docs/en/build-with-claude/structured-outputs"
    scope: claude
    description: "Claude API structured outputs (JSON schema outputs, strict tool use), background for typed decision points"
---

# Skill Patterns

## Contents

- Five behavioral patterns (Patterns 1-5, Choosing a Pattern)
- Instruction patterns (portable)
- Claude-specific complement
- Typed decision points (house)

Five behavioral patterns from Anthropic's "The Complete Guide to Building Skills for Claude" (scope `claude`; the guide names them and gives examples). That guide is an `article`/`snapshot` source (January 2026), so these patterns are a replacement candidate: at each refresh, check whether living docs (agentskills.io, platform best practices) now cover the same ground. Use these to choose the right architectural shape for a skill before writing SKILL.md.

These describe **runtime behavior** — how the skill orchestrates tools and steps. They are distinct from the four structural patterns in `init_skill.py`'s scaffold template (Workflow-Based, Task-Based, Reference/Guidelines, Capabilities-Based), which describe how SKILL.md is organized.

---

## Pattern 1: Sequential Workflow Orchestration

**When to use:** The skill executes a fixed, ordered sequence of steps where each step's output feeds the next. The user provides a trigger; the skill handles the full pipeline.

**Structural signal:**
- SKILL.md defines numbered steps with clear handoffs
- Each step references a specific script or tool
- Error handling defined per step (what to do if step N fails)

**Example trigger:** "run the full deployment pipeline for this service"

**Real-skill examples in this repo:**
- `skillsmith` — Step 1 → 2 → 3 → 4 → 5 → 6 skill development loop
- `ce-work` — Phase 1 (setup) → Phase 2 (execute) → Phase 3 (quality) → Phase 4 (ship)

**Design guidance:** Define each step's input, output, and failure path explicitly. Skills that try to sequence too many steps in SKILL.md become brittle — move step logic to scripts and reference them.

---

## Pattern 2: Multi-MCP Coordination

**When to use:** The skill needs to combine data or capabilities from two or more MCP servers (e.g., a database MCP + a communication MCP, or a search MCP + a code MCP).

**Structural signal:**
- `allowed-tools` or `compatibility` frontmatter lists multiple MCP servers
- SKILL.md describes which MCP handles which concern
- References document each MCP's relevant endpoints or capabilities

**Example trigger:** "search our internal docs and file a Jira ticket summarizing findings"

**Real-skill examples in this repo:**
- `obsidian-cli` combined with filesystem operations (read vault + write back)
- `compound-engineering` routing to `context7` (docs MCP) alongside Bash/filesystem tools

**Design guidance:** Define a clear ownership boundary — each MCP should own a distinct concern. If two MCPs overlap on the same data, document the precedence rule in SKILL.md.

---

## Pattern 3: Iterative Refinement

**When to use:** The skill improves an artifact over multiple passes — each pass analyzes the current state, makes a targeted change, and re-evaluates. The loop continues until a quality threshold is met.

**Structural signal:**
- SKILL.md defines an explicit loop: Evaluate → Fix → Re-evaluate
- Stopping condition is measurable (score threshold, no more errors, user approval)
- References contain the evaluation rubric

**Example trigger:** "keep improving this skill until it scores above 80"

**Real-skill examples in this repo:**
- `skillsmith` Step 6 loop: `--explain` → fix → `--update-readme` → sync
- `compound-engineering:design-iterator` — screenshot → analyze → improve → repeat
- `compound-engineering:ce-review` — review → address → re-review

**Design guidance:** Define the termination condition clearly. Unbounded loops should have a maximum iteration count or an explicit user check-in point. Store intermediate state in a file (not memory) so the loop is resumable.

---

## Pattern 4: Context-Aware Tool Selection

**When to use:** The skill receives ambiguous input and must diagnose or classify it before choosing which tools or sub-skills to invoke. The routing decision is based on observed context, not fixed workflow.

**Structural signal:**
- SKILL.md contains a routing table or decision tree
- Multiple tool paths exist; the skill selects based on input signals
- References document each tool path's trigger conditions

**Example trigger:** "fix this problem" (where "problem" could be a test failure, a lint error, a type error, or a runtime crash)

**Real-skill examples in this repo:**
- `terminal-guru` — diagnoses symptom (garbled chars vs. slow startup vs. SSH display) then routes to `terminal-emulation`, `zsh-dev`, or `signals-monitoring`
- `skillsmith` routing table — routes to `plugin-dev:skill-development` vs. `skillsmith` vs. `marketplace-manager` based on task type
- `compound-engineering:ce-work` — chooses inline vs. serial subagents vs. parallel subagents based on task count and dependency graph

**Design guidance:** Make the routing logic visible in SKILL.md — a table or decision tree is better than prose. If the classification step is complex, it belongs in a reference or script, not inline in SKILL.md.

---

## Pattern 5: Domain-Specific Intelligence

**When to use:** The skill encodes deep knowledge about a specific domain (a methodology, a protocol, an internal system) that Claude would not apply correctly without explicit guidance. The skill's value is in the domain model, not the tool orchestration.

**Structural signal:**
- References contain the domain model, terminology, and rules
- SKILL.md focuses on *how to apply* the domain knowledge, not on tool mechanics
- Descriptions include domain-specific trigger phrases that only a domain practitioner would recognize

**Example trigger:** "do my weekly GTD review" or "map the risk surface of this LLM pipeline"

**Real-skill examples in this repo:**
- `attache:gtd-coach` — encodes GTD methodology (capture, clarify, organize, reflect, engage)
- `ai-risk-mapper` — encodes CoSAI framework for AI security risk assessment
- `obsidian:obsidian-markdown` — encodes Obsidian Flavored Markdown conventions (wikilinks, callouts, properties)

**Design guidance:** Put the domain model in `references/` — SKILL.md should be readable by a domain practitioner as a "how this skill applies the domain." If someone who knows the domain finds the skill's behavior surprising, the domain model is incomplete.

---

## Choosing a Pattern

Most skills are primarily one pattern with elements of another. Common combinations:

| Primary | Often combined with | Why |
|---------|-------------------|-----|
| Sequential | Domain-specific | Domain rules govern each step |
| Iterative | Context-aware | Each iteration re-diagnoses before acting |
| Multi-MCP | Sequential | MCP calls happen in a defined order |
| Context-aware | Domain-specific | Domain knowledge informs routing decisions |

If a skill doesn't fit clearly into any pattern, it may be doing too many things — consider splitting it.

---

## Instruction patterns (portable)

Source: https://agentskills.io/skill-creation/best-practices (scope `portable`). These apply to any agent tool that loads AgentSkills.

### Calibrating control

- **Match specificity to fragility.** When several approaches are valid, give freedom and explain the *why*, so the agent can decide in context. When an operation is fragile or order-sensitive, be prescriptive: "run exactly `python scripts/migrate.py --verify --backup`".
- **Provide defaults, not menus.** Pick one default and mention alternatives briefly. Example: use pdfplumber for text extraction; for scanned PDFs use pdf2image with pytesseract. Do not list four libraries as equals.
- **Favor procedures over declarations.** Teach the approach to a class of problems (read the schema, join on the foreign key, apply filters), not the answer to one instance.

### Patterns

| Pattern | Use |
|---------|-----|
| Gotchas section | Concrete, environment-specific corrections to mistakes the agent would otherwise make. Often the highest-value content. Keep it in SKILL.md so it is read before the situation arises |
| Output templates | Short templates inline; long or situational ones in `assets/`, referenced from SKILL.md |
| Checklists | Multi-step workflows whose steps depend on each other or have validation gates |
| Validation loop | Do the work, run a validator (script, checklist, or reference doc), fix, repeat until it passes |
| Plan-validate-execute | Batch or destructive operations: write a structured plan file, validate it against the source of truth with a script, then execute. Verbose validator errors (name the bad field and list the valid ones) let the agent self-correct |
| Bundled scripts | When traces show the agent rebuilding the same logic in every run, write a tested script once in `scripts/` |

### Spending context

- For each piece of content ask: "would the agent get this wrong without it?" If not, cut it.
- Design skills as coherent units of work: too narrow forces several skills to load, too broad makes activation imprecise.
- Aim for moderate detail. Concise, stepwise guidance with a working example tends to beat exhaustive documentation.
- Keep SKILL.md under 500 lines and 5,000 tokens, and say WHEN to load each reference ("read `references/api-errors.md` if the API returns a non-200 status"), not just that it exists.

## Claude-specific complement

Source: https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices (scope `claude`). These refine the portable patterns above; treat them as extensions.

- **Degrees of freedom.** High = text instructions (many valid approaches). Medium = pseudocode or parameterized scripts (a preferred pattern exists). Low = exact scripts with few or no parameters (fragile, order-sensitive). Image: a narrow bridge with cliffs on both sides needs exact guardrails; an open field needs only a direction.
- **Conditional workflow pattern.** State the decision explicitly ("Creating new content? Follow the creation workflow. Editing existing content? Follow the editing workflow"), then give each branch its own steps. Move large branches into separate files.
- **Anti-pattern: too many options.** Do not present several approaches as equals ("use pypdf, or pdfplumber, or PyMuPDF, or ..."). Give a default plus an escape hatch.

## Typed decision points (house)

Scope: `house`. This is a rule the repo owner requested. Neither the portable nor the Claude sources state it in this form. It combines their "defaults, not menus", conditional workflow, strict template, and plan-validate-execute patterns.

**Rule:** wherever a skill or agent makes a decision, use a typed, closed set of choices when possible.

| Decision site | Typed form |
|---------------|-----------|
| Routing or decision table | Enumerated options, each row with a default |
| Question to the user | A fixed-option question (Claude Code's `AskUserQuestion`; the equivalent in other tools), not an open question |
| Intermediate plans and eval results | JSON with a schema or enum fields, for example `should_trigger: boolean` or `result: PASS | FAIL` |
| Note or record metadata | Select fields, not free text |

**Why:**
- Decisions become checkable by scripts, which is what plan-validate-execute needs.
- Results are comparable across runs, which evals need.
- Smaller local models do far better at "pick one of N labels" than at open-ended judgment.

**Escape hatch:** use free text when the option set cannot be known in advance. Offer an explicit "other" option rather than switching the whole decision to prose.

**Ties to the sourced patterns:**
- "Defaults, not menus": each enumerated option set has one marked default.
- Plan-validate-execute: the plan file's fields are enums and booleans, so the validator can reject bad values mechanically.
- Conditional workflow: the branch condition is a label from a closed set.
- Strict templates: the output shape is fixed, so downstream steps can parse it.

For enforcing a JSON shape from the model itself, the Claude API offers structured outputs (JSON schema outputs and strict tool use): https://platform.claude.com/docs/en/build-with-claude/structured-outputs (scope `claude`; an API feature, not available to every agent tool).
