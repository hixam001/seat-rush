# Handoff: SeatRush

> Last updated: 2026-12-25 · Version: 0.1.0 + Unreleased (code complete for the MVP) · Owner: Hisham Ahmed

**Delivery status: COMPLETE.** All four factory delivery stages are merged or committed on `dev`: 1/4 wire-up audit
and e2e tests (#16), 2/4 dead code removal (#17), 3/4 efficiency pass (#18), 4/4 final verification and handover
(ticket t_a60d13dd). How to run, test and configure, every environment variable, stage history, test results and
open risks: `docs/HANDOVER.md`. Note: `db/postgres/roles.sql` no longer sets `<role>_dev` passwords; set role
passwords with `ALTER ROLE` after `npm run db:setup`.

## 1. Where things stand
- **Done and merged to `dev`:** PostgreSQL and MongoDB layers, auth, events, bookings, payments, reviews, organizer dashboard, outbox worker, `lab_practice` labs 1-13, load scripts L1-L8 + `load:verify`, integration tests, demo dry run. List: `CHANGELOG.md` (Factory log).
- **Tested (2026-12-24, real local databases):** T1-T10, D1-D7, L1-L8, verify, SRD acceptance check, dry run 18/18. Latest run (ticket t_fbbe1344, PostgreSQL and MongoDB database `seatrush_dryrun`): raw output per command in `scripts/load/results/dryrun-2026-12-24/` (summary `RUN.md`). Results are now recorded in `docs/04_TEST_PLAN.md` and `docs/LOAD_TEST_PLAN.md`; `docs/SETUP.md` matches the real scripts.
- **Gaps:**
  - Demo booking modes behind `DEMO_MODE`, `POST /demo/bookings` and a `load:race` script do not exist (the API has one locked booking path), so an unsafe oversell demo cannot be shown. L4 runs SERIALIZABLE directly in SQL. Implemented L1-L3 differ from the plan's L1-L3. No `GET /health`.
  - Mongo lab exercise 13.5 (transactions) needs a replica set. The host `mongod` is standalone and `mongod --replSet` aborts in the build sandbox (tcmalloc CPU check). `lab:verify:mongo` was not run in t_fbbe1344 because it always writes to the `lab_practice` database and the run was limited to `seatrush_dryrun`. Owner accepted the 13.5 skip; run it on the demo machine.
  - Docs matched to the code again in t_fbca3d39 (every route in `docs/02_API_CONTRACT.md`, real file names in `docs/ARCHITECTURE.md`, standalone MongoDB, JWT `1d`, known limitations in `docs/HANDOVER.md` section 7). Earlier docs sync (t_f1744985): `docs/05_APP_FLOW.md`, `docs/02_API_CONTRACT.md`, `docs/ARCHITECTURE.md`, `docs/06_PRD.md`, `docs/DECISIONS.md` and `docs/SECURITY.md` now mark `DEMO_MODE`, `/demo/bookings`, `/health` and `load:race` as not implemented, and `docs/ARCHITECTURE.md` lists the real `db/postgres/{schema,functions,triggers,views,roles,seed}.sql` files.
- **Writes outside `seatrush_dryrun` (disclosed, accepted by the owner):** the 2026-12-24 dry run (t_fbbe1344) wrote to two other databases. (1) PostgreSQL `seatrush`: `04-test-noenv.log` and `05-test-integration-noenv.log` ran with `PG_DATABASE` unset, so `test:integration` used the default database `seatrush` (self-cleaning fixture rows, idempotent re-run of the db/postgres scripts, D6 index drops inside a rolled-back transaction). (2) MongoDB `lab_practice`: `01-db-seed.log` / `02-db-mongo.log` ran `db/mongo/setup.js`, which also seeds `MONGO_LAB_DB` (default `lab_practice`, dropped and recreated). No database command was run in t_f1744985; the recorded dry run stands as evidence. Details: `scripts/load/results/dryrun-2026-12-24/RUN.md`.
- **Course context:** Advanced Database Management Systems project; must use PostgreSQL + MongoDB; the examiner will ask lab-style queries run directly on the databases; concurrent traffic must be simulated on localhost.

## 2. Next steps (in order)
1. **Docs sync:** done. If you build step 2, update the "not implemented" notes in the docs listed under Gaps.
2. **Optional demo modes:** unsafe booking paths behind `DEMO_MODE` plus a race script, only if an oversell must be shown live (none exists today).
3. **Replica set rehearsal (lab 13.5 only; the app runs on a standalone server):** start `mongod --replSet rs0`, re-run `npm run lab:verify:mongo` so exercise 13.5 runs.
4. **Operator rehearsal:** run `npm run demo:dry-run`, then the lab query bank (`npm run lab:verify:postgres`, `lab:verify:mongo`) on the demo machine.

## 3. Decisions already made
Polyglot split, PostgreSQL as truth, pessimistic locking with ordered locks, transactional outbox, logic in PL/pgSQL, partition `audit_log` (not `bookings`), separate `lab_practice`, static web frontend served by Express (ADR-013), holds with expiry, demo modes behind `DEMO_MODE` (decided but not implemented). Rationale: `docs/DECISIONS.md`.

## 4. Open questions ([DECIDE])
Settled by the code (see `docs/DECISIONS.md` ADR-012): standalone local MongoDB, custom Node load scripts, `409 SEAT_UNAVAILABLE` for re-requesting held seats.

| Question | Default until answered |
|---|---|
| Project submission and viva dates | Unknown; plan assumes ~8 working days |
| Will the examiner ask lab queries on the lab tables, or adapted to the project? | Support both |
| Does the examiner expect Oracle syntax? | Prepare PostgreSQL equivalents (`LAB_MAPPING.md`) |
| Box-office staff role beyond the database role | `GET /bookings/{id}` accepts `box_office`; no search endpoint |

## 5. Gotchas
- The app uses no MongoDB transactions, so standalone `mongod` is fine; only lab exercise 13.5 (transactions) needs a replica set.
- Set `MONGO_DB` (for example `seatrush`) for `load:prepare` through `load:verify`: in `.env` for `load:prepare`, `load:L1`..`L3` and `load:verify`, and **exported** for `load:L4`..`L8` (`scripts/stack.js` does not read `.env`); use the same value in both. If it is unset, `load:L8` drains the outbox into a throwaway database that is then dropped, and `load:verify` fails on the "Mongo snapshots = PG bookings" checks.
- Run `npm run test:integration` with `MONGO_DB` **unset** (throwaway Mongo database). When it points at a long-lived database that holds snapshots from an earlier PostgreSQL reset, T9 counts stale timeline entries and fails.
- Use database time (`now()`) for hold expiry, not application time.
- Oracle features with no PostgreSQL equivalent: bitmap indexes, `AUTOTRACE`, optimizer hints, automatic materialized view refresh.
- Local load tests share CPU between API, both databases and the load generator; compare relative results only.
- Do not commit `.env` or real passwords. Seed data must stay fictional.

## 6. Related deadlines (from the course instructions provided)
Lab manuals: due 23-Dec-2026, 11:59 pm, Word `.docx` only, strict file naming, UIT lab manual front page, no screenshots, no database files. This is separate from the project.

## 7. How to resume
Works with password authentication. Everything below reads **exported** variables (exports win over `.env`);
`psql` takes its password from `PGPASSWORD` or `~/.pgpass`.
```bash
npm ci
export PGPASSWORD=<postgres password>  # psql in db:setup/db:seed, load:prepare (SEATRUSH_SETUP_PG_USER, default postgres)
export PG_DATABASE=seatrush_it PG_USER=postgres PG_PASSWORD="$PGPASSWORD" MONGO_URI=mongodb://localhost:27017 \
  MONGO_DB=seatrush JWT_SECRET=<random 32+ bytes>
npm run db:setup                       # creates the database if missing, applies db/postgres/*.sql
npm run lint && npm test               # unit tests; integration files skip without SEATRUSH_REQUIRE_DB
env -u MONGO_DB npm run test:integration   # T1-T10, D1-D7; MONGO_DB unset on purpose (section 5); seeds PostgreSQL
npm run load:prepare                   # then load:L1..L8 and load:verify, with MONGO_DB exported (section 5)
npm run demo:dry-run                   # whole demo, exit 1 on any failed step
```
Fixture rows need a role that may insert events (`postgres` or `seatrush_admin`); the API itself runs as `seatrush_app`. `load:L8`, T9 and the dry run drain the **whole** outbox into `MONGO_DB` (like the real worker), so do not point them at a database whose outbox another worker drains into a different Mongo database. Read `docs/01_SRD.md`, `docs/03_DATA_MODEL.md` and `docs/ARCHITECTURE.md` for design. Keep docs and code in sync: change the contract and data model first, then the code, then `CHANGELOG.md`.

## 8. Definition of done for the project
SRD acceptance check passes (all five points), test plan results recorded honestly, load results logged, and the operator has rehearsed the demo and the lab query bank.

## t_6a31c49b: mongodb 7.0.0 breaking changes, checked against the official notes

Source: GitHub release v7.0.0 (api.github.com/repos/mongodb/node-mongodb-native/releases/tags/v7.0.0), "ALL BREAKING CHANGES" list. Usage was found with grep over src/ db/ scripts/ tests/ e2e/.

| Breaking change | Impact here |
|---|---|
| NODE-7174 Node 16/18 dropped, Node >=20.19.0 required | Handled: package.json engines `>=20.19.0`; README/docs updated in 8022b98. |
| NODE-7286 bson / mongodb-connection-string-url 7.0 | Only `ObjectId` is used (src/repositories/reviews.js:12,173,183; tests/reviews/fakes.js:9-33). It is imported from `mongodb`, so it is the same bson instance and `instanceof` still works. No direct `bson` dependency. |
| NODE-7150 peer dependency matrix update | No optional peers installed (no kerberos, snappy, zstd, aws-sdk or client-encryption). |
| NODE-7046 / NODE-6988 / NODE-7047 AWS auth changes | Not applicable: no `authMechanism` or MONGODB-AWS anywhere. Every client is `new MongoClient(uri, { serverSelectionTimeoutMS })` (src/db/mongo.js:12, scripts/stack.js:60,83, db/mongo/setup.js:76, tests/setup.js:51, e2e/harness.js:131, etc.). |
| NODE-6473 MONGODB-CR removed | Not applicable: no auth mechanism is set. |
| NODE-5510 change stream options no longer filtered | Not applicable: no `.watch(` calls. |
| NODE-6296 no default getMore batchSize of 1000 | Results are unchanged; only the getMore batch sizing changes. Cursors use toArray/find. `batchSize` in src/workers/outbox-core.js is a Postgres LIMIT, not a cursor option. |
| NODE-4808 stream() transform removed | Not applicable: no `.stream(` calls. |
| NODE-6377 noResponse removed | Not applicable: not used. |
| NODE-5994 ClientMetadata properties removed | Not applicable: not used. |
| NODE-7016 `beta` namespace removed | Not applicable: not imported. |
| NODE-4184 aggregate + writeConcern + explain no longer throws | Not applicable: explain is used only on find cursors (tests/db/mongo.test.js:122-178, scripts/load/mongo-explain.js), with no writeConcern. |
| NODE-7043/7217/6065/6584 client-encryption v7, error types, AutoEncryption typings | Not applicable: no CSFLE or autoEncryption. |
| NODE-6334 PoolRequstedRetry renamed | Not applicable: no error-label checks. |
| NODE-5545 deprecated objects removed | Not applicable: grep finds none of the removed exports. Only MongoClient and ObjectId are imported. |
| (non-breaking) NODE-4243 drop() returns false on ns not found | Safe: tests/helpers/db.js:53 drops only the collections listed by `collections()`, and nothing relies on the throw. |

Skipped tests: `npm test` skips 12 on both dev (mongodb 6.22.0) and this branch (7.10.1). These are the DB-backed files that skip without SEATRUSH_REQUIRE_DB, so the skips come from the environment and not from the upgrade. The same dev checkout also showed 1 failure in that run. It was not investigated because the temporary checkout was cleaned up.

Checks on this branch: lint clean; `npm test` 180 tests, 168 pass, 0 fail, 12 skipped; `npm run e2e` 11/11 pass; `npm audit --omit=dev` "found 0 vulnerabilities"; installed mongodb 7.10.1.
