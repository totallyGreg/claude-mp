#!/usr/bin/env bats
# Tests for submit-issue.sh and import-reports.sh with a stand-in ofo and a temp HOME.
# Run: bats plugins/foundry/skills/wtf/tests

SCRIPTS="$BATS_TEST_DIRNAME/../scripts"

setup() {
  export HOME="$BATS_TEST_TMPDIR/home"
  mkdir -p "$HOME" "$BATS_TEST_TMPDIR/bin"
  export REPORTS="$HOME/.claude/agent-issues/reports"
  export ARGS_LOG="$BATS_TEST_TMPDIR/ofo-args.log"
  export WTF_OFO_TIMEOUT=1
  unset OFO
  # Fixture of installed plugins (never the real one): attache has bin/ofo, foundry has a skill.
  P="$BATS_TEST_TMPDIR/plugins"
  mkdir -p "$P/attache/bin" "$P/attache/skills/omnifocus-core/scripts" "$P/foundry/skills/wtf" "$P/foundry/agents"
  touch "$P/attache/bin/ofo" "$P/attache/skills/omnifocus-core/scripts/ofo-cli" "$P/foundry/agents/builder.md"
  cat > "$BATS_TEST_TMPDIR/installed_plugins.json" <<JSON
{"version": 2, "plugins": {
  "attache@m": [{"installPath": "$P/attache"}],
  "foundry@m": [{"installPath": "$P/foundry"}]}}
JSON
  export WTF_PLUGINS_JSON="$BATS_TEST_TMPDIR/installed_plugins.json"
  # Marketplace "m" on GitHub (known_marketplaces.json sits beside installed_plugins.json).
  mkdir -p "$BATS_TEST_TMPDIR/mp/.claude-plugin"
  cat > "$BATS_TEST_TMPDIR/known_marketplaces.json" <<JSON
{"m": {"source": {"source": "github", "repo": "acme/mp"}, "installLocation": "$BATS_TEST_TMPDIR/mp"}}
JSON
  cat > "$BATS_TEST_TMPDIR/mp/.claude-plugin/marketplace.json" <<JSON
{"plugins": [{"name": "attache", "source": "./plugins/attache"}, {"name": "foundry", "source": "./plugins/foundry"}]}
JSON
  # Stand-in dir plus system essentials only: a real ofo cannot be found.
  export PATH="$BATS_TEST_TMPDIR/bin:/usr/bin:/bin:/opt/homebrew/bin"
}

# fake_ofo <body>: stand-in `ofo` that logs its args (one per line), then runs <body>.
fake_ofo() {
  {
    echo '#!/bin/bash'
    echo "printf '%s\n' \"\$@\" >> \"$ARGS_LOG\""
    echo "$1"
  } > "$BATS_TEST_TMPDIR/bin/ofo"
  chmod +x "$BATS_TEST_TMPDIR/bin/ofo"
}

OK_JSON='echo "{\"success\": true, \"task\": {\"id\": \"abc123\"}}"'

submit() {
  run bash "$SCRIPTS/submit-issue.sh" --type skill --name "foundry:wtf" \
    --category bad-docs --description "$1" --project /tmp/p --session s1
}

@test "success: no local file, args carry tag and note, output has task link" {
  fake_ofo "$OK_JSON"
  submit "Docs lie about flags"
  [ "$status" -eq 0 ]
  [[ "$output" == *"omnifocus:///task/abc123"* ]]
  [ ! -d "$REPORTS" ] || [ -z "$(ls -A "$REPORTS")" ]
  grep -qx -- "--tags" "$ARGS_LOG"
  grep -qx "@feedback" "$ARGS_LOG"   # the tag goes by role; ofo maps it to the user's tag ID
  grep -qx "Docs lie about flags" "$ARGS_LOG"   # --name value
  grep -q '^Subject: foundry · wtf' "$ARGS_LOG"  # note leads with the subject
}

