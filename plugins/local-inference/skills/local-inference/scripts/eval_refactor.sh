#!/bin/zsh
# eval_refactor.sh — the sandboxed Pi refactor test (tiers.md derivations 14, 17, 19).
#
#   eval_refactor.sh setup <dir>                          fixture repo at <dir> (git, main)
#   eval_refactor.sh run <repo> <label> <pi-model> [judge] one sandboxed `pi -p` in a fresh
#                                                         worktree <repo>.wt/<label>, then score
#   eval_refactor.sh score <worktree>                     score a finished worktree
#
# The task (assets/refactor-eval/brief.txt): rename parse_amount -> parse_money across
# 3 modules and the tests, accept "(12.50)", "-$3.00", "$-3.00", add tests, run them
# green, commit. Scored outside the sandbox: the model's own tests, 8 hidden tests it
# never sees (assets/refactor-eval/hidden), any `parse_amount` left, commits on the branch.
# A correct solution passes 8/8; the untouched fixture passes 0/8.
#
# run: [judge] is pi-verdict's model id (PI_AUTO_MODE_MODEL); give the candidate's own
# fast profile so a second model doesn't load. PI_CODING_AGENT_DIR is honoured: a test
# config dir (e.g. a copy of ~/.pi/agent with extra models.json entries) also gets the
# sandbox's --state/--locks, so the real ~/.pi/agent need not change.
set -u
SELF=${0:A}; ASSETS=${SELF:h:h}/assets/refactor-eval; S=${SELF:h}

case ${1:-} in
setup)
  d=${2:?dir}; [[ -e $d ]] && { print -u2 "exists: $d"; exit 1 }
  mkdir -p $d && cp -R $ASSETS/fixture/. $d/ && cd $d || exit 1
  git init -q -b main
  git config commit.gpgsign false; git config user.name fixture; git config user.email fixture@localhost
  git add -A && git commit -qm "ledger fixture" && print -r -- $d
  ;;
score)
  w=${2:?worktree}; cd $w || exit 1
  own=$(python3 -m unittest discover -s tests -t . 2>&1 | tail -1)
  hidden=$(PYTHONPATH=$w python3 -m unittest discover -s $ASSETS/hidden -p 'test_hidden.py' -t $ASSETS/hidden 2>&1 \
    | grep -E '^(Ran|OK|FAILED)' | tr '\n' ' ')
  old=$(grep -rn 'parse_amount' --include='*.py' . | wc -l | tr -d ' ')
  print -r -- "own=[$own] hidden=[${hidden% }] old_name_left=$old commits=$(git rev-list --count main..HEAD) uncommitted=$(git status --porcelain | grep -vc '^??')"
  ;;
run)
  repo=${2:?repo} label=${3:?label} model=${4:?pi model, e.g. omlx/code} judge=${5:-}
  w=${repo:A}.wt/$label
  git -C $repo worktree add -q -b run-$label $w main || exit 1
  sand=(--dir $w)
  [[ -n ${PI_CODING_AGENT_DIR:-} ]] && sand+=(--state $PI_CODING_AGENT_DIR/sessions --locks $PI_CODING_AGENT_DIR)
  envs=(); [[ -n $judge ]] && envs+=(PI_AUTO_MODE_MODEL=$judge)
  cd $w; t0=$(date +%s)
  env $envs $S/pi_sandboxed.sh run $sand -- pi -p --no-session -nc -ns --mode json --model $model \
    --tools read,edit,write,bash,grep,find,ls "$(<$ASSETS/brief.txt)" </dev/null >$w.jsonl 2>$w.err
  wall=$(( $(date +%s) - t0 ))
  turns=$(grep -c '"type":"turn_end"' $w.jsonl); tools=$(grep -c '"type":"tool_execution_start"' $w.jsonl)
  print -r -- "$label model=$model wall=${wall}s turns=$turns tool_calls=$tools $(zsh $SELF score $w)"
  ;;
*) sed -n '2,19p' $SELF | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
