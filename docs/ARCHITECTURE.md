# Architecture: SeatRush

> Status: v0.1, describes the code as built (`src/`, `db/`, `scripts/`).

## 1. Overview
SeatRush is a Node.js REST API in front of two databases. **PostgreSQL** is the source of truth for anything involving seats, bookings and money. **MongoDB** stores flexible and high-volume data. A background **outbox worker** copies booking changes from PostgreSQL to MongoDB. Everything runs on localhost.

```mermaid
flowchart LR
  C[API client / load scripts] --> A[Express API :3000]
  A -->|pg Pool, SQL + PL/pgSQL| P[(PostgreSQL<br/>schema seatrush)]
  A -->|MongoDB driver| M[(MongoDB, standalone is enough<br/>db seatrush)]
  P -->|outbox rows| W[Outbox worker]
  W -->|idempotent upserts| M
  D1[psql] --> P
  D2[mongosh / Compass] --> M
```

## 2. Components
| Component | Responsibility | Location |
|---|---|---|
| API | Routing, auth, validation, error mapping | `src/app.js`, `src/routes/`, `src/middleware/`, `src/*/validation.js` |
| Repositories | Queries against one or both databases; booking transactions with retry on `40P01`/`40001`/`55P03` | `src/repositories/` |
| PostgreSQL access | `pg` pool with `search_path=seatrush` | `src/db/postgres.js` |
| MongoDB access | Client and database handle (indexes are created by `db/mongo/setup.js`) | `src/db/mongo.js` |
| Outbox worker | Poll outbox, apply booking events to Mongo, mark processed | `src/workers/outbox.js`, `src/workers/outbox-core.js` |
| Hold sweeper | Calls `release_expired_holds()` every 30 s inside the API process | `src/workers/holds.js` |
| SQL assets | Schema, functions, triggers, views, roles, seeds | `db/postgres/` |
| Mongo assets | Collections, indexes, seeds, outbox apply, lab data | `db/mongo/` |
| Load tests | Prepare data, scenarios L1–L8, verification | `scripts/load/` |

## 3. Data ownership
See `03_DATA_MODEL.md`. Rule of thumb: if a wrong value costs money or a seat, it lives in PostgreSQL; if a stale or missing value only hurts display or analytics, it can live in MongoDB.

## 4. Booking sequence (the critical path)
```mermaid
sequenceDiagram
  participant U as Customer
  participant A as API
  participant P as PostgreSQL
  participant W as Outbox worker
  participant M as MongoDB
  U->>A: POST /bookings {eventId, seatIds | quantity}
  A->>P: BEGIN; SELECT book_seats(...) or book_best_available(...)
  Note over P: lock event_seats rows ordered by seat_id (FOR UPDATE)<br/>check all available, mark held, insert booking + items<br/>trg_bookings_outbox writes the outbox row
  P-->>A: bookingId (COMMIT) or conflict
  A-->>U: 201 pending / 409 SEAT_UNAVAILABLE
  U->>A: POST /bookings/{id}/pay
  A->>P: SELECT confirm_booking(...)
  P-->>A: confirmed (seats sold, payment, outbox)
  A-->>U: 200 confirmed
  W->>P: SELECT ... FROM outbox WHERE processed_at IS NULL FOR UPDATE SKIP LOCKED
  W->>M: upsert booking_snapshots (idempotent by outboxId)
  W->>P: UPDATE outbox SET processed_at = now()
```

## 5. Concurrency strategy
There is one booking path (no switchable concurrency modes exist):
- One transaction per request; `book_seats()` locks the requested `event_seats` rows with `SELECT ... FOR UPDATE` in `seat_id` order; `book_best_available()` uses `FOR UPDATE SKIP LOCKED`.
- The unique partial index `uq_active_seat` is a safety net: a duplicate active hold fails with `23505`, mapped to `409 SEAT_UNAVAILABLE`.
- Deadlock, serialization and lock-not-available errors (`40P01`, `40001`, `55P03`) are retried up to 3 attempts, then `503 RETRY_LATER`.

Under contention exactly capacity succeed and the rest get clean `409`s (load scenario L1, see `LOAD_TEST_PLAN.md`). Locks are always taken in ascending `seat_id` to avoid deadlocks; scenario L5 provokes a deadlock on purpose and L4 runs the booking function under `SERIALIZABLE` from a load script, not from the API.

## 6. Cross-database consistency
No distributed transaction exists between PostgreSQL and MongoDB. Instead:
1. The booking functions change `bookings`, and the trigger `trg_bookings_outbox` writes a `booking.*` `outbox` row in the same PostgreSQL transaction.
2. The worker reads pending rows (`FOR UPDATE SKIP LOCKED`, ordered by `outbox_id`), applies them to Mongo with idempotent upserts keyed by `pgBookingId` and de-duplicated by `outboxId`, then marks them processed.
3. Delivery is **at-least-once**; the worker may crash after writing to Mongo but before marking processed, and the replay is harmless.
4. Mongo is eventually consistent with PostgreSQL. The dashboard reads money and counts from PostgreSQL only.

