#!/usr/bin/env bash
# Seed or verify the PostgreSQL lab_practice schema (docs/LAB_MAPPING.md).
#   bash scripts/lab-postgres.sh seed    -> runs db/postgres/lab_practice/01_setup.sql
#   bash scripts/lab-postgres.sh verify  -> runs every 02_lab*.sql file; fails on the first error
# Connection: LAB_PG_URL if set, otherwise PG_HOST/PG_PORT/PG_DATABASE (from .env or the shell;
# defaults localhost:5432, database seatrush) as user LAB_PG_USER, else SEATRUSH_SETUP_PG_USER,
# else postgres. Password: LAB_PG_PASSWORD, else PGPASSWORD or ~/.pgpass. PG_USER/PG_PASSWORD
# (the app role) are NOT used: seatrush_app cannot create the lab_practice schema.
# Lab 6 creates roles, so the user needs CREATEROLE (a superuser is simplest).
# Every lab file ends in ROLLBACK.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$ROOT/db/postgres/lab_practice"
if [ -f "$ROOT/.env" ]; then set -a; . "$ROOT/.env"; set +a; fi

export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
if [ -n "${LAB_PG_URL:-}" ]; then
  CONN=("$LAB_PG_URL")
else
  export PGHOST="${PG_HOST:-localhost}" PGPORT="${PG_PORT:-5432}"
  export PGUSER="${LAB_PG_USER:-${SEATRUSH_SETUP_PG_USER:-postgres}}" PGDATABASE="${PG_DATABASE:-seatrush}"
  if [ -n "${LAB_PG_PASSWORD:-}" ]; then export PGPASSWORD="$LAB_PG_PASSWORD"; fi
  CONN=()
fi

run() { psql "${CONN[@]}" -X -q -v ON_ERROR_STOP=1 -f "$1" > /dev/null; }

case "${1:-}" in
  seed)
    start=$(date +%s)
    run "$DIR/01_setup.sql"
    echo "lab_practice (PostgreSQL) seeded in $(( $(date +%s) - start ))s"
    ;;
  verify)
    count=0
    for f in "$DIR"/02_lab*.sql; do
      run "$f" || { echo "FAILED: $(basename "$f")" >&2; exit 1; }
      echo "ok  $(basename "$f")"
      count=$((count + 1))
    done
    [ "$count" -eq 13 ] || { echo "expected 13 lab files, found $count" >&2; exit 1; }
    echo "All $count PostgreSQL lab files ran successfully"
    ;;
  *) echo "usage: $0 seed|verify" >&2; exit 2 ;;
esac
