# Test Plan: SeatRush MVP

> Test the main user journey and highest-risk failure cases. Keep it small.
> Status: v0.2. Results below come from a real run on 2026-12-24 (ticket t_fbbe1344) against local PostgreSQL
> (database `seatrush_dryrun`) and a local **standalone** MongoDB 8.3 (database `seatrush_dryrun`).
> Raw output for every command: `scripts/load/results/dryrun-2026-12-24/` (summary in `RUN.md` there).

## Critical tests

| ID | Scenario | Expected result | Result |
|---|---|---|---|
| T1 | Customer registers, logs in, books 2 seats, pays | Booking `confirmed`; seats `sold`; payment `succeeded` | Pass: confirmed, 2 seats sold, payment succeeded |
| T2 | Two customers book the same seat at once | Exactly one `201`, the other `409 SEAT_UNAVAILABLE` | Pass: one 201, one 409 `SEAT_UNAVAILABLE` |
| T3 | 200 clients compete for 50 seats (`locked`) | Exactly 50 succeed; 150 get `409`; zero duplicate active seats | Pass: 50 x 201, 150 x 409, 0 duplicates. Via the API (`book_best_available`); `locked` is the only mode, there is no mode switch |
| T4 | Signed-out request to a protected endpoint | `401` | Pass: 401 |
| T5 | Customer B reads or cancels Customer A's booking | `403` | Pass: `GET /bookings/:id`, pay and cancel by customer B all return 403 |
| T6 | Empty body, 0 seats, 7 seats, bad rating, unknown mode | `400 VALIDATION_ERROR` | Pass: 400 `VALIDATION_ERROR` for each case |
| T7 | Pay after the hold expired | `409 HOLD_EXPIRED`; seats back to `available` after sweep | Pass: 409 `HOLD_EXPIRED`; seats `available` after `release_expired_holds()` |
| T8 | MongoDB stopped, then request dashboard | `200` with `ratings: null` and `sources.mongo = "unavailable"` | Pass: 200, `ratings: null`, `sources.mongo = "unavailable"` (Mongo pointed at `127.0.0.1:1`, not a stopped server) |
| T9 | Outbox worker restarted mid-run | No lost or duplicated snapshots; counts match | Pass: backlog 0, no lost or duplicated snapshots |
| T10 | Organizer opens another organizer's dashboard | `403` | Pass: 403 (owner gets 200) |

## Database-level tests
| ID | Scenario | Expected result | Result |
|---|---|---|---|
| D1 | Update `staff.salary` | Row in `salary_history` and `audit_log` | Pass |
| D2 | Raise salary by more than the allowed percent | Trigger raises an exception | Pass (raise above 30% rejected) |
| D3 | `SET ROLE seatrush_analyst; SELECT * FROM payments;` | Permission denied; sales view readable | Pass |
| D4 | Last available seat sold | `events.status` becomes `sold_out` via trigger | Pass (cancelling restores `on_sale`) |
| D5 | Insert duplicate active `(event_id, seat_id)` | Unique violation | Pass (`uq_active_seat`) |
| D6 | `EXPLAIN ANALYZE` key queries before and after indexes | Plan changes from Seq Scan to Index/Bitmap scan; timings recorded | Pass: customer history Seq Scan 1.46 ms -> Bitmap Index Scan 0.04 ms; event confirmed count Seq Scan 1.53 ms -> Bitmap Index Scan 0.05 ms |
| D7 | Mongo `explain("executionStats")` before and after indexes | COLLSCAN becomes IXSCAN; `totalDocsExamined` drops | Pass: 20k docs, Q1/Q2/Q3 COLLSCAN 20000 docs -> IXSCAN 0/20/0 docs (500k version: L7) |

## Load and concurrency tests
Defined in `docs/LOAD_TEST_PLAN.md` (L1–L8). A load test counts as passed only when its verification SQL and Mongo queries return the expected values. Results of the 2026-12-24 run are in the results log of that file (all L1–L8 and `load:verify` passed).

