# Data Model: SeatRush MVP

> Shared field reference. Add fields only when a feature needs them.
> Status: v0.1, matches `db/postgres/schema.sql` and `db/mongo/collections.js` · PostgreSQL schema `seatrush` · MongoDB database `seatrush`

## Ownership rule
| Data | Lives in | Why |
|---|---|---|
| Users, seats, bookings, payments, staff, audit | PostgreSQL | Strong consistency, constraints, transactions |
| Event catalog details, reviews, activity logs, booking snapshots, notifications | MongoDB | Flexible shape, embedded data, high volume |
| Link between the two | `pgEventId`, `pgUserId`, `pgBookingId` fields in Mongo | PostgreSQL IDs are the source of truth |

---

# PostgreSQL

## `users`
| Field | Type | Notes |
|---|---|---|
| `user_id` | int identity PK | |
| `email` | varchar(100) unique | Required |
| `password_hash` | text | bcrypt; never returned |
| `full_name` | varchar(100) | |
| `role` | varchar(20) | `customer`, `organizer`, `box_office`, `admin` |
| `city` | varchar(50) | |
| `created_at` | timestamptz | Server default `now()` |

## `departments` / `staff` / `salary_history` (company staff; lab-compatible)
| Table | Key fields | Notes |
|---|---|---|
| `departments` | `dept_id` PK, `dept_name` unique, `budget` numeric(12,2), `location` | |
| `staff` | `staff_id` PK, `user_id` FK null, `first_name`, `last_name`, `email` unique, `dept_id` FK, `salary` numeric(10,2) > 0, `hire_date`, `manager_id` FK → `staff` (self), `is_active` | Hierarchy for recursive views |
| `salary_history` | `history_id` PK, `staff_id` FK, `old_salary`, `new_salary`, `changed_by`, `changed_at` | Filled by trigger |

## `venues` and `seats`
| Field | Type | Notes |
|---|---|---|
| `venues.venue_id` | int identity PK | |
| `venues.name`, `city`, `address` | varchar | |
| `venues.capacity` | int | > 0 |
| `venues.lat`, `lng` | numeric(9,6) | Mirrored into Mongo as GeoJSON |
| `seats.seat_id` | int identity PK | |
| `seats.venue_id` | int FK | |
| `seats.section`, `row_label`, `seat_number` | varchar / varchar / int | Unique together per venue |
| `seats.tier` | varchar(10) | `standard`, `premium`, `vip` |

## `events`
| Field | Type | Notes |
|---|---|---|
| `event_id` | int identity PK | |
| `venue_id` | int FK | |
| `organizer_id` | int FK → `users` | Must have role `organizer` |
| `title` | varchar(150) | |
| `category` | varchar(30) | |
| `starts_at` | timestamptz | |
| `status` | varchar(15) | `draft`, `on_sale`, `sold_out`, `cancelled`, `completed` |
| `base_price` | numeric(10,2) | |
| `created_at` | timestamptz | |

## `event_seats` (the contested table)
| Field | Type | Notes |
|---|---|---|
| `event_id`, `seat_id` | int, int | Composite PK; FKs to `events`, `seats` |
| `price` | numeric(10,2) | Tier-based |
| `status` | varchar(10) | `available`, `held`, `sold` |
| `held_by` | int FK null | User holding the seat |
| `held_until` | timestamptz null | Hold expiry |

## `bookings`, `booking_items`, `payments`
| Field | Type | Notes |
|---|---|---|
| `bookings.booking_id` | bigint identity PK | |
| `bookings.user_id`, `event_id` | int FKs | `user_id` from token only |
| `bookings.status` | varchar(10) | `pending`, `confirmed`, `cancelled`, `expired` |
| `bookings.total_amount` | numeric(12,2) | Computed in the function |
| `bookings.created_at`, `expires_at`, `confirmed_at` | timestamptz | |
| `booking_items.item_id` | bigint identity PK | |
| `booking_items.booking_id` | bigint FK | |
| `booking_items.event_id`, `seat_id` | int, int | Composite FK → `event_seats` |
| `booking_items.price` | numeric(10,2) | |
| `booking_items.is_active` | boolean | `false` after cancel/expire |
| `payments.payment_id` | bigint identity PK | |
| `payments.booking_id` | bigint FK | |
| `payments.amount`, `method`, `status`, `provider_ref`, `created_at` | | `method`: `card`, `wallet`, `cash`; `status`: `initiated`, `succeeded`, `failed`, `refunded` |

