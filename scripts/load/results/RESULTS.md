# Load test results

Record of a real run of the five required commands against the dev environment
(local PostgreSQL `seatrush` on localhost:5432, local MongoDB on localhost:27017).

- Date (UTC): 2026-12-24T12:52:38Z
- Commit under test: df6d994c578101401dd5e15047721627c149647b (scripts unchanged since; this commit only adds this record)
- Target: in-process app (no `LOAD_BASE_URL`), `PG_POOL_MAX=10`
- Machine-readable copy: [`results-2026-12-24.jsonl`](results-2026-12-24.jsonl) (the lines appended to `scripts/load/out/results.jsonl` during this run)

## Environment notes (needed to reproduce)

- `load:prepare` ran with `PG_USER=seatrush_admin`. In this dev database the app role `seatrush_app`
  has only SELECT on `events`, so it cannot seed load-test events. L1, L2, L3 and verify ran as
  `seatrush_app`, the role the API uses.
- `MONGO_DB=seatrush_load_t9ff98b03` (a fresh, empty Mongo database). The shared Mongo database `seatrush` on
  this host also receives writes from another client whose PostgreSQL ids overlap with ours. Its
  review documents for the same `pgBookingId`/`pgEventId` values made every L3 request return
  409 ALREADY_REVIEWED. Using an isolated Mongo database removes that cross-run collision.

```bash
export PG_PASSWORD=*** MONGO_URI=mongodb://localhost:27017 MONGO_DB=seatrush_load_t9ff98b03 JWT_SECRET=***
PG_USER=seatrush_admin npm run load:prepare
PG_USER=seatrush_app npm run load:L1
PG_USER=seatrush_app npm run load:L2
PG_USER=seatrush_app npm run load:L3
PG_USER=seatrush_app npm run load:verify
```

## Summary

| Scenario | Requests | Status counts | 5xx | Timeouts | p50 ms | p95 ms | p99 ms | Duration ms | Result |
|---|---|---|---|---|---|---|---|---|---|
| L1 concurrent bookings | 200 | 201: 100, 409: 100 | 0 | 0 | 212.8 | 276.8 | 280.4 | 311 | PASS |
| L2 payment callback flood | 1000 | 200: 100, 409: 900 | 0 | 0 | 1.7 | 4.2 | 5.9 | 9992 | PASS |
| L3 review flood | 220 | 201: 200, 409: 20 | 0 | 0 | 5.4 | 12.4 | 13.7 | 29853 | PASS |
| verify (SQL + Mongo checks) | - | - | - | - | - | - | - | - | PASS |

All commands exited with 0. Every check below shows the actual value and then the expected value.

## Full console output

