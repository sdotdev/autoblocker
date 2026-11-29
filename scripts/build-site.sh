#!/usr/bin/env bash
# Rebuild the static web site that Vercel serves from site/.
# Run after any change to app/, then commit site/. Needs the Exact checkout (see README).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/app"
bun exact.mjs web-build --out dist
# Replace everything in site/ except its Vercel config. Dot-files are build bookkeeping.
find "$root/site" -mindepth 1 -maxdepth 1 ! -name vercel.json -exec rm -rf {} +
(cd dist && find . -mindepth 1 -maxdepth 1 ! -name '.*' -exec cp -R {} "$root/site/" \;)
echo "site/ rebuilt: $(du -sh "$root/site" | cut -f1)"
