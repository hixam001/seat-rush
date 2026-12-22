-- =============================================================================
-- SeatRush PostgreSQL Schema, Partitions, and Indexes
-- Source: docs/03_DATA_MODEL.md, docs/DECISIONS.md (ADR-001..ADR-010)
-- Idempotent: safe to run multiple times.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS seatrush;

DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET search_path TO seatrush, public', current_database());
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END
$$;

SET search_path TO seatrush, public;

-- -----------------------------------------------------------------------------
-- 1. users
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seatrush.users (
  user_id       INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         VARCHAR(100) NOT NULL
                  CONSTRAINT uq_users_email UNIQUE
                  CONSTRAINT chk_users_email_nonempty CHECK (length(trim(email)) > 0),
  password_hash TEXT NOT NULL
                  CONSTRAINT chk_users_password_nonempty CHECK (length(password_hash) > 0),
  full_name     VARCHAR(100) NOT NULL
                  CONSTRAINT chk_users_full_name_nonempty CHECK (length(trim(full_name)) > 0),
  role          VARCHAR(20) NOT NULL DEFAULT 'customer'
                  CONSTRAINT chk_users_role CHECK (role IN ('customer', 'organizer', 'box_office', 'admin')),
  city          VARCHAR(50),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 2. departments / staff / salary_history (company staff; lab-compatible)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seatrush.departments (
  dept_id   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dept_name VARCHAR(100) NOT NULL
              CONSTRAINT uq_departments_name UNIQUE
              CONSTRAINT chk_departments_name_nonempty CHECK (length(trim(dept_name)) > 0),
  budget    NUMERIC(12, 2) NOT NULL DEFAULT 0
              CONSTRAINT chk_departments_budget CHECK (budget >= 0),
  location  VARCHAR(100)
);

CREATE TABLE IF NOT EXISTS seatrush.staff (
  staff_id   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    INTEGER REFERENCES seatrush.users(user_id) ON DELETE SET NULL,
  first_name VARCHAR(50) NOT NULL
               CONSTRAINT chk_staff_first_name_nonempty CHECK (length(trim(first_name)) > 0),
  last_name  VARCHAR(50) NOT NULL
               CONSTRAINT chk_staff_last_name_nonempty CHECK (length(trim(last_name)) > 0),
  email      VARCHAR(100) NOT NULL
               CONSTRAINT uq_staff_email UNIQUE
               CONSTRAINT chk_staff_email_nonempty CHECK (length(trim(email)) > 0),
  dept_id    INTEGER NOT NULL REFERENCES seatrush.departments(dept_id) ON DELETE RESTRICT,
  salary     NUMERIC(10, 2) NOT NULL
               CONSTRAINT chk_staff_salary_positive CHECK (salary > 0),
  hire_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  manager_id INTEGER REFERENCES seatrush.staff(staff_id) ON DELETE SET NULL,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT chk_staff_no_self_manager CHECK (manager_id IS NULL OR manager_id <> staff_id)
);

CREATE TABLE IF NOT EXISTS seatrush.salary_history (
  history_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id   INTEGER NOT NULL REFERENCES seatrush.staff(staff_id) ON DELETE CASCADE,
  old_salary NUMERIC(10, 2) NOT NULL
               CONSTRAINT chk_salary_history_old_positive CHECK (old_salary > 0),
  new_salary NUMERIC(10, 2) NOT NULL
               CONSTRAINT chk_salary_history_new_positive CHECK (new_salary > 0),
  changed_by TEXT NOT NULL DEFAULT current_user,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 3. venues and seats
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seatrush.venues (
  venue_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     VARCHAR(150) NOT NULL
             CONSTRAINT chk_venues_name_nonempty CHECK (length(trim(name)) > 0),
  city     VARCHAR(50) NOT NULL
             CONSTRAINT chk_venues_city_nonempty CHECK (length(trim(city)) > 0),
  address  VARCHAR(255),
  capacity INTEGER NOT NULL
             CONSTRAINT chk_venues_capacity_positive CHECK (capacity > 0),
  lat      NUMERIC(9, 6)
             CONSTRAINT chk_venues_lat CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90)),
  lng      NUMERIC(9, 6)
             CONSTRAINT chk_venues_lng CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180))
);

