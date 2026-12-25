# CRUD operations on Seat Rush (PostgreSQL and MongoDB)

Every statement here is safe to run on your seeded database:

- **PostgreSQL:** each block is wrapped in `BEGIN; ... ROLLBACK;`, so nothing is saved. Change `ROLLBACK` to `COMMIT` to keep a change.
- **MongoDB:** the blocks only write documents marked with the test id `999999` (or `crud-demo`) and delete them at the end.

Connect (from the project folder):

```text
psql -h localhost -U postgres -d seatrush
mongosh "mongodb://localhost:27017/seatrush"
```

Copy a whole block at a time. In PostgreSQL, if a statement fails, type `ROLLBACK;` before going on.

## What you learnt, and where it shows up

| Lab | Topic (as taught) | In Seat Rush |
|---|---|---|
| 1 | Views, materialized views | `v_event_revenue`, `v_booking_details`, `mv_daily_sales` |
| 2 | Triggers, audit, business rules | audit, salary limit, sold-out and outbox triggers |
| 3, 4 | Indexes, execution plans | `uq_active_seat`, `idx_bookings_user_created`, `EXPLAIN` |
| 5 | Stored procedures | `book_seats`, `confirm_booking`, `cancel_booking` |
| 6 | Users, roles, GRANT/REVOKE | `seatrush_app`, `seatrush_analyst`, ... |
| 7, 8 | MongoDB basics, CRUD | the five collections |
| 9 | Embed or reference, `$lookup` | seats and timeline are embedded; `pgEventId` is a reference |
| 10, 11 | Aggregation, indexes, `explain()` | reports on reviews and snapshots, text and geo indexes |
| 12, 13 | Node.js driver, e-commerce, transactions | `src/`, outbox worker, booking transactions |

The labs use Oracle. The PostgreSQL spelling: `VARCHAR2` → `VARCHAR`, `NUMBER` → `INT`/`NUMERIC`, `SYSDATE` → `now()`, sequence `.NEXTVAL` → identity column with `RETURNING`, `RAISE_APPLICATION_ERROR` → `RAISE EXCEPTION`, procedure with `OUT` value → function called with `SELECT`.

---

# Part A: PostgreSQL

## A1. Users

```sql
BEGIN;
SET LOCAL search_path TO seatrush;
-- CREATE
INSERT INTO users (email, password_hash, full_name, city)
VALUES ('crud.demo@example.com', 'not-a-real-hash', 'Crud Demo', 'Lahore')
RETURNING user_id, role;
-- READ: filter, sort, limit, aggregate
SELECT user_id, full_name, city FROM users WHERE email = 'crud.demo@example.com';
SELECT user_id, full_name FROM users WHERE city = 'Lahore' AND role = 'customer' ORDER BY full_name LIMIT 5;
SELECT role, COUNT(*) FROM users GROUP BY role ORDER BY 2 DESC;
-- UPDATE
UPDATE users SET city = 'Karachi' WHERE email = 'crud.demo@example.com' RETURNING full_name, city;
-- DELETE (works only because this user has no bookings or events)
DELETE FROM users WHERE email = 'crud.demo@example.com' RETURNING user_id;
ROLLBACK;
```

## A2. Departments and staff (triggers from Lab 2)

```sql
BEGIN;
SET LOCAL search_path TO seatrush;
INSERT INTO departments (dept_name, budget, location) VALUES ('Crud Lab', 500000, 'Lahore') RETURNING dept_id \gset
INSERT INTO staff (first_name, last_name, email, dept_id, salary)
VALUES ('Test', 'Person', 'crud.staff@example.com', :dept_id, 100000) RETURNING staff_id \gset
-- READ with a join, and through a view
SELECT s.first_name, s.salary, d.dept_name FROM staff s JOIN departments d USING (dept_id) WHERE s.staff_id = :staff_id;
SELECT full_name, dept_name FROM v_staff_directory WHERE staff_id = :staff_id;
-- UPDATE (+20% is allowed)
UPDATE staff SET salary = 120000 WHERE staff_id = :staff_id;
UPDATE departments SET budget = budget + 1000 WHERE dept_id = :dept_id;
-- the triggers wrote these rows for you
SELECT old_salary, new_salary, changed_by FROM salary_history WHERE staff_id = :staff_id;
SELECT operation, row_pk FROM audit_log WHERE table_name = 'staff' AND row_pk = (:staff_id)::text ORDER BY audit_id;
-- DELETE: staff first, because a department with staff cannot be deleted
DELETE FROM staff WHERE staff_id = :staff_id;
DELETE FROM departments WHERE dept_id = :dept_id;
ROLLBACK;
```

