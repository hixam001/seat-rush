# SRD: SeatRush MVP

> Keep this short. Update it only when the build scope changes.
> Status: Draft v0.1 (design baseline, no code yet)

## Goal
Let customers book event seats without double-booking, even when hundreds of people try at once, using **PostgreSQL** for transactional data and **MongoDB** for flexible, high-volume data. The same project doubles as a coursework showcase: every lab topic (views, triggers, indexes, procedures, roles, MongoDB CRUD/aggregation/indexing/driver) must be demonstrable on it, and the full system must be load-testable on localhost.

## Users
- **Customer:** browses events, books and pays for seats, cancels, leaves a review.
- **Organizer:** views a sales and ratings dashboard for their own events.
- **Admin:** full access; used for demos and database administration.
- **Box office (staff):** read-only lookup of bookings. [DECIDE] whether to implement beyond the DB role.

## MVP workflow
1. Customer registers or signs in.
2. Customer searches events (MongoDB catalog) and opens one.
3. Customer views available seats (PostgreSQL).
4. Customer books seats; seats are held for 10 minutes.
5. Customer pays; booking becomes `confirmed`, seats become `sold`.
6. Booking is mirrored to MongoDB by the outbox worker.
7. Customer reviews the event (MongoDB).
8. Organizer opens the dashboard (revenue from PostgreSQL + ratings from MongoDB).

## Must-have
- Authentication (JWT) and role/ownership access checks
- Event search and detail (MongoDB), seat availability and booking (PostgreSQL)
- Booking statuses: `pending`, `confirmed`, `cancelled`, `expired`
- Seat statuses: `available`, `held`, `sold`
- **No double-booking under concurrent load** (row-level locking in a transaction)
- Audit trail via triggers; least-privilege database roles
- Outbox-based PostgreSQL to MongoDB sync
- Reproducible concurrency demo (naive vs safe booking) runnable on localhost
- `lab_practice` schema (PostgreSQL) and database (MongoDB) so any lab query runs as written
- Consistent JSON errors; clear 4xx for expected failures, no stack traces

## Not in MVP
Web UI, real payment gateway, email/SMS, organizer event-creation endpoint (events are seeded), waiting lists, dynamic pricing, refunds beyond a simulated status change, horizontal scaling, Redis.

## Acceptance check
1. A customer can register, book seats, pay, and see a `confirmed` booking.
2. With 200 concurrent clients competing for 50 seats, **exactly 50** bookings succeed, 150 receive `409`, and no seat is assigned twice.
3. Another customer cannot read or cancel that booking; an organizer cannot open another organizer's dashboard.
4. After the outbox drains, PostgreSQL and MongoDB booking counts for the event match.
5. Every lab exercise has a working query against `lab_practice` (PostgreSQL syntax).

## Build notes
Node.js + Express API; PostgreSQL (source of truth for bookings and money); MongoDB (catalog, reviews, activity logs, booking snapshots, notifications); MongoDB must run as a replica set (Atlas or local single-node) to allow transactions. Load tests: custom Node scripts plus autocannon. Detail in `ARCHITECTURE.md`.

---

## Reusable prompt

```text
Create or update a concise SRD from the project context and existing files.
Include: goal, users, main workflow, must-have features, out-of-scope items, and one acceptance check.
Focus on one complete end-to-end workflow we can build in the workshop.
Do not invent requirements or technologies; mark unknowns as [DECIDE].
If an SRD already exists, update it rather than creating a duplicate.
Output Markdown only.
Project: SeatRush. Event ticketing on PostgreSQL + MongoDB with a concurrency showcase.
```