## Commands run on 2026-12-24
| Command | Result |
|---|---|
| `npm run lint` | exit 0 |
| `npm test` | 172 tests: 160 pass, 0 fail, 12 skipped (DB files skip without `SEATRUSH_REQUIRE_DB=1`) |
| `npm run test:integration` | 37 tests: 37 pass (tests/db 25, T1–T10, D6/D7) |
| `npm run load:L1` … `load:L8`, `npm run load:verify` | all exit 0, every check `[ok]` (verify: 36/36) |
| `npm run demo:dry-run` | 18/18 steps ok |
| `npm run lab:verify:postgres` | 13/13 lab files ok |
| `npm run lab:verify:mongo` | **Not run.** It always writes to the `lab_practice` database, and this run may only write to `seatrush_dryrun`. Exercise 13.5 also needs a replica set: `mongod --replSet` could not start in the sandbox (tcmalloc CPU check failed) and the existing server is standalone. The owner accepted the skip of 13.5 |

## SRD acceptance check (`docs/01_SRD.md`)
| # | Point | Result |
|---|---|---|
| 1 | Register, book, pay, see `confirmed` | Pass (T1, dry run) |
| 2 | 200 vs 50: exactly 50 succeed, 150 get 409, no seat twice | Pass (T3, L4, dry run SQL check) |
| 3 | Another customer cannot read or cancel; another organizer cannot open the dashboard | Pass (T5, T10, dry run) |
| 4 | PostgreSQL and MongoDB counts match after the outbox drains | Pass (T9, L8, `load:verify`) |
| 5 | Every lab exercise has a working query against `lab_practice` | Partial: PostgreSQL 13/13 pass. MongoDB not run in this ticket (see above); exercise 13.5 is a documented skip (needs replica set `rs0`) |

## Before demo
- [x] Run the sign-in to confirmed-booking workflow end to end (dry run, 2026-12-24).
- [x] Re-run the 200-vs-50 race and verify with SQL (no duplicates, 50 sold) (dry run, 2026-12-24).
- [x] Test one invalid input and one unauthorized request (dry run, 2026-12-24).
- [ ] Stop MongoDB and confirm graceful degradation, then restart it.
- [x] Confirm outbox backlog is zero and PostgreSQL vs MongoDB counts match (L8, `load:verify`, 2026-12-24).
- [ ] Confirm `lab_practice` queries run in `psql` and `mongosh`.
- [ ] Confirm no secrets are committed. (`DEMO_MODE` is **not implemented**: config parses it, but no route uses it and there is no `/demo/bookings`.)

## Suggested minimal automation
Implemented: `node --test`. T1–T10 live in `tests/integration/api.test.js`, D1–D5 in `tests/db/postgres.test.js`, D6/D7 in `tests/integration/plans.test.js`; run them with `npm run test:integration`. (There is no separate race script; T3 is a test.) Do not add a heavy framework.

## Browser tests
`npm run e2e` includes `e2e/ui.test.js`: every screen against a throwaway PostgreSQL cluster and scratch MongoDB database, with axe accessibility and no-sideways-scroll checks. It needs Chromium (`npx playwright install chromium`, or set `SEATRUSH_E2E_CHROMIUM` to a `chrome-headless-shell` binary).

## Known limitations
Single machine: PostgreSQL, MongoDB, API and load generator share CPU, so absolute throughput numbers are not meaningful; compare before/after runs only. Payment is simulated. Browser coverage is Chromium only. Do not claim production readiness from this checklist.

---

## Reusable prompt

```text
Create a short, risk-focused test plan from the SRD, API contract, data model, and implemented code.
Include 5–8 specific scenarios with expected results, at least one invalid-input case, one authorization/security case, and a tiny pre-demo checklist.
Prioritize the main workflow and likely failure points. Exclude features outside the MVP.
Suggest only the smallest useful automated tests for the existing stack.
Never claim a test passed unless it was actually run and the result is known.
Output Markdown only.
Sources: docs/01_SRD.md, docs/02_API_CONTRACT.md, docs/03_DATA_MODEL.md, src/
```
