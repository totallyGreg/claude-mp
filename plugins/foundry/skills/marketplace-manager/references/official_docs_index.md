---
last_verified: 2026-12-12
sources:
  - type: web
    url: "https://code.claude.com/docs/en/plugins/create-marketplace"
    description: "Create a marketplace: marketplace.json walkthrough, entry rules, validate and test"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/plugins/marketplace-reference"
    description: "Marketplace reference: marketplace.json fields, plugin entries, source types, strict mode, validation messages"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/plugins/overview"
    description: "Plugins overview: what a plugin is, components, install scopes"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/plugins/manifest-reference"
    description: "Plugin manifest reference: plugin.json fields, path rules, standard layout, environment variables"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/skills"
    description: "Skills: SKILL.md frontmatter and discovery"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/hooks"
    description: "Hooks reference: events, input fields, PreToolUse decision output"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/en/plugin-evals"
    description: "Test plugins with evals: claude plugin eval"
    scope: claude-code
  - type: web
    url: "https://code.claude.com/docs/llms.txt"
    description: "docs index (discovery)"
    scope: claude-code
  - type: web
    url: "https://platform.claude.com/llms.txt"
    description: "docs index (discovery)"
    scope: claude
  - type: web
    url: "https://agentskills.io/llms.txt"
    description: "docs index (discovery)"
    scope: portable
---

# Official Claude Code Documentation Index

Links to official Anthropic documentation for Claude Code plugins and marketplaces. Always consult these sources for the most current specifications.

The old `docs.anthropic.com/en/docs/claude-code/...` URLs, and the `plugin-marketplaces`, `plugins`, and `plugins-reference` slugs under `code.claude.com/docs/en/`, now redirect (HTTP 308) to the `plugins/...` pages below. Use the canonical URLs.

## Official Documentation URLs

### Create a Marketplace

**URL**: https://code.claude.com/docs/en/plugins/create-marketplace

Covers:
- `.claude-plugin/marketplace.json` walkthrough (required root fields `name`, `owner`, `plugins`; each entry needs `name` and `source`)
- Relative `source` paths resolve from the marketplace root and must not contain `..`
- Entry `name` must equal the manifest `name` in `plugin.json`
- Source types: relative path, `github`, `git-subdir`, `url`, `archive`, `npm`, `command`
- `claude plugin validate` and install-time checks

### Marketplace Reference

**URL**: https://code.claude.com/docs/en/plugins/marketplace-reference

Covers:
- Top-level fields, plugin entry fields, reserved marketplace names
- Plugin source objects (`ref`/`sha` pinning) and marketplace source objects
- `strict` mode (true vs false) and how an entry combines with `plugin.json`
- `metadata.pluginRoot` for bare-name source resolution
- `claude plugin validate` message table

### Plugins Overview

**URL**: https://code.claude.com/docs/en/plugins/overview

Covers:
- What a plugin is and when to use one instead of a standalone skill
- Component types (skills, agents, hooks, MCP servers, mods)
- Installation scopes (user, project, local)

Plugin creation and component walkthroughs moved to `plugins/create` and `plugins/components` (find them in https://code.claude.com/docs/llms.txt).

### Plugin Manifest Reference

**URL**: https://code.claude.com/docs/en/plugins/manifest-reference

Covers:
- `plugin.json` manifest (optional; only `name` required if present)
- All fields, component path forms, and path rules (`./` prefix, containment, existence)
- Standard layout (skills/, commands/, agents/, hooks/hooks.json, .mcp.json, .lsp.json, bin/)
- `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}`, `${CLAUDE_PROJECT_DIR}`
- `agents` and `commands` replace their default scan; `skills` adds to it

### Skills Reference

**URL**: https://code.claude.com/docs/en/skills

Covers:
- SKILL.md frontmatter specification
- Skill discovery and locations
- Skill metadata fields

### Hooks Reference

**URL**: https://code.claude.com/docs/en/hooks

Covers:
- Hook events, configuration schema, handler types (command, http, mcp_tool, prompt, agent), exit codes
- PreToolUse decision output: `hookSpecificOutput.permissionDecision` is `allow`, `deny`, `ask`, or `defer`, with `permissionDecisionReason`; return it as JSON with exit 0
- Common input fields on stdin: `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`
- `agent_id` and `agent_type` identify the agent a hook fires in: present when the hook fires inside a subagent, and `agent_type` is also present when the session uses `--agent`
- Hooks from settings, managed policy, and plugins also run inside subagents

### Test Plugins with Evals

**URL**: https://code.claude.com/docs/en/plugin-evals

Covers:
- Writing eval cases for a plugin and running them with `claude plugin eval`
- Grading results and comparing against a no-plugin baseline
- Gating CI on the score; `experimental.evals` in `plugin.json` sets a non-default eval directory

### Marketplace JSON Schema

No published schema URL could be verified. `https://anthropic.com/claude-code/marketplace.schema.json` (the former entry) returns 404, including after redirect to `www.anthropic.com`. The docs describe `$schema` as an optional field for editor autocomplete that Claude Code ignores at load time. Use `claude plugin validate <path>` for authoritative validation.

## Quick Reference

| Topic | URL |
|-------|-----|
| Create a marketplace | https://code.claude.com/docs/en/plugins/create-marketplace |
| Marketplace reference | https://code.claude.com/docs/en/plugins/marketplace-reference |
| Plugins overview | https://code.claude.com/docs/en/plugins/overview |
| Plugin manifest reference | https://code.claude.com/docs/en/plugins/manifest-reference |
| Skills reference | https://code.claude.com/docs/en/skills |
| Hooks reference | https://code.claude.com/docs/en/hooks |
| Plugin evals | https://code.claude.com/docs/en/plugin-evals |
| Claude Code docs index | https://code.claude.com/docs/llms.txt |
| Platform docs index | https://platform.claude.com/llms.txt |
| Agent Skills docs index | https://agentskills.io/llms.txt |

## See Also

- `plugin_marketplace_guide.md` -- Schema tables, organization patterns, component auto-discovery
- `marketplace_distribution_guide.md` -- Distribution workflow and version management
