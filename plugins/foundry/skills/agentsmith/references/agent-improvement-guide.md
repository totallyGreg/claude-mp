---
last_verified: 2026-12-12
sources:
  - type: web
    url: "https://code.claude.com/docs/en/sub-agents"
    description: "Subagents: frontmatter fields, tool restrictions, nesting, --agent and agent setting"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/plugins/components"
    description: "Plugin components: agents, supported and ignored frontmatter fields in plugin agents"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/hooks"
    description: "Hooks reference: agent_id/agent_type input fields, PreToolUse decisions"
    scope: claude-code
---

# Agent Improvement Guide

How agentsmith delegates to plugin-dev for structural agent knowledge while focusing on quality evaluation.

## Delegation Model

Agentsmith is a thin quality wrapper — it measures agent effectiveness across 3 dimensions (trigger, prompt, coherence) but delegates all structural guidance to `plugin-dev:agent-development`. This separation keeps agentsmith focused on what no other tool covers.

| Concern | Owner | How |
|---------|-------|-----|
| Agent anatomy (frontmatter, tools, colors) | `plugin-dev:agent-development` | Structural best practices |
| Example block format and variety | agentsmith (Trigger dimension) | Scoring + coaching |
| System prompt quality | agentsmith (Prompt dimension) | Scoring + coaching |
| Description-body consistency | agentsmith (Coherence dimension) | Scoring + coaching |
| Frontmatter field validation | marketplace-manager hook | Pre-commit enforcement |

## Improvement Workflow

When `/as-improve` identifies quality gaps, the fix strategy depends on the dimension:

### Trigger Effectiveness Gaps

Low trigger scores usually mean:
- Too few `<example>` blocks (need 3+ with variety)
- Missing `<commentary>` explaining why the agent triggers
- No negative trigger clause ("Do NOT use for X")
- All examples use similar phrasing

For structural example writing guidance, invoke `plugin-dev:agent-development`.

### System Prompt Quality Gaps

Low prompt scores usually mean:
- No specific role definition in the opening paragraph
- Missing concrete responsibilities (need numbered/bulleted items)
- No step-by-step workflow documentation
- Missing quality constraints (MUST/NEVER/CRITICAL)
- Body too short (<200 words) or too long (>3000 words)

### Coherence Gaps

Low coherence scores usually mean:
- Description mentions capabilities the body doesn't cover
- Body sections have no corresponding examples
- Tools declared in frontmatter aren't referenced in the body
- Key terms drift between description and body

## Common Improvement Patterns

### Pattern: Thin Agent → Rich Agent

Starting point: minimal agent with 1-2 examples, short body, basic description.

1. Run `/as-evaluate` to identify weakest dimension
2. Add 2-3 diverse examples (explicit, proactive, edge-case types)
3. Expand body with concrete responsibilities and workflow steps
4. Add quality constraints and output format expectations
5. Re-evaluate to confirm improvement

### Pattern: Overtriggering Agent

Symptom: agent activates on unrelated queries.

1. Check trigger score — high example count but low specificity
2. Add negative trigger clause to description
3. Narrow example commentary to clarify boundaries
4. Ensure description has domain-specific terminology

### Pattern: Coherence Drift

Symptom: description promises capabilities the body doesn't deliver.

1. List all action verbs from example user messages
2. Check each verb has a corresponding body section
3. Add missing sections or remove undeliverable promises
4. Verify tool declarations match actual body references

## Subagent Runtime Limits

Check these before writing "confirm with the user" or "delegate to another agent" into an agent prompt ([sub-agents docs](https://code.claude.com/docs/en/sub-agents)).

- **No questions to the user**: `AskUserQuestion` is removed from every subagent's tool pool, even when listed in `tools`. A subagent cannot confirm with the user. Return the question in its report and let the main session ask, or enforce the rule with a PreToolUse hook.
- **Spawning**: by default a subagent can spawn subagents up to three layers below the main conversation (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` changes it; `1` turns nesting off). At the depth limit `Agent` is withheld. Omit `Agent` from `tools`, or add it to `disallowedTools`, to stop one subagent from spawning. The `Agent(agent_type)` allowlist syntax applies only to an agent running as the main thread.
- **Background subagents** (the default for custom subagents Claude spawns) lose most built-in tools beyond a fixed list (Read, Grep, Glob, Bash, Edit, Write, WebFetch, Skill, SendMessage, and others).
- **Plugin agents** ignore `hooks`, `mcpServers`, `permissionMode`, and `initialPrompt`. Ship hooks in the plugin's `hooks/hooks.json`; plugin hooks also run inside subagents and receive `agent_id`/`agent_type` ([hooks](https://code.claude.com/docs/en/hooks)). A matcher for a plugin agent uses the scoped name, for example `^my-plugin:db-agent$`.
- **Main-session agent**: `claude --agent <name>` or `"agent": "<name>"` in `.claude/settings.json` runs the whole session as that agent, with its tool restrictions and model; the flag overrides the setting. A plugin agent can be named by bare name or scoped name (`claude --agent my-plugin:security-reviewer`). In that mode the agent can spawn subagents (restrict with `Agent(agent_type)` in `tools`), its frontmatter `hooks` run, and `initialPrompt` is submitted as the first turn (`initialPrompt` is ignored for plugin agents). Docs: https://code.claude.com/docs/en/sub-agents#invoke-subagents-explicitly
- **Orchestrator design**: an orchestrator that must ask the user or fan out should run as the main session agent, not as a delegated subagent.
