-- SeatRush PostgreSQL Schema, Partitions, and Indexes (docs/03_DATA_MODEL.md)
CREATE SCHEMA IF NOT EXISTS seatrush;
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET search_path TO seatrush, public', current_database());
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SET search_path TO seatrush;

CREATE TABLE IF NOT EXISTS users (
  user_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email VARCHAR(100) NOT NULL UNIQUE CHECK (length(trim(email)) > 0),
  password_hash TEXT NOT NULL CHECK (length(password_hash) > 0),
  full_name VARCHAR(100) NOT NULL CHECK (length(trim(full_name)) > 0),
  role VARCHAR(20) NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'organizer', 'box_office', 'admin')),
  city VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS departments (
  dept_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dept_name VARCHAR(100) NOT NULL UNIQUE CHECK (length(trim(dept_name)) > 0),
  budget NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (budget >= 0),
  location VARCHAR(100)
);
CREATE TABLE IF NOT EXISTS staff (
  staff_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  first_name VARCHAR(50) NOT NULL CHECK (length(trim(first_name)) > 0),
  last_name VARCHAR(50) NOT NULL CHECK (length(trim(last_name)) > 0),
  email VARCHAR(100) NOT NULL UNIQUE CHECK (length(trim(email)) > 0),
  dept_id INT NOT NULL REFERENCES departments(dept_id) ON DELETE RESTRICT,
  salary NUMERIC(10, 2) NOT NULL CHECK (salary > 0),
  hire_date DATE NOT NULL DEFAULT CURRENT_DATE,
  manager_id INT REFERENCES staff(staff_id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  CHECK (manager_id IS NULL OR manager_id <> staff_id)
);
CREATE TABLE IF NOT EXISTS salary_history (
  history_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id INT NOT NULL REFERENCES staff(staff_id) ON DELETE CASCADE,
  old_salary NUMERIC(10, 2) NOT NULL CHECK (old_salary > 0),
  new_salary NUMERIC(10, 2) NOT NULL CHECK (new_salary > 0),
  changed_by TEXT NOT NULL DEFAULT current_user,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS venues (
  venue_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name VARCHAR(150) NOT NULL CHECK (length(trim(name)) > 0),
  city VARCHAR(50) NOT NULL CHECK (length(trim(city)) > 0),
  address VARCHAR(255),
  capacity INT NOT NULL CHECK (capacity > 0),
  lat NUMERIC(9, 6) CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90)),
  lng NUMERIC(9, 6) CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180))
);
CREATE TABLE IF NOT EXISTS seats (
  seat_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  venue_id INT NOT NULL REFERENCES venues(venue_id) ON DELETE CASCADE,
  section VARCHAR(20) NOT NULL CHECK (length(trim(section)) > 0),
  row_label VARCHAR(10) NOT NULL CHECK (length(trim(row_label)) > 0),
  seat_number INT NOT NULL CHECK (seat_number > 0),
  tier VARCHAR(10) NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard', 'premium', 'vip')),
  UNIQUE (venue_id, section, row_label, seat_number)
);
CREATE TABLE IF NOT EXISTS events (
  event_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  venue_id INT NOT NULL REFERENCES venues(venue_id) ON DELETE RESTRICT,
  organizer_id INT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  title VARCHAR(150) NOT NULL CHECK (length(trim(title)) > 0),
  category VARCHAR(30) NOT NULL CHECK (length(trim(category)) > 0),
  starts_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(15) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'on_sale', 'sold_out', 'cancelled', 'completed')),
  base_price NUMERIC(10, 2) NOT NULL CHECK (base_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS event_seats (
  event_id INT NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
  seat_id INT NOT NULL REFERENCES seats(seat_id) ON DELETE RESTRICT,
  price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
  status VARCHAR(10) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'held', 'sold')),
  held_by INT REFERENCES users(user_id) ON DELETE SET NULL,
  held_until TIMESTAMPTZ,
  PRIMARY KEY (event_id, seat_id)
);
CREATE TABLE IF NOT EXISTS bookings (
  booking_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  event_id INT NOT NULL REFERENCES events(event_id) ON DELETE RESTRICT,
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired')),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS booking_items (
  item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id BIGINT NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
  event_id INT NOT NULL,
  seat_id INT NOT NULL,
  price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  FOREIGN KEY (event_id, seat_id) REFERENCES event_seats(event_id, seat_id) ON DELETE RESTRICT,
  UNIQUE (booking_id, seat_id)
);
CREATE TABLE IF NOT EXISTS payments (
  payment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id BIGINT NOT NULL REFERENCES bookings(booking_id) ON DELETE RESTRICT,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  method VARCHAR(15) NOT NULL CHECK (method IN ('card', 'wallet', 'cash')),
  status VARCHAR(15) NOT NULL CHECK (status IN ('initiated', 'succeeded', 'failed', 'refunded')),
  provider_ref VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_log (
  audit_id BIGINT GENERATED ALWAYS AS IDENTITY,
  table_name TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
  row_pk TEXT NOT NULL,
  old_data JSONB,
  new_data JSONB,
  changed_by TEXT NOT NULL DEFAULT current_user,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (audit_id, changed_at)
) PARTITION BY RANGE (changed_at);

DO $$
DECLARE c DATE := DATE '2026-01-01'; n DATE;
BEGIN
  WHILE c < DATE '2028-01-01' LOOP
    n := (c + INTERVAL '1 month')::DATE;
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS seatrush.%I PARTITION OF seatrush.audit_log FOR VALUES FROM (%L) TO (%L)',
      'audit_log_' || to_char(c, 'YYYY_MM'), to_char(c, 'YYYY-MM-DD') || ' 00:00:00+00', to_char(n, 'YYYY-MM-DD') || ' 00:00:00+00'
    );
    c := n;
  END LOOP;
END $$;
CREATE TABLE IF NOT EXISTS audit_log_default PARTITION OF audit_log DEFAULT;

CREATE TABLE IF NOT EXISTS outbox (
  outbox_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_type TEXT NOT NULL CHECK (length(trim(aggregate_type)) > 0),
  aggregate_id BIGINT NOT NULL,
  event_type TEXT NOT NULL CONSTRAINT outbox_event_type_check CHECK (event_type IN ('booking.held', 'booking.confirmed', 'booking.cancelled', 'booking.expired', 'review.created')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ
);
-- Existing databases: widen the event_type check to include review.created.
ALTER TABLE outbox DROP CONSTRAINT IF EXISTS outbox_event_type_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_event_type_check
  CHECK (event_type IN ('booking.held', 'booking.confirmed', 'booking.cancelled', 'booking.expired', 'review.created'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_seat ON booking_items (event_id, seat_id) WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_event_seats_event_status ON event_seats (event_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_user_created ON bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_event_status ON bookings (event_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_pending_expires ON bookings (expires_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_booking_items_booking ON booking_items (booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments (booking_id);
CREATE INDEX IF NOT EXISTS idx_staff_dept ON staff (dept_id);
CREATE INDEX IF NOT EXISTS idx_staff_manager ON staff (manager_id);
CREATE INDEX IF NOT EXISTS idx_outbox_unprocessed ON outbox (outbox_id) WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_status_starts ON events (status, starts_at);

-- Organizer data isolation (docs/SECURITY.md): maps a database login to the one
-- organizer (users.user_id) whose rows it may see through the organizer views.
-- Only seatrush_admin / the setup superuser can write it; organizer logins cannot read or change it.
CREATE TABLE IF NOT EXISTS organizer_logins (
  login_role NAME PRIMARY KEY,
  organizer_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE
);
