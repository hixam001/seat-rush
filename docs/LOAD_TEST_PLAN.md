# Load and Concurrency Test Plan: SeatRush

> Status: Draft v0.1. Nothing has been run. Record real results in the table at the bottom only after running.
> Everything runs on localhost. Compare runs against each other; do not quote absolute throughput as capacity.

## Setup (shared)
1. Start PostgreSQL and MongoDB (replica set), apply `db/` scripts, seed.
2. Start the API with `DEMO_MODE=true` and a fixed `PG_POOL_MAX` (state it in every result).
3. `npm run load:prepare` creates a fresh event (`event_id` printed, 50 seats, `on_sale`) and 200 test users with ready-made tokens (generated with `JWT_SECRET`, so no bcrypt login cost).
4. Run the scenario, then run its verification queries. Reset with `load:prepare` before the next run.

## Metrics to record every run
Success count (`201`) · conflicts (`409`) · server errors (`5xx`) · client timeouts · duplicate active seats · p50/p95/p99 latency · requests/second · pool size · date and commit.

## Scenarios

### L1: Single-seat race
200 clients request the same seat at the same moment. Modes: `naive`, `index_only`, `locked`, `serializable`.
- `naive`: expect several `201` for one seat (duplicates).
- `index_only`: expect one winner for the seat, errors for others, possibly orphan `pending` bookings.
- `locked` and `serializable`: expect exactly one `201`, the rest `409` (or `503` after retries in `serializable`).
- Run: `npm run load:race -- --scenario=single --mode=<mode> --clients=200`

### L2: Sell-out race (200 clients, 50 seats, best-available, quantity 1)
- `naive`: more than 50 successes and duplicate seats.
- `locked`: exactly 50 successes and 150 `409`.
- Run: `npm run load:race -- --scenario=sellout --mode=locked --clients=200`

### L3: Mixed traffic (throughput)
autocannon at 50, 100, 200 connections for 30 s against: `GET /events`, `GET /events/{id}/seats`, `POST /bookings` (seeded large event so seats do not run out). Compare `locked` vs `serializable`.

### L4: Isolation and retries
Same as L2 in `serializable`; record how many `40001` retries occurred and the resulting latency.

### L5: Deliberate deadlock (manual, two `psql` sessions)
Session 1 locks seat 1 then seat 2; session 2 locks seat 2 then seat 1 (`SELECT ... FOR UPDATE`). Observe `deadlock detected` and the aborted session. Then repeat with ascending order and show no deadlock. Inspect `pg_locks` while blocked.

### L6: Connection pool sizing
Run L3 `POST /bookings` with `PG_POOL_MAX` = 5, 20, 50. Record latency and errors; note PostgreSQL `max_connections` (default 100) and that API, worker and psql share it.

### L7: MongoDB volume and indexes
- Insert 500,000 `activity_logs` with `insertMany` batches, with and without the planned indexes; record time.
- Run three queries (by `pgEventId + type` in a time range, latest N, event funnel aggregation) with `explain("executionStats")` before and after indexes: record stage (`COLLSCAN`/`IXSCAN`), `totalDocsExamined`, `executionTimeMillis`.
- Run: `npm run load:mongo`

### L8: Consistency after load
After any run, wait for the outbox to drain, then compare PostgreSQL and MongoDB counts (queries below). Also restart the worker mid-run once and compare again.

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
- L1/L2 `locked`: duplicates = 0, successes = capacity (or 1 for L1), no `5xx`.
- L1/L2 `naive`: duplicates or oversell visibly occur in at least one of several runs (it is a race, so repeat up to 5 times and widen the window with `DEMO_RACE_DELAY_MS`, default 5).
- L5: deadlock observed with opposite order, none with ascending order.
- L7: index runs show fewer documents examined than collection scans.
- L8: PostgreSQL and MongoDB counts equal after drain.

## Results log (fill in after real runs)
| Date | Scenario | Mode | Pool | Clients | 201 | 409 | 5xx | Duplicates | p95 ms | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| (none yet) | | | | | | | | | | |
