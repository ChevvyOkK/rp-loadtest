#!/usr/bin/env bash
# Runs the gate (the smoke scenario with the game's own settings) and the experiments around it one
# after another on the same runner, so their numbers are comparable. Keeps going after a failure and
# exits non-zero at the end if any run failed.
set -uo pipefail
mkdir -p out
status=0

run() {
  local name=$1
  shift
  echo "::group::$name"
  # FORCE_COLOR is irrelevant here; tee keeps the console report for the step summary.
  npm start -- run "$@" --out "out/$name" | tee "out/$name.txt" || status=1
  echo "::endgroup::"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    { echo "### $name"; echo '```'; cat "out/$name.txt"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
  fi
}

run smoke scenarios/smoke.yaml
run smoke-bcrypt4 scenarios/smoke.yaml --bcrypt-rounds 4
run smoke-worker-hasher scenarios/smoke.yaml --hasher worker
run economy-pool10 scenarios/economy.yaml --hasher worker --db-pool 10
run economy-pool40 scenarios/economy.yaml --hasher worker --db-pool 40

exit $status
