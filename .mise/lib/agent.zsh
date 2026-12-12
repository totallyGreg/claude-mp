# Shared helpers for the agent:* mise tasks. Source this; do not run it.
# Builds on skill.zsh (tier_model, die, REPO); lives outside mise-tasks/ so mise does not list it.

source ${${(%):-%x}:A:h}/skill.zsh
AGENT_SCRIPTS=$REPO/plugins/foundry/skills/agentsmith/scripts

# resolve_agent <plugin>:<agent> -> sets AGENT_SPEC, AGENT_PLUGIN, AGENT_PLUGIN_DIR; dies unless
# the plugin has agents/<agent>.md and evals/agent_evals.json.
resolve_agent() {
  local spec=$1
  [[ $spec == *:* ]] || die "agent must be <plugin>:<agent>, e.g. attache:attache"
  AGENT_SPEC=$spec AGENT_PLUGIN=${spec%%:*}
  AGENT_PLUGIN_DIR=$REPO/plugins/$AGENT_PLUGIN
  [[ -f $AGENT_PLUGIN_DIR/.claude-plugin/plugin.json ]] || die "no plugin at $AGENT_PLUGIN_DIR"
  [[ -f $AGENT_PLUGIN_DIR/agents/${spec#*:}.md ]] || die "no agents/${spec#*:}.md in $AGENT_PLUGIN_DIR"
  [[ -f $AGENT_PLUGIN_DIR/evals/agent_evals.json ]] || die "no evals/agent_evals.json in $AGENT_PLUGIN_DIR"
}
