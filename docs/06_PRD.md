# PRD: SeatRush

> Status: v0.1 (MVP implemented; features not built are marked **not implemented**) · Owner: Hisham Ahmed · Course: Advanced Database Management Systems

## 1. Problem statement
Ticket sales have a hard consistency problem: when hundreds of buyers chase the same seats in the same second, a careless system sells one seat twice, loses payments, or slows to a crawl. Event data is also messy: a concert, a conference and a cricket match need different descriptive fields, and reviews and click activity arrive in large volumes. A single database style handles one of these needs well and the other badly.

SeatRush is a ticketing backend that uses **PostgreSQL** where correctness matters (seats, bookings, payments) and **MongoDB** where flexibility and volume matter (catalog, reviews, activity), and proves it can survive concurrent traffic on a single machine. It also serves as the coursework showcase for every lab topic.

**Target users:** event-goers, event organizers, and (for the course) the examiner and the student operating the demo.
**Unique value:** provably zero double-booking under load, with a side-by-side demonstration of what goes wrong without locking.

## 2. Goals and objectives (SMART)
| # | Goal | Target |
|---|---|---|
| G1 | Eliminate double-booking under contention | 0 duplicate active seats across at least 10 race runs of 200 clients vs 50 seats |
| G2 | Keep booking responsive under load on a dev laptop | p95 `POST /bookings` < 500 ms at 100 concurrent clients [DECIDE: confirm after first baseline] |
| G3 | Show measurable index benefit | At least 5 key queries (PostgreSQL) and 3 (MongoDB) with recorded before/after plans, each ≥ 5x fewer rows/documents examined or faster |
| G4 | Cover the course labs | 100% of Labs 1–13 exercise topics have a working query on `lab_practice` or the project schema |
| G5 | Keep the two databases consistent | 0 drift between PostgreSQL and MongoDB booking counts after the outbox drains |

## 3. Success metrics
1. Duplicate active seats after any run: **0**.
2. Booking success count equals seat capacity in sell-out runs (50 of 50).
3. Booking p95 latency and throughput recorded for the locked path (READ COMMITTED) and, in load scenario L4, for the booking function run under SERIALIZABLE directly in SQL (the API has no isolation switch).
4. Rows or documents examined, before vs after each index.
5. Outbox backlog after a run drains to 0 within 30 seconds.

## 4. Target personas
**Ayesha Khan, 22, university student, Lahore.** Buys concert tickets on her phone, often right when sales open. *Pain points:* seats vanish while she is paying; unclear if a payment went through. *Goals:* pick seats, hold them briefly, pay once, see a confirmed booking. *Technical proficiency:* moderate; uses apps, not APIs.

**Bilal Raza, 34, organizer at a mid-size promoter, Karachi.** Runs 3–4 events a month. *Pain points:* cannot see live sales and audience feedback in one place; worries about overselling. *Goals:* know revenue, seats sold and held, and ratings at a glance. *Technical proficiency:* moderate; wants a dashboard, not SQL.

## 5. Features and requirements

### P0 (must-have for MVP)

**F1. Accounts and roles.** *As a customer, I want to register and sign in so that my bookings are mine.*
- Passwords stored hashed; login returns a time-limited token.
- Role (`customer`, `organizer`, `admin`) comes from the token, never the request body.
- Wrong credentials return `401`.
- Metric: 100% of protected endpoints reject missing tokens.

**F2. Event search and detail.** *As a customer, I want to search events by city, category, text and distance so that I find what I want.*
- Filters combine; results paginate (default 20, max 100).
- Text search matches title, description, tags and lineup names.
- Distance search returns only events within the radius.
- Empty results return an empty list, not an error.
- Metric: search p95 < 200 ms on 150 catalog documents.

**F3. Seat availability.** *As a customer, I want to see which seats are free so that I can choose.*
- Only `available` seats listed by default; filter by section.
- Availability counts on the event page match the seat table.
- Metric: count mismatch = 0.

**F4. Safe booking with hold.** *As a customer, I want to hold seats for 10 minutes so that nobody takes them while I pay.*
- Booking accepts specific seats or a quantity (best available), max 6.
- Two simultaneous requests for one seat: exactly one succeeds.
- A failed request leaves no held seats or orphan rows.
- Holds expire automatically.
- Metric: G1.

