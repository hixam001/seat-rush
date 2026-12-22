-- =============================================================================
-- SeatRush PostgreSQL Least-Privilege Roles and Grants
-- Source: docs/SECURITY.md, docs/03_DATA_MODEL.md, docs/DECISIONS.md (ADR-008)
-- Roles: seatrush_app, seatrush_admin, seatrush_organizer,
--        seatrush_boxoffice, seatrush_analyst
-- Idempotent: safe to run multiple times.
-- =============================================================================

SET search_path TO seatrush, public;

-- -----------------------------------------------------------------------------
-- 1. Create roles if they do not exist (never superuser / createdb / createrole)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seatrush_app') THEN
    CREATE ROLE seatrush_app LOGIN PASSWORD 'seatrush_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seatrush_admin') THEN
    CREATE ROLE seatrush_admin LOGIN PASSWORD 'seatrush_admin_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seatrush_organizer') THEN
    CREATE ROLE seatrush_organizer LOGIN PASSWORD 'seatrush_organizer_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seatrush_boxoffice') THEN
    CREATE ROLE seatrush_boxoffice LOGIN PASSWORD 'seatrush_boxoffice_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seatrush_analyst') THEN
    CREATE ROLE seatrush_analyst LOGIN PASSWORD 'seatrush_analyst_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;

  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst',
    current_database()
  );
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END
$$;

ALTER ROLE seatrush_app       SET search_path TO seatrush, public;
ALTER ROLE seatrush_admin     SET search_path TO seatrush, public;
ALTER ROLE seatrush_organizer SET search_path TO seatrush, public;
ALTER ROLE seatrush_boxoffice SET search_path TO seatrush, public;
ALTER ROLE seatrush_analyst   SET search_path TO seatrush, public;

-- -----------------------------------------------------------------------------
-- 2. Lock down PUBLIC defaults in schema seatrush and reset role grants cleanly
-- -----------------------------------------------------------------------------
REVOKE ALL ON SCHEMA seatrush FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA seatrush FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA seatrush FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA seatrush FROM PUBLIC;

-- Materialized views are separate from ALL TABLES in GRANT/REVOKE ALL TABLES
REVOKE ALL ON seatrush.mv_daily_sales FROM PUBLIC;

REVOKE ALL ON SCHEMA seatrush FROM
  seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst;

REVOKE ALL ON ALL TABLES IN SCHEMA seatrush FROM
  seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst;

REVOKE ALL ON seatrush.mv_daily_sales FROM
  seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst;

REVOKE ALL ON ALL SEQUENCES IN SCHEMA seatrush FROM
  seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA seatrush FROM
  seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst;

-- -----------------------------------------------------------------------------
-- 3. seatrush_admin — Full privileges on everything in schema seatrush
-- -----------------------------------------------------------------------------
GRANT ALL PRIVILEGES ON SCHEMA seatrush TO seatrush_admin;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA seatrush TO seatrush_admin;
GRANT ALL PRIVILEGES ON seatrush.mv_daily_sales TO seatrush_admin;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA seatrush TO seatrush_admin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA seatrush TO seatrush_admin;

ALTER DEFAULT PRIVILEGES IN SCHEMA seatrush
  GRANT ALL PRIVILEGES ON TABLES TO seatrush_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA seatrush
  GRANT ALL PRIVILEGES ON SEQUENCES TO seatrush_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA seatrush
  GRANT EXECUTE ON FUNCTIONS TO seatrush_admin;

-- -----------------------------------------------------------------------------
-- 4. seatrush_app — API & worker role
-- Can: Execute booking functions; read/write rows it needs; insert audit/outbox
-- Cannot: DDL/drop; direct UPDATE/INSERT/DELETE on event_seats; modify audit_log
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA seatrush TO seatrush_app;

-- Application read/write tables
GRANT SELECT, INSERT, UPDATE ON seatrush.users TO seatrush_app;
GRANT SELECT ON
  seatrush.venues,
  seatrush.seats,
  seatrush.events,
  seatrush.departments,
  seatrush.staff,
  seatrush.salary_history
TO seatrush_app;

-- event_seats: SELECT only! Status changes strictly through SECURITY DEFINER booking functions
GRANT SELECT ON seatrush.event_seats TO seatrush_app;

-- Bookings, items, payments (read + write; no hard DELETE)
GRANT SELECT, INSERT, UPDATE ON
  seatrush.bookings,
  seatrush.booking_items,
  seatrush.payments
TO seatrush_app;

-- Audit log: append-only (SELECT + INSERT for triggers; no UPDATE/DELETE)
GRANT SELECT, INSERT ON seatrush.audit_log TO seatrush_app;
DO $$
DECLARE
  v_part RECORD;
BEGIN
  FOR v_part IN
    SELECT c.relname
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = 'seatrush'
      AND p.relname = 'audit_log'
  LOOP
    EXECUTE format('GRANT SELECT, INSERT ON seatrush.%I TO seatrush_app', v_part.relname);
  END LOOP;
END
$$;

-- Outbox: trigger INSERT + worker SELECT FOR UPDATE SKIP LOCKED + UPDATE processed_at
GRANT SELECT, INSERT, UPDATE ON seatrush.outbox TO seatrush_app;

-- Views & materialized views
GRANT SELECT ON
  seatrush.v_event_revenue,
  seatrush.v_available_seats,
  seatrush.v_staff_directory,
  seatrush.v_org_hierarchy,
  seatrush.v_booking_details,
  seatrush.mv_daily_sales
TO seatrush_app;

-- Sequences needed for identity columns on app-writable tables
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA seatrush TO seatrush_app;

-- Booking & hold functions
GRANT EXECUTE ON FUNCTION
  seatrush.book_seats(INTEGER, INTEGER, INTEGER[], INTEGER, INTEGER),
  seatrush.book_best_available(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER),
  seatrush.confirm_booking(BIGINT, INTEGER, VARCHAR, VARCHAR),
  seatrush.cancel_booking(BIGINT, INTEGER),
  seatrush.release_expired_holds()
TO seatrush_app;

-- -----------------------------------------------------------------------------
-- 5. seatrush_organizer — Read views for own events; cannot read payments/users
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA seatrush TO seatrush_organizer;
GRANT SELECT ON
  seatrush.v_event_revenue,
  seatrush.v_available_seats
TO seatrush_organizer;

-- -----------------------------------------------------------------------------
-- 6. seatrush_boxoffice — Read v_booking_details only; cannot modify bookings
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA seatrush TO seatrush_boxoffice;
GRANT SELECT ON seatrush.v_booking_details TO seatrush_boxoffice;

-- -----------------------------------------------------------------------------
-- 7. seatrush_analyst — Read reporting views & materialized views;
--                       cannot read payments, users, or staff salaries
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA seatrush TO seatrush_analyst;
GRANT SELECT ON
  seatrush.v_event_revenue,
  seatrush.v_available_seats,
  seatrush.v_staff_directory,
  seatrush.v_org_hierarchy,
  seatrush.mv_daily_sales
TO seatrush_analyst;
