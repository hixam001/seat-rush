# Security Notes: SeatRush

> Status: Draft v0.1. Scope is a coursework system on localhost; this is a sensible baseline, not a security audit.

## Controls
| Area | Control |
|---|---|
| Passwords | bcrypt hashes; minimum 8 characters; never returned by the API |
| Authentication | JWT (HS256), 1 hour expiry, secret from `JWT_SECRET` |
| Authorization | Role from token; ownership checked inside SQL (`WHERE user_id = $1`); organizer dashboard checks `events.organizer_id` |
| Input | Schema validation on every endpoint; reject unknown fields |
| SQL injection | Parameterized queries only; no string-built SQL |
| MongoDB injection | Validate types; never pass request objects directly as query filters; reject keys starting with `$` |
| Database access | API uses `seatrush_app`; humans use role-specific logins; analyst role cannot read `payments` or `users.password_hash` |
| Secrets | `.env` only, listed in `.gitignore`; `.env.example` holds placeholders |
| Errors | Uniform JSON; no stack traces or SQL text in responses |
| Demo code | Not implemented: `/demo/bookings` does not exist, so no unsafe code path ships (`DEMO_MODE` is unused) |
| Audit | Triggers log changes to bookings, payments, staff |
| Logs | Do not log tokens, passwords or full request bodies |

## Database roles (planned)
| Role | Can | Cannot |
|---|---|---|
| `seatrush_app` | Execute booking functions; read/write rows it needs; insert audit and outbox via triggers | DDL, drop, direct update of `event_seats.status` |
| `seatrush_admin` | Everything in schema `seatrush` | |
| `seatrush_organizer` | Read views for own events | Read payments or other organizers' data |
| `seatrush_boxoffice` | Read `v_booking_details` | Modify bookings |
| `seatrush_analyst` | Read reporting views and materialized views | Read `payments`, `users` |

## Known gaps (accepted for scope)
No rate limiting, no account lockout, no HTTPS on localhost, no refresh tokens, simulated payments only, no secrets manager, no penetration testing.

## If a secret leaks
Rotate `JWT_SECRET` and database passwords, invalidate tokens (secret change does this), review `audit_log`.