**Safety net:** partial unique index `uq_active_seat` on `booking_items (event_id, seat_id) WHERE is_active`. It is always present; no script drops it.

## `audit_log` (partitioned) and `outbox`
| Field | Type | Notes |
|---|---|---|
| `audit_log.audit_id` | bigint identity | PK is `(audit_id, changed_at)`; partitioned by `RANGE (changed_at)`, monthly |
| `audit_log.table_name`, `operation`, `row_pk` | text | `operation`: `INSERT`/`UPDATE`/`DELETE` |
| `audit_log.old_data`, `new_data` | jsonb | |
| `audit_log.changed_by`, `changed_at` | text, timestamptz | |
| `outbox.outbox_id` | bigint identity PK | Ordering key |
| `outbox.aggregate_type`, `aggregate_id` | text, bigint | e.g. `booking`, 70001 |
| `outbox.event_type` | text | `booking.held`, `booking.confirmed`, `booking.cancelled`, `booking.expired` (written by trigger `trg_bookings_outbox`), `review.created` (written by the API after a review insert) |
| `outbox.payload` | jsonb | Snapshot needed by Mongo. The worker applies `booking.*` rows to `booking_snapshots`/`notifications` and only marks `review.created` rows processed |
| `outbox.created_at`, `processed_at` | timestamptz | `processed_at IS NULL` = pending |

