# Handover: SeatRush

> Delivery complete (stages 1-4), 2026-12-25. Branch `dev`. Owner: Hisham Ahmed.

SeatRush is a Node.js 20.19.0+ + Express REST API in front of PostgreSQL (seats, bookings, payments; source of truth) and
MongoDB (event catalog, reviews, booking snapshots, notifications, activity). A transactional outbox and a separate
worker process copy PostgreSQL changes into MongoDB. A static web frontend (`public/`, design system in `web/`) is served by Express at `http://localhost:3000`.

## 1. Run

Prerequisites: Node.js 20.19.0+, PostgreSQL 15+ server with `psql`, MongoDB 6+ (standalone is enough; a replica set is
only needed for lab exercise 13.5).

```bash
npm ci
cp .env.example .env                 # set PG_PASSWORD and JWT_SECRET
export PGPASSWORD=<postgres admin password>
npm run db:setup                     # database, schema, functions, triggers, views, roles
psql -h localhost -U postgres -d seatrush -c "ALTER ROLE seatrush_app PASSWORD '<PG_PASSWORD>'"
npm run db:seed                      # PostgreSQL seed + MongoDB collections/indexes/seed + MongoDB lab data
npm run lab:seed:postgres            # PostgreSQL lab_practice schema (db:seed does not create it)
npm start                            # API on PORT (default 3000), paths under /api/v1 and /api
npm run worker                       # outbox worker (second process)
```
`README.md` has the same steps plus `curl` commands for flows A-D. They were run from a fresh clone on 2026-12-25
against a scratch PostgreSQL cluster (password auth) and a scratch MongoDB database: register, login, browse, seats,
hold, pay, booking detail, snapshot `confirmed` in MongoDB, review, cancel with refund, and the dashboard all worked.

There is no build step. The app is plain CommonJS JavaScript run by `node`, so "production build" means `npm ci
--omit=dev` and `NODE_ENV=production npm start`. There is no `typecheck` script because there is no TypeScript;
`npm run lint` (ESLint) is the static check.

## 2. External setup
- **PostgreSQL roles.** `db/postgres/roles.sql` creates `seatrush_app`, `seatrush_admin`, `seatrush_organizer`,
  `seatrush_boxoffice` and `seatrush_analyst` as `LOGIN` roles **with no password** (stage 4 removed the old
  `<role>_dev` default). Set a password with `ALTER ROLE` for every role you connect as. Existing roles are never
  changed, so databases set up before stage 4 keep their old passwords: rotate them.
- **Admin connection for scripts.** `db:setup` and `db:seed` use `psql` as `SEATRUSH_SETUP_PG_USER` (default
  `postgres`), with the password from `PGPASSWORD` or `~/.pgpass`. They read `PG_HOST`, `PG_PORT` and `PG_DATABASE`
  from the **shell**, not from `.env`, so export those if they differ from the defaults. `lab:seed:postgres` and
  `lab:verify:postgres` source `.env` for `PG_HOST`/`PG_PORT`/`PG_DATABASE` but connect as `LAB_PG_USER`, else
  `SEATRUSH_SETUP_PG_USER`, else `postgres` (password `LAB_PG_PASSWORD`, `PGPASSWORD` or `~/.pgpass`), never as
  `PG_USER`. `load:prepare` reads `.env` and connects to PostgreSQL as `SEATRUSH_SETUP_PG_USER` with `PGPASSWORD`.
  `scripts/stack.js` (`load:L4`..`L8`, `demo:dry-run`, `test:integration`) and `tests/db` read only exported
  variables (`PG_USER` default `postgres`, `PG_PASSWORD` or `PGPASSWORD`, `MONGO_DB`). Full table: `README.md`.
- **Staff accounts.** Registration always creates `customer` users. Make organizers, box office or admins with
  `UPDATE seatrush.users SET role = '...' WHERE email = '...'`. Seeded accounts share one bcrypt hash whose
  password is not published.
- **MongoDB.** No setup beyond a reachable server; `db:seed` (or `npm run db:mongo`) creates collections, validators
  and indexes.

