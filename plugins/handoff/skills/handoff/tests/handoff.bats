#!/usr/bin/env bats
# Tests for scripts/handoff, using stand-in rex and tmux on PATH.

setup() {
  SCRIPT="$BATS_TEST_DIRNAME/../scripts/handoff"
  T="$BATS_TEST_TMPDIR"
  BIN="$T/bin"; mkdir -p "$BIN"
  export TMPDIR="$T/tmp"; mkdir -p "$TMPDIR"
  export LOG="$T/calls.log"; : > "$LOG"
  SYS="/usr/bin:/bin"
  cat > "$BIN/rex" <<'SH'
#!/bin/sh
echo "rex $*" >> "$LOG"
if [ "$1 $2" = "block inspect" ]; then
  case "$3" in known|block:abc) exit 0 ;; *) exit 3 ;; esac
fi
exit 0
SH
  cat > "$BIN/tmux" <<'SH'
#!/bin/sh
echo "tmux $*" >> "$LOG"
if [ "$1" = list-panes ]; then printf 'main:0.1\tclaude\n'; fi
exit 0
SH
  chmod +x "$BIN"/*
}

run_handoff() { run env PATH="$BIN:$SYS" bash "$SCRIPT" "$@" <<< "payload text"; }
mode() { stat -f %Lp "$1" 2>/dev/null || stat -c %a "$1"; }

@test "bash -n passes" { bash -n "$SCRIPT"; }

@test "rex: pointer then Enter as two separate calls" {
  run_handoff --to rex:known --from lead
  [ "$status" -eq 0 ]
  [ "$(grep -c '^rex send' "$LOG")" -eq 2 ]
  grep -q '^rex send -b known \[handoff from lead\] Read .*handoff-.*\.md' "$LOG"
  [ "$(grep '^rex send' "$LOG" | tail -1)" = "rex send-key -b known enter" ]
}

@test "rex: payload goes to a 600 file, not through send" {
  run_handoff --to rex:block:abc
  [ "$status" -eq 0 ]
  f="$(ls "$TMPDIR"/handoff-*.md)"
  [ "$(cat "$f")" = "payload text" ]
  [ "$(mode "$f")" = "600" ]
  ! grep -q 'payload text' "$LOG"
}

@test "rex: missing rex exits 2" {
  run env PATH="$T/none:$SYS" bash "$SCRIPT" --to rex:known <<< x
  [ "$status" -eq 2 ]
}

@test "rex: target not found exits 2 and sends nothing" {
  run_handoff --to rex:ghost
  [ "$status" -eq 2 ]
  ! grep -q '^rex send' "$LOG"
}

@test "rex: unsafe target rejected, rex:auto unsupported" {
  run_handoff --to 'rex:a;b'
  [ "$status" -eq 1 ]
  run_handoff --to rex:auto
  [ "$status" -eq 1 ]
}

@test "tmux: literal message then Enter, unchanged" {
  run_handoff --to tmux:main:0.1 --from lead
  [ "$status" -eq 0 ]
  grep -q '^tmux send-keys -t main:0.1 -l \[handoff from lead\]' "$LOG"
  [ "$(grep '^tmux send-keys' "$LOG" | tail -1)" = "tmux send-keys -t main:0.1 Enter" ]
}

@test "tmux: missing tmux exits 2" {
  run env PATH="$T/none:$SYS" bash "$SCRIPT" --to tmux:auto <<< x
  [ "$status" -eq 2 ]
}

@test "file: writes payload with mode 600" {
  run_handoff --to "file:$T/out.md"
  [ "$status" -eq 0 ]
  [ "$(cat "$T/out.md")" = "payload text" ]
  [ "$(mode "$T/out.md")" = "600" ]
}

@test "file: unsafe path exits 3" {
  run_handoff --to 'file:/tmp/a b'
  [ "$status" -eq 3 ]
}

@test "unknown transport exits 1" {
  run_handoff --to carrier-pigeon
  [ "$status" -eq 1 ]
}
