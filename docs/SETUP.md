# Local Setup: SeatRush

> Status: Draft v0.1. Commands below describe the intended setup; scripts will exist once the code is written (see `HANDOFF.md`).

## Prerequisites
- Node.js 20 LTS or newer, npm
- PostgreSQL 15 or newer (`psql` on PATH)
- MongoDB 6 or newer as a **replica set** (needed for transactions), or a free Atlas cluster
- `mongosh` (or Compass)
- Optional: autocannon (`npm i -g autocannon`) and k6 [DECIDE, default is autocannon]

## 1. PostgreSQL
```bash
createdb -U postgres seatrush
psql -U postgres -d seatrush -f db/postgres/01_schema.sql
psql -U postgres -d seatrush -f db/postgres/02_indexes.sql
psql -U postgres -d seatrush -f db/postgres/03_functions.sql
psql -U postgres -d seatrush -f db/postgres/04_triggers.sql
psql -U postgres -d seatrush -f db/postgres/05_views.sql
psql -U postgres -d seatrush -f db/postgres/06_roles.sql     # set real passwords first
```
`npm run db:setup` will run all of these in order. Lab practice data: `db/postgres/lab_practice/01_setup.sql` (schema `lab_practice`).

## 2. MongoDB
**Local single-node replica set:**
```bash
mkdir -p ~/mongo-rs0
mongod --replSet rs0 --dbpath ~/mongo-rs0 --port 27017
# in another terminal, once:
mongosh --eval 'rs.initiate({_id:"rs0", members:[{_id:0, host:"localhost:27017"}]})'
```
**Or Atlas:** create a free cluster, add your IP, create a database user, copy the connection string into `MONGO_URI`.

Then `mongosh "$MONGO_URI" db/mongo/01_collections.js db/mongo/02_indexes.js`. Lab practice data: `db/mongo/lab_practice/01_seed.js` (database `lab_practice`).

## 3. Configuration
```bash
cp .env.example .env     # then edit secrets; never commit .env
npm install
```

## 4. Seed and run
```bash
npm run db:seed          # PostgreSQL + MongoDB seed volumes from 03_DATA_MODEL.md
npm run dev              # API on http://localhost:3000
npm run worker           # outbox worker (separate terminal)
```
Check: `curl http://localhost:3000/api/v1/health`

## 5. Load tests
```bash
DEMO_MODE=true npm run dev
npm run load:prepare
npm run load:race -- --scenario=sellout --mode=locked --clients=200
```
Details and verification SQL: `docs/LOAD_TEST_PLAN.md`.

## Troubleshooting
| Symptom | Likely cause | Fix |
|---|---|---|
| `Transaction numbers are only allowed on a replica set member` | Mongo not a replica set | Start with `--replSet` and run `rs.initiate` |
| `too many clients already` | Pool sizes above `max_connections` | Lower `PG_POOL_MAX`; check `SELECT count(*) FROM pg_stat_activity` |
| `permission denied for table` | Running as the wrong role | Check `current_user`; reconnect as the intended role |
| Outbox backlog never shrinks | Worker not running or Mongo unreachable | Start worker; check Mongo connection |
| Race test never shows duplicates in `naive` | Race window too narrow or safety index still present | Raise `DEMO_RACE_DELAY_MS`; run `loadtest/sql/drop_safety_net.sql` |
