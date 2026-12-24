# Handoff: SeatRush

> Last updated: 2026-12-24 · Version: 0.1.0 + Unreleased (code complete for the MVP) · Owner: Hisham Ahmed

## 1. Where things stand
- **Done and merged to `dev`:** PostgreSQL and MongoDB layers, auth, events, bookings, payments, reviews, organizer dashboard, outbox worker, `lab_practice` labs 1-13, load scripts L1-L8 + `load:verify`, integration tests, demo dry run. List: `CHANGELOG.md` (Factory log).
- **Tested (2026-12-24, real local databases):** T1-T10, D1-D7, L1-L8, verify, SRD acceptance check, dry run 18/18. Results with numbers: `scripts/load/results/FINAL-2026-12-24.md`.
- **Gaps found by the run:**
  - `docs/04_TEST_PLAN.md` Result column and the `docs/LOAD_TEST_PLAN.md` results log still say "Not run" (the test ticket could not edit `docs/`); copy them from the results file.
  - Demo modes (`DEMO_MODE`, `naive`, `index_only`, `serializable` switch), `npm run load:race` and `loadtest/` do not exist, so the naive oversell demo cannot be shown. L4 runs SERIALIZABLE directly in SQL.
  - Implemented L1-L3 differ from the plan's L1-L3 (see results file). No autocannon mix.
  - No `GET /health`. `GET /bookings/:id` now exists (owner / `box_office` / `admin`, else 403), so SRD point 3 "cannot read" is tested in T5. The `load:race` npm script was removed because `loadtest/race.js` never existed.
  - Mongo lab exercise 13.5 (transactions) and Mongo transactions in general need a replica set. The test host runs a standalone `mongod`, and a temporary `mongod --replSet` would not start in the build sandbox (tcmalloc CPU check abort). So 13.5 is still SKIPPED and has to be run on the demo machine.
  - Fix round t_e673a7e8: the build sandbox has no Postgres/MongoDB at all (`mongod` aborts on the tcmalloc CPU check, and Postgres cannot open TCP sockets). `npm run load:L1`..`L8` and `load:verify` therefore could not be re-run there; they still have to be run by a verifier that has real databases. `lint`, `npm test`, `test:integration` (37/37) and `demo:dry-run` (18/18) passed. The T5 and SRD point 3 rows in the results file now cover the read check.
  - `docs/SETUP.md` names files that do not exist (`01_schema.sql` ...); real files are `db/postgres/{schema,functions,triggers,views,roles,seed}.sql`, applied by `npm run db:setup` / `npm run db:seed`.
- **Course context:** Advanced Database Management Systems project; must use PostgreSQL + MongoDB; the examiner will ask lab-style queries run directly on the databases; concurrent traffic must be simulated on localhost.

## 2. Next steps (in order)
1. **Docs sync** (`docs/` only): fill the Result column of `04_TEST_PLAN.md` and the results log of `LOAD_TEST_PLAN.md` from `scripts/load/results/FINAL-2026-12-24.md`; fix the file names in `SETUP.md`; mark demo modes / `load:race` / `/health` as not built (or build them, step 2).
2. **Optional demo modes:** `DEMO_MODE` + `naive` / `index_only` / `serializable` booking paths and `loadtest/race.js`, if the naive oversell must be shown live.
3. **Replica set rehearsal:** start `mongod --replSet rs0`, re-run `npm run lab:verify:mongo` so exercise 13.5 runs.
4. **Operator rehearsal:** run `npm run demo:dry-run`, then the lab query bank (`npm run lab:verify:postgres`, `lab:verify:mongo`) on the demo machine.

## 3. Decisions already made
Polyglot split, PostgreSQL as truth, pessimistic locking with ordered locks, transactional outbox, logic in PL/pgSQL, partition `audit_log` (not `bookings`), separate `lab_practice`, no UI, holds with expiry, demo modes behind `DEMO_MODE`. Rationale: `docs/DECISIONS.md`.

## 4. Open questions ([DECIDE])
| Question | Default until answered |
|---|---|
| Project submission and viva dates | Unknown; plan assumes ~8 working days |
| Atlas or local MongoDB replica set | Local replica set |
| autocannon + custom scripts, or k6 | autocannon + custom scripts |
| Same user re-requesting seats they already hold | `409` |
| Will the examiner ask lab queries on the lab tables, or adapted to the project? | Support both |
| Does the examiner expect Oracle syntax? | Prepare PostgreSQL equivalents (`LAB_MAPPING.md`) |
| Box-office staff role beyond the database role | Database role only |

## 5. Gotchas
- MongoDB transactions need a replica set; standalone `mongod` fails.
- Set `MONGO_DB` (for example `seatrush`) for `load:prepare` through `load:verify`. If it is unset, `load:L8` drains the outbox into a throwaway database that is then dropped, and `load:verify` fails on the "Mongo snapshots = PG bookings" checks.
- Run `npm run test:integration` with `MONGO_DB` **unset** (throwaway Mongo database). When it points at a long-lived database that holds snapshots from an earlier PostgreSQL reset, T9 counts stale timeline entries and fails.
- The `naive` demo needs the unique index dropped (`loadtest/sql/drop_safety_net.sql`) and a short artificial delay; restore it afterwards.
- Use database time (`now()`) for hold expiry, not application time.
- Oracle features with no PostgreSQL equivalent: bitmap indexes, `AUTOTRACE`, optimizer hints, automatic materialized view refresh.
- Local load tests share CPU between API, both databases and the load generator; compare relative results only.
- Do not commit `.env` or real passwords. Seed data must stay fictional.

## 6. Related deadlines (from the course instructions provided)
Lab manuals: due 23-Dec-2026, 11:59 pm, Word `.docx` only, strict file naming, UIT lab manual front page, no screenshots, no database files. This is separate from the project.

## 7. How to resume
```bash
npm ci
export PG_DATABASE=seatrush_it PG_USER=postgres PG_PASSWORD=... MONGO_URI=mongodb://localhost:27017 MONGO_DB=seatrush JWT_SECRET=...
npm run db:setup                       # creates the database if missing, applies db/postgres/*.sql
npm run lint && npm test               # unit tests; integration files skip without SEATRUSH_REQUIRE_DB
npm run test:integration               # T1-T10, D1-D7 against the real databases (also seeds PostgreSQL)
npm run load:prepare                   # then load:L1..L3 as seatrush_app, load:L4..L8, load:verify
npm run demo:dry-run                   # whole demo, exit 1 on any failed step
```
Fixture rows need a role that may insert events (`postgres` or `seatrush_admin`); the API itself runs as `seatrush_app`. `load:L8`, T9 and the dry run drain the **whole** outbox into `MONGO_DB` (like the real worker), so do not point them at a database whose outbox another worker drains into a different Mongo database. Read `docs/01_SRD.md`, `docs/03_DATA_MODEL.md` and `docs/ARCHITECTURE.md` for design. Keep docs and code in sync: change the contract and data model first, then the code, then `CHANGELOG.md`.

## 8. Definition of done for the project
SRD acceptance check passes (all five points), test plan results recorded honestly, load results logged, and the operator has rehearsed the demo and the lab query bank.
