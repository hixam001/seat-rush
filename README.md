# SeatRush

**Every seat. Every second. Zero double-bookings.**

SeatRush is an event-ticketing backend built for the *Advanced Database Management Systems* course. It uses **PostgreSQL** for seats, bookings and payments (where correctness matters) and **MongoDB** for the event catalog, reviews, activity logs and booking snapshots (where flexibility and volume matter). It can be load-tested on localhost, including a side-by-side demonstration of what goes wrong without proper locking.

> **Status: MVP complete (v0.1.0 + Unreleased).** Handover notes: [`docs/HANDOVER.md`](docs/HANDOVER.md).

## Highlights
- Seat holds with expiry; booking, payment and cancellation as atomic database functions
- One locked booking path (`FOR UPDATE` in `seat_id` order, `SKIP LOCKED` for best-available, retry on deadlock); load scripts L1–L8 prove no double-booking
- Transactional outbox keeps MongoDB in sync with PostgreSQL
- Triggers, views, materialized views, partitioned audit log, least-privilege roles (PostgreSQL)
- Embedded and referenced documents, aggregation, text and geo search, indexes (MongoDB)
- `lab_practice` schema and database so any lab query runs as written

## Web frontend
One command starts the web app, API and outbox worker (Ctrl+C stops them):
```bash
./scripts/run.sh
```
The first time, `./scripts/run.sh --setup` also creates the database and loads demo data. It replaces the data in your
configured databases, asks before doing so, and needs `PGPASSWORD` (or `~/.pgpass`). `npm run app` is the same command.

Or run `npm start`, then open `http://localhost:3000`. Demo logins (after `npm run db:seed`) are listed in the README.
Browser tests run with `npm run e2e`; install Chromium once with `npx playwright install chromium`.

## Under the hood mode (demos)

```bash
DEMO_MODE=true ./scripts/run.sh
```

Sign in to see three things:

- a panel under every screen with the SQL and MongoDB operations behind your latest actions, their time and why;
- **Under the hood** in the menu: seats, bookings, outbox, MongoDB booking copies and audit entries for one event, refreshed live;
- a race timeline on the **Concurrency demo** screen.

Passwords, names and emails are left out. It is off by default, ignored when `NODE_ENV=production`, and meant for a
local machine only: any signed-in user can see booking activity for any event.

## Documentation
| Doc | Purpose |
|---|---|
| [`docs/01_SRD.md`](docs/01_SRD.md) | Scope, users, workflow, acceptance check |
| [`docs/02_API_CONTRACT.md`](docs/02_API_CONTRACT.md) | Endpoints, errors, rules |
| [`docs/03_DATA_MODEL.md`](docs/03_DATA_MODEL.md) | PostgreSQL tables and MongoDB collections |
| [`docs/04_TEST_PLAN.md`](docs/04_TEST_PLAN.md) | Critical tests and pre-demo checklist |
| [`docs/05_APP_FLOW.md`](docs/05_APP_FLOW.md) | Flows, navigation map, interface inventory, decision points |
| [`docs/06_PRD.md`](docs/06_PRD.md) | Problem, goals, personas, features, scenarios, timeline |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Components, booking sequence, concurrency, consistency, failure modes |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture decision records and open decisions |
| [`docs/LOAD_TEST_PLAN.md`](docs/LOAD_TEST_PLAN.md) | Concurrency scenarios and verification queries |
| [`docs/LAB_MAPPING.md`](docs/LAB_MAPPING.md) | Labs 1–13 mapped to features; Oracle to PostgreSQL cheat sheet |
| [`docs/SETUP.md`](docs/SETUP.md) | Local environment setup and troubleshooting |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Security controls and known gaps |
| [`docs/WIRING.md`](docs/WIRING.md) | Endpoint → route → data layer → test matrix |
| [`docs/DEADCODE.md`](docs/DEADCODE.md) | Dead-code review findings |
| [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) | Query and index performance notes |
| [`docs/HANDOVER.md`](docs/HANDOVER.md) | How to run, test, configure; delivery history; known limits |
| [`CHANGELOG.md`](CHANGELOG.md) | Version history |
| [`HANDOFF.md`](HANDOFF.md) | Current state, next steps, open questions |