@test "no ofo: file written as today, with fallback field" {
  submit "No ofo here"
  [ "$status" -eq 0 ]
  [[ "$output" == *"filed locally"* ]]
  f=$(ls "$REPORTS"/*.md)
  grep -q '^fallback: "ofo not found"' "$f"
  grep -q '^type: skill' "$f"
  grep -q '^No ofo here' "$f"
}

@test "unset Feedback role: falls back to file and names the fix" {
  fake_ofo 'echo "{\"success\":false,\"error\":\"System Map has no feedbackTag; run: ofo system-map --set feedbackTag=<tag id, link or name>\"}" >&2; exit 1'
  submit "Role unset"
  [ "$status" -eq 0 ]
  [[ "$output" == *"filed locally"* ]]
  grep -q 'ofo system-map --set feedbackTag=' "$REPORTS"/*.md
  grep -q '^Role unset' "$REPORTS"/*.md
}

@test "ofo exits non-zero: falls back to file" {
  fake_ofo 'exit 3'
  submit "Exit three"
  [ "$status" -eq 0 ]
  grep -q '^fallback: "ofo exited 3"' "$REPORTS"/*.md
}

@test "ofo prints success false: falls back to file" {
  fake_ofo 'echo "{\"success\": false}"'
  submit "Said false"
  [ "$status" -eq 0 ]
  grep -q '^fallback: ' "$REPORTS"/*.md
}

@test "ofo prints invalid JSON: falls back to file" {
  fake_ofo 'echo "not json"'
  submit "Garbage"
  [ "$status" -eq 0 ]
  grep -q '^fallback: ' "$REPORTS"/*.md
}

@test "ofo hangs: timeout then file" {
  fake_ofo 'exec sleep 30'
  start=$SECONDS
  submit "Hang"
  [ "$status" -eq 0 ]
  [ $((SECONDS - start)) -lt 10 ]
  grep -q '^fallback: "ofo timed out' "$REPORTS"/*.md
}

@test "OFO env var selects the binary" {
  printf '#!/bin/bash\necho %s\n' "'{\"success\": true, \"task\": {\"id\": \"zzz\"}}'" > "$BATS_TEST_TMPDIR/myofo"
  chmod +x "$BATS_TEST_TMPDIR/myofo"
  OFO="$BATS_TEST_TMPDIR/myofo" submit "Via OFO"
  [[ "$output" == *"zzz"* ]]
}

@test "import: moves files, keeps a failed one, second run is a no-op" {
  mkdir -p "$REPORTS"
  for n in one two bad; do
    printf -- '---\ntype: tool\nname: "x"\n---\n\nReport %s\n' "$n" > "$REPORTS/$n.md"
  done
  fake_ofo 'if grep -q "Report bad" <<<"$*"; then exit 1; fi; echo "{\"success\": true, \"task\": {\"id\": \"t1\"}}"'
  run bash "$SCRIPTS/import-reports.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == *"moved 2, kept 1"* ]]
  [ ! -e "$REPORTS/one.md" ]
  [ ! -e "$REPORTS/two.md" ]
  [ -e "$REPORTS/bad.md" ]
  grep -qx "Report one" "$ARGS_LOG"   # task name = description line
  # Second run: only the failing file remains and still fails; nothing moves.
  run bash "$SCRIPTS/import-reports.sh"
  [[ "$output" == *"moved 0, kept 1"* ]]
  rm "$REPORTS/bad.md"
  run bash "$SCRIPTS/import-reports.sh"
  [[ "$output" == *"moved 0, kept 0"* ]]
}

@test "import --dry-run lists and changes nothing" {
  mkdir -p "$REPORTS"
  printf -- '---\ntype: tool\n---\n\nDry one\n' > "$REPORTS/d.md"
  fake_ofo "$OK_JSON"
  run bash "$SCRIPTS/import-reports.sh" --dry-run
  [[ "$output" == *"would move: d.md"* ]]
  [[ "$output" == *"would move 1, keep 0"* ]]
  [ -e "$REPORTS/d.md" ]
  [ ! -e "$ARGS_LOG" ]
}

@test "import with no ofo keeps everything" {
  mkdir -p "$REPORTS"
  printf -- '---\ntype: tool\n---\n\nStay\n' > "$REPORTS/s.md"
  run bash "$SCRIPTS/import-reports.sh"
  [[ "$output" == *"moved 0, kept 1"* ]]
  [ -e "$REPORTS/s.md" ]
}

resolve() { python3 -I "$SCRIPTS/wtf_note.py" resolve "$1" "${2:-}"; }

@test "resolve: plugin:component" {
  [ "$(resolve foundry:skillsmith)" = "foundry · skillsmith" ]
  [ "$(resolve attache:ofo)" = "attache · ofo" ]
}

@test "resolve: bare plugin name" {
  [ "$(resolve attache)" = "attache · attache" ]
}

@test "resolve: bare component found in bin/, skills/*/scripts/, skills/, agents/" {
  [ "$(resolve ofo tool)" = "attache · ofo" ]
  [ "$(resolve ofo-cli tool)" = "attache · ofo-cli" ]
  [ "$(resolve wtf skill)" = "foundry · wtf" ]
  [ "$(resolve builder agent)" = "foundry · builder" ]
}

@test "resolve: parenthesised text is dropped" {
  [ "$(resolve 'attache:omnifocus-core (ofo)')" = "attache · omnifocus-core" ]
  [ "$(resolve 'ofo (the CLI)' tool)" = "attache · ofo" ]
}

@test "resolve: external tool and unresolved" {
  [ "$(resolve gws tool)" = "external · gws" ]
  [ "$(resolve 'Claude Code' tool)" = "external · Claude Code" ]
  [ "$(resolve nosuch skill)" = "unresolved · nosuch" ]
  [ "$(resolve ghost:thing skill)" = "unresolved · ghost:thing" ]
  [ "$(resolve '' skill)" = "unresolved · unknown" ]
}

@test "resolve: free text that starts with a plugin name belongs to that plugin" {
  [ "$(resolve 'attache PreToolUse:Bash hook' tool)" = "attache · PreToolUse:Bash hook" ]
  [ "$(resolve 'attache' tool)" = "attache · attache" ]
}

@test "resolve: missing plugin list falls through" {
  WTF_PLUGINS_JSON=/nonexistent run python3 -I "$SCRIPTS/wtf_note.py" resolve ofo tool
  [ "$output" = "external · ofo" ]
}

@test "note: labels in order, empty optional ones omitted" {
  fake_ofo "$OK_JSON"
  run bash "$SCRIPTS/submit-issue.sh" --type tool --name ofo --category broken-tool \
    --description "ofo hangs" --expected "returns" --fix-ideas "add timeout" \
    --project /tmp/p --session s9
  [ "$status" -eq 0 ]
  note=$(grep -A40 '^Subject:' "$ARGS_LOG")
  labels=$(grep -oE '^(Subject|Type|What happened|Expected|Impact|Fix ideas|Source):' <<<"$note" | tr '\n' ' ')
  [ "$labels" = "Subject: Type: What happened: Expected: Fix ideas: Source: " ]
  grep -q '^Subject: attache · ofo' "$ARGS_LOG"
  grep -qx 'Type: tool · broken-tool' "$ARGS_LOG"
  grep -qx 'What happened: ofo hangs' "$ARGS_LOG"
  grep -qE '^Source: .*, /tmp/p, session s9, 20' "$ARGS_LOG"
  # blank line between sections
  [ "$(grep -c '^$' "$ARGS_LOG")" -ge 5 ]
}

@test "note: explicit --what-happened replaces the description as What happened" {
  fake_ofo "$OK_JSON"
  run bash "$SCRIPTS/submit-issue.sh" --type tool --name ofo --description "short title" \
    --what-happened "long story" --impact "blocked"
  grep -qx 'What happened: long story' "$ARGS_LOG"
  grep -qx 'Impact: blocked' "$ARGS_LOG"
  grep -qx 'short title' "$ARGS_LOG"
}

@test "fallback file: subject in frontmatter and labelled body" {
  run bash "$SCRIPTS/submit-issue.sh" --type tool --name ofo --category other \
    --description "No ofo today" --expected "works" --impact "slow"
  f=$(ls "$REPORTS"/*.md)
  grep -qx 'subject: "attache · ofo"' "$f"
  grep -q '^name: "ofo"' "$f"
  grep -qx 'Expected: works' "$f"
  grep -qx 'Impact: slow' "$f"
  ! grep -q '^Fix ideas' "$f"
}

@test "import: fallback file round-trips with its subject and sections" {
  run bash "$SCRIPTS/submit-issue.sh" --type tool --name ofo --description "Round trip" \
    --what-happened "details" --expected "better" --project /tmp/p --session s2
  fake_ofo "$OK_JSON"
  run bash "$SCRIPTS/import-reports.sh"
  [[ "$output" == *"moved 1, kept 0"* ]]
  grep -qx 'Round trip' "$ARGS_LOG"
  grep -q '^Subject: attache · ofo' "$ARGS_LOG"
  grep -qx 'What happened: details' "$ARGS_LOG"
  grep -qx 'Expected: better' "$ARGS_LOG"
  grep -qE '^Source: .*, /tmp/p, session s2' "$ARGS_LOG"
}

@test "import: old name: form, free text becomes What happened" {
  mkdir -p "$REPORTS"
  printf -- '---\ntype: skill\nname: "foundry:marketplace-manager"\ncategory: misleading-skill\nproject: "/x"\nsession: "s"\ndate: 2026-09-17T16:57:14Z\n---\n\nOne line title\nmore free text\n' > "$REPORTS/o.md"
  fake_ofo "$OK_JSON"
  run bash "$SCRIPTS/import-reports.sh"
  [[ "$output" == *"moved 1, kept 0"* ]]
  grep -qx 'One line title' "$ARGS_LOG"
  grep -q '^Subject: foundry · marketplace-manager' "$ARGS_LOG"
  grep -qx 'Type: skill · misleading-skill' "$ARGS_LOG"
  grep -qx 'What happened: One line title' "$ARGS_LOG"
  grep -qx 'more free text' "$ARGS_LOG"
  grep -qx 'Source: /x, session s, 2026-09-17T16:57:14Z' "$ARGS_LOG"
}

@test "import: tool: form with body sections" {
  mkdir -p "$REPORTS"
  cat > "$REPORTS/t.md" <<'MD'
---
type: tool
tool: ofo (attache CLI)
date: 2026-12-22
---
# ofo loses notes

What happened: the note was empty
after create.

Not caused by: the timeout.

Expected: note kept.

Impact: rework.

Fix idea: check payload.
MD
  fake_ofo "$OK_JSON"
  run bash "$SCRIPTS/import-reports.sh"
  grep -qx 'ofo loses notes' "$ARGS_LOG"
  grep -q '^Subject: attache · ofo' "$ARGS_LOG"
  grep -qx 'What happened: the note was empty' "$ARGS_LOG"
  grep -qx 'after create.' "$ARGS_LOG"
  grep -qx 'Not caused by: the timeout.' "$ARGS_LOG"
  grep -qx 'Expected: note kept.' "$ARGS_LOG"
  grep -qx 'Impact: rework.' "$ARGS_LOG"
  grep -qx 'Fix ideas: check payload.' "$ARGS_LOG"
  grep -qx 'Source: 2026-12-22' "$ARGS_LOG"
}

@test "find ofo: executable plugin bin/ofo is used when PATH has none" {
  chmod +x "$P/attache/bin/ofo"
  printf '#!/bin/bash\n%s\n' "$OK_JSON" > "$P/attache/bin/ofo"
  submit "Via plugin"
  [ "$status" -eq 0 ]
  [[ "$output" == *"omnifocus:///task/abc123"* ]]
}

@test "find ofo: OFO set to a non-executable path means no ofo, no plugin fallback" {
  printf '#!/bin/bash\n%s\n' "$OK_JSON" > "$P/attache/bin/ofo"
  chmod +x "$P/attache/bin/ofo"
  export OFO="$BATS_TEST_TMPDIR/nope"
  submit "Bad OFO"
  [ "$status" -eq 0 ]
  [[ "$output" == *"filed locally"* ]]
}

@test "find ofo: PATH ofo wins over the plugin" {
  fake_ofo "$OK_JSON"
  printf '#!/bin/bash\necho plugin >> "%s"\n%s\n' "$ARGS_LOG" "$OK_JSON" > "$P/attache/bin/ofo"
  chmod +x "$P/attache/bin/ofo"
  submit "Path first"
  [ "$status" -eq 0 ]
  ! grep -qx plugin "$ARGS_LOG"
}

@test "subject link: plugin component gets the tree URL with its path" {
  run python3 -I "$SCRIPTS/wtf_note.py" note --name attache:ofo --type skill --category other
  [ "$status" -eq 0 ]
  [ "${lines[0]}" = "Subject: attache · ofo — https://github.com/acme/mp/tree/main/plugins/attache/bin/ofo" ]
}

@test "subject link: plugin-level subject gets the folder URL" {
  run python3 -I "$SCRIPTS/wtf_note.py" note --name attache --type skill --category other
  [ "${lines[0]}" = "Subject: attache · attache — https://github.com/acme/mp/tree/main/plugins/attache" ]
}

@test "subject link: unknown component links the plugin folder; external gets none; resolve unchanged" {
  run python3 -I "$SCRIPTS/wtf_note.py" note --name foundry:nothing --type skill --category other
  [ "${lines[0]}" = "Subject: foundry · nothing — https://github.com/acme/mp/tree/main/plugins/foundry" ]
  run python3 -I "$SCRIPTS/wtf_note.py" note --name jq --type tool --category other
  [ "${lines[0]}" = "Subject: external · jq" ]
  run python3 -I "$SCRIPTS/wtf_note.py" resolve attache:ofo skill
  [ "$output" = "attache · ofo" ]
}

@test "subject link: non-github marketplace or missing file gives no link" {
  echo '{"m": {"source": {"source": "git", "url": "x"}, "installLocation": "/x"}}' > "$BATS_TEST_TMPDIR/known_marketplaces.json"
  run python3 -I "$SCRIPTS/wtf_note.py" note --name attache:ofo --type skill --category other
  [ "${lines[0]}" = "Subject: attache · ofo" ]
  rm "$BATS_TEST_TMPDIR/known_marketplaces.json"
  run python3 -I "$SCRIPTS/wtf_note.py" note --name attache:ofo --type skill --category other
  [ "${lines[0]}" = "Subject: attache · ofo" ]
}

# fake_ofo_dump <dump-json>: `dump` prints the JSON, `create` succeeds.
fake_ofo_dump() {
  printf '%s' "$1" > "$BATS_TEST_TMPDIR/dump.json"
  fake_ofo 'if [ "$1" = dump ]; then cat "'"$BATS_TEST_TMPDIR"'/dump.json"; else '"$OK_JSON"'; fi'
}

@test "routing: a project whose Feedback line names the owner gets the report" {
  fake_ofo_dump '{"projects":[{"id":"pStar","name":"Other","note":"Feedback: *"},{"id":"pFound","name":"Foundry work","note":"x\nFeedback: Attache, FOUNDRY\n"}]}'
  submit "Routed"
  [ "$status" -eq 0 ]
  grep -qx -- "--project" "$ARGS_LOG"
  grep -qx "pFound" "$ARGS_LOG"
  [[ "$output" == *"in project Foundry work"* ]]
}

@test "routing: Feedback: * is the default for other owners" {
  fake_ofo_dump '{"projects":[{"id":"pAtt","name":"A","note":"Feedback: attache"},{"id":"pStar","name":"Catch-all","note":"Feedback: *"}]}'
  submit "Default"
  [ "$status" -eq 0 ]
  grep -qx "pStar" "$ARGS_LOG"
  ! grep -qx "pAtt" "$ARGS_LOG"
}

@test "routing: no Feedback lines means no --project" {
  fake_ofo_dump '{"projects":[{"id":"p1","name":"A","note":"nothing here"},{"id":"p2","name":"B","note":null}]}'
  submit "Inbox"
  [ "$status" -eq 0 ]
  ! grep -qx -- "--project" "$ARGS_LOG"
  [[ "$output" != *"in project"* ]]
}

@test "routing: a failed dump still creates the task, without --project, and no local file" {
  fake_ofo 'if [ "$1" = dump ]; then exit 3; else '"$OK_JSON"'; fi'
  submit "Dump broke"
  [ "$status" -eq 0 ]
  [[ "$output" == *"omnifocus:///task/abc123"* ]]
  ! grep -qx -- "--project" "$ARGS_LOG"
  [ ! -d "$REPORTS" ] || [ -z "$(ls -A "$REPORTS")" ]
}

@test "routing: import looks up once per run and routes each file" {
  mkdir -p "$REPORTS"
  for n in 1 2; do
    printf -- '---\ntype: skill\nname: "foundry:wtf"\ncategory: other\n---\n\nReport %s\n' "$n" > "$REPORTS/r$n.md"
  done
  fake_ofo_dump '{"projects":[{"id":"pFound","name":"F","note":"Feedback: foundry"}]}'
  run bash "$SCRIPTS/import-reports.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == "moved 2, kept 0" ]]
  [ "$(grep -cx dump "$ARGS_LOG")" -eq 1 ]
  [ "$(grep -cx pFound "$ARGS_LOG")" -eq 2 ]
}

@test "feedback-project: list, case, trim, first wins, star default, bad JSON" {
  run bash -c "echo '{\"projects\":[{\"id\":\"a\",\"name\":\"A\",\"note\":\"Feedback:   Archivist ,  obsidian\"},{\"id\":\"b\",\"name\":\"B\",\"note\":\"Feedback: obsidian\"}]}' | python3 -I '$SCRIPTS/wtf_note.py' feedback-project OBSIDIAN"
  [ "$output" = "a" ]
  run bash -c "echo 'nope' | python3 -I '$SCRIPTS/wtf_note.py' feedback-project x"
  [ -z "$output" ]
}
