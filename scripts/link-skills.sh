#!/usr/bin/env bash
# Usage: scripts/link-skills.sh
# Lets Claude Code use the shared skills in .agents/skills. The owner runs this in
# Terminal after a skill is added, because agents may not write to .claude/skills.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .claude/skills
for s in .agents/skills/*/; do
  name=$(basename "$s")
  link=".claude/skills/$name"
  if [ -d "$link" ] && [ ! -L "$link" ]; then
    # A real folder is in the way. Replace it only if it is an exact copy.
    diff -r "$link" "$s" >/dev/null || { echo "Different copy, left alone: $link" >&2; exit 1; }
    rm -r "$link"
  fi
  ln -sfn "../../.agents/skills/$name" "$link"
  echo "Linked $name"
done
