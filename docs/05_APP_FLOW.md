# Application Flow: SeatRush

> Status: Draft v0.1. SeatRush has **no web UI in the MVP**. "Screens" are API endpoints and command-line entry points; users interact through an API client (curl, Postman), `psql`, `mongosh`/Compass, and npm scripts. [DECIDE] whether to add a minimal UI later (P2).

## 1. Entry points
| Entry | How | Notes |
|---|---|---|
| REST API | `http://localhost:3000/api/v1/...` | Main customer and organizer path |
| `psql` | Direct connection as a database role | Lab queries, verification SQL, role demos |
| `mongosh` / Compass | Direct connection | Lab queries, aggregation, `explain()` |
| npm scripts | `db:setup`, `db:seed`, `load:*` | Setup and load tests |
| Outbox worker | `npm run worker` | Background process, no user input |
| Deep links, OAuth, search engines, marketing | Not applicable | No UI, no social login |

## 2. Core user flows

### Flow A: Registration and sign-in
**Happy path**
1. Client calls `POST /auth/register` with email, password, name, city. Validation: valid email, password ≥ 8 characters, name 1–100 characters. System creates a `customer` row (password hashed) and returns `201`.
2. Client calls `POST /auth/login`. System verifies the hash and returns a token (1 hour).
3. Client sends `Authorization: Bearer <token>` on later calls. Success: protected endpoints respond `200`/`201`.

**Error states:** invalid input returns `400`; duplicate email returns `409`; wrong password returns `401` with a generic message; PostgreSQL down returns `503`.
**Edge cases:** token expires mid-flow, so the next call returns `401` and the client logs in again (a held booking keeps its expiry, so pay quickly); registering twice at the same moment, where the unique index decides the winner.

### Flow B: Find an event and book seats (main flow)
**Happy path**
1. `GET /events?city=Lahore&q=qawwali` (MongoDB). Returns a paged list.
2. `GET /events/{id}` returns details, rating and live availability counts.
3. `GET /events/{id}/seats?section=A` returns available seats.
4. `POST /bookings` with `seatIds` or `quantity`. Validation: event `on_sale`, 1–6 seats, seats exist for the event. System locks the rows, marks them `held`, creates a `pending` booking with `expiresAt`, writes an outbox row, returns `201`.
5. `POST /bookings/{id}/pay` with a method. System checks ownership and expiry, records payment, sets booking `confirmed` and seats `sold`, writes an outbox row, returns `200`.
6. Outbox worker mirrors the booking to MongoDB; notification document created.
7. `GET /bookings/{id}` shows `confirmed`. **Success criteria:** booking `confirmed`, seat rows `sold`, payment `succeeded`, snapshot in MongoDB.

**Error states:** `400` bad input; `404` unknown event; `409 EVENT_NOT_ON_SALE`; `409 SEAT_UNAVAILABLE` (someone else won; nothing is held); `409 HOLD_EXPIRED` on late payment; `503 RETRY_LATER` when serialization retries run out; `503 DB_UNAVAILABLE`.
**Timeouts / offline:** if the client loses the connection after step 4, the hold simply expires; if after step 5, the client calls `GET /bookings/{id}` to learn the result. Payment is safe to retry: a second call on a confirmed booking returns `409 INVALID_STATE` and charges nothing.
**Edge cases:** user abandons after step 4 (hold expires, seats release); user goes back and re-requests the same seats (they are still held by that user, so [DECIDE] treat as `409` or idempotent success; default `409`); two users request the same seat (one wins); session expires between steps (re-login, then pay if still within the hold).

### Flow C: Manage bookings and review
**Happy path**
1. `GET /bookings/{id}` (owner) to view.
2. `POST /bookings/{id}/cancel` to release seats; seats return to `available`; outbox row created.
3. After attending (or any confirmed booking), `POST /events/{id}/reviews` stores a review in MongoDB and updates the catalog rating summary.

**Error states:** cancelling someone else's booking returns `403`; cancelling twice returns `409`; reviewing without a confirmed booking returns `403`; second review returns `409 ALREADY_REVIEWED`.
**Edge cases:** cancel and pay arrive together (the row lock serializes them, and the later one gets `409`).

### Flow D: Organizer dashboard
**Happy path:** organizer logs in, calls `GET /organizer/events/{id}/dashboard`; PostgreSQL supplies sales figures, MongoDB supplies ratings and recent reviews; response shows `sources`.
**Error states:** not the owner returns `403`; MongoDB down returns `200` with `ratings: null`; PostgreSQL down returns `503`.

