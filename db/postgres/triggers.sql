-- SeatRush PostgreSQL Trigger Functions & Triggers (docs/03_DATA_MODEL.md)
SET search_path TO seatrush;

CREATE OR REPLACE FUNCTION seatrush.fn_audit()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = seatrush, public AS $$
DECLARE v_ref JSONB; v_old JSONB; v_new JSONB; v_pk TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN v_new := to_jsonb(NEW); v_ref := v_new;
  ELSIF TG_OP = 'UPDATE' THEN v_old := to_jsonb(OLD); v_new := to_jsonb(NEW); v_ref := v_new;
  ELSE v_old := to_jsonb(OLD); v_ref := v_old; END IF;
  v_pk := CASE WHEN TG_NARGS > 0 THEN COALESCE(v_ref ->> TG_ARGV[0], '')
               ELSE COALESCE(v_ref ->> 'booking_id', v_ref ->> 'payment_id', v_ref ->> 'staff_id', '') END;
  INSERT INTO audit_log (table_name, operation, row_pk, old_data, new_data, changed_by, changed_at)
  VALUES (TG_TABLE_NAME, TG_OP, v_pk, v_old, v_new, current_user, now());
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.fn_salary_validate()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = seatrush, public AS $$
BEGIN
  IF NEW.salary IS NULL OR NEW.salary <= 0 THEN RAISE EXCEPTION 'Salary must be > 0' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.salary > OLD.salary * 1.30 THEN
    RAISE EXCEPTION 'Salary raise exceeds 30%% limit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.fn_salary_history()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = seatrush, public AS $$
BEGIN
  IF NEW.salary IS DISTINCT FROM OLD.salary THEN
    INSERT INTO salary_history (staff_id, old_salary, new_salary, changed_by, changed_at)
    VALUES (NEW.staff_id, OLD.salary, NEW.salary, current_user, now());
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.fn_event_sold_out()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = seatrush, public AS $$
BEGIN
  IF NEW.status = 'sold' AND NOT EXISTS (SELECT 1 FROM event_seats WHERE event_id = NEW.event_id AND status <> 'sold') THEN
    UPDATE events SET status = 'sold_out' WHERE event_id = NEW.event_id AND status = 'on_sale';
  ELSIF NEW.status = 'available' THEN
    UPDATE events SET status = 'on_sale' WHERE event_id = NEW.event_id AND status = 'sold_out';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.fn_outbox_booking()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = seatrush, public AS $$
DECLARE v_type TEXT; v_un TEXT; v_ue TEXT; v_et TEXT; v_es TIMESTAMPTZ; v_seats JSONB;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  v_type := CASE NEW.status WHEN 'pending' THEN 'booking.held' WHEN 'confirmed' THEN 'booking.confirmed'
                            WHEN 'cancelled' THEN 'booking.cancelled' WHEN 'expired' THEN 'booking.expired' END;
  IF v_type IS NULL THEN RAISE EXCEPTION 'Unsupported status: %', NEW.status; END IF;
  SELECT full_name, email INTO v_un, v_ue FROM users WHERE user_id = NEW.user_id;
  SELECT title, starts_at INTO v_et, v_es FROM events WHERE event_id = NEW.event_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'seatId', bi.seat_id, 'section', s.section, 'row', s.row_label, 'number', s.seat_number,
    'label', s.section || '-' || s.row_label || '-' || s.seat_number, 'tier', s.tier, 'price', bi.price
  ) ORDER BY bi.seat_id), '[]'::jsonb)
  INTO v_seats FROM booking_items bi JOIN seats s USING (seat_id) WHERE bi.booking_id = NEW.booking_id;

  INSERT INTO outbox (aggregate_type, aggregate_id, event_type, payload, created_at)
  VALUES ('booking', NEW.booking_id, v_type, jsonb_build_object(
    'pgBookingId', NEW.booking_id, 'pgEventId', NEW.event_id,
    'user', jsonb_build_object('pgUserId', NEW.user_id, 'name', v_un, 'email', v_ue),
    'event', jsonb_build_object('title', v_et, 'startsAt', v_es), 'seats', v_seats, 'total', NEW.total_amount,
    'status', NEW.status, 'createdAt', NEW.created_at, 'expiresAt', NEW.expires_at, 'confirmedAt', NEW.confirmed_at
  ), now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION seatrush.fn_validate_event_organizer()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = seatrush, public AS $$
DECLARE v_role VARCHAR(20);
BEGIN
  IF TG_TABLE_NAME = 'events' THEN
    SELECT role INTO v_role FROM users WHERE user_id = NEW.organizer_id;
    IF v_role IS DISTINCT FROM 'organizer' THEN RAISE EXCEPTION 'Organizer role required' USING ERRCODE = '23514'; END IF;
  ELSIF TG_TABLE_NAME = 'users' AND OLD.role = 'organizer' AND NEW.role <> 'organizer'
        AND EXISTS (SELECT 1 FROM events WHERE organizer_id = NEW.user_id) THEN
    RAISE EXCEPTION 'Organizer owns events' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bookings_audit ON bookings;
CREATE TRIGGER trg_bookings_audit AFTER INSERT OR UPDATE OR DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_audit('booking_id');
DROP TRIGGER IF EXISTS trg_payments_audit ON payments;
CREATE TRIGGER trg_payments_audit AFTER INSERT OR UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION fn_audit('payment_id');
DROP TRIGGER IF EXISTS trg_staff_audit ON staff;
CREATE TRIGGER trg_staff_audit AFTER INSERT OR UPDATE OR DELETE ON staff FOR EACH ROW EXECUTE FUNCTION fn_audit('staff_id');
DROP TRIGGER IF EXISTS trg_staff_salary_validate ON staff;
CREATE TRIGGER trg_staff_salary_validate BEFORE INSERT OR UPDATE OF salary ON staff FOR EACH ROW EXECUTE FUNCTION fn_salary_validate();
DROP TRIGGER IF EXISTS trg_staff_salary_history ON staff;
CREATE TRIGGER trg_staff_salary_history AFTER UPDATE OF salary ON staff FOR EACH ROW EXECUTE FUNCTION fn_salary_history();
DROP TRIGGER IF EXISTS trg_event_seats_sold_out ON event_seats;
CREATE TRIGGER trg_event_seats_sold_out AFTER INSERT OR UPDATE OF status ON event_seats FOR EACH ROW WHEN (NEW.status IN ('sold','available')) EXECUTE FUNCTION fn_event_sold_out();
DROP TRIGGER IF EXISTS trg_bookings_outbox ON bookings;
CREATE TRIGGER trg_bookings_outbox AFTER INSERT OR UPDATE OF status ON bookings FOR EACH ROW EXECUTE FUNCTION fn_outbox_booking();
DROP TRIGGER IF EXISTS trg_events_organizer_role ON events;
CREATE TRIGGER trg_events_organizer_role BEFORE INSERT OR UPDATE OF organizer_id ON events FOR EACH ROW EXECUTE FUNCTION fn_validate_event_organizer();
DROP TRIGGER IF EXISTS trg_users_organizer_role ON users;
CREATE TRIGGER trg_users_organizer_role BEFORE UPDATE OF role ON users FOR EACH ROW EXECUTE FUNCTION fn_validate_event_organizer();