This one is **meant to fail** (a raise over 30%):

```sql
BEGIN;
SET LOCAL search_path TO seatrush;
UPDATE staff SET salary = salary * 2 WHERE staff_id = 2;
ROLLBACK;
```

## A3. Venues, seats, events, event_seats

```sql
BEGIN;
SET LOCAL search_path TO seatrush;
INSERT INTO venues (name, city, capacity) VALUES ('Crud Hall', 'Lahore', 100) RETURNING venue_id \gset
INSERT INTO seats (venue_id, section, row_label, seat_number)
SELECT :venue_id, 'A', 'R1', g FROM generate_series(1, 5) g;
-- an event needs a user whose role is 'organizer' (a trigger checks it)
INSERT INTO events (venue_id, organizer_id, title, category, starts_at, status, base_price)
VALUES (:venue_id, 2, 'Crud Night', 'music', now() + INTERVAL '30 days', 'on_sale', 1500)
RETURNING event_id \gset
INSERT INTO event_seats (event_id, seat_id, price)
SELECT :event_id, seat_id, 1500 FROM seats WHERE venue_id = :venue_id;
-- READ
SELECT title, total_seats, seats_available, revenue FROM v_event_revenue WHERE event_id = :event_id;
SELECT seat_label, price FROM v_available_seats WHERE event_id = :event_id ORDER BY seat_label;
-- UPDATE
UPDATE venues SET capacity = 120 WHERE venue_id = :venue_id;
UPDATE seats SET tier = 'vip' WHERE venue_id = :venue_id AND seat_number = 1;
UPDATE events SET title = 'Crud Night (new date)', starts_at = starts_at + INTERVAL '1 day' WHERE event_id = :event_id;
UPDATE event_seats SET price = price * 1.10 WHERE event_id = :event_id;
-- DELETE, children before parents
DELETE FROM events WHERE event_id = :event_id;      -- its event_seats go too (CASCADE)
DELETE FROM venues WHERE venue_id = :venue_id;      -- its seats go too (CASCADE)
ROLLBACK;
```

## A4. Bookings, booking_items, payments (the main flow, Lab 5)

The app never does a plain `INSERT` into `bookings`. It calls functions that lock the seats first.

```sql
BEGIN;
SET LOCAL search_path TO seatrush;
-- pick an on-sale future event and two free seats; 4997 is the demo customer
SELECT es.event_id, (array_agg(es.seat_id ORDER BY es.seat_id))[1] AS seat1,
       (array_agg(es.seat_id ORDER BY es.seat_id))[2] AS seat2
FROM event_seats es JOIN events e USING (event_id)
WHERE e.status = 'on_sale' AND e.starts_at > now() AND es.status = 'available'
GROUP BY es.event_id HAVING COUNT(*) >= 2 ORDER BY es.event_id LIMIT 1 \gset
-- CREATE: hold the seats
SELECT book_seats(4997, :event_id, ARRAY[:seat1, :seat2]) AS booking_id \gset
-- READ
SELECT status, seat_count, total_amount, expires_at FROM v_booking_details WHERE booking_id = :booking_id;
SELECT seat_id, status, held_by FROM event_seats WHERE event_id = :event_id AND seat_id IN (:seat1, :seat2);
-- UPDATE: pay (creates the payment row, marks the seats sold)
SELECT confirm_booking(:booking_id, 4997, 'card');
SELECT status, payment_status, payment_amount FROM v_booking_details WHERE booking_id = :booking_id;
-- "DELETE": cancelling is an UPDATE of the status, so history is kept
SELECT cancel_booking(:booking_id, 4997);
SELECT status, payment_status FROM v_booking_details WHERE booking_id = :booking_id;
SELECT seat_id, is_active FROM booking_items WHERE booking_id = :booking_id;
-- what the triggers recorded
SELECT operation, new_data->>'status' AS status FROM audit_log
WHERE table_name = 'bookings' AND row_pk = (:booking_id)::text ORDER BY audit_id;
SELECT event_type FROM outbox WHERE aggregate_id = :booking_id ORDER BY outbox_id;
ROLLBACK;
```

