#!/bin/zsh
# fm.sh — Apple's `fm`, refusing to run until its license is accepted.
#
#   fm.sh respond --no-stream -g [...]     any fm arguments
#
# Unlicensed, `fm` prints its legal notice and exits 0, so a caller would take the
# notice as the answer. `$FM` overrides the binary (tests).
# Exit: 3 fm missing or unlicensed; otherwise fm's own.
FM=${FM:-/usr/bin/fm}
[[ -x $FM ]] || { print -u2 "fm: $FM not found (needs macOS 27)"; exit 3; }
license=$(NO_COLOR=1 $FM license --status 2>/dev/null </dev/null)
if [[ $license != Agreed* ]]; then
  print -u2 "fm: Apple's license is not accepted on this Mac: ask the user to run \`sudo fm license\` in a terminal"
  exit 3
fi
exec $FM "$@"
