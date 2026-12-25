#!/usr/bin/env bash
# npm run db:seed
# Loads the PostgreSQL seed (db/postgres/seed.sql) and then the MongoDB
# collections, indexes and mirrored seed (db/mongo/setup.js). Run db:setup first.
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${PG_DATABASE:-seatrush}"
ADMIN="${SEATRUSH_SETUP_PG_USER:-postgres}"
echo "seeding PostgreSQL $DB"
psql -X -q -v ON_ERROR_STOP=1 -h "${PG_HOST:-localhost}" -p "${PG_PORT:-5432}" -U "$ADMIN" -d "$DB" \
  -f db/postgres/seed.sql >/dev/null
echo "seeding MongoDB"
node db/mongo/setup.js
echo "db:seed done"
