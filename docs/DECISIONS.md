# Decision Records: SeatRush

> One short record per decision. Add new ones at the bottom; never rewrite history, supersede instead.

## ADR-001: Polyglot persistence split
**Status:** Accepted · **Context:** The course requires both SQL and NoSQL, and the domain has both transactional and flexible data. **Decision:** PostgreSQL holds users, seats, bookings, payments, staff and audit. MongoDB holds catalog, reviews, activity logs, booking snapshots and notifications. **Consequences:** Two systems to run and keep consistent; each is used for what it does best.

## ADR-002: PostgreSQL is the source of truth for bookings
**Status:** Accepted · **Context:** Money and seats need ACID. **Decision:** Mongo holds copies only; on disagreement PostgreSQL wins. **Consequences:** Dashboard money figures come from PostgreSQL; Mongo may lag.

## ADR-003: Pessimistic row locking is the default booking strategy
**Status:** Accepted · **Context:** Many buyers contend for few seats. **Decision:** Lock `event_seats` rows with `SELECT ... FOR UPDATE` in ascending `seat_id` order inside one transaction; use `SKIP LOCKED` for best-available. **Alternatives:** optimistic version column; `SERIALIZABLE` with retries (kept as a demo mode). **Consequences:** Predictable correctness and clean `409`s; short lock waits under heavy contention.

## ADR-004: Transactional outbox for PostgreSQL to MongoDB sync
**Status:** Accepted · **Context:** No cross-database transaction exists; dual writes can lose or diverge data. **Decision:** Write an `outbox` row in the same transaction as the booking change; a worker applies it to Mongo idempotently. **Alternatives:** dual write in the API (inconsistent on failure); Debezium or change streams (too heavy for scope). **Consequences:** Eventual consistency; at-least-once delivery; an operational backlog metric.

## ADR-005: Booking logic lives in PL/pgSQL functions
**Status:** Accepted · **Context:** Atomicity must not depend on application code, and the labs cover procedures and triggers. **Decision:** `book_seats`, `book_best_available`, `confirm_booking`, `cancel_booking`, `release_expired_holds` are database functions called by the API. **Consequences:** Easier to demonstrate in `psql`; harder to unit test; logic is versioned in SQL files.

## ADR-006: Partition `audit_log`, not `bookings`
**Status:** Accepted · **Context:** Lab 4 covers partitioning. Partitioning `bookings` would force the partition key into its primary key and complicate foreign keys from `booking_items` and `payments`. **Decision:** Range-partition `audit_log` monthly; nothing references it. **Consequences:** Clean demo of partition pruning without schema contortions.

## ADR-007: Separate `lab_practice` schema and database
**Status:** Accepted · **Context:** Examiners may ask lab queries on the lab tables (`employees`, `departments`, `students`, and so on). **Decision:** Keep lab datasets apart from project data in both databases. **Consequences:** Lab queries run as written; project schema stays clean.

## ADR-008: Application roles in the token, least-privilege roles in the database
**Status:** Accepted · **Context:** Lab 6 covers users, roles and privileges. **Decision:** JWT carries `role`; the API connects as `seatrush_app`; humans connect as `seatrush_admin`, `seatrush_organizer`, `seatrush_boxoffice` or `seatrush_analyst` for demos. **Consequences:** Two layers of access control to explain and test.

## ADR-009: No web UI in the MVP
**Status:** Accepted · **Context:** Queries are run directly on the databases and the focus is data behavior. **Decision:** API plus shell tools only. **Consequences:** Less to build; "screens" in `05_APP_FLOW.md` are endpoints and commands.

## ADR-010: Seats are held, then paid
**Status:** Accepted · **Context:** Buyers need time to pay without losing seats. **Decision:** `held` status with `held_until` (default 10 minutes); expiry uses database time. **Consequences:** Needs a sweeper (P1) and handling of `HOLD_EXPIRED`.

## ADR-011: Demo modes behind a flag
**Status:** Accepted · **Context:** The showcase needs unsafe code paths. **Decision:** `POST /demo/bookings` exists only when `DEMO_MODE=true`; the `naive` mode also needs the unique index dropped by a script. **Consequences:** Unsafe code cannot run in a normal start. **Implementation status:** not implemented; `POST /demo/bookings` does not exist and `DEMO_MODE` is unused.

## Open decisions
| ID | Question | Default until decided |
|---|---|---|
| OD-1 | Load tool: custom scripts + autocannon, or k6? | Custom scripts + autocannon |
| OD-2 | MongoDB: Atlas free tier or local single-node replica set? | Local replica set; Atlas as fallback |
| OD-3 | Docker Compose for databases? | Not required; native installs documented |
| OD-4 | Re-request of already-held seats by the same user: `409` or idempotent success? | `409` |
| OD-5 | Activity log retention (TTL) | 30 days |
| OD-6 | Project submission and viva dates | Unknown |
