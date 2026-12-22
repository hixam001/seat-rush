-- =============================================================================
-- SeatRush PostgreSQL Trigger Functions & Triggers
-- Source: docs/03_DATA_MODEL.md, docs/04_TEST_PLAN.md (D1, D2, D4)
-- Idempotent: safe to run multiple times.
-- =============================================================================

SET search_path TO seatrush, public;

-- -----------------------------------------------------------------------------
-- 1. fn_audit
-- Generic row-level audit logger for bookings, payments, and staff.
-- Records INSERT / UPDATE / DELETE into partitioned seatrush.audit_log.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.fn_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = seatrush, public
AS $$
DECLARE
  v_ref_row JSONB;
  v_old_row JSONB;
  v_new_row JSONB;
  v_pk      TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_old_row := NULL;
    v_new_row := to_jsonb(NEW);
    v_ref_row := v_new_row;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_row := to_jsonb(OLD);
    v_new_row := to_jsonb(NEW);
    v_ref_row := v_new_row;
  ELSIF TG_OP = 'DELETE' THEN
    v_old_row := to_jsonb(OLD);
    v_new_row := NULL;
    v_ref_row := v_old_row;
  END IF;

  IF TG_NARGS > 0 THEN
    v_pk := COALESCE(v_ref_row ->> TG_ARGV[0], '');
  ELSE
    v_pk := COALESCE(
      v_ref_row ->> 'booking_id',
      v_ref_row ->> 'payment_id',
      v_ref_row ->> 'staff_id',
      ''
    );
  END IF;

  INSERT INTO seatrush.audit_log (
    table_name,
    operation,
    row_pk,
    old_data,
    new_data,
    changed_by,
    changed_at
  )
  VALUES (
    TG_TABLE_NAME,
    TG_OP,
    v_pk,
    v_old_row,
    v_new_row,
    current_user,
    now()
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. fn_salary_validate
-- Enforces positive salary and caps a single salary raise at 30% (Test Plan D2).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.fn_salary_validate()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = seatrush, public
AS $$
DECLARE
  c_max_raise_ratio CONSTANT NUMERIC := 0.30;
BEGIN
  IF NEW.salary IS NULL OR NEW.salary <= 0 THEN
    RAISE EXCEPTION 'Salary must be greater than 0 (got %)', NEW.salary
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.salary > OLD.salary * (1 + c_max_raise_ratio) THEN
    RAISE EXCEPTION 'Salary raise exceeds maximum allowed 30%% per update (old: %, new: %)',
      OLD.salary, NEW.salary
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. fn_salary_history
-- Logs every salary modification on staff into salary_history (Test Plan D1).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.fn_salary_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = seatrush, public
AS $$
BEGIN
  IF NEW.salary IS DISTINCT FROM OLD.salary THEN
    INSERT INTO seatrush.salary_history (
      staff_id,
      old_salary,
      new_salary,
      changed_by,
      changed_at
    )
    VALUES (
      NEW.staff_id,
      OLD.salary,
      NEW.salary,
      current_user,
      now()
    );
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. fn_event_sold_out
-- Automatically transitions an on_sale event to sold_out when its last seat is
-- marked sold (Test Plan D4), and restores sold_out to on_sale if a seat returns
-- to available (e.g., after booking cancellation).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.fn_event_sold_out()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = seatrush, public
AS $$
BEGIN
  IF NEW.status = 'sold' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM seatrush.event_seats es
      WHERE es.event_id = NEW.event_id
        AND es.status <> 'sold'
    ) THEN
      UPDATE seatrush.events
      SET status = 'sold_out'
      WHERE event_id = NEW.event_id
        AND status   = 'on_sale';
    END IF;
  ELSIF NEW.status = 'available' THEN
    UPDATE seatrush.events
    SET status = 'on_sale'
    WHERE event_id = NEW.event_id
      AND status   = 'sold_out';
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. fn_outbox_booking
-- Transactional outbox trigger on bookings: writes booking.held,
-- booking.confirmed, booking.cancelled, or booking.expired with a denormalized
-- JSONB snapshot for the MongoDB outbox worker.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.fn_outbox_booking()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = seatrush, public
AS $$
DECLARE
  v_event_type      TEXT;
  v_user_name       TEXT;
  v_user_email      TEXT;
  v_event_title     TEXT;
  v_event_starts_at TIMESTAMPTZ;
  v_seats           JSONB;
  v_payload         JSONB;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  CASE NEW.status
    WHEN 'pending'   THEN v_event_type := 'booking.held';
    WHEN 'confirmed' THEN v_event_type := 'booking.confirmed';
    WHEN 'cancelled' THEN v_event_type := 'booking.cancelled';
    WHEN 'expired'   THEN v_event_type := 'booking.expired';
    ELSE
      RAISE EXCEPTION 'Unsupported booking status for outbox: %', NEW.status;
  END CASE;

  SELECT u.full_name, u.email
  INTO v_user_name, v_user_email
  FROM seatrush.users u
  WHERE u.user_id = NEW.user_id;

  SELECT e.title, e.starts_at
  INTO v_event_title, v_event_starts_at
  FROM seatrush.events e
  WHERE e.event_id = NEW.event_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'seatId', bi.seat_id,
        'section', s.section,
        'row', s.row_label,
        'number', s.seat_number,
        'label', format('%s-%s-%s', s.section, s.row_label, s.seat_number),
        'tier', s.tier,
        'price', bi.price
      )
      ORDER BY bi.seat_id ASC
    ),
    '[]'::jsonb
  )
  INTO v_seats
  FROM seatrush.booking_items bi
  JOIN seatrush.seats s
    ON s.seat_id = bi.seat_id
  WHERE bi.booking_id = NEW.booking_id;

  v_payload := jsonb_build_object(
    'pgBookingId', NEW.booking_id,
    'pgEventId', NEW.event_id,
    'user', jsonb_build_object(
      'pgUserId', NEW.user_id,
      'name', v_user_name,
      'email', v_user_email
    ),
    'event', jsonb_build_object(
      'title', v_event_title,
      'startsAt', v_event_starts_at
    ),
    'seats', v_seats,
    'total', NEW.total_amount,
    'status', NEW.status,
    'createdAt', NEW.created_at,
    'expiresAt', NEW.expires_at,
    'confirmedAt', NEW.confirmed_at
  );

  INSERT INTO seatrush.outbox (
    aggregate_type,
    aggregate_id,
    event_type,
    payload,
    created_at
  )
  VALUES (
    'booking',
    NEW.booking_id,
    v_event_type,
    v_payload,
    now()
  );

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. fn_validate_event_organizer
-- Enforces docs/03_DATA_MODEL.md rule: events.organizer_id must reference a user
-- with role = 'organizer', and an organizer who owns events cannot change role.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seatrush.fn_validate_event_organizer()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = seatrush, public
AS $$
DECLARE
  v_role VARCHAR(20);
