#!/usr/bin/env bash
# npm run db:setup
# Creates the PostgreSQL database (if missing) and applies db/postgres/*.sql
# in dependency order. Every script is idempotent, so re-running is safe.
# Connection: PG_HOST / PG_PORT / PG_DATABASE, admin user SEATRUSH_SETUP_PG_USER
# (default postgres); password from PGPASSWORD or ~/.pgpass.
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:--c client_min_messages=warning}"

cd "$(dirname "$0")/.."
DB="${PG_DATABASE:-seatrush}"
ADMIN="${SEATRUSH_SETUP_PG_USER:-postgres}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h "${PG_HOST:-localhost}" -p "${PG_PORT:-5432}" -U "$ADMIN")

if [[ ! "$DB" =~ ^[a-z_][a-z0-9_]*$ ]]; then
  echo "PG_DATABASE must be a plain lowercase identifier (got '$DB')" >&2
  exit 1
fi

exists=$("${PSQL[@]}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB'")
if [[ "$exists" != "1" ]]; then
  echo "creating database $DB"
  "${PSQL[@]}" -d postgres -c "CREATE DATABASE $DB"
fi

for f in schema functions triggers views roles; do
  echo "applying db/postgres/$f.sql to $DB"
  "${PSQL[@]}" -d "$DB" -f "db/postgres/$f.sql" >/dev/null
done
echo "db:setup done ($DB)"
