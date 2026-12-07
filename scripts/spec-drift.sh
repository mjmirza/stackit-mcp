#!/usr/bin/env bash
# Pulls the newest STACKIT specs, rebuilds the index, and reports changed=true|false (also to $GITHUB_OUTPUT).
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/fetch-specs.sh main >/dev/null
npx tsx scripts/build-spec-index.ts >/dev/null
if git diff --quiet -- specs.lock src/data/operations.json; then changed=false; else changed=true; fi
echo "changed=$changed"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "changed=$changed" >> "$GITHUB_OUTPUT"; fi
