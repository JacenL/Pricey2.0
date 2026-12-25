#!/usr/bin/env bash
# Usage: scripts/check-overlap.sh T-012 T-013 [more IDs]
# Fails if any two tasks may edit the same path.
set -euo pipefail
bad=0
while [ "$#" -gt 1 ]; do
  a="$1"; shift
  for b in "$@"; do
    while IFS= read -r x; do
      [ -n "$x" ] || continue
      while IFS= read -r y; do
        [ -n "$y" ] || continue
        case "$x" in "$y"*) echo "$a and $b overlap: $x"; bad=1; continue ;; esac
        case "$y" in "$x"*) echo "$a and $b overlap: $y"; bad=1 ;; esac
      done < "tasks/$b.paths"
    done < "tasks/$a.paths"
  done
done
exit "$bad"
