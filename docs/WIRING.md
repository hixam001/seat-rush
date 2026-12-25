# Wiring matrix: SeatRush API

One row per endpoint named in `docs/02_API_CONTRACT.md` and `docs/05_APP_FLOW.md`. Paths are relative to `/api/v1`
(every router is also mounted under `/api`, see `src/app.js`). "Unit" tests run the real router and repository code
against in-process fakes (`npm test`); "E2E" tests run `node src/app.js` + `node src/workers/outbox.js` against a real
PostgreSQL cluster and MongoDB database (`npm run e2e`, `e2e/flows.test.js`); "Integration" tests need configured
databases (`npm run test:integration`).

| Method and path | Route (file → handler) | Data layer | Tests (incl. 4xx) |
|---|---|---|---|
| `POST /auth/register` | `src/routes/auth.js` → `router.post('/register')` (`validateRegister`, bcrypt) | PostgreSQL `users` via `src/repositories/users.js` `create` | Unit `tests/auth/auth.test.js` (201, 400, 409, 500); E2E Flow A (201, 400, 409, malformed JSON 400); Integration T1 |
| `POST /auth/login` | `src/routes/auth.js` → `router.post('/login')` (`validateLogin`, `tokens.sign`) | PostgreSQL `users` via `users.findByEmail` | Unit `tests/auth/auth.test.js` (200, 401); E2E Flow A (200, 400, 401), Flow E (503 when PostgreSQL is down) |
| `GET /events` | `src/routes/events.js` → `router.get('/')` (`validateSearch`) | MongoDB `event_catalog` via `src/repositories/events.js` `search` | Unit `tests/events/events.test.js` (200, 400, 503, 500); E2E Flow B (text, city, geo, category, empty, 400), Flow E (503 when MongoDB is down) |
| `GET /events/{eventId}` | `src/routes/events.js` → `router.get('/:eventId')` | MongoDB `event_catalog` (`findById`) + PostgreSQL `event_seats` (`availability`) | Unit `tests/events/events.test.js` (200, 400, 404, 503); E2E Flow B (200, draft 404, unknown 404, 400), Flow C (rating summary) |
| `GET /events/{eventId}/seats` | `src/routes/bookings.js` → `createSeatsRouter` `router.get('/')` (`validateSeatQuery`) | PostgreSQL `events`, `event_seats`, `seats` via `src/repositories/bookings.js` `seats` | Unit `tests/bookings/bookings.test.js` (200, 401, 404); E2E Flow A (401 missing/bad token), Flow B (200, 400, 404) |
| `POST /bookings` | `src/routes/bookings.js` → `createBookingsRouter` `router.post('/')` (`validateBookingRequest`) | PostgreSQL `book_seats` / `book_best_available` (row locks, `outbox` trigger) via `bookings.create` | Unit `tests/bookings/bookings.test.js` (201, 400, 401, 404, 409, 503); E2E Flow B (201 seatIds, 400, 401, 404, 409 SEAT_UNAVAILABLE, 409 EVENT_NOT_ON_SALE), Flow E (201 with MongoDB down, 503 with PostgreSQL down); Integration T1-T2 |
| `POST /bookings/{bookingId}/pay` | `src/routes/bookings.js` → `router.post('/:bookingId/pay')` (`validatePaymentRequest`) | PostgreSQL `confirm_booking` (payments, seats `sold`, `outbox`) via `bookings.pay` | Unit `tests/bookings/payments.test.js` (200, 400, 401, 403, 404, 409); E2E Flow B (200, 400, 401, 403, 404, 409 INVALID_STATE, 409 HOLD_EXPIRED) |
| `POST /bookings/{bookingId}/cancel` | `src/routes/bookings.js` → `router.post('/:bookingId/cancel')` | PostgreSQL `cancel_booking` (seats released, payment `refunded`, `outbox`) via `bookings.cancel` | Unit `tests/bookings/bookings.test.js` (200, 403, 404, 409); E2E Flow C (200 pending and confirmed+refund, 401, 403, 404, 409) |
| `GET /bookings/{bookingId}` | `src/routes/bookings.js` → `router.get('/:bookingId')` | PostgreSQL `bookings`, `booking_items`, `payments` via `bookings.get` | Unit `tests/bookings/bookings.test.js` (200 owner/staff, 400, 401, 403, 404); E2E Flow B (owner, box_office, admin 200; 400, 401, 403, 404); Integration T5 |
| `POST /events/{eventId}/reviews` | `src/routes/reviews.js` → `createEventReviewsRouter` `router.post('/')` (`validateEventId`, `validateReviewInput`) | PostgreSQL confirmed-booking check (`reviews.createForEvent`), MongoDB `reviews` insert, PostgreSQL `outbox`, MongoDB `event_catalog.rating` refresh | Unit `tests/reviews/reviews.test.js` "POST /events/:eventId/reviews" (201, 400, 401, 403, 404, 409); E2E Flow C (201, 400, 401, 403, 404, 409, catalog rating) |
| `GET /organizer/events/{eventId}/dashboard` | `src/routes/dashboard.js` → `router.get('/events/:eventId/dashboard')` | PostgreSQL `events`/`event_seats`/`payments` + MongoDB `reviews` via `src/repositories/dashboard.js` `get` | Unit `tests/dashboard/dashboard.test.js` (200, 400, 401, 403, 404, Mongo down 200, PostgreSQL down 503); E2E Flow D (owner/admin 200, 400, 401, 403, 404), Flow E (MongoDB down 200 degraded, PostgreSQL down 503) |
| `POST /demo/bookings` | Documented as *not implemented*: no route, returns `404 NOT_FOUND` (`src/middleware/errors.js` `notFound`) | none | Unit `tests/auth/auth.test.js` "unknown route returns 404 NOT_FOUND" |
| `GET /health` | Documented as *not implemented*: no route, returns `404 NOT_FOUND` (`notFound`) | none | Unit `tests/auth/auth.test.js` "unknown route returns 404 NOT_FOUND" |

