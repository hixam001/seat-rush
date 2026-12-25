# Load and Concurrency Test Plan: SeatRush

> Status: v0.2. Real results from 2026-12-24 are in the results log at the bottom. Raw output: `scripts/load/results/dryrun-2026-12-24/`.
>
> **What exists.** The scripts are `npm run load:prepare`, `load:L1` … `load:L8` and `load:verify` (`scripts/load/`); every scenario below describes what its script does.
> The API has one booking path (row locks); there are no alternative concurrency modes, `DEMO_MODE` does not change booking behaviour, there is no `POST /demo/bookings` and no `load:race` / `load:mongo` scripts, so an unsafe oversell demo has never been run.
> The sell-out race (200 vs 50) is covered by T3, L4 and `npm run demo:dry-run`.
> Everything runs on localhost. Compare runs against each other; do not quote absolute throughput as capacity.

## Setup (shared)
1. Start PostgreSQL and MongoDB, then `npm run db:setup` and `npm run db:seed`.
2. The load scripts start the API in-process with a fixed `PG_POOL_MAX` (state it in every result). Leave `DEMO_MODE` off: tracing adds overhead.
3. `npm run load:prepare` (reads `.env`; connects to PostgreSQL as `SEATRUSH_SETUP_PG_USER`, default `postgres`, with `PGPASSWORD` or `~/.pgpass`; exact command sequence in `docs/SETUP.md` section 5) creates the L1–L3 fixtures and test users with ready-made tokens (generated with `JWT_SECRET`, so no bcrypt login cost). `PG_PASSWORD` must be non-empty even when PostgreSQL uses trust auth, because config validation requires it.
4. Run the scenario, then run its verification queries. Reset with `load:prepare` before the next run.

## Metrics to record every run
Success count (`201`) · conflicts (`409`) · server errors (`5xx`) · client timeouts · duplicate active seats · p50/p95/p99 latency · requests/second · pool size · date and commit.

## Scenarios

### L1: Concurrent bookings (`npm run load:L1`)
50 users fire 200 `POST /bookings` at the same moment for the 100 seats of the L1 event; every seat is requested by two different users. Pass: exactly 100 x `201`, 100 x `409 SEAT_UNAVAILABLE`, no `5xx`, no seat won twice.

### L2: Payment callback flood (`npm run load:L2`)
1000 `POST /bookings/{id}/pay` calls (10 per pending L2 booking, shuffled) spread over 10 s, so duplicate callbacks for one booking race each other. Pass: exactly one `200` per booking (100), 900 x `409 INVALID_STATE`, no `5xx`, every booking charged once.

### L3: Review flood (`npm run load:L3`)
200 `POST /reviews/{bookingId}` (one per confirmed L3 booking) over 30 s; the first 20 are sent twice at the same instant to race the duplicate guard. Pass: 200 x `201`, 20 x `409 ALREADY_REVIEWED`, no `5xx`.

