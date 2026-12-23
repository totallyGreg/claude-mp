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
  grep -qx "Feedback🔊" "$ARGS_LOG"
  grep -qx "Docs lie about flags" "$ARGS_LOG"   # --name value
  grep -q '^name: "foundry:wtf"' "$ARGS_LOG"    # note carries the frontmatter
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
