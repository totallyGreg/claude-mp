#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
PreToolUse guard for Write/Edit/NotebookEdit on files inside an Obsidian vault.

Plugin agents can't carry their own hooks, so the role split is enforced here by agent_type:
- an archivist agent, any vault Obsidian knows (the Sandbox Vault too) -> deny: it writes with `vault-write`
  or `obsidian`, never to the file. Edit and Write stay useful on a draft outside the vault.
- any other caller, the configured vault or the Sandbox Vault          -> ask (vault notes go through the
                                                                          archivist and `vault-write`)
Any caller writing the zone config (~/.config/archivist/) -> deny: it is user-only (write_rules.py).
Read, or Grep with output_mode content, on a path inside untrusted_zones -> ask for the main session, deny for any
subagent (raw web clippings may carry prompt injection). Other reads: no decision.
Files outside the vault, or no archivist config: no decision.
"""

import json
import sys
from pathlib import Path

from obsidian_guard import ROLES, load_vault_write, vault_roots
from write_rules import file_decision, for_caller, untrusted_file_decision


def decide(payload: dict, vw, cfg) -> tuple[str, str] | None:
    tool_input = payload.get("tool_input") or {}
    tool = payload.get("tool_name")
    if tool in ("Read", "Grep"):
        target = tool_input.get("file_path") or tool_input.get("path")
        if not target or cfg is None or (tool == "Grep" and tool_input.get("output_mode") != "content"):
            return None
        return for_caller(untrusted_file_decision(target, cfg), payload.get("agent_id"))
    target = tool_input.get("file_path") or tool_input.get("notebook_path")
    if not target:
        return None
    if denied := file_decision(target):
        return denied
    if vw is None:
        return None
    p = Path(target).expanduser().resolve()
    role = ROLES.get(payload.get("agent_type") or "")
    root = next((r for r in vault_roots(vw, cfg, role) if p == r or r in p.parents), None)
    if root is None:
        return None
    rel = p.relative_to(root).as_posix()
    flag = "" if root == cfg["root"] else " --sandbox" if root.name == vw.SANDBOX else f' --vault "{root.name}"'
    if role:
        return "deny", (f"Archivist policy: {rel} is in the vault {root.name}, which the {role} changes only through Obsidian "
                        f"or `vault-write`, so every change is tracked. Edit a draft outside the vault, then "
                        f"`vault-write apply \"{rel}\"{flag} --role {role} --base <hash> --from <draft>`.")
    return "ask", (f"{rel} is a note in the vault {root.name}. Vault writes go through the archivist agent and `vault-write{flag}` "
                   "(zones, drift check, lint, git snapshot); confirm a direct edit.")


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    vw, cfg = load_vault_write()
    try:
        decision = decide(payload, vw, cfg)
    except Exception:  # an unresolvable path: leave it to the normal permission flow
        decision = None
    if decision:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision[0],
            "permissionDecisionReason": decision[1],
        }}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
