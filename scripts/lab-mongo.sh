#!/usr/bin/env bash
# Seed or verify the MongoDB lab_practice database (docs/LAB_MAPPING.md).
#   bash scripts/lab-mongo.sh seed    -> runs db/mongo/lab_practice/01_seed.mongosh.js with mongosh (the dataset the 02_lab*.js files expect)
#   bash scripts/lab-mongo.sh verify  -> runs every 02_lab*.js (mongosh; Lab 12 with node); fails on the first error
# Exercises that cannot run on this server print a 'SKIPPED:' line; verify shows each one as a WARNING
# and fails instead when LAB_REQUIRE_TRANSACTIONS=1 (use with a replica set or Atlas URI).
# Connection: LAB_MONGO_URI if set, otherwise MONGO_URI (default mongodb://localhost:27017).
# The database name is always lab_practice. Lab files clean up what they create.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$ROOT/db/mongo/lab_practice"
if [ -f "$ROOT/.env" ]; then set -a; . "$ROOT/.env"; set +a; fi
URI="${LAB_MONGO_URI:-${MONGO_URI:-mongodb://localhost:27017}}"
export LAB_MONGO_URI="$URI"

case "${1:-}" in
  seed)
    start=$(date +%s)
    mongosh "$URI" --quiet "$DIR/01_seed.mongosh.js"
    echo "lab_practice (MongoDB) seeded in $(( $(date +%s) - start ))s"
    ;;
  verify)
    count=0
    skipped=0
    for f in "$DIR"/02_lab*.js; do
      if [[ "$f" == *node_driver.js ]]; then
        out=$(node "$f") || { echo "FAILED: $(basename "$f")" >&2; exit 1; }
      else
        out=$(mongosh "$URI" --quiet "$f") || { echo "FAILED: $(basename "$f")" >&2; exit 1; }
      fi
      skips=$(printf '%s\n' "$out" | grep '^SKIPPED:' || true)
      if [ -n "$skips" ]; then
        n=$(printf '%s\n' "$skips" | wc -l)
        skipped=$((skipped + n))
        printf '%s\n' "$skips" | sed "s/^/WARNING $(basename "$f"): /" >&2
        echo "ok  $(basename "$f") ($n exercise(s) skipped)"
      else
        echo "ok  $(basename "$f")"
      fi
      count=$((count + 1))
    done
    [ "$count" -eq 7 ] || { echo "expected 7 lab files, found $count" >&2; exit 1; }
    if [ "$skipped" -gt 0 ]; then
      if [ "${LAB_REQUIRE_TRANSACTIONS:-0}" = "1" ]; then
        echo "FAILED: $skipped exercise(s) skipped and LAB_REQUIRE_TRANSACTIONS=1" >&2; exit 1
      fi
      echo "All $count MongoDB lab files ran, but $skipped exercise(s) were SKIPPED (see WARNING lines; use a replica set URI)"
    else
      echo "All $count MongoDB lab files ran successfully (no exercises skipped)"
    fi
    ;;
  *) echo "usage: $0 seed|verify" >&2; exit 2 ;;
esac