**F5. Payment and confirmation.** *As a customer, I want to pay so that my booking is confirmed.*
- Only the owner can pay; only before expiry.
- Success marks booking `confirmed`, seats `sold`, payment `succeeded` atomically.
- Paying twice does not charge twice.
- Metric: seat, booking and payment statuses agree in 100% of checks.

**F6. Cancellation.** *As a customer, I want to cancel so that seats return to sale.*
- Owner only; seats become `available` immediately.
- A confirmed booking marks payment `refunded` (simulated).
- Cancelling twice returns `409`.

**F7. Organizer dashboard (cross-database).** *As an organizer, I want revenue and ratings in one view so that I can judge an event.*
- Revenue, sold, held, available from PostgreSQL; rating average and recent reviews from MongoDB.
- Only the owning organizer or admin can open it.
- If MongoDB is down, the page still returns PostgreSQL data and flags the gap.

**F8. Reviews.** *As an attendee, I want to review an event so that others know what to expect.*
- Requires a confirmed booking for that event.
- One review per user per event.
- Rating 1–5; the catalog's rating summary updates.

**F9. Audit trail and least privilege.** *As an admin, I want every sensitive change logged and roles limited so that misuse is traceable and contained.*
- Changes to bookings, payments and staff are logged with old and new values.
- Analyst role cannot read payments or password hashes.
- API login role cannot drop or alter tables.

**F10. Cross-database sync (outbox).** *As the system, I want PostgreSQL changes mirrored to MongoDB so that both stay consistent.*
- Every booking state change creates an outbox row in the same transaction.
- Worker retries on failure; applying the same message twice changes nothing.
- Backlog metric available.

**F11. Concurrency showcase.** *As the student operator, I want to run safe and unsafe booking modes side by side so that I can demonstrate the difference.*
- **Status: not implemented.** The API has a single (locked) booking path; no unsafe or alternative modes exist. There is no `/demo/bookings` route, and no `load:race` script (`DEMO_MODE` only turns on the read-only Under the hood views). Safe-path behavior is shown by `load:L1`, `load:L4`, `load:L5` and `load:verify` instead.

**F12. Lab practice datasets.** *As the student, I want the exact lab tables and collections available so that I can answer lab-style questions live.*
- `lab_practice` schema and database load from a script in under a minute.
- Every lab exercise has a verified PostgreSQL or mongosh version.

### P1 (should-have)
- **F13.** Staff directory with manager hierarchy, salary triggers and security view (Labs 1, 2, 6).
- **F14.** Materialized daily sales report with refresh and timing comparison (Labs 1, 4).
- **F15.** Hold-expiry sweeper running on a timer.
- **F16.** Faceted search counts (`$facet`) for category, city, price bucket.
- **F17.** Organizer event creation endpoint.

### P2 (nice-to-have)
- Waiting list; dynamic pricing; MongoDB time-series collection for activity logs; Redis seat-hold cache; CSV export for organizers.

### Web frontend
Added after the MVP (ADR-013).

| Screen | Hash route | API used |
|---|---|---|
| Register, sign in, profile, sign out | `#/register`, `#/sign-in`, `#/account` | `/auth/register`, `/auth/login`, `/auth/me`, `/auth/logout` |
| Event search | `#/events` | `GET /events` |
| Event detail | `#/events/{id}` | `GET /events/{id}` |
| Seat selection and hold | `#/events/{id}/book` | `GET /events/{id}/seats`, `POST /bookings` |
| My bookings, booking detail, pay, cancel | `#/bookings`, `#/bookings/{id}` | `GET /bookings`, `GET /bookings/{id}`, `POST .../pay`, `POST .../cancel` |
| Reviews (inside event detail) | `#/events/{id}` | `GET /reviews`, `POST /events/{id}/reviews`, `DELETE /reviews/{id}` |
| Organizer events and dashboard | `#/organizer`, `#/organizer/{id}` | `GET /organizer/events`, `.../dashboard` |
| Admin staff and daily sales | `#/admin` | `GET /admin/staff`, `GET /admin/reports/daily-sales` |
| Concurrency demo | `#/demo` | `POST /bookings`, seat map, `/auth/register`, `/auth/login` |

