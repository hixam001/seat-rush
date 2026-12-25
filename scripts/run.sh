#!/usr/bin/env bash
# Run SeatRush: web app, API and outbox worker together.
#
#   ./scripts/run.sh           start everything (Ctrl+C stops it)
#   ./scripts/run.sh --setup   first create the database and load demo data
#                              (REPLACES the data in the configured databases)
#   --yes                      with --setup, do not ask for confirmation
#
# Settings come from .env; exported variables win over it.
# --setup also needs the PostgreSQL admin password (PGPASSWORD or ~/.pgpass).
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "run: $*" >&2; exit 1; }

setup=0
yes=0
for arg in "$@"; do
  case "$arg" in
    --setup) setup=1 ;;
    --yes) yes=1 ;;
    -h|--help) sed -n '2,11s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) die "unknown option '$arg' (see --help)" ;;
  esac
done

command -v node >/dev/null || die "Node.js is not installed"
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 20 || (a === 20 && b >= 19) ? 0 : 1)' \
  || die "Node.js 20.19.0 or newer is needed (found $(node -v))"

if [[ ! -f node_modules/.package-lock.json || package-lock.json -nt node_modules/.package-lock.json ]]; then
  echo "run: installing dependencies"
  npm ci
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  secret=$(node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))")
  sed -i.bak "s|^JWT_SECRET=.*|JWT_SECRET=$secret|" .env && rm .env.bak
  die "created .env. Set PG_PASSWORD in it, then run again (use --setup the first time)"
fi

# Read one setting the same way the app does.
setting() {
  node -e "require('dotenv').config(); process.stdout.write((process.env[process.argv[1]] || '').trim() || process.argv[2])" "$1" "${2:-}"
}
export PG_HOST="$(setting PG_HOST localhost)"
export PG_PORT="$(setting PG_PORT 5432)"
export PG_DATABASE="$(setting PG_DATABASE seatrush)"
port="$(setting PORT 3000)"

node -e "require('dotenv').config(); require('./src/config')" >/dev/null 2>&1 \
  || die "invalid .env: $(node -e "require('dotenv').config(); try { require('./src/config') } catch (e) { console.log(e.message) }")"

if command -v pg_isready >/dev/null; then
  pg_isready -q -h "$PG_HOST" -p "$PG_PORT" \
    || die "PostgreSQL is not answering on $PG_HOST:$PG_PORT (try: sudo systemctl start postgresql)"
fi
node -e "
  require('dotenv').config();
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(process.env.MONGO_URI, { serverSelectionTimeoutMS: 3000 });
  client.db('admin').command({ ping: 1 }).then(() => client.close()).catch(() => process.exit(1));
" || die "MongoDB is not answering at MONGO_URI (try: sudo systemctl start mongodb)"

if (( setup )); then
  if (( ! yes )); then
    read -r -p "Replace the data in PostgreSQL '$PG_DATABASE' and the MongoDB databases with demo data? [y/N] " answer || answer=
    [[ "$answer" == [yY] ]] || die "setup cancelled"
  fi
  npm run db:setup
  # db:setup creates the seatrush_* roles without passwords.
  PG_USER="$(setting PG_USER)"
  PG_PASSWORD="$(setting PG_PASSWORD)"
  if [[ "$PG_USER" == seatrush_* ]]; then
    PG_USER="$PG_USER" PG_PASSWORD="$PG_PASSWORD" psql -X -q -v ON_ERROR_STOP=1 \
      -h "$PG_HOST" -p "$PG_PORT" -U "${SEATRUSH_SETUP_PG_USER:-postgres}" -d "$PG_DATABASE" <<'SQL'
\getenv role PG_USER
\getenv password PG_PASSWORD
ALTER ROLE :"role" PASSWORD :'password';
SQL
  fi
  npm run db:seed
fi

pids=()
stop() {
  trap - EXIT INT TERM
  (( ${#pids[@]} )) && kill "${pids[@]}" 2>/dev/null
  wait 2>/dev/null
  return 0
}
trap stop EXIT
trap 'stop; exit 0' INT TERM

node src/app.js & pids+=($!)
node src/workers/outbox.js & pids+=($!)
echo "run: SeatRush is starting at http://localhost:$port (Ctrl+C to stop)"

# If either process ends, stop the other and report it.
status=0
wait -n || status=$?
echo "run: a process stopped (exit $status); shutting down" >&2
exit 1