### Flow E: Error recovery and operations
- **Outbox stuck:** check `SELECT count(*) FROM outbox WHERE processed_at IS NULL`; restart the worker; it resumes and applies messages idempotently.
- **MongoDB outage:** Mongo-backed endpoints fail or degrade; bookings continue; the outbox backlog grows and drains after recovery.
- **PostgreSQL outage:** booking endpoints return `503`. (`GET /health` is not implemented.)
- **Orphan holds:** run `SELECT release_expired_holds();` (it is a function, not a procedure) (also run by the sweeper when enabled).
- **Rebuild:** `npm run db:setup && npm run db:seed` recreates both databases.

### Flow F: Concurrency demo (operator)
**Not implemented as designed.** `DEMO_MODE`, `POST /demo/bookings` and `npm run load:race` do not exist (`DEMO_MODE` in `.env.example` is parsed but unused). The implemented path is: 1. `npm run load:prepare`. 2. `npm run load:L1` (concurrent bookings through the real `POST /bookings`), `npm run load:L4` (serializable retries), `npm run load:L5` (deadlock). 3. `npm run load:verify` runs the verification SQL. 4. Reset with `load:prepare`.
**Error states:** connection pool exhaustion shows as slow requests or `503`.

## 3. Navigation map
```
/api/v1
├─ auth/
│  ├─ register            (public)
│  └─ login               (public)
├─ events                 (public)
│  └─ {id}                (public)
│     ├─ seats            (auth)
│     └─ reviews [POST]   (auth, confirmed booking)
├─ bookings [POST]        (auth)
│  └─ {id}                (owner / box_office / admin)
│     ├─ pay [POST]       (owner)
│     └─ cancel [POST]    (owner)
├─ organizer/events/{id}/dashboard   (organizer owner / admin)
├─ demo/bookings [POST]   (not implemented)
└─ health                 (not implemented)

Command line: db:setup → db:seed → start → worker → load:prepare → load:L1 … load:L8 → load:verify (load:race, load:throughput and load:mongo are not implemented)
Cross-links: event → seats → booking → pay → review; booking → outbox → Mongo snapshot → dashboard
```

## 4. Interface inventory
| Route / command | Access | Purpose | Actions → leads to | State variants |
|---|---|---|---|---|
| `POST /auth/register` | public | Create account | → login | 201 / 400 / 409 |
| `POST /auth/login` | public | Get token | → any protected call | 200 / 400 / 401 |
| `GET /events` | public | Search catalog | → event detail | results / empty list / 400 |
| `GET /events/{id}` | public | Detail + availability | → seats | 200 / 404 / 503 |
| `GET /events/{id}/seats` | auth | Seat list | → booking | list / empty (sold out) / 401 |
| `POST /bookings` | auth | Hold seats | → pay | 201 / 400 / 409 / 503 |
| `POST /bookings/{id}/pay` | owner | Confirm | → booking view, review | 200 / 403 / 409 |
| `POST /bookings/{id}/cancel` | owner | Release seats | → events | 200 / 403 / 409 |
| `GET /bookings/{id}` | owner, staff | View | → pay / cancel | 200 / 403 / 404 |
| `POST /events/{id}/reviews` | auth | Review | → dashboard | 201 / 403 / 409 |
| `GET /organizer/events/{id}/dashboard` | organizer, admin | Sales + ratings | none | full / partial / 403 / 503 |
| `POST /demo/bookings` | — | Not implemented | — | — |
| `GET /health` | — | Not implemented | — | — |
| `psql`, `mongosh` | DB roles | Lab queries, checks | n/a | n/a |

## 5. Decision points
- IF no valid token THEN `401`.
- IF token valid but role or ownership does not match THEN `403`.
- IF event status ≠ `on_sale` THEN `409 EVENT_NOT_ON_SALE`.
- IF body has both `seatIds` and `quantity`, or neither THEN `400`.
- IF seat count < 1 or > `MAX_SEATS_PER_BOOKING` THEN `400`.
- IF any requested seat is not `available` (or its hold expired and was released) THEN `409 SEAT_UNAVAILABLE` and hold nothing.
- IF `quantity` requested THEN pick seats with `FOR UPDATE SKIP LOCKED`; IF fewer than requested free THEN `409`.
- IF `now() > expires_at` at payment THEN `409 HOLD_EXPIRED`.
- IF booking status ≠ `pending` at payment THEN `409 INVALID_STATE`.
- IF payment simulation fails THEN payment `failed`, booking stays `pending` until expiry.
- IF serialization failure (`40001`) THEN retry up to 3 times, THEN `503 RETRY_LATER`.
- IF all seats of an event are `sold` THEN trigger sets event `sold_out`.
- IF MongoDB unavailable on dashboard THEN return partial data with `sources.mongo = "unavailable"`.
- IF outbox message already applied (same `outboxId` in timeline) THEN skip it.
- `/demo/bookings` is not implemented, so it always returns `404` whatever `DEMO_MODE` is.
