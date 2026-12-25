# Performance pass (delivery 3/4)

Scope: every request handler, repository/query function, worker loop and
parser in `src/`, `db/mongo/outbox.js` and the schema scripts was reviewed for
time and space complexity. Results did not change. The only changes are new
MongoDB indexes on `reviews` (`db/mongo/collections.js`). PostgreSQL needed no
new index (see the evidence below).

## How it was measured

- Scratch databases only: a private PostgreSQL 18 cluster (database
  `scratch_t6d5`) and a private MongoDB 8.3 (database `scratch_t6d5`), loaded
  with `npm run db:setup`, `npm run db:seed` and `node db/mongo/setup.js --no-lab`
  (150 events, 150 000 event_seats, 50 000 bookings, 5 000 users, 20 000 reviews).
- PostgreSQL: `EXPLAIN (ANALYZE, BUFFERS)` after `ANALYZE`.
- MongoDB: `explain('executionStats')` plus wall-clock timing, median and p95 of
  200 runs after 20 warm-up runs, over the Node driver on localhost.
- `n` = reviews in the collection, `k` = reviews matching the filter,
  `L` = page limit.

## Changes

| Function / endpoint | Before | After | What changed | Evidence (before → after) |
|---|---|---|---|---|
| `reviews.create` duplicate check (`POST /reviews/:bookingId`, `POST /events/:eventId/reviews`): `findOne({$or:[{pgBookingId},{pgEventId,pgUserId}]})` | O(n) COLLSCAN on the normal path (no existing review): `$or` needs every branch indexed and `pgBookingId` had no index | O(log n) | New index `reviews { pgBookingId: 1 }` (name `pgBookingId`); the planner now runs `OR(IXSCAN uq_event_user, IXSCAN pgBookingId)` | `SUBPLAN<LIMIT<COLLSCAN`, docsExamined 20 000 → `FETCH<OR<IXSCAN×2`, docsExamined 0; median 4.83 ms → 0.21 ms (p95 5.45 → 0.30 ms) |
| `reviews.list` with no filter (`GET /reviews`) | O(n log L) COLLSCAN + in-memory top-L SORT | O(skip + L) | New index `reviews { createdAt: -1, _id: -1 }` (`createdAt_id`) matches the sort exactly | `SORT<COLLSCAN`, docs 20 000 → `LIMIT<FETCH<IXSCAN`, docs 20; median 5.27 ms → 0.13 ms |
| `reviews.list` with `userId` (`GET /reviews?userId=`) | O(n) COLLSCAN + SORT (no index starts with `pgUserId`) | O(skip + L) | New index `reviews { pgUserId: 1, createdAt: -1, _id: -1 }` (`user_createdAt_id`) | `SORT<COLLSCAN`, docs 20 000 → `LIMIT<FETCH<IXSCAN`, docs 5; median 2.94 ms → 0.15 ms |
| `reviews.list` with `eventId` (and with `eventId` + `rating`/`minRating`) | O(k log L): IXSCAN of all k reviews of the event, then blocking SORT (the `_id` tie-break is not in `event_createdAt`) | O(skip + L), plus the rows the rating filter skips | New index `reviews { pgEventId: 1, createdAt: -1, _id: -1 }` (`event_createdAt_id`), no SORT stage | `SORT<FETCH<IXSCAN(uq_event_user)`, keys 155 → `LIMIT<FETCH<IXSCAN`, keys 20; with minRating: keys 108 + SORT → keys 35, no SORT. Median 0.31 → 0.29 ms (small events; the gain grows with k) |
| `dashboard.get` recent reviews (`GET /events/:id/dashboard`) | O(k log 5) IXSCAN + SORT | O(5) | Same `event_createdAt_id` index | keys 155 + SORT → keys 5, no SORT |

