# Architecture: SeatRush

> Status: Draft v0.1 (design baseline; nothing below is implemented yet)

## 1. Overview
SeatRush is a Node.js REST API in front of two databases. **PostgreSQL** is the source of truth for anything involving seats, bookings and money. **MongoDB** stores flexible and high-volume data. A background **outbox worker** copies booking changes from PostgreSQL to MongoDB. Everything runs on localhost.

```mermaid
flowchart LR
  C[API client / load scripts] --> A[Express API :3000]
  A -->|pg Pool, SQL + PL/pgSQL| P[(PostgreSQL<br/>schema seatrush)]
  A -->|MongoDB driver| M[(MongoDB replica set<br/>db seatrush)]
  P -->|outbox rows| W[Outbox worker]
  W -->|idempotent upserts| M
  D1[psql] --> P
  D2[mongosh / Compass] --> M
```

## 2. Components
| Component | Responsibility | Planned location |
|---|---|---|
| API | Routing, auth, validation, error mapping, calls services | `src/app.js`, `src/routes/`, `src/middleware/` |
| Services | Orchestrate calls to one or both databases | `src/services/` |
| PostgreSQL access | Pool, transaction helper, retry on `40001` | `src/db/pg.js` |
| MongoDB access | Client, collection getters, index bootstrap | `src/db/mongo.js` |
| Outbox worker | Poll outbox, apply to Mongo, mark processed | `src/workers/outbox.js` |
| Hold sweeper | Calls `release_expired_holds()` on a timer (P1) | `src/workers/sweeper.js` |
| SQL assets | Schema, functions, triggers, views, roles, seeds | `db/postgres/` |
| Mongo assets | Collections, indexes, seeds, lab data | `db/mongo/` |
| Load tests | Prepare data, race, throughput, Mongo volume | `loadtest/` |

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
  U->>A: POST /bookings {eventId, seatIds}
  A->>P: BEGIN; SELECT book_seats(...)
  Note over P: lock event_seats rows ordered by seat_id (FOR UPDATE)<br/>check all available, mark held, insert booking + items + outbox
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
Four layers, demonstrated in the load tests (see `LOAD_TEST_PLAN.md`):
| Mode | What it does | Expected outcome under contention |
|---|---|---|
| `naive` | Read status, then update, no transaction, safety-net index removed | Duplicate seats; more sales than seats |
| `index_only` | Same, but unique partial index present | No duplicates, but errors and orphaned `pending` rows (no transaction) |
| `locked` (production path) | One transaction; `SELECT ... FOR UPDATE` in `seat_id` order; `SKIP LOCKED` for best-available | Exactly capacity succeed; clean `409`s |
| `serializable` | `SERIALIZABLE` isolation, no explicit locks, retry on `40001` | Correct, more retries, lower throughput |

Locks are always taken in ascending `seat_id` to avoid deadlocks. A deliberate deadlock (opposite order in two `psql` sessions) is part of the demo.

## 6. Cross-database consistency
No distributed transaction exists between PostgreSQL and MongoDB. Instead:
1. The booking function writes the booking **and** an `outbox` row in one PostgreSQL transaction.
2. The worker reads pending rows (`FOR UPDATE SKIP LOCKED`, ordered by `outbox_id`), applies them to Mongo with idempotent upserts keyed by `pgBookingId` and de-duplicated by `outboxId`, then marks them processed.
3. Delivery is **at-least-once**; the worker may crash after writing to Mongo but before marking processed, and the replay is harmless.
4. Mongo is eventually consistent with PostgreSQL. The dashboard reads money and counts from PostgreSQL only.

Review writes go the other direction: the API checks PostgreSQL for a confirmed booking, writes the review to MongoDB, then updates the catalog rating summary with `$inc`/`$set`. If Mongo fails, the review fails with `503`; nothing in PostgreSQL changes.

## 7. Failure modes
| Failure | Effect | Handling |
|---|---|---|
| MongoDB down | Search, reviews, snapshots unavailable | Search/review return `503`; dashboard degrades; bookings continue; outbox backs up |
| PostgreSQL down | No booking, availability or dashboard | `503 DB_UNAVAILABLE` (`/health` is not implemented) |
| API crash after hold | Seats stay `held` | Expiry sweeper releases them |
| Worker crash | Backlog grows | Restart; idempotent replay |
| Pool exhausted | Slow or timed-out requests | Pool size and queue timeout configured; measured in L6 |
| Deadlock | One transaction aborted | Ordered locking prevents it; retry if it happens |
| Clock skew between API and DB | Wrong expiry decisions | Use database `now()` for all expiry logic |

## 8. Security overview
JWT bearer tokens (HS256, 1 hour); bcrypt password hashes; parameterized queries; ownership checks inside queries; API connects as `seatrush_app` with minimal rights; analysts and organizers get views only; secrets in environment variables. See `SECURITY.md`.

## 9. Configuration
See `.env.example`: `PORT`, `PG_*` (including `PG_POOL_MAX`), `MONGO_URI`, `MONGO_DB`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `HOLD_MINUTES`, `MAX_SEATS_PER_BOOKING`, `DEMO_MODE` (parsed but unused; demo modes are not implemented), `PAYMENT_FAILURE_RATE`, `OUTBOX_POLL_MS`.

## 10. Planned repository layout
```
seatrush/
├─ README.md  CHANGELOG.md  HANDOFF.md  .env.example
├─ docs/                      (this documentation set)
├─ db/
│  ├─ postgres/   schema.sql (tables + indexes) functions.sql triggers.sql
│  │              views.sql roles.sql seed.sql lab_practice/
│  └─ mongo/      setup.js collections.js outbox.js pg-mirror.js seed.js lab_practice/
├─ src/           app.js config/ db/ middleware/ routes/ services/ workers/
├─ scripts/       db-setup.sh db-seed.sh demo-dry-run.js load/ (prepare.js, l1-…l8-*.js, verify.js; no race.js)
└─ tests/
```

## 11. Scope limits and scalability notes
- One machine runs everything, so results show relative behavior, not capacity.
- Row locking serializes access per seat, not per event, so unrelated bookings proceed in parallel.
- A real deployment would add a queue, rate limiting, read replicas and a proper payment provider. These are out of scope.
- Known trade-off: booking logic in PL/pgSQL is atomic and lab-relevant, but harder to unit test than application code.

## 12. Observability
`pg_stat_activity`, `pg_stat_statements` (if enabled), `pg_locks`; MongoDB `serverStatus`, `db.currentOp()`, profiler; API logs with request id, route, status, duration; outbox backlog query (the planned `/health` endpoint is not implemented).