The `#/demo` screen races the real booking path from the browser (F11 safe side only; there is still no unsafe mode).

## 6. Explicitly out of scope
1. Real payment gateway or card data handling.
2. Email, SMS or push notifications (only a `notifications` collection).
3. Mobile apps (a web frontend ships; see "Web frontend" below).
4. Multi-city or multi-region deployment, sharding, read replicas.
5. Refund workflows, chargebacks, taxes, invoicing.
6. Dynamic pricing, promo codes, resale or transfer of tickets.
7. Seat-map drawing or graphical seat selection.
8. Social login or password reset by email.
9. Production hardening such as WAF, rate limiting at scale, penetration testing.

## 7. User scenarios

**S1: Ayesha books the last two good seats.**
Context: sales opened a minute ago. She signs in, searches "Qawwali" in Lahore, opens the event, lists available premium seats, and requests two. The system holds them for 10 minutes, she pays by card, and the booking turns `confirmed`. Edge cases: another buyer takes one seat first, so she gets `409` and no partial hold remains; she waits 11 minutes, payment returns `HOLD_EXPIRED` and the seats are available again.

**S2: Bilal checks sales and feedback.**
Context: two days before the event. He signs in as organizer and opens the dashboard for his event: 580 sold, 8 held, 412 available, revenue, average rating 4.6 from 31 reviews. Edge cases: MongoDB is down, so he still sees sales with a note that ratings are unavailable; he tries another organizer's event and gets `403`.

**S3: Demo day.**
Context: the examiner asks what happens under load. The operator runs `npm run load:prepare`, then `npm run load:L1` (concurrent bookings through the real `POST /bookings`; every seat sold at most once, the rest get `409`) and `npm run load:L5` (a provoked deadlock is detected and retried). `npm run load:verify` confirms zero duplicate active seats. An unsafe side-by-side run is not possible because no unsafe booking mode is implemented. The examiner then asks for a trigger, an index comparison and an aggregation from the labs, and the operator runs them directly in `psql` and `mongosh`. Edge cases: a lab query uses Oracle syntax, so the operator uses the prepared PostgreSQL equivalent.

## 8. Non-functional requirements
- **Performance:** targets in G2 on a developer laptop; compare relative improvements, not absolute numbers.
- **Security:** hashed passwords, signed tokens with expiry, parameterized queries, least-privilege database roles, secrets only in environment variables, no stack traces in responses.
- **Reliability:** a failed booking leaves no partial state; MongoDB outage degrades only Mongo-backed features; outbox delivery is at-least-once and idempotent.
- **Accessibility:** web screens are keyboard operable and axe-clean at 390, 768 and 1280 px; API errors are machine-readable and consistent.
- **Scalability:** single-node by design; known limits documented in `ARCHITECTURE.md`.
- **Maintainability:** every table, collection, endpoint and decision documented; one command to rebuild both databases.

## 9. Dependencies and constraints
- Node.js 20.19.0+ (required by the `mongodb` 7 driver), PostgreSQL 15+, MongoDB 6+ (a standalone server is enough; no MongoDB transaction is used; only lab exercise 13.5 needs a replica set).
- npm packages for the API, database drivers, auth, validation and load testing.
- Localhost only: all services share one machine.
- Examiner may phrase questions in Oracle syntax from the lab manuals; PostgreSQL is what runs.
- Course deadlines: project submission and viva dates [DECIDE].

## 10. Timeline
Dates depend on the submission deadline [DECIDE]; durations are working days from the start.
| Milestone | Duration | Contents |
|---|---|---|
| M0 Docs baseline | Done 2026-12-21 | This documentation set |
| M1 Database layer | 2 days | PostgreSQL schema, functions, triggers, views, roles, seed; MongoDB collections, indexes, seed |
| M2 API and sync | 2 days | Auth, events, booking, payment, reviews, dashboard, outbox worker |
| M3 Concurrency | 1 day | Demo modes, race scripts, verification queries, results recorded |
| M4 Lab practice | 2 days | `lab_practice` datasets, solved query files with PostgreSQL translations |
| M5 Rehearsal | 1 day | Full dry run, test plan results, report and handoff update |
| V1.0 | After M5 | P1 features if time allows |
