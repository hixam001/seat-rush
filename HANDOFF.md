# Handoff: SeatRush

> Last updated: 2026-12-22 · Version: 0.1.0 (docs only) · Owner: Hisham Ahmed

## 1. Where things stand
- **Done:** full documentation set (see `README.md`). Design decisions recorded in `docs/DECISIONS.md`.
- **Not started:** all code and SQL. Nothing has been run or tested. No databases have been created by this project.
- **Course context:** Advanced Database Management Systems project; must use PostgreSQL + MongoDB; the examiner will ask lab-style queries run directly on the databases; concurrent traffic must be simulated on localhost.

## 2. Next steps (in order)
1. **PostgreSQL layer** (`db/postgres/`): schema (`01_schema.sql`) with `audit_log` partitions, indexes, functions (`book_seats` ordered `FOR UPDATE`, `book_best_available` with `SKIP LOCKED`, `confirm_booking`, `cancel_booking`, `release_expired_holds`), triggers, views, roles. Seed to the volumes in `03_DATA_MODEL.md`. *Done when:* `SELECT book_seats(...)` works in `psql` and two parallel `psql` sessions cannot take the same seat.
2. **MongoDB layer** (`db/mongo/`): collections, indexes, seed. *Done when:* text, geo and compound-index queries return results and `explain()` shows `IXSCAN`.
3. **API skeleton:** config, pg and mongo clients, auth, error middleware, health. *Done when:* register, login and `/health` work.
4. **Booking endpoints and outbox worker.** *Done when:* the T1 flow passes and the snapshot appears in MongoDB.
5. **Demo modes and load scripts** (`loadtest/`). *Done when:* L1 and L2 behave as expected in all four modes and verification SQL returns the expected counts.
6. **`lab_practice` datasets and solved query files** for Labs 1–13 with PostgreSQL translations.
7. **Run the test plan,** fill in the Result column and the load results log; update `CHANGELOG.md`.
8. **Dry run** of the whole demo; update this file.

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
- The `naive` demo needs the unique index dropped (`loadtest/sql/drop_safety_net.sql`) and a short artificial delay; restore it afterwards.
- Use database time (`now()`) for hold expiry, not application time.
- Oracle features with no PostgreSQL equivalent: bitmap indexes, `AUTOTRACE`, optimizer hints, automatic materialized view refresh.
- Local load tests share CPU between API, both databases and the load generator; compare relative results only.
- Do not commit `.env` or real passwords. Seed data must stay fictional.

## 6. Related deadlines (from the course instructions provided)
Lab manuals: due 23-Dec-2026, 11:59 pm, Word `.docx` only, strict file naming, UIT lab manual front page, no screenshots, no database files. This is separate from the project.

## 7. How to resume
Read `docs/01_SRD.md`, then `docs/03_DATA_MODEL.md` and `docs/ARCHITECTURE.md`. Start at step 1 above. Keep docs and code in sync: change the contract and data model first, then the code, then `CHANGELOG.md`.

## 8. Definition of done for the project
SRD acceptance check passes (all five points), test plan results recorded honestly, load results logged, and the operator has rehearsed the demo and the lab query bank.
