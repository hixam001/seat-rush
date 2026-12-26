-- SeatRush PostgreSQL Least-Privilege Roles and Grants (docs/SECURITY.md)
SET search_path TO seatrush;

DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['seatrush_app', 'seatrush_admin', 'seatrush_organizer', 'seatrush_boxoffice', 'seatrush_analyst'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      -- No password is set here: the operator sets one (ALTER ROLE ... PASSWORD), see docs/SETUP.md.
      EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', r);
    END IF;
    EXECUTE format('ALTER ROLE %I SET search_path TO seatrush, public', r);
  END LOOP;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst', current_database());
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;

DO $$
DECLARE t TEXT := 'PUBLIC, seatrush_app, seatrush_admin, seatrush_organizer, seatrush_boxoffice, seatrush_analyst';
BEGIN
  EXECUTE 'REVOKE ALL ON SCHEMA seatrush FROM ' || t;
  EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA seatrush FROM ' || t;
  EXECUTE 'REVOKE ALL ON seatrush.mv_daily_sales FROM ' || t;
  EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA seatrush FROM ' || t;
  EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA seatrush FROM ' || t;
END $$;

GRANT ALL PRIVILEGES ON SCHEMA seatrush TO seatrush_admin;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA seatrush TO seatrush_admin;
GRANT ALL PRIVILEGES ON mv_daily_sales TO seatrush_admin;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA seatrush TO seatrush_admin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA seatrush TO seatrush_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA seatrush GRANT ALL PRIVILEGES ON TABLES TO seatrush_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA seatrush GRANT ALL PRIVILEGES ON SEQUENCES TO seatrush_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA seatrush GRANT EXECUTE ON FUNCTIONS TO seatrush_admin;

GRANT USAGE ON SCHEMA seatrush TO seatrush_app, seatrush_organizer, seatrush_boxoffice, seatrush_analyst;
GRANT SELECT, INSERT, UPDATE ON users, bookings, booking_items, payments, outbox TO seatrush_app;
GRANT SELECT ON venues, seats, events, event_seats, departments, staff, salary_history,
  v_event_revenue, v_available_seats, v_staff_directory, v_org_hierarchy, v_booking_details, mv_daily_sales
TO seatrush_app;

GRANT SELECT, INSERT ON audit_log TO seatrush_app;
DO $$
DECLARE p RECORD;
BEGIN
  FOR p IN
    SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class par ON par.oid = i.inhparent JOIN pg_namespace n ON n.oid = par.relnamespace
    WHERE n.nspname = 'seatrush' AND par.relname = 'audit_log'
  LOOP
    EXECUTE format('GRANT SELECT, INSERT ON seatrush.%I TO seatrush_app', p.relname);
  END LOOP;
END $$;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA seatrush TO seatrush_app;
GRANT EXECUTE ON FUNCTION
  book_seats(INT, INT, INT[], INT, INT),
  book_best_available(INT, INT, INT, INT, INT),
  confirm_booking(BIGINT, INT, VARCHAR, VARCHAR),
  cancel_booking(BIGINT, INT),
  release_expired_holds(),
  create_event(INT, INT, VARCHAR, VARCHAR, TIMESTAMPTZ, NUMERIC, INT)
TO seatrush_app;

GRANT SELECT ON v_event_revenue, v_available_seats TO seatrush_organizer;
GRANT SELECT ON v_booking_details TO seatrush_boxoffice;
GRANT SELECT ON v_event_revenue, v_available_seats, v_staff_directory, v_org_hierarchy, mv_daily_sales TO seatrush_analyst;

-- Organizer identity mapping (docs/SECURITY.md). Explicit and idempotent: only seatrush_admin
-- (and the setup superuser) may read or write organizer_logins; v_organizer_scope is granted to nobody.
REVOKE ALL ON organizer_logins, v_organizer_scope FROM PUBLIC, seatrush_app, seatrush_organizer, seatrush_boxoffice, seatrush_analyst;
GRANT SELECT, INSERT, UPDATE, DELETE ON organizer_logins TO seatrush_admin;
REVOKE ALL ON v_organizer_scope FROM seatrush_admin;
