# API Contract: SeatRush MVP

> Documents every route mounted in `src/app.js` from `src/routes/`. Response fields match `src/repositories/`.
> Status: v0.1, matches the code.

Base path: `/api/v1` (every route is also mounted under `/api`) · Format: JSON · Auth: `Authorization: Bearer <JWT>` unless marked *public*. A missing, invalid, expired or revoked token gives `401 UNAUTHENTICATED`. Unknown paths give `404 NOT_FOUND`; malformed JSON gives `400 VALIDATION_ERROR`.

## Error format (all endpoints)
```json
{ "error": { "code": "SEAT_UNAVAILABLE", "message": "One or more seats are no longer available." } }
```
Codes (`src/errors/codes.js`): `VALIDATION_ERROR` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 · `NOT_FOUND` 404 · `SEAT_UNAVAILABLE` 409 · `EVENT_NOT_ON_SALE` 409 · `HOLD_EXPIRED` 409 · `INVALID_STATE` 409 · `ALREADY_REVIEWED` 409 · `EMAIL_TAKEN` 409 · `RETRY_LATER` 503 · `DB_UNAVAILABLE` 503 · `INTERNAL` 500 (unexpected server error).

## Route index
| Method and path | Auth | Source |
|---|---|---|
| `POST /auth/register` | public | `src/routes/auth.js` |
| `POST /auth/login` | public | `src/routes/auth.js` |
| `POST /auth/logout` | bearer | `src/routes/auth.js` |
| `GET /auth/me` | bearer | `src/routes/auth.js` |
| `GET /events` | public | `src/routes/events.js` |
| `GET /events/{eventId}` | public | `src/routes/events.js` |
| `GET /events/{eventId}/seats` | bearer | `src/routes/bookings.js` |
| `POST /bookings` | bearer | `src/routes/bookings.js` |
| `GET /bookings` | bearer (caller's own) | `src/routes/bookings.js` |
| `GET /bookings/{bookingId}` | bearer (owner, `box_office`, `admin`) | `src/routes/bookings.js` |
| `POST /bookings/{bookingId}/pay` | bearer (owner) | `src/routes/bookings.js` |
| `POST /bookings/{bookingId}/cancel` | bearer (owner) | `src/routes/bookings.js` |
| `POST /events/{eventId}/reviews` | bearer | `src/routes/reviews.js` |
| `POST /reviews/{bookingId}` | bearer (booking owner) | `src/routes/reviews.js` |
| `GET /reviews` | public | `src/routes/reviews.js` |
| `GET /reviews/{id}` | public | `src/routes/reviews.js` |
| `DELETE /reviews/{id}` | bearer (`admin`) | `src/routes/reviews.js` |
| `GET /organizer/events` | bearer (`organizer`, `admin`) | `src/routes/dashboard.js` |
| `GET /organizer/events/{eventId}/dashboard` | bearer (event organizer or `admin`) | `src/routes/dashboard.js` |
| `POST /organizer/events` | bearer (`organizer`) | `src/routes/dashboard.js` |
| `GET /organizer/venues` | bearer (`organizer`) | `src/routes/dashboard.js` |
| `GET /admin/staff` | bearer (`admin`) | `src/routes/admin.js` |
| `GET /admin/reports/daily-sales` | bearer (`admin`) | `src/routes/admin.js` |

There is no `/health` route and no `/demo/bookings` route (see "Not implemented" below).

---

## `POST /auth/register` *(public)*
Create a customer account (the role is always `customer`). `name` is accepted as an alias of `fullName` (1–100 characters); `city` is optional (max 50 characters). Password: 8–72 bytes. Unknown fields are ignored.

Request: `{ "email": "ayesha@example.com", "password": "S3cure-pass", "fullName": "Ayesha Khan", "city": "Lahore" }`

Success `201`: `{ "userId": 101, "email": "ayesha@example.com", "role": "customer" }`

Errors: `400` invalid input · `409` `EMAIL_TAKEN` · `503` `DB_UNAVAILABLE`

## `POST /auth/login` *(public)*
Request: `{ "email": "ayesha@example.com", "password": "S3cure-pass" }` (unknown fields are ignored)

Success `200`: `{ "token": "<jwt>", "expiresIn": 86400, "user": { "userId": 101, "role": "customer" } }` — `expiresIn` is in seconds and follows `JWT_EXPIRES_IN` (`1d` in `.env.example`, so 86400).

Errors: `400` invalid input · `401` wrong credentials · `503` `DB_UNAVAILABLE`

## `POST /auth/logout`
Revokes the presented token: its `jti` goes on an in-memory deny list until the token expires. The list lives in the API process and is lost on restart.

Success `204` (no body). Errors: `401`

## `GET /auth/me`
Success `200`: `{ "userId": 101, "email": "ayesha@example.com", "fullName": "Ayesha Khan", "role": "customer", "city": "Lahore", "createdAt": "2027-01-10T12:00:00.000Z" }`

Errors: `401` (also when the account no longer exists) · `503` `DB_UNAVAILABLE`

## `GET /events` *(public)*
Search the catalog (MongoDB `event_catalog`; `draft` events are hidden). Query: `city`, `category`, `q` (text), `nearLat`, `nearLng`, `radiusKm` (alias `radius`, max 500), `page` (default 1), `limit` (default 20, max 100). Unknown query parameters are ignored.

Success `200`:
```json
{ "items": [ { "eventId": 12, "title": "Qawwali Night", "category": "music", "city": "Lahore",
  "venueName": "Gulberg Arena", "startsAt": "2027-02-14T19:00:00Z", "priceFrom": 2500, "ratingAvg": 4.6 } ],
  "page": 1, "limit": 20, "total": 1 }
```
Errors: `400` invalid query · `503` `DB_UNAVAILABLE` (MongoDB down). An empty result is `200` with `"items": []`.

## `GET /events/{eventId}` *(public)*
Event detail (MongoDB) plus live availability (PostgreSQL).

Success `200`:
```json
{ "eventId": 12, "title": "Qawwali Night", "description": "...", "category": "music", "tags": ["live","qawwali"],
  "venue": { "name": "Gulberg Arena", "city": "Lahore", "location": { "type": "Point", "coordinates": [74.35, 31.52] } },
  "startsAt": "2027-02-14T19:00:00Z", "status": "on_sale", "priceFrom": 2500,
  "lineup": [ { "name": "Ustad A", "slot": "20:00" } ], "attributes": { "ageLimit": 12 }, "media": [],
  "rating": { "avg": 4.6, "count": 31 }, "availability": { "available": 412, "held": 8, "sold": 580 } }
```
Errors: `400` invalid id · `404` (unknown or `draft`) · `503` `DB_UNAVAILABLE` if either database is down.

## `GET /events/{eventId}/seats`
Seat map (PostgreSQL). Query: `section`, `status` (`available` default, `held`, `sold`, `all`), `limit` (default 200, max 1000).

Success `200`: `{ "eventId": 12, "seats": [ { "seatId": 5501, "section": "A", "row": "C", "number": 14, "price": 4000, "tier": "premium", "status": "available" } ] }`

Errors: `400` · `401` · `404` (unknown or `draft` event) · `503`

## `POST /bookings`
Hold seats for the caller. Send **either** `seatIds` **or** `quantity` (best-available), not both. At most `MAX_SEATS_PER_BOOKING` (default 6) seats. `userId` comes from the token. Unknown fields are rejected with `400`.

Request: `{ "eventId": 12, "seatIds": [5501, 5502] }` or `{ "eventId": 12, "quantity": 2 }`

Success `201`:
```json
{ "bookingId": 70001, "status": "pending", "eventId": 12,
  "seats": [ { "seatId": 5501, "section": "A", "row": "C", "number": 14, "price": 4000 } ],
  "totalAmount": 8000, "expiresAt": "2027-01-10T12:10:00.000Z" }
```
Errors: `400` invalid input · `401` · `404` event not found · `409` `SEAT_UNAVAILABLE` / `EVENT_NOT_ON_SALE` · `503` `RETRY_LATER` (deadlock, serialization or lock failure still failing after 3 attempts) / `DB_UNAVAILABLE`

## `GET /bookings`
The caller's own bookings (every status), newest first. `userId` comes from the token. Query: `page` (default 1), `limit` (default 20, max 100); any other parameter is rejected.

Success `200`:
```json
{ "items": [ { "bookingId": 70001, "status": "confirmed", "eventId": 12, "eventTitle": "Qawwali Night",
  "eventStartsAt": "2027-02-01T19:00:00.000Z", "seatCount": 2, "totalAmount": 8000,
  "createdAt": "2027-01-10T12:00:00.000Z", "expiresAt": "2027-01-10T12:10:00.000Z", "confirmedAt": "2027-01-10T12:04:10.000Z" } ],
  "page": 1, "limit": 20, "total": 1 }
```
`total` counts all of the caller's bookings; `confirmedAt` is `null` until paid.

Errors: `400` `VALIDATION_ERROR` (bad `page` / `limit`, unknown parameter) · `401` · `503`

## `GET /bookings/{bookingId}`
Owner, `box_office` or `admin` only (checked in `src/repositories/bookings.js`).

Success `200`:
```json
{ "bookingId": 70001, "status": "confirmed", "eventId": 12,
  "seats": [ { "seatId": 5501, "section": "A", "row": "C", "number": 14, "price": 4000 } ],
  "totalAmount": 8000, "expiresAt": "2027-01-10T12:10:00.000Z",
  "payment": { "paymentId": 88001, "amount": 8000, "method": "card", "status": "succeeded", "createdAt": "2027-01-10T12:04:10.000Z" },
  "createdAt": "2027-01-10T12:00:00.000Z", "confirmedAt": "2027-01-10T12:04:10.000Z" }
```
`payment` (the latest payment) is `null` when there is none; `confirmedAt` is `null` until paid.

Errors: `400` · `401` · `403` · `404` · `503`

## `POST /bookings/{bookingId}/pay`
Simulated payment; it always succeeds (there is no payment-failure path; `PAYMENT_FAILURE_RATE` is unused). Caller must own the booking (checked inside the PostgreSQL function `confirm_booking()`). Unknown fields are rejected with `400`.

Request: `{ "method": "card" }` (`card` | `wallet` | `cash`)

Success `200`: `{ "bookingId": 70001, "status": "confirmed", "paymentId": 88001, "confirmedAt": "2027-01-10T12:04:10.000Z" }`

Errors: `400` · `401` · `403` not owner · `404` · `409` `HOLD_EXPIRED` / `INVALID_STATE` (for example already paid) · `503`

## `POST /bookings/{bookingId}/cancel`
Release seats. Caller must own the booking (checked inside `cancel_booking()`). A confirmed booking gets its payment marked `refunded` (simulated). No request body is read.

Success `200`: `{ "bookingId": 70001, "status": "cancelled" }`

Errors: `400` · `401` · `403` · `404` · `409` `INVALID_STATE` (already cancelled/expired) · `503`

## Review object
Returned by both review `POST` routes and by `GET /reviews/{id}`; `GET /reviews` returns a list of them.
```json
{ "reviewId": "665f1c0a2b3c4d5e6f708192", "bookingId": 70001, "eventId": 12, "userId": 101, "userName": "Ayesha Khan",
  "rating": 5, "title": "Unforgettable", "body": "Great sound and seating.", "replies": [], "helpfulVotes": 0,
  "createdAt": "2027-02-15T09:00:00.000Z" }
```
`bookingId`, `title` and `body` may be `null` (seeded reviews have no `pgBookingId`).

## `POST /events/{eventId}/reviews`
Requires a `confirmed` booking for the event (checked in PostgreSQL; the caller's oldest confirmed booking for the event is used). The review is stored in MongoDB `reviews`, then a `review.created` row is written to the PostgreSQL `outbox` (if that insert fails the review is deleted again and the request fails), then `event_catalog.rating` is recomputed. Unknown fields are rejected with `400`.

Request: `{ "rating": 5, "title": "Unforgettable", "body": "Great sound and seating." }` — `rating` integer 1–5, `body` required (alias `text`, max 5000 characters), `title` optional (max 150).

Success `201`: review object.

Errors: `400` · `401` · `403` no confirmed booking · `404` event not found · `409` `ALREADY_REVIEWED` (one review per booking, and per user and event) · `503`

## `POST /reviews/{bookingId}`
Same as above, but names the booking. The caller must own it and it must be `confirmed`. Same body rules.

Success `201`: review object. Errors: `400` · `401` · `403` not owner / not confirmed · `404` booking not found · `409` `ALREADY_REVIEWED` · `503`

## `GET /reviews` *(public)*
Query: `eventId`, `userId`, `rating` or `minRating` (not both), `page` (default 1), `limit` (default 20, max 100). Unknown query parameters are rejected with `400`. Newest first.

Success `200`: `{ "items": [ <review object> ], "page": 1, "limit": 20, "total": 1 }`

Errors: `400` · `503`

## `GET /reviews/{id}` *(public)*
`id` is the 24-character hex `reviewId`. Success `200`: review object. Errors: `400` · `404` · `503`

## `DELETE /reviews/{id}`
`admin` only. Success `204` (no body). Errors: `400` · `401` · `403` · `404` · `503`. The catalog rating is **not** recomputed after a delete (see `docs/HANDOVER.md`, Known limitations).

## `GET /organizer/events/{eventId}/dashboard`
Event owner (`organizer`) or `admin`. Sales come from the PostgreSQL view `v_event_revenue`; ratings and the 5 newest reviews come from MongoDB `reviews`.

Success `200`:
```json
{ "eventId": 12, "title": "Qawwali Night", "ticketsSold": 580, "seatsHeld": 8, "seatsAvailable": 412, "revenue": 1740000,
  "ratings": { "avg": 4.6, "count": 31 },
  "recentReviews": [ { "reviewId": "665f1c...", "rating": 5, "title": "Unforgettable", "body": "...", "userName": "Ayesha Khan", "createdAt": "..." } ],
  "sources": { "postgres": "ok", "mongo": "ok" } }
```
With no reviews, `ratings` is `{ "avg": null, "count": 0 }`. If MongoDB is unreachable: `200` with `"ratings": null`, `"recentReviews": []`, `"sources": { "postgres": "ok", "mongo": "unavailable" }`. If PostgreSQL is unreachable: `503`.

Errors: `400` · `401` · `403` not the owner · `404` · `503`

## `GET /organizer/events`
Events the caller organizes (`organizer`), or every event (`admin`), from the PostgreSQL view `v_event_revenue`, newest `startsAt` first. No query parameters; any parameter is rejected.

Success `200`:
```json
{ "items": [ { "eventId": 12, "title": "Qawwali Night", "category": "music", "status": "on_sale",
  "startsAt": "2027-02-01T19:00:00.000Z", "venueName": "Alhamra Hall", "city": "Lahore", "organizerId": 3,
  "totalSeats": 1000, "ticketsSold": 580, "seatsHeld": 8, "seatsAvailable": 412, "confirmedBookings": 300, "revenue": 1740000 } ] }
```
Errors: `400` `VALIDATION_ERROR` (any query parameter) · `401` · `403` (`customer`, `box_office`) · `503`

## `GET /admin/staff`
`admin` only. Staff and sales are analyst/admin data in the database roles and the app has no analyst login. Rows come from `v_staff_directory` joined to `v_org_hierarchy`, ordered by hierarchy path. No query parameters; any parameter is rejected.

Success `200`:
```json
{ "items": [ { "staffId": 2, "userId": null, "firstName": "Omar", "lastName": "Khan", "fullName": "Omar Khan",
  "email": "omar@seatrush.pk", "deptId": 1, "deptName": "Operations", "location": "Lahore", "hireDate": "2021-03-04",
  "managerId": 1, "managerName": "Sara Ali", "isActive": true, "level": 2, "hierarchyPath": "Sara Ali > Omar Khan" } ] }
```
`managerId` / `managerName` are `null` for top-level staff. `level` and `hierarchyPath` are `null` for staff not reachable from a top-level manager (a manager cycle).

Errors: `400` `VALIDATION_ERROR` (any query parameter) · `401` · `403` (not `admin`) · `503`

## `GET /admin/reports/daily-sales`
`admin` only. Rows from the materialized view `mv_daily_sales` (confirmed bookings per UTC day and event), newest day first. The view is refreshed by the database owner (`REFRESH MATERIALIZED VIEW mv_daily_sales`), not by the API. Query: `from`, `to` (optional, `YYYY-MM-DD`, inclusive, `from` must not be after `to`); any other parameter is rejected.

Success `200`:
```json
{ "from": "2027-01-01", "to": "2027-01-31",
  "items": [ { "saleDate": "2027-01-10", "eventId": 12, "title": "Qawwali Night", "category": "music",
    "confirmedBookings": 2, "ticketsSold": 4, "revenue": 16000 } ] }
```
`from` / `to` echo the filter (`null` when omitted).

Errors: `400` `VALIDATION_ERROR` (invalid date, `from` after `to`, unknown parameter) · `401` · `403` (not `admin`) · `503`

## Not implemented
- `POST /demo/bookings`: no such route (returns `404`); the unsafe concurrency modes it was meant for were never built.

### Under the hood (demo only)

`GET /demo/config` always answers `{ "enabled": boolean }`. With `DEMO_MODE=true` (not in production): `GET /demo/traces?ids=a,b` returns `{ "items": [trace] }` for ids taken from the `X-Demo-Trace` response header (at most 100; the last 500 requests are kept in memory), and `GET /demo/events/:eventId/state` (signed in) returns `{ "postgres": {...}, "mongo": {...}|null }`. Otherwise both return `404`.
- `GET /health`: no such route (returns `404`). Use `GET /events` as a liveness check.

---

## Contract rules
- Validate all input on the server. `POST /bookings`, `POST /bookings/{id}/pay`, both review `POST` routes and the `GET /reviews`, `GET /bookings`, `GET /organizer/events` and `GET /admin/*` queries reject unknown fields; register, login and the events search ignore them.
- Derive `userId`, `role`, creator IDs and timestamps from the token or the server, never from the body.
- Never trust a client-supplied ID to grant access: pay and cancel check ownership inside `confirm_booking()` / `cancel_booking()`; `GET /bookings/{id}`, review creation and the dashboard check it in the repository after loading the row.
- Booking correctness is decided by the database (locks and constraints), not by application checks.
- Use parameterized queries only. Never return stack traces or secrets.
- Hold duration (`HOLD_MINUTES`, default 10) and seat cap (`MAX_SEATS_PER_BOOKING`, default 6) come from configuration.

---

## Reusable prompt

```text
Draft a concise API contract from the SRD and current code.
For each required endpoint include method/path, purpose, auth/access rule, minimal request and success JSON, and expected errors.
Keep names, fields, and enums consistent with the SRD and data model.
Do not invent endpoints or fields; mark unknowns as [DECIDE].
If code exists, document the real behavior instead of silently redesigning it.
Output Markdown only.
Sources: docs/01_SRD.md, docs/03_DATA_MODEL.md, src/routes/
```
