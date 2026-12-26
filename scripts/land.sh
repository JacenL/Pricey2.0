#!/usr/bin/env bash
# Usage: scripts/land.sh BRANCH
# Adds a checked and reviewed branch to next. It never touches main: the owner
# merges finished batches there.
set -euo pipefail
branch="${1:?Usage: land.sh BRANCH}"
case "$branch" in
  task/*|lead/*|plan/*) ;;
  *) echo "Only task/, lead/ and plan/ branches can land" >&2; exit 1 ;;
esac
git fetch -q origin
commit=$(git rev-parse --verify "origin/$branch^{commit}")
checks=$(gh api "repos/{owner}/{repo}/commits/$commit/check-runs?check_name=checks" \
  --jq '.check_runs[0].conclusion // "missing"')
review=$(gh api "repos/{owner}/{repo}/commits/$commit/status" \
  --jq '[.statuses[] | select(.context == "cross-review")][0].state // "missing"')
if [ "$checks" != success ] || [ "$review" != success ]; then
  echo "Not ready. checks: $checks, cross-review: $review" >&2
  exit 1
fi
files=$(git -c core.quotePath=off diff --no-renames --name-only "origin/next...$commit")
# Beside the workspaces, because agents stay in the orca folder.
copies="$(cd "$(git rev-parse --show-toplevel)/.." && pwd)/.copies"
mkdir -p "$copies"
dir="$(mktemp -d "$copies/land-XXXXXX")/land"
git worktree add -q --detach "$dir" origin/next
trap 'git worktree remove --force "$dir"' EXIT
git -C "$dir" merge -q --no-ff -m "Land $branch" "$commit"
git -C "$dir" push -q origin HEAD:refs/heads/next
echo "Landed $branch on next"
while IFS= read -r path; do
  [ -n "$path" ] || continue
  while IFS= read -r file; do
    case "$file" in "$path"*) echo "Sensitive, show the owner: $file" ;; esac
  done <<< "$files"
done < <(git show origin/next:.agents/owner-paths.txt)
