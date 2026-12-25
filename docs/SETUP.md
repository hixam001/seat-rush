# Local Setup: SeatRush

> Status: v0.2. Commands below match the scripts in `package.json` and were run on 2026-12-24 (output in `scripts/load/results/dryrun-2026-12-24/`).

## Prerequisites
- Node.js 20 LTS or newer, npm
- PostgreSQL 15 or newer (`psql` on PATH)
- MongoDB 6 or newer. A standalone server runs the app, tests and load scripts; a **replica set** is only needed for lab exercise 13.5 (transactions). Atlas also works
- `mongosh` (or Compass)

## 1. PostgreSQL
```bash
npm run db:setup   # creates PG_DATABASE if missing, applies db/postgres/{schema,functions,triggers,views,roles}.sql
npm run db:seed    # loads db/postgres/seed.sql, then MongoDB collections, indexes and seed (db/mongo/setup.js)
```
Both use `PG_HOST`, `PG_PORT`, `PG_DATABASE` (default `seatrush`) and the admin user `SEATRUSH_SETUP_PG_USER` (default `postgres`; password from `PGPASSWORD` or `~/.pgpass`). The scripts are idempotent.
`roles.sql` creates the `seatrush_*` roles only if they are missing, as `LOGIN` roles **without a password**. Set one for each role you connect as, e.g. `psql -U postgres -d seatrush -c "ALTER ROLE seatrush_app PASSWORD '...'"` (use the same value as `PG_PASSWORD`). Roles created before 2026-12-25 still have the old `<role>_dev` password: rotate it.
Lab practice: `npm run lab:seed:postgres` / `npm run lab:verify:postgres` (schema `lab_practice`, files in `db/postgres/lab_practice/`; lab 6 needs a user with CREATEROLE).

## 2. MongoDB
**Local single-node replica set:**
```bash
mkdir -p ~/mongo-rs0
mongod --replSet rs0 --dbpath ~/mongo-rs0 --port 27017
# in another terminal, once:
mongosh --eval 'rs.initiate({_id:"rs0", members:[{_id:0, host:"localhost:27017"}]})'
```
**Or Atlas:** create a free cluster, add your IP, create a database user, copy the connection string into `MONGO_URI`.

Collections, validators, indexes and seed come from `npm run db:seed` (or `npm run db:mongo` on its own, which runs `db/mongo/setup.js`). Lab practice: `npm run lab:seed:mongo` / `npm run lab:verify:mongo` (always uses the database `lab_practice`).

## 3. Configuration
```bash
cp .env.example .env     # then edit secrets; never commit .env
npm ci
```

## 4. Seed and run
```bash
npm run dev              # API on http://localhost:3000
npm run worker           # outbox worker (separate terminal)
```
There is no health endpoint (`/health` is **not implemented**). Check with `curl http://localhost:3000/api/v1/events`.

`PG_PASSWORD` and `JWT_SECRET` must be non-empty (config validation), even with trust auth.

## End-to-end tests
`npm run e2e` needs `initdb`/`pg_ctl`/`psql` (PostgreSQL server binaries, found via `pg_config --bindir`, PATH or
`SEATRUSH_E2E_PG_BINDIR`) and a MongoDB server at `SEATRUSH_E2E_MONGO_URI` (default `mongodb://127.0.0.1:27017`).
It creates a throwaway PostgreSQL cluster in a temp directory and a scratch MongoDB database `seatrush_e2e_<tag>`,
removes both afterwards, and never reads `.env` values for its databases. See `docs/WIRING.md`.

## 5. Load tests
```bash
npm run load:prepare
npm run load:L1 && npm run load:L2 && npm run load:L3
npm run load:L4   # ... through load:L8 (L4-L8 create fixtures, so use a role that can insert events, e.g. postgres)
npm run load:verify
npm run demo:dry-run
```
The scripts start the API in-process; no running server is needed. `DEMO_MODE` and `npm run load:race` are **not implemented**.
Details and verification SQL: `docs/LOAD_TEST_PLAN.md`.

## Troubleshooting
| Symptom | Likely cause | Fix |
|---|---|---|
| `Transaction numbers are only allowed on a replica set member` | Mongo not a replica set | Start with `--replSet` and run `rs.initiate` |
| `too many clients already` | Pool sizes above `max_connections` | Lower `PG_POOL_MAX`; check `SELECT count(*) FROM pg_stat_activity` |
| `permission denied for table` | Running as the wrong role | Check `current_user`; reconnect as the intended role |
| Outbox backlog never shrinks | Worker not running or Mongo unreachable | Start worker; check Mongo connection |
