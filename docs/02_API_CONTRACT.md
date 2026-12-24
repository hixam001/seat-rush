# API Contract: SeatRush MVP

> Document only endpoints used by the MVP. Keep examples aligned with the code.
> Status: Draft v0.1 (contract first; code not written yet)

Base path: `/api/v1` · Format: JSON · Auth: `Authorization: Bearer <JWT>` unless marked *public*.

## Error format (all endpoints)
```json
{ "error": { "code": "SEAT_UNAVAILABLE", "message": "One or more seats are no longer available." } }
```
Codes: `VALIDATION_ERROR` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 · `NOT_FOUND` 404 · `SEAT_UNAVAILABLE` 409 · `EVENT_NOT_ON_SALE` 409 · `HOLD_EXPIRED` 409 · `INVALID_STATE` 409 · `ALREADY_REVIEWED` 409 · `EMAIL_TAKEN` 409 · `RETRY_LATER` 503 · `DB_UNAVAILABLE` 503 · `INTERNAL` 500 (unexpected server error).

---

## `POST /auth/register` *(public)*
Create a customer account.

Request: `{ "email": "ayesha@example.com", "password": "S3cure-pass", "fullName": "Ayesha Khan", "city": "Lahore" }`

Success `201`: `{ "userId": 101, "email": "ayesha@example.com", "role": "customer" }`

Errors: `400` invalid input · `409` `EMAIL_TAKEN`

## `POST /auth/login` *(public)*
Request: `{ "email": "ayesha@example.com", "password": "S3cure-pass" }`

Success `200`: `{ "token": "<jwt>", "expiresIn": 3600, "user": { "userId": 101, "role": "customer" } }`

Errors: `400` invalid input · `401` wrong credentials

## `GET /events` *(public)*
Search the catalog (MongoDB). Query: `city`, `category`, `q` (text), `nearLat`, `nearLng`, `radiusKm`, `page` (default 1), `limit` (default 20, max 100).

Success `200`:
```json
{ "items": [ { "eventId": 12, "title": "Qawwali Night", "category": "music", "city": "Lahore",
  "venueName": "Gulberg Arena", "startsAt": "2027-02-14T19:00:00Z", "priceFrom": 2500, "ratingAvg": 4.6 } ],
  "page": 1, "total": 1 }
```
Errors: `400` invalid query. An empty result is `200` with `"items": []`.

## `GET /events/{eventId}` *(public)*
Event detail (MongoDB) plus live availability (PostgreSQL).

Success `200`:
```json
{ "eventId": 12, "title": "Qawwali Night", "description": "...", "category": "music", "tags": ["live","qawwali"],
  "venue": { "name": "Gulberg Arena", "city": "Lahore", "location": { "type": "Point", "coordinates": [74.35, 31.52] } },
  "startsAt": "2027-02-14T19:00:00Z", "lineup": [ { "name": "Ustad A", "slot": "20:00" } ], "attributes": { "ageLimit": 12 },
  "rating": { "avg": 4.6, "count": 31 }, "availability": { "available": 412, "held": 8, "sold": 580 } }
```
Errors: `404` event not found · `503` `DB_UNAVAILABLE` if PostgreSQL is down.

## `GET /events/{eventId}/seats`
Seat map (PostgreSQL). Query: `section`, `status` (default `available`), `limit` (default 200, max 1000). Auth required.

Success `200`: `{ "eventId": 12, "seats": [ { "seatId": 5501, "section": "A", "row": "C", "number": 14, "tier": "premium", "price": 4000, "status": "available" } ] }`

Errors: `401` · `404`

## `POST /bookings`
Hold seats for the caller. Send **either** `seatIds` **or** `quantity` (best-available), not both. Max 6 seats per booking. `userId` comes from the token.

Request: `{ "eventId": 12, "seatIds": [5501, 5502] }` or `{ "eventId": 12, "quantity": 2 }`

