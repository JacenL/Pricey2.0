#!/usr/bin/env bash
# Usage: scripts/check-scope.sh T-012
# Allowed paths come from next, so a branch cannot widen its own scope.
set -euo pipefail
task="${1:?Usage: check-scope.sh TASK-ID}"
allowed=$(git show "origin/next:tasks/$task.paths")
base=$(git merge-base origin/next HEAD)
bad=0
while IFS= read -r file; do
  ok=0
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    case "$file" in "$path"*) ok=1 ;; esac
  done <<< "$allowed"
  if [ "$ok" = 0 ]; then echo "Out of scope: $file"; bad=1; fi
done < <(git -c core.quotePath=off diff --no-renames --name-only "$base" HEAD)
exit "$bad"