## 3. Configuration (environment variables)

App and worker (`src/config/index.js`, loaded from `.env` through dotenv; `.env.example` lists them):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `NODE_ENV` | development | parsed; no code path depends on it |
| `PG_HOST` / `PG_PORT` / `PG_DATABASE` | localhost / 5432 / seatrush | PostgreSQL connection |
| `PG_USER`, `PG_PASSWORD` | required | API database role (normally `seatrush_app`) |
| `PG_POOL_MAX` | 10 | pg pool size |
| `MONGO_URI` | required | MongoDB connection string |
| `MONGO_DB` | seatrush | MongoDB database |
| `JWT_SECRET` | required | HMAC secret for tokens; use 32+ random bytes |
| `JWT_EXPIRES_IN` | `1d` (as set in `.env.example`; only if the variable is unset does `src/config` fall back to 1h) | token lifetime |
| `HOLD_MINUTES` | 10 | seat hold length |
| `MAX_SEATS_PER_BOOKING` | 6 | seats per booking |
| `OUTBOX_POLL_MS` | 500 | worker poll interval |
| `DEMO_MODE` | false | Under the hood mode: read-only views of the database work (not in production) |
| `PAYMENT_FAILURE_RATE` | 0 | parsed and validated but **not used** (payment always succeeds) |
| `LOG_LEVEL` | info | logger level (`src/utils/logger.js`) |

Scripts and tests:

| Variable | Used by |
|---|---|
| `SEATRUSH_SETUP_PG_USER`, `PGPASSWORD` | `db:setup`, `db:seed`, `load:prepare`, `lab:*:postgres` (after `LAB_PG_USER` / `LAB_PG_PASSWORD`) |
| `PG_*`, `MONGO_URI`, `MONGO_DB` exported in the shell (not `.env`) | `scripts/stack.js`: `load:L4`..`L8`, `demo:dry-run`, `test:integration` |
| `MONGO_LAB_DB` (default `lab_practice`) | `db:seed` / `db:mongo` lab datasets |
| `LAB_PG_URL`, `LAB_PG_USER`, `LAB_PG_PASSWORD`, `LAB_MONGO_URI`, `LAB_REQUIRE_TRANSACTIONS` | `lab:seed:*`, `lab:verify:*` |
| `SEATRUSH_REQUIRE_DB` | set by `test:integration` / `test:db`; without it DB test files skip |
| `SEATRUSH_TEST_PG_HOST/PORT/USER/PASSWORD/DATABASE`, `SEATRUSH_TEST_MONGO_URI` | `tests/db/*` overrides |
| `SEATRUSH_E2E_MONGO_URI` (default `mongodb://127.0.0.1:27017`), `SEATRUSH_E2E_PG_BINDIR`, `SEATRUSH_E2E_KEEP` | `npm run e2e` |
| `LOAD_BASE_URL`, `LOAD_L4_POOL`, `LOAD_L6_POOLS`, `LOAD_L7_DOCS` | load scripts L1-L8 |

## 4. Test

| Command | Needs | Result on 2026-12-25 (stage 4) |
|---|---|---|
| `npm ci` | network | ok; `npm audit`: 1 critical (see section 6) |
| `npm run lint` | nothing | pass, 0 problems |
| `npm test` | nothing | 176 tests: 164 pass, 0 fail, 12 skipped (DB-only files skip without `SEATRUSH_REQUIRE_DB`) |
| `npm run e2e` | PostgreSQL server binaries (`initdb`, `pg_ctl`, `psql`), MongoDB server | 6/6 pass (flows A-E over HTTP against a throwaway cluster and a scratch Mongo database) |
| README fresh-clone walkthrough | as section 1 | pass (section 1) |
| `npm run test:integration` | configured databases | not re-run in stage 4 (last run 37/37 on 2026-12-24, `CHANGELOG.md`) |
| `npm run load:L1`..`L8`, `load:verify`, `demo:dry-run` | configured databases | not re-run in stage 4 (last run all pass on 2026-12-24) |

Endpoint coverage: `docs/WIRING.md` maps every endpoint to its route, data layer and tests. Checked against
`src/app.js` and `src/routes/*.js` in stage 4: no drift.