Why no `DELETE FROM bookings`? A booking with a payment cannot be deleted (foreign key). One without a payment can, but its seats stay `held` in `event_seats`. Use `cancel_booking`.

## A5. audit_log, outbox, organizer_logins

```sql
BEGIN;
SET LOCAL search_path TO seatrush;
-- audit_log: written by triggers, you normally only read it
SELECT table_name, operation, COUNT(*) FROM audit_log GROUP BY table_name, operation ORDER BY 1, 2;
-- outbox: queue from PostgreSQL to MongoDB
INSERT INTO outbox (aggregate_type, aggregate_id, event_type, payload)
VALUES ('booking', 999999, 'booking.held', '{"demo": true}') RETURNING outbox_id \gset
SELECT event_type, payload->>'demo' AS demo, processed_at FROM outbox WHERE outbox_id = :outbox_id;
UPDATE outbox SET processed_at = now() WHERE outbox_id = :outbox_id;
DELETE FROM outbox WHERE outbox_id = :outbox_id;
-- organizer_logins: which database login sees which organizer's events
INSERT INTO organizer_logins (login_role, organizer_id) VALUES ('crud_org_login', 2);
SELECT * FROM organizer_logins WHERE login_role = 'crud_org_login';
UPDATE organizer_logins SET organizer_id = 3 WHERE login_role = 'crud_org_login';
DELETE FROM organizer_logins WHERE login_role = 'crud_org_login';
ROLLBACK;
```

## A6. Views, indexes, security (Labs 1, 3, 4, 6)

```sql
BEGIN;
SET LOCAL search_path TO seatrush;
-- view: create, read, drop
CREATE VIEW v_crud_lahore AS SELECT user_id, full_name, city FROM users WHERE city = 'Lahore' WITH CHECK OPTION;
SELECT COUNT(*) FROM v_crud_lahore;
UPDATE v_crud_lahore SET full_name = full_name WHERE user_id = 101;   -- updatable view
DROP VIEW v_crud_lahore;
-- materialized view: a stored copy, refreshed on demand
REFRESH MATERIALIZED VIEW mv_daily_sales;
SELECT sale_date, SUM(gross_revenue) FROM mv_daily_sales GROUP BY sale_date ORDER BY sale_date DESC LIMIT 5;
-- index and plan: compare the two plans
EXPLAIN ANALYZE SELECT * FROM users WHERE full_name = 'Ayesha Khan';
CREATE INDEX idx_crud_name ON users (full_name);
EXPLAIN ANALYZE SELECT * FROM users WHERE full_name = 'Ayesha Khan';
-- roles and privileges
CREATE ROLE crud_reader;
GRANT USAGE ON SCHEMA seatrush TO crud_reader;
GRANT SELECT ON venues TO crud_reader;
SET LOCAL ROLE crud_reader;
SELECT COUNT(*) FROM venues;      -- allowed
RESET ROLE;
REVOKE SELECT ON venues FROM crud_reader;
ROLLBACK;                         -- the role, index and view disappear
```

---

# Part B: MongoDB

Each collection has a `$jsonSchema` validator, so an insert with a missing or wrong-typed required field is rejected. PostgreSQL ids are stored as `pgEventId`, `pgUserId`, `pgBookingId`.

## B1. event_catalog (flexible schema, text and geo search)