## Background flows

| Flow step | Code | Data layer | Tests |
|---|---|---|---|
| Outbox → booking snapshot (Flow B step 6) | `src/workers/outbox.js` → `outbox-core.processBatch` → `db/mongo/outbox.js` `applyOutboxEvent` | PostgreSQL `outbox` → MongoDB `booking_snapshots` | Unit `tests/worker/outbox.test.js`; E2E Flow B (snapshot `confirmed`) |
| Confirmed booking → notification (Flow B step 6) | `db/mongo/outbox.js` `notifyConfirmed` (idempotent per outbox row) | MongoDB `notifications` | Unit `tests/worker/notifications.test.js`; E2E Flow B |
| Expired holds released | `src/workers/holds.js` `startHoldSweeper` → `release_expired_holds()` | PostgreSQL | Unit `tests/bookings/bookings.test.js` "hold expiry" |

## Endpoints in the code but not in the docs

`POST /auth/logout`, `GET /auth/me` (`src/routes/auth.js`) and `GET /reviews`, `GET /reviews/{id}`,
`POST /reviews/{bookingId}`, `DELETE /reviews/{id}` (`src/routes/reviews.js`) are covered by
`tests/auth/auth.test.js` and `tests/reviews/reviews.test.js`, including their 4xx paths. Logout revocation is held
in process memory (`src/auth/tokens.js`), so a revoked token stays revoked only in the process that revoked it and
only until restart; the docs do not specify logout.

## Stubs and fallbacks

The running app (`main()` in `src/app.js`) wires only real repositories over PostgreSQL and MongoDB. Payment is
simulated, as the contract specifies, and always succeeds: `PAYMENT_FAILURE_RATE` is parsed and validated by
`src/config/index.js` but no code reads it, and the docs only list the variable without saying what it does.
`DEMO_MODE=true` wires `src/demo/` (request tracing and live state) into the API; `e2e/hood.test.js` covers it. There are no in-memory data fallbacks.