## Quick start
Prerequisites: Node.js 20.19.0+ (required by the `mongodb` 7 driver), PostgreSQL 15+ (server and `psql`), MongoDB 6+ (a standalone server is enough) and
`mongosh` (required by `npm run lab:seed:mongo` and `lab:verify:mongo`).

```bash
git clone https://github.com/hixam001/seat-rush.git && cd seat-rush
npm ci
cp .env.example .env      # then set PG_PASSWORD and JWT_SECRET (see below); never commit .env

export PGPASSWORD=<password of the postgres admin user>   # or use ~/.pgpass
npm run db:setup          # creates PG_DATABASE (default seatrush), schema, functions, triggers, views, roles
psql -h localhost -U postgres -d seatrush \
  -c "ALTER ROLE seatrush_app PASSWORD '<same value as PG_PASSWORD in .env>'"
npm run db:seed           # PostgreSQL seed, then MongoDB collections, indexes, seed and MongoDB lab_practice data

npm start                 # API on http://localhost:3000 (same as npm run dev)
npm run worker            # outbox worker, in a second terminal
```
`db:setup` creates the `seatrush_*` roles **without passwords**; set one for every role you log in as (the API uses
`PG_USER`, default `seatrush_app`). `db:setup` and `db:seed` connect with `psql` as `SEATRUSH_SETUP_PG_USER` (default
`postgres`) and read `PG_HOST`, `PG_PORT` and `PG_DATABASE` from the shell, not from `.env`: export them if they differ
from the defaults, and use the same values in the `psql` commands. `JWT_SECRET` must be a long random string, e.g.
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. `npm run db:seed` resets the seed data
in `PG_DATABASE` and `MONGO_DB` and rebuilds the MongoDB database `MONGO_LAB_DB` (default `lab_practice`).
`db:seed` does **not** create the PostgreSQL `lab_practice` schema; `npm run lab:seed:postgres` does.

### Demo logins (local use only)
These four accounts exist **only after `npm run db:seed`** (created by `db/postgres/seed.sql`; no migration, role
script, e2e harness or app code creates them). They are **for local use only**: never seed them into a shared or
production database.

| Email | Password | Role |
|---|---|---|
| demo.customer@seatrush.example | SeatRushDemo!2026 | customer |
| demo.organizer@seatrush.example | SeatRushDemo!2026 | organizer |
| demo.admin@seatrush.example | SeatRushDemo!2026 | admin |
| demo.boxoffice@seatrush.example | SeatRushDemo!2026 | box_office |

The demo organizer owns the on-sale event 140 (PostgreSQL and the MongoDB catalog); the demo admin can view the staff directory and sales report.

### Lab practice (examiner queries)
```bash
npm run lab:seed:postgres     # creates schema lab_practice in PG_DATABASE (psql as SEATRUSH_SETUP_PG_USER, default postgres)
npm run lab:verify:postgres   # runs all 13 PostgreSQL lab files
npm run lab:seed:mongo        # mongosh: loads the MongoDB database lab_practice
npm run lab:verify:mongo      # mongosh (Lab 12 with node): runs the MongoDB lab files
```
The `lab:*:postgres` scripts read `PG_HOST`, `PG_PORT` and `PG_DATABASE` from `.env`, but connect as
`LAB_PG_USER`, else `SEATRUSH_SETUP_PG_USER`, else `postgres` (never `PG_USER`: `seatrush_app` cannot create the schema
or the Lab 6 roles), with the password from `LAB_PG_PASSWORD`, `PGPASSWORD` or `~/.pgpass`. Re-run
`lab:seed:mongo` before `lab:verify:mongo` after any `db:seed`, which writes a different dataset to `lab_practice`.