Review writes go the other direction: the API checks PostgreSQL for a confirmed booking, writes the review to MongoDB, then inserts a `review.created` row into the PostgreSQL `outbox` (if that insert fails, the review is deleted again and the request fails), then recomputes `event_catalog.rating` from the event's reviews with an aggregation and `$set` (a failure there is only logged). Deleting a review, and the compensating delete above, recompute it too. Overlapping refreshes are ordered by a per-event counter in `event_catalog`, so an older result never replaces a newer one. If Mongo is down, the review fails with `503`. The worker only acknowledges `review.created` rows (marks them processed); it does not apply them to MongoDB, because the API already wrote the review.

## 7. Failure modes
| Failure | Effect | Handling |
|---|---|---|
| MongoDB down | Search, reviews, snapshots unavailable | Search/review return `503`; dashboard degrades; bookings continue; outbox backs up |
| PostgreSQL down | No booking, availability or dashboard | `503 DB_UNAVAILABLE` (`/health` is not implemented) |
| API crash after hold | Seats stay `held` | Expiry sweeper releases them |
| Worker crash | Backlog grows | Restart; idempotent replay |
| Pool exhausted | Requests wait for a connection | Pool size is `PG_POOL_MAX`; no queue timeout is configured; measured in L6 |
| Deadlock | One transaction aborted | Ordered locking prevents it; retry if it happens |
| Clock skew between API and DB | Wrong expiry decisions | Use database `now()` for all expiry logic |

## 8. Security overview
JWT bearer tokens (HS256, lifetime `JWT_EXPIRES_IN`, `1d` in `.env.example`; logout revokes in memory); bcrypt password hashes; parameterized queries; ownership checks inside queries; API connects as `seatrush_app` with minimal rights; analysts and organizers get views only; secrets in environment variables. See `SECURITY.md`.

## 9. Configuration
See `.env.example`: `PORT`, `PG_*` (including `PG_POOL_MAX`), `MONGO_URI`, `MONGO_DB`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `HOLD_MINUTES`, `MAX_SEATS_PER_BOOKING`, `DEMO_MODE` (Under the hood mode, `src/demo/`; off by default, ignored in production), `PAYMENT_FAILURE_RATE`, `OUTBOX_POLL_MS`.

## 10. Repository layout
```
seatrush/
├─ README.md  CHANGELOG.md  HANDOFF.md  .env.example
├─ docs/                      (this documentation set)
├─ db/
│  ├─ postgres/   schema.sql (tables + indexes) functions.sql triggers.sql
│  │              views.sql roles.sql seed.sql lab_practice/
│  └─ mongo/      setup.js collections.js outbox.js pg-mirror.js seed.js lab_practice/
├─ src/           app.js auth/ bookings/ config/ db/ errors/ events/ middleware/ repositories/ reviews/ routes/ utils/ workers/
├─ scripts/       db-setup.sh db-seed.sh lab-postgres.sh lab-mongo.sh demo-dry-run.js stack.js
│                 load/ (prepare.js, l1-…l8-*.js, verify.js, sql/)
├─ tests/         unit tests (npm test) and DB tests (tests/db, tests/integration)
└─ e2e/           HTTP flows against a throwaway stack (npm run e2e)
```

## 11. Scope limits and scalability notes
- One machine runs everything, so results show relative behavior, not capacity.
- Row locking serializes access per seat, not per event, so unrelated bookings proceed in parallel.
- A real deployment would add a queue, rate limiting, read replicas and a proper payment provider. These are out of scope.
- Known trade-off: booking logic in PL/pgSQL is atomic and lab-relevant, but harder to unit test than application code.

## 12. Observability
`pg_stat_activity`, `pg_stat_statements` (if enabled), `pg_locks`; MongoDB `serverStatus`, `db.currentOp()`, profiler; API logs (JSON lines from `src/utils/logger.js`) cover startup, unhandled errors, hold-sweeper and outbox-worker activity; there is no per-request logging. Outbox backlog: `SELECT count(*) FROM seatrush.outbox WHERE processed_at IS NULL` (there is no `/health` endpoint).

## 13. Web frontend
Express serves `public/` (single-page app, hash routes, one module per screen in `public/js/screens/`) and `web/` under `/ui` (tokens and components). The browser holds the token in `sessionStorage` and talks only to `/api/v1`. All API text is escaped before it reaches the page.
