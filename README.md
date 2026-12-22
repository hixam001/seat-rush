# SeatRush

**Every seat. Every second. Zero double-bookings.**

SeatRush is an event-ticketing backend built for the *Advanced Database Management Systems* course. It uses **PostgreSQL** for seats, bookings and payments (where correctness matters) and **MongoDB** for the event catalog, reviews, activity logs and booking snapshots (where flexibility and volume matter). It can be load-tested on localhost, including a side-by-side demonstration of what goes wrong without proper locking.

> **Status: design baseline.** Documentation is complete (v0.1). No application code, SQL or tests exist yet. See `HANDOFF.md` for what to build next.

## Highlights
- Seat holds with expiry; booking, payment and cancellation as atomic database functions
- Four concurrency modes to demo: `naive`, `index_only`, `locked`, `serializable`
- Transactional outbox keeps MongoDB in sync with PostgreSQL
- Triggers, views, materialized views, partitioned audit log, least-privilege roles (PostgreSQL)
- Embedded and referenced documents, aggregation, text and geo search, indexes (MongoDB)
- `lab_practice` schema and database so any lab query runs as written

## Documentation
| Doc | Purpose |
|---|---|
| [`docs/01_SRD.md`](docs/01_SRD.md) | Scope, users, workflow, acceptance check |
| [`docs/02_API_CONTRACT.md`](docs/02_API_CONTRACT.md) | Endpoints, errors, rules |
| [`docs/03_DATA_MODEL.md`](docs/03_DATA_MODEL.md) | PostgreSQL tables and MongoDB collections |
| [`docs/04_TEST_PLAN.md`](docs/04_TEST_PLAN.md) | Critical tests and pre-demo checklist |
| [`docs/05_APP_FLOW.md`](docs/05_APP_FLOW.md) | Flows, navigation map, interface inventory, decision points |
| [`docs/06_PRD.md`](docs/06_PRD.md) | Problem, goals, personas, features, scenarios, timeline |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Components, booking sequence, concurrency, consistency, failure modes |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture decision records and open decisions |
| [`docs/LOAD_TEST_PLAN.md`](docs/LOAD_TEST_PLAN.md) | Concurrency scenarios and verification queries |
| [`docs/LAB_MAPPING.md`](docs/LAB_MAPPING.md) | Labs 1–13 mapped to features; Oracle to PostgreSQL cheat sheet |
| [`docs/SETUP.md`](docs/SETUP.md) | Local environment setup and troubleshooting |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Security controls and known gaps |
| [`CHANGELOG.md`](CHANGELOG.md) | Version history |
| [`HANDOFF.md`](HANDOFF.md) | Current state, next steps, open questions |

## Planned quick start
```bash
cp .env.example .env && npm install
npm run db:setup && npm run db:seed
npm run dev          # API on :3000
npm run worker       # outbox worker
```
Scripts above are planned and do not exist yet.

## Tech stack
Node.js 20 · Express · PostgreSQL 15+ (`pg`) · MongoDB 6+ replica set (`mongodb` driver) · JWT + bcrypt · autocannon and custom Node load scripts.

## Conventions
IDs from PostgreSQL are the source of truth; MongoDB documents reference them as `pgEventId`, `pgUserId`, `pgBookingId`. Unknowns are marked `[DECIDE]` in the docs.
