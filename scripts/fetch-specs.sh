#!/usr/bin/env bash
# Downloads the STACKIT OpenAPI specs at a pinned commit into specs/.
# Usage: scripts/fetch-specs.sh [commit]. Default is the commit pinned in specs.lock.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=stackitcloud/stackit-api-specifications
REF="${1:-$(cat specs.lock 2>/dev/null || echo main)}"
SHA=$(gh api "repos/$REPO/commits/$REF" --jq .sha)
rm -rf specs && mkdir -p specs
gh api "repos/$REPO/git/trees/$SHA?recursive=1" --jq '.tree[].path | select(startswith("services/") and endswith(".json"))' |
while read -r p; do
  out="specs/$(echo "${p#services/}" | tr / _)"
  curl -sfL --retry 3 "https://raw.githubusercontent.com/$REPO/$SHA/$p" -o "$out"
done
echo "$SHA" > specs.lock
echo "fetched $(ls specs | wc -l | tr -d ' ') specs at $SHA"
