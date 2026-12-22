# Test Plan: SeatRush MVP

> Test the main user journey and highest-risk failure cases. Keep it small.
> Status: Draft v0.1. **No test has been run yet.** Update the Result column only after an actual run.

## Critical tests

| ID | Scenario | Expected result | Result |
|---|---|---|---|
| T1 | Customer registers, logs in, books 2 seats, pays | Booking `confirmed`; seats `sold`; payment `succeeded` | Not run |
| T2 | Two customers book the same seat at once | Exactly one `201`, the other `409 SEAT_UNAVAILABLE` | Not run |
| T3 | 200 clients compete for 50 seats (`locked`) | Exactly 50 succeed; 150 get `409`; zero duplicate active seats | Not run |
| T4 | Signed-out request to a protected endpoint | `401` | Not run |
| T5 | Customer B reads or cancels Customer A's booking | `403` | Not run |
| T6 | Empty body, 0 seats, 7 seats, bad rating, unknown mode | `400 VALIDATION_ERROR` | Not run |
| T7 | Pay after the hold expired | `409 HOLD_EXPIRED`; seats back to `available` after sweep | Not run |
| T8 | MongoDB stopped, then request dashboard | `200` with `ratings: null` and `sources.mongo = "unavailable"` | Not run |
| T9 | Outbox worker restarted mid-run | No lost or duplicated snapshots; counts match | Not run |
| T10 | Organizer opens another organizer's dashboard | `403` | Not run |

## Database-level tests
| ID | Scenario | Expected result |
|---|---|---|
| D1 | Update `staff.salary` | Row in `salary_history` and `audit_log` |
| D2 | Raise salary by more than the allowed percent | Trigger raises an exception |
| D3 | `SET ROLE seatrush_analyst; SELECT * FROM payments;` | Permission denied; sales view readable |
| D4 | Last available seat sold | `events.status` becomes `sold_out` via trigger |
| D5 | Insert duplicate active `(event_id, seat_id)` | Unique violation |
| D6 | `EXPLAIN ANALYZE` key queries before and after indexes | Plan changes from Seq Scan to Index/Bitmap scan; timings recorded |
| D7 | Mongo `explain("executionStats")` before and after indexes | COLLSCAN becomes IXSCAN; `totalDocsExamined` drops |

## Load and concurrency tests
Defined in `docs/LOAD_TEST_PLAN.md` (L1–L8). A load test counts as passed only when its verification SQL and Mongo queries return the expected values.

## Before demo
- [ ] Run the sign-in to confirmed-booking workflow end to end.
- [ ] Re-run the 200-vs-50 race and verify with SQL (no duplicates, 50 sold).
- [ ] Test one invalid input and one unauthorized request.
- [ ] Stop MongoDB and confirm graceful degradation, then restart it.
- [ ] Confirm outbox backlog is zero and PostgreSQL vs MongoDB counts match.
- [ ] Confirm `lab_practice` queries run in `psql` and `mongosh`.
- [ ] Confirm `DEMO_MODE=false` for the normal run and no secrets are committed.

## Suggested minimal automation
Node's built-in test runner (`node --test`) for T2, T4–T6 against a test database; the race script doubles as T3. Do not add a heavy framework.

## Known limitations
Single machine: PostgreSQL, MongoDB, API and load generator share CPU, so absolute throughput numbers are not meaningful; compare before/after runs only. Payment is simulated. No browser or UI testing. Do not claim production readiness from this checklist.

---

## Reusable prompt

```text
Create a short, risk-focused test plan from the SRD, API contract, data model, and implemented code.
Include 5–8 specific scenarios with expected results, at least one invalid-input case, one authorization/security case, and a tiny pre-demo checklist.
Prioritize the main workflow and likely failure points. Exclude features outside the MVP.
Suggest only the smallest useful automated tests for the existing stack.
Never claim a test passed unless it was actually run and the result is known.
Output Markdown only.
Sources: docs/01_SRD.md, docs/02_API_CONTRACT.md, docs/03_DATA_MODEL.md, src/
```
