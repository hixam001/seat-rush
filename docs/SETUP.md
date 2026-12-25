# Local Setup: SeatRush

> Status: v0.2. Commands below match the scripts in `package.json` and were run on 2026-12-24 (output in `scripts/load/results/dryrun-2026-12-24/`).

## Prerequisites
- Node.js 20.19.0 or newer (the `mongodb` 7 driver requires it), npm
- PostgreSQL 15 or newer (`psql` on PATH)
- MongoDB 6 or newer. A standalone server runs the app, tests and load scripts; a **replica set** is only needed for lab exercise 13.5 (transactions). Atlas also works
- `mongosh` (required: `npm run lab:seed:mongo` and `lab:verify:mongo` run it; also used below for `rs.initiate`)

## 1. Install and configure (do this first)
```bash
npm ci                   # install dependencies
cp .env.example .env     # then set PG_PASSWORD (for seatrush_app) and JWT_SECRET; never commit .env
export PGPASSWORD=<password of the postgres admin user>   # or put it in ~/.pgpass
```
`.env` is read only by the Node commands that load `src/config` or dotenv (`npm start`/`dev`, `worker`, `db:mongo` and the
MongoDB part of `db:seed`, `load:prepare`, `load:L1`..`L3`, `load:verify`) and by the `lab:*` shell scripts, which source it.
`db:setup`, the `psql` part of `db:seed`, `scripts/stack.js` (`load:L4`..`L8`, `demo:dry-run`, `test:integration`) and
`tests/db` (`test:db`, `test:mongo`) read **exported** shell variables only. `psql` takes its password from `PGPASSWORD` or
`~/.pgpass`, never from `.env`.


## 2. PostgreSQL
```bash
npm run db:setup   # creates PG_DATABASE if missing, applies db/postgres/{schema,functions,triggers,views,roles}.sql
npm run db:seed    # loads db/postgres/seed.sql, then MongoDB collections, indexes and seed (db/mongo/setup.js)
```
Both use `PG_HOST`, `PG_PORT`, `PG_DATABASE` (default `seatrush`) and the admin user `SEATRUSH_SETUP_PG_USER` (default `postgres`; password from `PGPASSWORD` or `~/.pgpass`). The scripts are idempotent.
`roles.sql` creates the `seatrush_*` roles only if they are missing, as `LOGIN` roles **without a password**. Set one for each role you connect as, e.g. `psql -U postgres -d seatrush -c "ALTER ROLE seatrush_app PASSWORD '...'"` (use the same value as `PG_PASSWORD`). Roles created before 2026-12-25 still have the old `<role>_dev` password: rotate it.
Lab practice: `npm run lab:seed:postgres` / `npm run lab:verify:postgres` (schema `lab_practice`, files in `db/postgres/lab_practice/`). `db:seed` does not create this schema. Both read `PG_HOST`/`PG_PORT`/`PG_DATABASE` from `.env` and connect as `LAB_PG_USER`, else `SEATRUSH_SETUP_PG_USER`, else `postgres` (lab 6 needs CREATEROLE), with `LAB_PG_PASSWORD`, `PGPASSWORD` or `~/.pgpass`; `PG_USER` is not used.

## 3. MongoDB
**Local single-node replica set:**
```bash
mkdir -p ~/mongo-rs0
mongod --replSet rs0 --dbpath ~/mongo-rs0 --port 27017
# in another terminal, once:
mongosh --eval 'rs.initiate({_id:"rs0", members:[{_id:0, host:"localhost:27017"}]})'
```
**Or Atlas:** create a free cluster, add your IP, create a database user, copy the connection string into `MONGO_URI`.

Collections, validators, indexes and seed come from `npm run db:seed` (or `npm run db:mongo` on its own, which runs `db/mongo/setup.js`). Lab practice: `npm run lab:seed:mongo` / `npm run lab:verify:mongo` (always uses the database `lab_practice`).

## 4. Seed and run
```bash
npm run dev              # API on http://localhost:3000
npm run worker           # outbox worker (separate terminal)
```
There is no health endpoint (`/health` is **not implemented**). Check with `curl http://localhost:3000/api/v1/events`.

`PG_PASSWORD` and `JWT_SECRET` must be non-empty (config validation), even with trust auth.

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

## End-to-end tests
`npm run e2e` needs `initdb`/`pg_ctl`/`psql` (PostgreSQL server binaries, found via `pg_config --bindir`, PATH or
`SEATRUSH_E2E_PG_BINDIR`) and a MongoDB server at `SEATRUSH_E2E_MONGO_URI` (default `mongodb://127.0.0.1:27017`).
It creates a throwaway PostgreSQL cluster in a temp directory and a scratch MongoDB database `seatrush_e2e_<tag>`,
removes both afterwards, and never reads `.env` values for its databases. See `docs/WIRING.md`.

## 5. Load tests
With the `.env` from step 1 (`PG_USER=seatrush_app`) and `PGPASSWORD` set to the `postgres` admin password:
```bash
export PGPASSWORD=<postgres admin password>   # or ~/.pgpass
export MONGO_DB=seatrush                      # required for L4-L8 and the dry run; use the same value as MONGO_DB in .env
# export PG_HOST=... PG_PORT=... PG_DATABASE=...  # only if .env sets values other than localhost, 5432, seatrush
npm run load:prepare                          # .env + admin user SEATRUSH_SETUP_PG_USER (default postgres) for fixture rows
npm run load:L1 && npm run load:L2 && npm run load:L3   # .env, API runs as PG_USER (seatrush_app)
npm run load:L4 && npm run load:L5 && npm run load:L6 && npm run load:L7 && npm run load:L8
npm run load:verify                           # .env (PG_USER, MONGO_DB)
npm run demo:dry-run
```
`load:L4`..`L8` and `demo:dry-run` use `scripts/stack.js`, which does not read `.env`: they connect as the exported
`PG_USER` (default `postgres`) with `PG_PASSWORD` or `PGPASSWORD`, because they insert fixture events. Do not export
`PG_USER=seatrush_app` for them. If `MONGO_DB` is not exported, `load:L8` drains the outbox into a throwaway database and
`load:verify` then fails its "Mongo snapshots = PG bookings" checks (HANDOFF.md section 5).
The scripts start the API in-process; no running server is needed. A `load:race` script is **not implemented**; leave `DEMO_MODE` off for load tests.
Details and verification SQL: `docs/LOAD_TEST_PLAN.md`.

## Web frontend
`npm start`, then open `http://localhost:3000`. Demo logins (after `npm run db:seed`) are listed in the README.
Browser tests run with `npm run e2e`; install Chromium once with `npx playwright install chromium`.

## Troubleshooting
| Symptom | Likely cause | Fix |
|---|---|---|
| `Transaction numbers are only allowed on a replica set member` | Mongo not a replica set | Start with `--replSet` and run `rs.initiate` |
| `too many clients already` | Pool sizes above `max_connections` | Lower `PG_POOL_MAX`; check `SELECT count(*) FROM pg_stat_activity` |
| `permission denied for table` | Running as the wrong role | Check `current_user`; reconnect as the intended role |
| Outbox backlog never shrinks | Worker not running or Mongo unreachable | Start worker; check Mongo connection |