BEGIN
  IF TG_TABLE_NAME = 'events' THEN
    SELECT u.role
    INTO v_role
    FROM seatrush.users u
    WHERE u.user_id = NEW.organizer_id;

    IF v_role IS DISTINCT FROM 'organizer' THEN
      RAISE EXCEPTION 'Event organizer (user_id=%) must have role organizer (got %)',
        NEW.organizer_id, COALESCE(v_role, 'NULL')
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'users' THEN
    IF OLD.role = 'organizer' AND NEW.role <> 'organizer' THEN
      IF EXISTS (
        SELECT 1 FROM seatrush.events e WHERE e.organizer_id = NEW.user_id
      ) THEN
        RAISE EXCEPTION 'Cannot change role of user % from organizer while owning events',
          NEW.user_id
          USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- Attach Triggers (Idempotent DROP IF EXISTS + CREATE)
-- -----------------------------------------------------------------------------

-- Audit triggers on bookings, payments, staff
DROP TRIGGER IF EXISTS trg_bookings_audit ON seatrush.bookings;
CREATE TRIGGER trg_bookings_audit
  AFTER INSERT OR UPDATE OR DELETE ON seatrush.bookings
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_audit('booking_id');

DROP TRIGGER IF EXISTS trg_payments_audit ON seatrush.payments;
CREATE TRIGGER trg_payments_audit
  AFTER INSERT OR UPDATE OR DELETE ON seatrush.payments
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_audit('payment_id');

DROP TRIGGER IF EXISTS trg_staff_audit ON seatrush.staff;
CREATE TRIGGER trg_staff_audit
  AFTER INSERT OR UPDATE OR DELETE ON seatrush.staff
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_audit('staff_id');

-- Salary validation and salary history triggers on staff
DROP TRIGGER IF EXISTS trg_staff_salary_validate ON seatrush.staff;
CREATE TRIGGER trg_staff_salary_validate
  BEFORE INSERT OR UPDATE OF salary ON seatrush.staff
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_salary_validate();

DROP TRIGGER IF EXISTS trg_staff_salary_history ON seatrush.staff;
CREATE TRIGGER trg_staff_salary_history
  AFTER UPDATE OF salary ON seatrush.staff
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_salary_history();

-- Event sold-out status sync trigger on event_seats
DROP TRIGGER IF EXISTS trg_event_seats_sold_out ON seatrush.event_seats;
CREATE TRIGGER trg_event_seats_sold_out
  AFTER INSERT OR UPDATE OF status ON seatrush.event_seats
  FOR EACH ROW
  WHEN (NEW.status IN ('sold', 'available'))
  EXECUTE FUNCTION seatrush.fn_event_sold_out();

-- Outbox trigger on bookings
DROP TRIGGER IF EXISTS trg_bookings_outbox ON seatrush.bookings;
CREATE TRIGGER trg_bookings_outbox
  AFTER INSERT OR UPDATE OF status ON seatrush.bookings
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_outbox_booking();

-- Event organizer role constraint triggers
DROP TRIGGER IF EXISTS trg_events_organizer_role ON seatrush.events;
CREATE TRIGGER trg_events_organizer_role
  BEFORE INSERT OR UPDATE OF organizer_id ON seatrush.events
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_validate_event_organizer();

DROP TRIGGER IF EXISTS trg_users_organizer_role ON seatrush.users;
CREATE TRIGGER trg_users_organizer_role
  BEFORE UPDATE OF role ON seatrush.users
  FOR EACH ROW
  EXECUTE FUNCTION seatrush.fn_validate_event_organizer();