```text
date: 2026-12-24T12:52:38Z
df6d994c578101401dd5e15047721627c149647b
=== npm run load:prepare (PG_USER=seatrush_admin)
{"schemaApplied":false,"retiredEvents":3,"events":{"L1":168,"L2":169,"L3":170},"users":200,"l2PendingBookings":100,"l3ConfirmedBookings":200}
exit=0
=== npm run load:L1 (PG_USER=seatrush_app)

== L1 concurrent bookings (PASS) ==
{"total":200,"byStatus":{"201":100,"409":100},"errors5xx":0,"timeouts":0,"networkErrors":0,"p50":212.8,"p95":276.8,"p99":280.4,"durationMs":311,"rps":642.8}
  [ok] requests sent: 200 (expected 200)
  [ok] 201 created: 100 (expected 100)
  [ok] 409 conflicts: 100 (expected 100)
  [ok] 5xx errors: 0 (expected 0)
  [ok] timeouts / network errors: 0 (expected 0)
  [ok] distinct seats won: 100 (expected 100)
  [ok] 409 code(s): "SEAT_UNAVAILABLE" (expected "SEAT_UNAVAILABLE")
results appended to scripts/load/out/results.jsonl
exit=0
=== npm run load:L2 (PG_USER=seatrush_app)

== L2 payment callback flood (PASS) ==
{"total":1000,"byStatus":{"200":100,"409":900},"errors5xx":0,"timeouts":0,"networkErrors":0,"p50":1.7,"p95":4.2,"p99":5.9,"durationMs":9992,"rps":100.1}
  [ok] callbacks sent: 1000 (expected 1000)
  [ok] 200 paid: 100 (expected 100)
  [ok] 409 already paid: 900 (expected 900)
  [ok] 5xx errors: 0 (expected 0)
  [ok] timeouts / network errors: 0 (expected 0)
  [ok] distinct bookings paid: 100 (expected 100)
  [ok] distinct payment ids: 100 (expected 100)
  [ok] 409 code(s): "INVALID_STATE" (expected "INVALID_STATE")
  [ok] sent within window (10000 ms + 2 s): true (expected true)
results appended to scripts/load/out/results.jsonl
exit=0
=== npm run load:L3 (PG_USER=seatrush_app)

== L3 review flood (PASS) ==
{"total":220,"byStatus":{"201":200,"409":20},"errors5xx":0,"timeouts":0,"networkErrors":0,"p50":5.4,"p95":12.4,"p99":13.7,"durationMs":29853,"rps":7.4}
  [ok] review requests sent: 220 (expected 220)
  [ok] 201 created: 200 (expected 200)
  [ok] 409 duplicates rejected: 20 (expected 20)
  [ok] 5xx errors: 0 (expected 0)
  [ok] timeouts / network errors: 0 (expected 0)
  [ok] distinct bookings reviewed: 200 (expected 200)
  [ok] 409 code(s): "ALREADY_REVIEWED" (expected "ALREADY_REVIEWED")
  [ok] sent within window (30000 ms + 2 s): true (expected true)
results appended to scripts/load/out/results.jsonl
exit=0
=== npm run load:verify (PG_USER=seatrush_app)

== verify (PASS) ==
  [ok] ALL: duplicate active seats (any event): 0 (expected 0)
  [ok] L1: duplicate active seats: 0 (expected 0)
  [ok] L1: active items = seats won: 100 (expected 100)
  [ok] L1: seats in event: 100 (expected 100)
  [ok] L1: seats held: 100 (expected 100)
  [ok] L1: seats available: 0 (expected 0)
  [ok] L1: bookings created: 100 (expected 100)
  [ok] L1: bookings pending: 100 (expected 100)
  [ok] L1: orphan bookings (no items): 0 (expected 0)
  [ok] L1: held/sold seats without active item: 0 (expected 0)
  [ok] L1: item/seat/booking status mismatch: 0 (expected 0)
  [ok] L2: duplicate active seats: 0 (expected 0)
  [ok] L2: bookings confirmed: 100 (expected 100)
  [ok] L2: bookings still pending: 0 (expected 0)
  [ok] L2: succeeded payments: 100 (expected 100)
  [ok] L2: bookings paid more than once: 0 (expected 0)
  [ok] L2: confirmed without payment: 0 (expected 0)
  [ok] L2: payment amount != booking total: 0 (expected 0)
  [ok] L2: seats sold: 100 (expected 100)
  [ok] L2: held/sold seats without active item: 0 (expected 0)
  [ok] L2: item/seat/booking status mismatch: 0 (expected 0)
  [ok] L2: event status (sold-out trigger): "sold_out" (expected "sold_out")
  [ok] L3: duplicate active seats: 0 (expected 0)
  [ok] L3: bookings confirmed: 200 (expected 200)
  [ok] L3: review.created outbox rows: 200 (expected 200)
  [ok] L3: item/seat/booking status mismatch: 0 (expected 0)
  [ok] L3: Mongo reviews for event: 200 (expected 200)
  [ok] L3: Mongo distinct reviewers: 200 (expected 200)
  [ok] L3: Mongo reviews with unknown booking: 0 (expected 0)
  [ok] OUTBOX: backlog after drain: 0 (expected 0)
  [ok] L1: Mongo snapshots = PG bookings: 100 (expected 100)
  [ok] L1: Mongo confirmed snapshots = PG confirmed: 0 (expected 0)
  [ok] L2: Mongo snapshots = PG bookings: 100 (expected 100)
  [ok] L2: Mongo confirmed snapshots = PG confirmed: 100 (expected 100)
  [ok] L3: Mongo snapshots = PG bookings: 200 (expected 200)
  [ok] L3: Mongo confirmed snapshots = PG confirmed: 200 (expected 200)
results appended to scripts/load/out/results.jsonl
exit=0
```