### L4: Isolation and retries (`npm run load:L4`)
A sell-out (200 clients, 50 seats, best-available, quantity 1) run twice directly against PostgreSQL: READ COMMITTED (the API's mode) as the baseline, then SERIALIZABLE with client-side retry on `40001`/`40P01` (up to 10 attempts). Records retries and latency. The API itself has no isolation switch. Pass: both runs sell exactly 50 seats, the other 150 get `SEAT_UNAVAILABLE` (or `503` once retries run out under SERIALIZABLE), 0 duplicates. The 200-vs-50 sell-out through the API is covered by T3 and `npm run demo:dry-run`.

### L5: Deliberate deadlock (manual, two `psql` sessions)
Session 1 locks seat 1 then seat 2; session 2 locks seat 2 then seat 1 (`SELECT ... FOR UPDATE`). Observe `deadlock detected` and the aborted session. Then repeat with ascending order and show no deadlock. Inspect `pg_locks` while blocked. Automated as `npm run load:L5`.

### L6: Connection pool sizing
200 customers fire `POST /bookings` (best-available, quantity 1) at once against a 200-seat event with `PG_POOL_MAX` = 5, 20, 50. Record latency and errors; note PostgreSQL `max_connections` (default 100) and that API, worker and psql share it. Run: `npm run load:L6`.

### L7: MongoDB volume and indexes
- Insert 500,000 `activity_logs` with `insertMany` batches, with and without the indexes; record time.
- Run three queries (by `pgEventId + type` in a time range, latest N, event funnel aggregation) with `explain("executionStats")` before and after indexes: record stage (`COLLSCAN`/`IXSCAN`), `totalDocsExamined`, `executionTimeMillis`.
- Run: `npm run load:L7` (`load:mongo` does not exist)

### L8: Consistency after load
After any run, wait for the outbox to drain, then compare PostgreSQL and MongoDB counts (queries below). Also restart the worker mid-run once and compare again. Run: `npm run load:L8`; `npm run load:verify` runs the checks for L1–L3.

## Verification queries

PostgreSQL (replace `:e` with the printed event id):
```sql
-- 1. Duplicate active seats (expect 0 rows)
SELECT event_id, seat_id, COUNT(*) FROM booking_items WHERE is_active GROUP BY 1,2 HAVING COUNT(*) > 1;

-- 2. Seats sold vs capacity (sold_items must not exceed seats)
SELECT (SELECT COUNT(*) FROM booking_items WHERE event_id = :e AND is_active) AS active_items,
       (SELECT COUNT(*) FROM event_seats WHERE event_id = :e) AS seats;

-- 3. Seat status distribution
SELECT status, COUNT(*) FROM event_seats WHERE event_id = :e GROUP BY status;

-- 4. Orphan pending bookings with no items (expect 0 for locked)
SELECT b.booking_id FROM bookings b LEFT JOIN booking_items i USING (booking_id)
WHERE b.event_id = :e AND i.item_id IS NULL;

-- 5. Seats marked held/sold with no matching active item (expect 0)
SELECT es.seat_id FROM event_seats es
LEFT JOIN booking_items i ON i.event_id = es.event_id AND i.seat_id = es.seat_id AND i.is_active
WHERE es.event_id = :e AND es.status IN ('held','sold') AND i.item_id IS NULL;

-- 6. Outbox backlog (expect 0 after draining)
SELECT COUNT(*) FROM outbox WHERE processed_at IS NULL;
```
MongoDB (`mongosh`):
```js
db.booking_snapshots.countDocuments({ pgEventId: E })                 // compare with bookings count in PostgreSQL
db.booking_snapshots.countDocuments({ pgEventId: E, status: "confirmed" })
```
PostgreSQL comparison: `SELECT COUNT(*) FROM bookings WHERE event_id = :e;` and the same with `status = 'confirmed'`.

## Pass criteria
- L1–L4: the counts listed in each scenario, duplicates = 0, no `5xx`.
- L5: deadlock observed with opposite order, none with ascending order.
- L7: index runs show fewer documents examined than collection scans.
- L8: PostgreSQL and MongoDB counts equal after drain.

## Results log (fill in after real runs)
| Date | Scenario | Mode | Pool | Clients | 201 | 409 | 5xx | Duplicates | p95 ms | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-24 | L1 concurrent bookings | locked | 10 | 200 | 100 | 100 | 0 | 0 | 246.6 | PASS. 100 seats, 2 requests per seat; p50 178.5 |
| 2026-12-24 | L2 payment callback flood | locked | 10 | 1000 callbacks | 100 (200 OK) | 900 | 0 | 0 | 41.7 | PASS. Each of 100 bookings paid exactly once; 409 `INVALID_STATE` |
| 2026-12-24 | L3 review flood | n/a | 10 | 220 | 200 | 20 | 0 | n/a | 19.6 | PASS. 20 duplicates got `ALREADY_REVIEWED` |
| 2026-12-24 | L4 isolation | READ COMMITTED | 40 | 200 | 50 | 150 | 0 | 0 | 68.5 | PASS. 0 retries |
| 2026-12-24 | L4 isolation | SERIALIZABLE | 40 | 200 | 50 | 150 | 0 | 0 | 121.8 | PASS. 559 retries across 187 requests |
| 2026-12-24 | L5 deadlock | 2 sessions | | | | | | | | PASS. Opposite order: one session aborted `40P01` (`deadlock_timeout` 1s), `granted = false` seen in `pg_locks`. Ascending order: waits, no deadlock |
| 2026-12-24 | L6 pool sizing | locked | 5 | 200 | 200 | 0 | 0 | 0 | 259.3 | PASS. p50 195.7 |
| 2026-12-24 | L6 pool sizing | locked | 20 | 200 | 200 | 0 | 0 | 0 | 206.4 | PASS. p50 123.2 |
| 2026-12-24 | L6 pool sizing | locked | 50 | 200 | 200 | 0 | 0 | 0 | 177.9 | PASS. p50 115.2; `max_connections` 100 |
| 2026-12-24 | L7 Mongo 500k `activity_logs` | | | | | | | | | PASS. Insert 4351 ms without indexes, 8903 ms with. Q1 COLLSCAN 500000 docs/368 ms -> IXSCAN 78/15 ms; Q2 500000/300 ms -> 20/0 ms; Q3 500000/222 ms -> 0/2 ms |
| 2026-12-24 | L8 consistency after load | locked | 10 | 100 | 80 | | | 0 | | PASS. Worker restarted with 47 rows backlogged; PG = Mongo (pending 32, confirmed 32, cancelled 16); 128 outbox rows applied once each |
| 2026-12-24 | `load:verify` | | | | | | | 0 | | PASS. 36/36 SQL and Mongo checks; outbox backlog 0 |

Environment: PostgreSQL local (`seatrush_dryrun`, `max_connections` 100), MongoDB 8.3 local standalone (`seatrush_dryrun`). App, databases and load generator share one machine, so compare rows with each other only.
