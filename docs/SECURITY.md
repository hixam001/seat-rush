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

### Organizer data isolation (`v_event_revenue`, `v_available_seats`)
These two views are the only ones granted to `seatrush_organizer` (`db/postgres/roles.sql`). Both join the one-row helper view `v_organizer_scope` (`db/postgres/views.sql`, granted to nobody) and keep a row only when `NOT restricted OR events.organizer_id = organizer_id`:

- **`restricted`** is true when `session_user` or `current_user` is listed in table `seatrush.organizer_logins`, or `current_user` is a non-superuser member of `seatrush_organizer` (the role itself, a login granted it, or `SET ROLE seatrush_organizer`).
- **`organizer_id`** is read only from `organizer_logins` for `session_user`, which `SET` and `SET ROLE` cannot change. An unmapped login gets `NULL`, so a restricted session with no mapping sees **no rows**.
- No setting is read: `SET seatrush.organizer_id = ...` has no effect on any role (the old `current_setting('seatrush.organizer_id')` filter has been removed).
- `organizer_logins` (`login_role NAME PRIMARY KEY`, `organizer_id` → `users.user_id`, `ON DELETE CASCADE`) is readable and writable (SELECT, INSERT, UPDATE, DELETE) only by `seatrush_admin` and the setup superuser; `db/postgres/roles.sql` revokes it explicitly from PUBLIC, `seatrush_app`, `seatrush_organizer`, `seatrush_boxoffice` and `seatrush_analyst`, and revokes `v_organizer_scope` from every role (including `seatrush_admin`). These grants are idempotent, so `npm run db:setup` can be re-run. `e2e/organizer-isolation.test.js` checks all of this.
- `seatrush_admin`, `seatrush_app`, `seatrush_analyst` and superusers are not restricted and see every organizer, as before. The API's `GET /organizer/events/:id/dashboard` connects as `seatrush_app` and still checks ownership in the application.

**Setting up an organizer login** (run as `postgres`; `CREATE ROLE` needs CREATEROLE, which `seatrush_admin` lacks, but `seatrush_admin` can do the `INSERT`. Replace the name, password and user id):

```sql
CREATE ROLE org_alice LOGIN PASSWORD '...' IN ROLE seatrush_organizer;
INSERT INTO seatrush.organizer_logins (login_role, organizer_id) VALUES ('org_alice', 2);
```

Give each organizer its own login. Do not hand out the shared `seatrush_organizer` login: it has no mapping and sees nothing. To revoke access, `DELETE FROM seatrush.organizer_logins WHERE login_role = 'org_alice'` (the login then sees nothing) and/or `DROP ROLE org_alice`. `npm run db:setup` uses `CREATE TABLE IF NOT EXISTS` and `CREATE OR REPLACE VIEW`, so running it again keeps existing mappings. `npm run db:seed` truncates `users ... CASCADE`, which also empties `organizer_logins`.

## Known gaps (accepted for scope)
No rate limiting, no account lockout, no HTTPS on localhost, no refresh tokens, simulated payments only, no secrets manager, no penetration testing.

## If a secret leaks
Rotate `JWT_SECRET` and database passwords, invalidate tokens (secret change does this), review `audit_log`.
