#!/usr/bin/env bash
# Usage: scripts/install.sh [pnpm install options]
# Installs packages with every pnpm file inside the project, so it works in the agents' sandboxes.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .pnpm-store/run
chmod 700 .pnpm-store/run
XDG_RUNTIME_DIR="$PWD/.pnpm-store/run" pnpm install "$@"