Every change is covered by the new test `review duplicate check and GET /reviews
sorts run on indexes` in `tests/db/mongo.test.js` (it fails on the old indexes
with `duplicate check: SUBPLAN,LIMIT,COLLSCAN`) and by the existing review,
dashboard, integration and e2e tests, which check that results are unchanged.

## Reviewed, already efficient (no change)

| Function / endpoint | Complexity | Evidence |
|---|---|---|
| `events.search` (`GET /events`), no filter | O(skip + L) | `LIMIT<FETCH<IXSCAN(startsAt_pgEventId)`, keys 20 |
| `events.findById` (`GET /events/:id`) | O(log n) | `IXSCAN(uq_pgEventId)`, keys 1 |
| `events.availability` | O(seats of the event) | PG: Bitmap Index Scan `idx_event_seats_event_status`, 0.16 ms |
| `bookings.seats` (`GET /events/:id/seats`) | O(s log s), s = seats of the event (sort by section/row/number across the join) | PG: index on `event_seats`, hash join to `seats`, quicksort 95 kB, 1.26 ms |
| `bookings.get` / `loadBooking` (`GET /bookings/:id`) | O(log n) per query, 3 queries | PG: `bookings_pkey`, `idx_booking_items_booking`, `idx_payments_booking` (0.02 ms) |
| `bookings.create/cancel/pay`, `releaseExpiredHolds` | done in SQL functions, row locks on the indexed rows | `uq_active_seat`, `idx_bookings_pending_expires` |
| `reviews.createForEvent` booking lookup | O(log n) | PG: BitmapAnd of `idx_bookings_user_created` and `idx_bookings_event_status`, 0.04 ms |
| `reviews.refreshRating`, dashboard ratings aggregate | O(k), covered | `PROJECTION_COVERED<IXSCAN(event_rating)`, docsExamined 0 |
| `dashboard.loadSales` (`v_event_revenue WHERE event_id`) | O(rows of one event) | PG pushes `event_id` into both grouped subqueries: index scans on `idx_event_seats_event_status` and `idx_bookings_event_status`, 0.33 ms |
| `users.findByEmail` / `findById` | O(log n) | `uq_users_email_lower`, `users_pkey` |
| Outbox worker `processBatch` (`SELECT … FOR UPDATE SKIP LOCKED`, `UPDATE … = ANY`) | O(batch) | `idx_outbox_unprocessed`, one UPDATE per batch (no N+1) |
| `applyOutboxEvent` | O(log n) per row | `uq_pgBookingId` on `booking_snapshots` |
| Validators, error mapping, logger | O(fields) per request, each parse/serialise done once | code review |

## Skipped

| Candidate | Reason |
|---|---|
| Drop the old `reviews.event_createdAt` index (now a prefix of `event_createdAt_id`) | `tests/db/mongo.test.js` asserts it exists and docs/03_DATA_MODEL.md lists it; removing it would mean changing a test. It costs one extra index write per review insert. |
| Catalog search with `city` and/or `category`: in-memory SORT on the `pgEventId` tie-break | Examines 13–26 documents (150-event catalog), under 1 ms; a new index would not give a measurable gain. |
| `countDocuments` for `GET /reviews` / `GET /events` totals | Needed by the API contract (`total`). `estimatedDocumentCount` can differ from the exact count, so results could change. With a filter it already uses an index. |
| `bookings.get`: run the items and payment queries in parallel, or merge them into one query | Saves one localhost round trip (about 0.1 ms) and changes the query order the unit-test fakes rely on; not measurable. |
| `tokens.revoke` prunes the whole revocation map on each logout (O(R)) | R is bounded by revocations within one token lifetime; an early-exit prune would change `isRevoked` for out-of-order expiries. No measurable gain. |
| Incremental rating update (`$inc`) instead of the `refreshRating` aggregate | The aggregate is covered (0 documents read) and gives the exact rounded average; an incremental update could drift. |
| Outbox: `bulkWrite` across a batch | The worker stops on the first failed row and commits only the rows before it; a bulk write would change that behaviour. |