CREATE TABLE IF NOT EXISTS seatrush.seats (
  seat_id     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  venue_id    INTEGER NOT NULL REFERENCES seatrush.venues(venue_id) ON DELETE CASCADE,
  section     VARCHAR(20) NOT NULL
                CONSTRAINT chk_seats_section_nonempty CHECK (length(trim(section)) > 0),
  row_label   VARCHAR(10) NOT NULL
                CONSTRAINT chk_seats_row_nonempty CHECK (length(trim(row_label)) > 0),
  seat_number INTEGER NOT NULL
                CONSTRAINT chk_seats_number_positive CHECK (seat_number > 0),
  tier        VARCHAR(10) NOT NULL DEFAULT 'standard'
                CONSTRAINT chk_seats_tier CHECK (tier IN ('standard', 'premium', 'vip')),
  CONSTRAINT uq_seats_venue_position UNIQUE (venue_id, section, row_label, seat_number)
);

-- -----------------------------------------------------------------------------
-- 4. events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seatrush.events (
  event_id     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  venue_id     INTEGER NOT NULL REFERENCES seatrush.venues(venue_id) ON DELETE RESTRICT,
  organizer_id INTEGER NOT NULL REFERENCES seatrush.users(user_id) ON DELETE RESTRICT,
  title        VARCHAR(150) NOT NULL
                 CONSTRAINT chk_events_title_nonempty CHECK (length(trim(title)) > 0),
  category     VARCHAR(30) NOT NULL
                 CONSTRAINT chk_events_category_nonempty CHECK (length(trim(category)) > 0),
  starts_at    TIMESTAMPTZ NOT NULL,
  status       VARCHAR(15) NOT NULL DEFAULT 'draft'
                 CONSTRAINT chk_events_status CHECK (
                   status IN ('draft', 'on_sale', 'sold_out', 'cancelled', 'completed')
                 ),
  base_price   NUMERIC(10, 2) NOT NULL
                 CONSTRAINT chk_events_base_price CHECK (base_price >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 5. event_seats (the contested table)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seatrush.event_seats (
  event_id   INTEGER NOT NULL REFERENCES seatrush.events(event_id) ON DELETE CASCADE,
  seat_id    INTEGER NOT NULL REFERENCES seatrush.seats(seat_id) ON DELETE RESTRICT,
  price      NUMERIC(10, 2) NOT NULL
               CONSTRAINT chk_event_seats_price CHECK (price >= 0),
  status     VARCHAR(10) NOT NULL DEFAULT 'available'
               CONSTRAINT chk_event_seats_status CHECK (status IN ('available', 'held', 'sold')),
  held_by    INTEGER REFERENCES seatrush.users(user_id) ON DELETE SET NULL,
  held_until TIMESTAMPTZ,
  CONSTRAINT pk_event_seats PRIMARY KEY (event_id, seat_id)
);

-- -----------------------------------------------------------------------------
-- 6. bookings, booking_items, payments
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seatrush.bookings (
  booking_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES seatrush.users(user_id) ON DELETE RESTRICT,
  event_id     INTEGER NOT NULL REFERENCES seatrush.events(event_id) ON DELETE RESTRICT,
  status       VARCHAR(10) NOT NULL DEFAULT 'pending'
                 CONSTRAINT chk_bookings_status CHECK (
                   status IN ('pending', 'confirmed', 'cancelled', 'expired')
                 ),
  total_amount NUMERIC(12, 2) NOT NULL
                 CONSTRAINT chk_bookings_total_amount CHECK (total_amount >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS seatrush.booking_items (
  item_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id BIGINT NOT NULL REFERENCES seatrush.bookings(booking_id) ON DELETE CASCADE,
  event_id   INTEGER NOT NULL,
  seat_id    INTEGER NOT NULL,
  price      NUMERIC(10, 2) NOT NULL
               CONSTRAINT chk_booking_items_price CHECK (price >= 0),
  is_active  BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT fk_booking_items_event_seat
    FOREIGN KEY (event_id, seat_id)
    REFERENCES seatrush.event_seats(event_id, seat_id)
    ON DELETE RESTRICT,
  CONSTRAINT uq_booking_items_booking_seat UNIQUE (booking_id, seat_id)
);

CREATE TABLE IF NOT EXISTS seatrush.payments (
  payment_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id   BIGINT NOT NULL REFERENCES seatrush.bookings(booking_id) ON DELETE RESTRICT,
  amount       NUMERIC(12, 2) NOT NULL
                 CONSTRAINT chk_payments_amount CHECK (amount >= 0),
  method       VARCHAR(15) NOT NULL
                 CONSTRAINT chk_payments_method CHECK (method IN ('card', 'wallet', 'cash')),
  status       VARCHAR(15) NOT NULL
                 CONSTRAINT chk_payments_status CHECK (
                   status IN ('initiated', 'succeeded', 'failed', 'refunded')
                 ),
  provider_ref VARCHAR(100),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 7. audit_log (monthly range-partitioned) and outbox
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seatrush.audit_log (
  audit_id   BIGINT GENERATED ALWAYS AS IDENTITY,
  table_name TEXT NOT NULL,
  operation  TEXT NOT NULL
               CONSTRAINT chk_audit_log_operation CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
  row_pk     TEXT NOT NULL,
  old_data   JSONB,
  new_data   JSONB,
  changed_by TEXT NOT NULL DEFAULT current_user,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_audit_log PRIMARY KEY (audit_id, changed_at)
) PARTITION BY RANGE (changed_at);

-- Monthly partitions for 2026 and 2027 + default partition for out-of-range dates
DO $$
DECLARE
  v_start DATE := DATE '2026-01-01';
  v_end   DATE := DATE '2028-01-01';
  v_cur   DATE;
  v_next  DATE;
  v_part  TEXT;
BEGIN
  v_cur := v_start;
  WHILE v_cur < v_end LOOP
    v_next := (v_cur + INTERVAL '1 month')::DATE;
    v_part := format('audit_log_%s', to_char(v_cur, 'YYYY_MM'));
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS seatrush.%I PARTITION OF seatrush.audit_log FOR VALUES FROM (%L) TO (%L)',
      v_part,
      to_char(v_cur, 'YYYY-MM-DD') || ' 00:00:00+00',
      to_char(v_next, 'YYYY-MM-DD') || ' 00:00:00+00'
    );
    v_cur := v_next;
  END LOOP;
END
$$;

CREATE TABLE IF NOT EXISTS seatrush.audit_log_default
  PARTITION OF seatrush.audit_log DEFAULT;

CREATE TABLE IF NOT EXISTS seatrush.outbox (
  outbox_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_type TEXT NOT NULL
                   CONSTRAINT chk_outbox_aggregate_type_nonempty CHECK (length(trim(aggregate_type)) > 0),
  aggregate_id   BIGINT NOT NULL,
  event_type     TEXT NOT NULL
                   CONSTRAINT chk_outbox_event_type CHECK (
                     event_type IN (
                       'booking.held',
                       'booking.confirmed',
                       'booking.cancelled',
                       'booking.expired'
                     )
                   ),
  payload        JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at   TIMESTAMPTZ
);

-- -----------------------------------------------------------------------------
-- 8. Indexes (including safety-net partial unique index uq_active_seat)
-- -----------------------------------------------------------------------------

-- Safety-net partial unique index preventing double-booking of active seats
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_seat
  ON seatrush.booking_items (event_id, seat_id)
  WHERE is_active;

-- Case-insensitive unique email index
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower
  ON seatrush.users (LOWER(email));

-- Key operational and reporting indexes from docs/03_DATA_MODEL.md
CREATE INDEX IF NOT EXISTS idx_event_seats_event_status
  ON seatrush.event_seats (event_id, status);

CREATE INDEX IF NOT EXISTS idx_bookings_user_created
  ON seatrush.bookings (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bookings_event_status
  ON seatrush.bookings (event_id, status);

CREATE INDEX IF NOT EXISTS idx_bookings_pending_expires
  ON seatrush.bookings (expires_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_booking_items_booking
  ON seatrush.booking_items (booking_id);

CREATE INDEX IF NOT EXISTS idx_payments_booking
  ON seatrush.payments (booking_id);

CREATE INDEX IF NOT EXISTS idx_staff_dept
  ON seatrush.staff (dept_id);

CREATE INDEX IF NOT EXISTS idx_staff_manager
  ON seatrush.staff (manager_id);

CREATE INDEX IF NOT EXISTS idx_outbox_unprocessed
  ON seatrush.outbox (outbox_id)
  WHERE processed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_events_status_starts
  ON seatrush.events (status, starts_at);

CREATE INDEX IF NOT EXISTS idx_events_organizer
  ON seatrush.events (organizer_id);

CREATE INDEX IF NOT EXISTS idx_events_venue
  ON seatrush.events (venue_id);

CREATE INDEX IF NOT EXISTS idx_seats_venue
  ON seatrush.seats (venue_id);

CREATE INDEX IF NOT EXISTS idx_salary_history_staff
  ON seatrush.salary_history (staff_id, changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_log_table_changed
  ON seatrush.audit_log (table_name, changed_at DESC);