```js
// CREATE
db.event_catalog.insertOne({
  pgEventId: 999999, title: "Crud Night", description: "A test event", category: "music",
  tags: ["live", "test"], city: "Lahore",
  venue: { pgVenueId: 999999, name: "Crud Hall", location: { type: "Point", coordinates: [74.34, 31.52] } },
  startsAt: new Date("2027-03-01T18:00:00Z"), lineup: [{ name: "Test Band", slot: "19:00" }],
  attributes: { ageLimit: 12 }, priceFrom: 1500, status: "draft", updatedAt: new Date()
})
// READ
db.event_catalog.findOne({ pgEventId: 999999 })
db.event_catalog.find({ city: "Lahore", category: "music" }, { _id: 0, title: 1, startsAt: 1 }).sort({ startsAt: 1 }).limit(5)
db.event_catalog.find({ priceFrom: { $gte: 1000, $lte: 2000 }, $or: [{ city: "Lahore" }, { city: "Karachi" }] }).limit(3)
db.event_catalog.find({ tags: { $all: ["live", "test"] } }, { _id: 0, title: 1 })
db.event_catalog.find({ $text: { $search: "sufi" } }, { _id: 0, title: 1 }).limit(3)
db.event_catalog.find({ "venue.location": { $near: { $geometry: { type: "Point", coordinates: [74.34, 31.52] }, $maxDistance: 20000 } } }, { _id: 0, title: 1 }).limit(3)
// UPDATE
db.event_catalog.updateOne({ pgEventId: 999999 }, { $set: { status: "on_sale", "attributes.dressCode": "casual", updatedAt: new Date() } })
db.event_catalog.updateOne({ pgEventId: 999999 }, { $push: { lineup: { name: "Second Act", slot: "20:00" } } })
db.event_catalog.updateOne({ pgEventId: 999999, "lineup.name": "Test Band" }, { $set: { "lineup.$.slot": "19:30" } })
db.event_catalog.updateOne({ pgEventId: 999999 }, { $addToSet: { tags: "outdoor" } })
db.event_catalog.updateOne({ pgEventId: 999999 }, { $pull: { tags: "test" } })
db.event_catalog.updateOne({ pgEventId: 999999 }, { $inc: { priceFrom: 100 } })
db.event_catalog.updateOne({ pgEventId: 999999 }, { $unset: { "attributes.ageLimit": "" } })
// DELETE
db.event_catalog.deleteOne({ pgEventId: 999999 })
```

## B2. reviews (CRUD the app really uses, including admin delete)

```js
// CREATE (one review per user per event: a unique index enforces it)
db.reviews.insertMany([
  { pgEventId: 999999, pgUserId: 999999, userName: "Crud Demo", rating: 5, title: "Great", body: "Loved it", helpfulVotes: 0, replies: [], createdAt: new Date() },
  { pgEventId: 999999, pgUserId: 999998, userName: "Second Demo", rating: 2, createdAt: new Date() }
])
// READ
db.reviews.find({ pgEventId: 999999 }).sort({ createdAt: -1 })
db.reviews.countDocuments({ pgEventId: 999999, rating: { $gte: 4 } })
db.reviews.aggregate([
  { $match: { pgEventId: 999999 } },
  { $group: { _id: "$pgEventId", average: { $avg: "$rating" }, total: { $sum: 1 } } }
])
// UPDATE
db.reviews.updateOne({ pgEventId: 999999, pgUserId: 999999 }, { $set: { rating: 4 }, $inc: { helpfulVotes: 1 } })
db.reviews.updateOne({ pgEventId: 999999, pgUserId: 999999 }, { $push: { replies: { by: "organizer", text: "Thank you", at: new Date() } } })
db.reviews.updateMany({ pgEventId: 999999 }, { $set: { title: "Test review" } })
// DELETE
db.reviews.deleteOne({ pgEventId: 999999, pgUserId: 999998 })
db.reviews.deleteMany({ pgEventId: 999999 })
```

## B3. booking_snapshots (embedded documents, Lab 9)

In the app, the outbox worker writes these. One document holds the user, event, seats and timeline, so no joins are needed.

