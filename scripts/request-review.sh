#!/usr/bin/env bash
# Usage: scripts/request-review.sh BRANCH codex|claude|agy [effort]
# Another model reviews the exact commit in its own copy and its own sandbox.
# This script posts the result, so the reviewer needs no GitHub access.
set -euo pipefail
branch="${1:?Usage: request-review.sh BRANCH codex|claude|agy [effort]}"
reviewer="${2:?Name the reviewer: codex, claude or agy}"
effort="${3:-medium}"  # agy uses its own saved setting
scripts=$(cd "$(dirname "$0")" && pwd)
git fetch -q origin
commit=$(git rev-parse --verify "origin/$branch^{commit}")
# The owner's rule: agents stay in the orca folder. So the copy goes beside the workspaces, not in the system's temporary folder.
copies="$(cd "$(git rev-parse --show-toplevel)/.." && pwd)/.copies"
mkdir -p "$copies"
work=$(mktemp -d "$copies/review-XXXXXX")
mkdir "$work/tmp"
dir="$work/review"
report="$work/report.md"
git worktree add -q --detach "$dir" "$commit"
trap 'git worktree remove --force "$dir"' EXIT
# Antigravity cannot use git in its sandbox, so every reviewer gets the diff as a file.
git diff --no-renames "origin/next...$commit" > "$dir/review.diff"
prompt="Use the review-diff skill on this checkout. It is branch $branch. The diff is in review.diff."
(
  cd "$dir"
  export TMPDIR="$work/tmp"
  if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile --silent; fi
  case "$reviewer" in
    codex)
      codex exec --effort "$effort" --sandbox workspace-write \
        -c sandbox_workspace_write.network_access=false \
        -c sandbox_workspace_write.exclude_slash_tmp=true \
        --output-last-message "$report" "$prompt" ;;
    claude)
      claude --effort "$effort" --permission-mode auto -p "$prompt" > "$report" ;;
    agy)
      agy --mode=auto -p "$prompt" > "$report" ;;
    *) echo "Unknown reviewer: $reviewer" >&2; exit 1 ;;
  esac
)
case "$(grep -v '^[[:space:]]*$' "$report" | tail -n 1)" in
  "VERDICT: pass") state=success ;;
  "VERDICT: fail") state=failure ;;
  *) echo "No clear verdict, so nothing was posted. Report: $report" >&2; exit 1 ;;
esac
# The report is public, so take out folder names from the owner's Mac.
public="$work/public.md"
node "$scripts/clean-report.mjs" "$work" < "$report" > "$public"
gh api "repos/{owner}/{repo}/commits/$commit/comments" --silent -F body=@"$public"
gh api "repos/{owner}/{repo}/statuses/$commit" --silent \
  -f state="$state" -f context=cross-review -f description="Reviewed by $reviewer"
cat "$public"