### Which commands read `.env`
| Command | Reads `.env` | Needs exported variables |
|---|---|---|
| `npm start`, `dev`, `worker`, `db:mongo`, `load:prepare`, `load:L1`..`L3`, `load:verify` | yes (dotenv, `src/config`) | `load:prepare` also `PGPASSWORD` (it connects as `SEATRUSH_SETUP_PG_USER`, default `postgres`) |
| `lab:*` | yes (sourced by the shell script) | `PGPASSWORD` (or `LAB_PG_PASSWORD`) for PostgreSQL |
| `db:setup`, `db:seed` (`psql` part) | no | `PGPASSWORD`; `PG_HOST`, `PG_PORT`, `PG_DATABASE` if not the defaults |
| `load:L4`..`L8`, `demo:dry-run`, `test:integration`, `test:db` (`scripts/stack.js`, `tests/db`) | no | `PGPASSWORD` or `PG_USER`/`PG_PASSWORD` (default user `postgres`), `MONGO_DB`; `PG_HOST`, `PG_PORT`, `PG_DATABASE` if not the defaults |

`psql` never reads `.env`: it takes the password from `PGPASSWORD` or `~/.pgpass`.

### Try the flows
All paths are under `/api/v1` (also `/api`). There is no `/health`; `GET /api/v1/events` is the liveness check.
```bash
API=http://localhost:3000/api/v1
curl -s "$API/events?city=Lahore&limit=5"                                  # Flow B: browse (public)
curl -s -X POST $API/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"me@example.com","password":"<at least 8 chars>","fullName":"Me","city":"Lahore"}'
TOKEN=$(curl -s -X POST $API/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"me@example.com","password":"<same password>"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
EVENT=12                                                                      # a seeded on-sale event
curl -s "$API/events/$EVENT/seats?status=available" -H "Authorization: Bearer $TOKEN"
curl -s -X POST $API/bookings -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"eventId\":$EVENT,\"quantity\":2}"                                   # hold: note bookingId
curl -s -X POST $API/bookings/<bookingId>/pay -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"method":"card"}'                 # confirm (simulated payment)
curl -s $API/bookings/<bookingId> -H "Authorization: Bearer $TOKEN"
curl -s -X POST $API/events/$EVENT/reviews -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"rating":5,"title":"Great","body":"Great night."}'   # Flow C
curl -s -X POST $API/bookings/<bookingId>/cancel -H "Authorization: Bearer $TOKEN"   # Flow C: cancel + refund
```
Flow D (organizer dashboard) needs an organizer or admin account. Registration always creates customers, so promote
your test user and log in again: `psql -h localhost -U postgres -d seatrush -c "UPDATE seatrush.users SET role =
'admin' WHERE email = 'me@example.com'"`, then `curl -s $API/organizer/events/$EVENT/dashboard -H "Authorization:
Bearer $TOKEN"`. Seeded accounts exist, but their password is not published.

### Test
```bash
npm run lint
npm test                  # unit tests (no database needed; DB-only files skip)
npm run e2e               # throwaway PostgreSQL cluster + scratch MongoDB database, flows A-E over HTTP
npm run test:integration  # needs the configured databases (PG_* / MONGO_*); seeds PostgreSQL
```
More: `docs/SETUP.md` (setup, load tests, troubleshooting) and `docs/HANDOVER.md`.

## Tech stack
Node.js 20.19.0+ · Express · PostgreSQL 15+ (`pg`) · MongoDB 6+, standalone is enough (`mongodb` driver; no MongoDB transactions) · JWT + bcrypt · custom Node load scripts (`scripts/load/`).

## Conventions
IDs from PostgreSQL are the source of truth; MongoDB documents reference them as `pgEventId`, `pgUserId`, `pgBookingId`. Questions still open are marked `[DECIDE]` in the docs.