## Views, functions, triggers
- **Views:** `v_event_revenue`, `v_available_seats` (both limited to the caller's own events for organizer logins, through `v_organizer_scope` and table `organizer_logins`; see docs/SECURITY.md), `v_staff_directory` (no salary), `v_org_hierarchy` (recursive), `v_booking_details`. **Materialized:** `mv_daily_sales`.
- **`organizer_logins`:** `login_role` (name, PK) → `organizer_id` (FK `users.user_id`, cascade). It maps a database login to the organizer whose rows it may see.
- **Functions/procedures:** `book_seats`, `book_best_available`, `confirm_booking`, `cancel_booking`, `release_expired_holds`.
- **Triggers:** `fn_audit` on `bookings`, `payments`, `staff`; `fn_salary_validate` and `fn_salary_history` on `staff`; `fn_event_sold_out` on `event_seats`; `fn_outbox_booking` on `bookings` (`trg_bookings_outbox`); `fn_validate_event_organizer` on `events` and `users` (event organizer must have role `organizer`).
- **Database roles:** `seatrush_app` (API login), `seatrush_admin`, `seatrush_organizer`, `seatrush_boxoffice`, `seatrush_analyst`.

## Key indexes
`event_seats (event_id, status)` · `bookings (user_id, created_at DESC)` · `bookings (event_id, status)` · `bookings (expires_at) WHERE status = 'pending'` · `booking_items (booking_id)` · `payments (booking_id)` · `staff (dept_id)`, `staff (manager_id)` · `LOWER(users.email)` unique · `outbox (outbox_id) WHERE processed_at IS NULL` · `events (status, starts_at)`.

---

# MongoDB (`seatrush`)

## `event_catalog`
Embedded, flexible event description. One document per PostgreSQL event.
```json
{ "_id": "ObjectId", "pgEventId": 12, "title": "Qawwali Night", "description": "...", "category": "music",
  "tags": ["live","qawwali"], "city": "Lahore",
  "venue": { "pgVenueId": 3, "name": "Gulberg Arena", "location": { "type": "Point", "coordinates": [74.35, 31.52] } },
  "startsAt": "ISODate", "lineup": [ { "name": "Ustad A", "slot": "20:00" } ],
  "attributes": { "ageLimit": 12, "dressCode": "traditional" }, "media": [ { "type": "poster", "url": "..." } ],
  "priceFrom": 2500, "rating": { "avg": 4.6, "count": 31 }, "status": "on_sale", "updatedAt": "ISODate" }
```
`attributes` intentionally differs by category (flexible schema). Indexes: unique `pgEventId`; `2dsphere` on `venue.location`; text on `title`, `description`, `tags`, `lineup.name`; `{ city:1, category:1, startsAt:1 }`; `{ category:1, startsAt:1 }`; `{ startsAt:1, pgEventId:1 }`. Written by `db:seed`; afterwards only `rating` is updated (on review create and delete), so other PostgreSQL changes such as event status are not synced. The rating refresh also keeps two internal counters that the API does not return: `ratingSeq` (number of the latest refresh started) and `ratingVersion` (number of the refresh that wrote `rating`), so an older refresh cannot overwrite a newer one.

## `reviews`
| Field | Notes |
|---|---|
| `pgEventId`, `pgUserId` | Numbers; one review per pair (required) |
| `pgBookingId` | Booking the review was written for; set by the API, absent on seeded reviews; one review per booking |
| `userName` | Copied for display (required) |
| `rating` | Integer 1–5 (required) |
| `title`, `body` | Optional; max 150 and 5000 characters |
| `replies[]` | Embedded `{ by, text, at }` (organizer replies) |
| `helpfulVotes`, `createdAt` | |

Indexes: unique `{ pgEventId:1, pgUserId:1 }`; `{ pgEventId:1, createdAt:-1 }`; `{ pgEventId:1, rating:1 }`; `{ pgBookingId:1 }` (duplicate-review check); `{ pgEventId:1, createdAt:-1, _id:-1 }`, `{ pgUserId:1, createdAt:-1, _id:-1 }` and `{ createdAt:-1, _id:-1 }` (sort-free `GET /reviews` and dashboard recent reviews, see docs/PERFORMANCE.md).

## `activity_logs`
`{ ts, sessionId, pgUserId?, type, pgEventId?, meta{} }` with `type` in `view_event`, `search`, `seat_hold`, `checkout_start`, `booking_confirmed`. Append-only, high volume. Indexes: `{ ts:-1 }`; `{ pgEventId:1, type:1, ts:-1 }`; TTL on `ts` (30 days, `expireAfterSeconds` on the `ts` index). Only `db:seed` writes this collection; the API does not log activity.

## `booking_snapshots`
Denormalized copy written by the outbox worker.
```json
{ "pgBookingId": 70001, "pgEventId": 12, "user": { "pgUserId": 101, "name": "Ayesha Khan" },
  "event": { "title": "Qawwali Night", "startsAt": "ISODate" },
  "seats": [ { "seatId": 5501, "label": "A-C-14", "price": 4000 } ], "total": 8000, "status": "confirmed",
  "timeline": [ { "outboxId": 123, "type": "booking.held", "at": "ISODate" }, { "outboxId": 130, "type": "booking.confirmed", "at": "ISODate" } ],
  "createdAt": "ISODate" }
```
Indexes: unique `pgBookingId`; `{ pgEventId:1, status:1 }`; `{ "user.pgUserId":1, createdAt:-1 }`. `timeline[].outboxId` makes writes idempotent.

## `notifications`
`{ pgUserId, type, message, read, createdAt }` are required. Documents written by the outbox worker for `booking.confirmed` also carry `outboxId` and `pgBookingId`, with `type: "booking.confirmed"`; the upsert on `{ pgUserId, outboxId }` keeps replays idempotent. Index `{ pgUserId:1, read:1, createdAt:-1 }`.

---

# Practice datasets (`lab_practice`)
PostgreSQL schema `lab_practice` and MongoDB database `lab_practice` hold the lab tables and collections exactly as the labs name them. See `docs/LAB_MAPPING.md`.

# Seed volumes (`db:seed`)
PostgreSQL: 12 venues, 150 events, ~150,000 `event_seats`, 5,000 users, 50,000 bookings, ~100,000 booking items, ~45,000 payments, 6 departments, 40 staff. MongoDB: 150 catalog docs, 20,000 reviews, 500,000 activity logs, 50,000 snapshots, 20,000 notifications. Seed data uses fictional venues and people.

## Rules
- Users can read or cancel only their own bookings (`bookings.user_id = token user`).
- Only the owning organizer (or admin) can read an event dashboard.
- `event_seats.status` changes only through the booking functions, never by direct `UPDATE` from the API role.
- Seat status, booking status and payment status must agree (checked by the consistency queries in `LOAD_TEST_PLAN.md`).
- Server generates IDs, timestamps and totals.
- PostgreSQL is authoritative; Mongo copies may lag but must converge.

---

## Reusable prompt

```text
Create a compact data model from the SRD and API contract.
For each entity include field/type, required or allowed values, relationships, and important validation/access rules.
Match the API contract exactly and flag contradictions instead of guessing.
Avoid speculative fields and premature complexity; model only the MVP workflow.
Use the selected database's terminology when known.
Output Markdown only.
Sources: docs/01_SRD.md, docs/02_API_CONTRACT.md, PostgreSQL + MongoDB
```