Success `201`:
```json
{ "bookingId": 70001, "status": "pending", "eventId": 12,
  "seats": [ { "seatId": 5501, "section": "A", "row": "C", "number": 14, "price": 4000 } ],
  "totalAmount": 8000, "expiresAt": "2027-01-10T12:10:00Z" }
```
Errors: `400` invalid input · `401` · `404` event not found · `409` `SEAT_UNAVAILABLE` / `EVENT_NOT_ON_SALE` · `503` `RETRY_LATER`

## `POST /bookings/{bookingId}/pay`
Simulated payment. Caller must own the booking.

Request: `{ "method": "card" }` (`card` | `wallet` | `cash`)

Success `200`: `{ "bookingId": 70001, "status": "confirmed", "paymentId": 88001, "confirmedAt": "2027-01-10T12:04:10Z" }`

Errors: `400` · `401` · `403` not owner · `404` · `409` `HOLD_EXPIRED` / `INVALID_STATE`

## `POST /bookings/{bookingId}/cancel`
Release seats. A confirmed booking gets its payment marked `refunded` (simulated).

Success `200`: `{ "bookingId": 70001, "status": "cancelled" }`

Errors: `401` · `403` · `404` · `409` `INVALID_STATE` (already cancelled/expired)

## `GET /bookings/{bookingId}`
Owner, `box_office` or `admin` only.

Success `200`: booking object as in `POST /bookings`, plus `status`, `payment` (nullable), `createdAt`, `confirmedAt`.

Errors: `401` · `403` · `404`

## `POST /events/{eventId}/reviews`
Requires a `confirmed` booking for the event (checked in PostgreSQL); stored in MongoDB.

Request: `{ "rating": 5, "title": "Unforgettable", "body": "Great sound and seating." }` (rating 1–5)

Success `201`: `{ "reviewId": "665f1c...", "eventId": 12, "rating": 5, "createdAt": "2027-02-15T09:00:00Z" }`

Errors: `400` · `401` · `403` no confirmed booking · `404` · `409` `ALREADY_REVIEWED`

## `GET /organizer/events/{eventId}/dashboard`
Event owner (`organizer`) or `admin`. Combines both databases.

Success `200`:
```json
{ "eventId": 12, "title": "Qawwali Night", "ticketsSold": 580, "seatsHeld": 8, "seatsAvailable": 412, "revenue": 1740000,
  "ratings": { "avg": 4.6, "count": 31 }, "recentReviews": [ { "rating": 5, "title": "Unforgettable", "createdAt": "..." } ],
  "sources": { "postgres": "ok", "mongo": "ok" } }
```
If MongoDB is unreachable: `200` with `"ratings": null`, `"recentReviews": []`, `"sources": { "postgres": "ok", "mongo": "unavailable" }`. If PostgreSQL is unreachable: `503`.

Errors: `401` · `403` not the owner · `404`

## `POST /demo/bookings` *(not implemented)*
Not implemented: there is no such route and `DEMO_MODE` is unused, so it returns `404`. Original design, kept for reference: runs a booking through a chosen concurrency strategy for the load-test demo. Never enabled in a normal run.

Request: `{ "eventId": 9001, "quantity": 1, "mode": "naive" }` — `mode`: `naive` | `index_only` | `locked` | `serializable`

Success `201`: same shape as `POST /bookings`. Errors: `409` `SEAT_UNAVAILABLE` · `500` expected for `naive`/`index_only` under contention (that is the demo) · `503` `RETRY_LATER` for `serializable` after retries are exhausted.

## `GET /health` *(not implemented)*
Not implemented: there is no such route. Original design, kept for reference: `200`: `{ "status": "ok", "postgres": "ok", "mongo": "ok" }` (each may be `"down"`; overall `503` if PostgreSQL is down).

---

## Contract rules
- Validate all input on the server (schema validation).
- Derive `userId`, `role`, creator IDs and timestamps from the token or the server, never from the body.
- Never trust a client-supplied ID to grant access; check ownership in the query.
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