## 5. What each delivery stage changed
1. **Wire-up (stage 1, PR #16).** Audited every documented endpoint (`docs/WIRING.md`). Added the contract path
   `POST /events/:eventId/reviews` (with `event_catalog.rating` refresh), `notifications` documents for
   `booking.confirmed` in the outbox worker, and `npm run e2e` (`e2e/harness.js`, `e2e/flows.test.js`).
2. **Dead code removed (stage 2, PR #17).** Removed unused exports from validation, config, repository and worker
   modules; no behaviour change. Evidence and the "kept" list: `docs/DEADCODE.md`.
3. **Efficiency (stage 3, PR #18).** Four new MongoDB indexes on `reviews` (`pgBookingId`, `createdAt_id`,
   `user_createdAt_id`, `event_createdAt_id`) turn collection scans and in-memory sorts into index scans; results
   unchanged. PostgreSQL needed nothing. Evidence: `docs/PERFORMANCE.md`.
4. **Final verification (stage 4, this handover).** Rewrote the README quick start (it still said "no application
   code"), verified it from a fresh clone, removed the `<role>_dev` default role passwords from `roles.sql` (the e2e
   harness now passes a random password; it uses trust auth), wrote this file, and updated `docs/SETUP.md`,
   `HANDOFF.md` and `CHANGELOG.md`.

## 6. Known limits and open risks
- **npm audit:** 1 critical in `mongodb` 6.x (GHSA-qmhq-mh7j-xr7c SRV validation redirect; GHSA-c5cf-gf4q-92vj OIDC
  ALLOWED_HOSTS bypass). The fix is `mongodb@8`, a major upgrade not attempted here. Exposure is low while
  `MONGO_URI` is a trusted, non-SRV, non-OIDC URI, but upgrade before production use. No Python, so no pip audit.
- **Not implemented:** demo booking modes, `POST /demo/bookings`,
  a `load:race` script, `GET /health` (all return or are documented as 404 / absent).
- **Logout** revocation is in process memory: it is per process and lost on restart.
- **Payment** is simulated and always succeeds.
- **Role passwords:** installations made before stage 4 still have `<role>_dev` passwords until rotated.
- **Lab material:** `db/postgres/lab_practice/02_lab06_security.sql` creates `lab_ali` with the password the lab
  manual asks for, in the separate `lab_practice` schema. It is course material, not part of the product. The
  `console.log` calls in `db/mongo/lab_practice/02_lab12_node_driver.js` are the lab exercise output.
- **Mongo lab 13.5** (transactions) needs a replica set; it is skipped on a standalone server.
- `db:seed` truncates the PostgreSQL seed tables and recreates the MongoDB seed and lab databases: never point it at
  data you want to keep.
- Single-node only: no deployment, TLS, rate limiting or secrets manager is provided (`docs/SECURITY.md`).

## 7. Known limitations
- **`event_catalog` is not synced after seeding.** `db:seed` writes it once; afterwards the only change is `rating`,
  recomputed when a review is created. PostgreSQL changes to an event (status such as `sold_out` or `cancelled`,
  title, time, price) do not reach the catalog, so `GET /events` can show stale fields. Availability in
  `GET /events/{id}` is read live from PostgreSQL and is correct.
- **Nothing writes `activity_logs`.** The collection, its indexes and the 30-day TTL exist and `db:seed` fills it,
  but no API route or worker inserts activity.
- **Deleting a review does not refresh the rating.** `DELETE /reviews/{id}` removes the document but leaves
  `event_catalog.rating` as it was until the next review for that event is created.
- **`PAYMENT_FAILURE_RATE` is unused.** It is parsed and validated by `src/config`, but no code
  reads them: payment always succeeds and there are no demo booking modes.
- **CI runs only lint and unit tests.** `.github/workflows/ci.yml` runs `npm ci`, `npm run lint` and `npm run test`.
  `npm run e2e`, the DB tests (`test:integration`) and the load scripts need PostgreSQL and MongoDB and must be run
  by hand.