```js
db.booking_snapshots.insertOne({
  pgBookingId: 999999, pgEventId: 999999, user: { pgUserId: 999999, name: "Crud Demo" },
  event: { title: "Crud Night", startsAt: new Date("2027-03-01") },
  seats: [{ seatId: 1, label: "A-R1-1", price: 1500 }, { seatId: 2, label: "A-R1-2", price: 1500 }],
  total: 3000, status: "pending", timeline: [{ outboxId: 999999, type: "booking.held", at: new Date() }], createdAt: new Date()
})
db.booking_snapshots.findOne({ pgBookingId: 999999 })
db.booking_snapshots.find({ "seats.label": "A-R1-1", pgEventId: 999999 }, { _id: 0, status: 1, "user.name": 1 })
db.booking_snapshots.updateOne({ pgBookingId: 999999 }, {
  $set: { status: "confirmed" },
  $push: { timeline: { outboxId: 1000000, type: "booking.confirmed", at: new Date() } }
})
db.booking_snapshots.aggregate([
  { $match: { pgBookingId: 999999 } }, { $unwind: "$seats" },
  { $group: { _id: "$pgEventId", tickets: { $sum: 1 }, revenue: { $sum: "$seats.price" } } }
])
db.booking_snapshots.deleteOne({ pgBookingId: 999999 })
```

## B4. notifications

```js
db.notifications.insertOne({ pgUserId: 999999, type: "booking", message: "Your seats are held", read: false, createdAt: new Date() })
db.notifications.find({ pgUserId: 999999, read: false }).sort({ createdAt: -1 })
db.notifications.updateMany({ pgUserId: 999999, read: false }, { $set: { read: true } })
// upsert: update if it exists, otherwise create
db.notifications.updateOne(
  { pgUserId: 999999, type: "reminder" },
  { $set: { message: "Event is tomorrow", read: false }, $setOnInsert: { createdAt: new Date() } },
  { upsert: true }
)
db.notifications.deleteMany({ pgUserId: 999999 })
```

## B5. activity_logs (TTL: documents expire after 30 days)

```js
db.activity_logs.insertOne({ ts: new Date(), sessionId: "crud-demo", type: "view_event", pgEventId: 999999, meta: { from: "guide" } })
db.activity_logs.insertMany([
  { ts: new Date(), sessionId: "crud-demo", type: "search", meta: { q: "sufi" } },
  { ts: new Date(), sessionId: "crud-demo", type: "seat_hold", pgEventId: 999999 }
])
db.activity_logs.find({ pgEventId: 999999 }).sort({ ts: -1 })
db.activity_logs.updateOne({ sessionId: "crud-demo", type: "search" }, { $set: { "meta.results": 3 } })
db.activity_logs.aggregate([{ $group: { _id: "$type", n: { $sum: 1 } } }, { $sort: { n: -1 } }])
// there is no index on sessionId, so these two scan the whole collection and take a moment
db.activity_logs.find({ sessionId: "crud-demo" })
db.activity_logs.deleteMany({ sessionId: "crud-demo" })
```

## B6. Join, facet and explain (Labs 9, 10, 11)

```js
db.event_catalog.aggregate([
  { $match: { city: "Lahore" } }, { $limit: 3 },
  { $lookup: { from: "reviews", localField: "pgEventId", foreignField: "pgEventId", as: "reviews" } },
  { $project: { _id: 0, title: 1, reviewCount: { $size: "$reviews" }, average: { $avg: "$reviews.rating" } } }
])
db.reviews.aggregate([{ $facet: {
  byRating: [{ $group: { _id: "$rating", n: { $sum: 1 } } }, { $sort: { _id: 1 } }],
  newest: [{ $sort: { createdAt: -1 } }, { $limit: 3 }, { $project: { _id: 0, userName: 1, rating: 1 } }]
} }])
db.reviews.find({ pgEventId: 1 }).explain("executionStats").executionStats   // IXSCAN: few docs examined
db.event_catalog.getIndexes()
```

## How the two databases relate

PostgreSQL is the source of truth. A booking change writes an `outbox` row in the same transaction, and the worker copies it into MongoDB. Editing a booking snapshot or event by hand in MongoDB does **not** change PostgreSQL, and the app may overwrite your edit.
