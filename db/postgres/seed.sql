-- =============================================================================
-- SeatRush PostgreSQL Deterministic & Idempotent Seed Data
-- Source: docs/03_DATA_MODEL.md ("Planned seed volumes"), docs/02_API_CONTRACT.md
-- Volumes:
--   - 6 departments, 40 staff (+ trigger-generated salary_history & audit_log)
--   - 5,000 users (1 admin, 15 organizers, 10 box_office, 4,974 customers)
--   - 12 venues, 12,000 physical seats (1,000 per venue)
--   - 150 events, 150,000 event_seats
--   - 50,000 bookings (43,000 confirmed, 1,000 pending, 3,500 cancelled, 2,500 expired)
--   - 100,000 booking_items (88,000 active, 12,000 inactive)
--   - 45,000 payments (43,000 succeeded, 2,000 refunded)
--   - 50,000 processed outbox records + multi-month audit_log entries
--   - Refreshed mv_daily_sales materialized view
-- Idempotent: wraps rebuild in a single transaction so re-runs yield identical state.
-- =============================================================================

BEGIN;

SET LOCAL search_path TO seatrush, public;

TRUNCATE TABLE
  seatrush.payments,
  seatrush.booking_items,
  seatrush.bookings,
  seatrush.event_seats,
  seatrush.events,
  seatrush.seats,
  seatrush.venues,
  seatrush.salary_history,
  seatrush.staff,
  seatrush.departments,
  seatrush.outbox,
  seatrush.audit_log,
  seatrush.users
RESTART IDENTITY CASCADE;

-- -----------------------------------------------------------------------------
-- 1. users (5,000 rows; bcrypt hash of 'S3cure-pass')
--    user_id = 1   -> Admin
--    user_id = 2   -> Bilal Raza (organizer, Karachi — PRD persona & Event 12 owner)
--    user_id = 3..16 -> 14 additional organizers (15 total)
--    user_id = 17..26 -> 10 box_office accounts
--    user_id = 101 -> Ayesha Khan (ayesha@example.com, Lahore — API Contract & PRD persona)
--    remaining up to 5,000 -> customers
-- -----------------------------------------------------------------------------
WITH name_pools AS (
  SELECT
    ARRAY[
      'Ayesha', 'Bilal', 'Zainab', 'Omar', 'Fatima', 'Usman', 'Sana', 'Hamza',
      'Maryam', 'Ali', 'Hira', 'Saad', 'Nadia', 'Kamran', 'Amina', 'Danish',
      'Zara', 'Tariq', 'Rabia', 'Faisal', 'Mahnoor', 'Salman', 'Khadija', 'Imran',
      'Noor', 'Asad', 'Mehwish', 'Haris', 'Sidra', 'Waqas'
    ] AS first_names,
    ARRAY[
      'Khan', 'Raza', 'Malik', 'Siddiqui', 'Qureshi', 'Sheikh', 'Chaudhry', 'Mirza',
      'Baig', 'Javed', 'Hashmi', 'Iqbal', 'Ansari', 'Farooq', 'Butt', 'Niazi',
      'Rizvi', 'Gillani', 'Awan', 'Khattak', 'Baloch', 'Abbasi', 'Shah', 'durrani',
      'Lodhi'
    ] AS last_names,
    ARRAY[
      'Lahore', 'Karachi', 'Islamabad', 'Rawalpindi',
      'Faisalabad', 'Multan', 'Peshawar', 'Quetta'
    ] AS cities
)
INSERT INTO seatrush.users (user_id, email, password_hash, full_name, role, city, created_at)
OVERRIDING SYSTEM VALUE
SELECT
  g AS user_id,
  CASE
    WHEN g = 1   THEN 'admin@seatrush.example'
    WHEN g = 2   THEN 'bilal.raza@seatrush.example'
    WHEN g <= 16 THEN format('organizer%s@seatrush.example', g)
    WHEN g <= 26 THEN format('boxoffice%s@seatrush.example', g - 16)
    WHEN g = 101 THEN 'ayesha@example.com'
    ELSE format(
      '%s.%s.%s@example.com',
      lower(np.first_names[1 + ((g * 7) % array_length(np.first_names, 1))]),
      lower(np.last_names[1 + ((g * 13) % array_length(np.last_names, 1))]),
      g
    )
  END AS email,
  '$2a$10$1uCTEiOf46vSrDpUO9qF.uZtmYYOcESqav26H5AxizNTuTX9eLDRK' AS password_hash,
  CASE
    WHEN g = 1   THEN 'Hammad Tariq'
    WHEN g = 2   THEN 'Bilal Raza'
    WHEN g = 101 THEN 'Ayesha Khan'
    ELSE initcap(
      np.first_names[1 + ((g * 7) % array_length(np.first_names, 1))]
      || ' ' ||
      np.last_names[1 + ((g * 13) % array_length(np.last_names, 1))]
    )
  END AS full_name,
  CASE
    WHEN g = 1   THEN 'admin'
    WHEN g <= 16 THEN 'organizer'
    WHEN g <= 26 THEN 'box_office'
    ELSE 'customer'
  END AS role,
  CASE
    WHEN g = 1   THEN 'Lahore'
    WHEN g = 2   THEN 'Karachi'
    WHEN g = 101 THEN 'Lahore'
    ELSE np.cities[1 + ((g * 3) % array_length(np.cities, 1))]
  END AS city,
  TIMESTAMPTZ '2026-01-15 09:00:00+00' + ((g % 320) || ' days')::INTERVAL
FROM generate_series(1, 5000) AS g
CROSS JOIN name_pools np;

SELECT setval(pg_get_serial_sequence('seatrush.users', 'user_id'), 5000, true);

-- -----------------------------------------------------------------------------
-- 2. departments (6 rows) and staff (40 rows, 4-level manager hierarchy)
-- -----------------------------------------------------------------------------
INSERT INTO seatrush.departments (dept_id, dept_name, budget, location)
OVERRIDING SYSTEM VALUE
VALUES
  (1, 'Executive',                18000000.00, 'Lahore'),
  (2, 'Engineering',              42000000.00, 'Lahore'),
  (3, 'Event Operations',         28000000.00, 'Karachi'),
  (4, 'Box Office',               19000000.00, 'Lahore'),
  (5, 'Marketing & Partnerships', 22000000.00, 'Islamabad'),
  (6, 'Finance & Audit',          16000000.00, 'Karachi');

SELECT setval(pg_get_serial_sequence('seatrush.departments', 'dept_id'), 6, true);

WITH staff_names AS (
  SELECT
    ARRAY[
      'Zainab', 'Omar', 'Samina', 'kashif', 'Nadia', 'Farhan', 'Sadia', 'Adeel',
      'Tahira', 'Junaid', 'Lubna', 'Rizwan', 'fouzia', 'Shahzad', 'Amna', 'waqar',
      'Huma', 'Naveed', 'Saima', 'irfan', 'Bushra', 'atir', 'Kiran', 'Zubair',
      'Madiha', 'Sohail', 'anila', 'Yasir', 'Shazia', 'tahir', 'Uzma', 'Adnan',
      'farah', 'Rehan', 'Nighat', 'zahid', 'komal', 'Babar', 'erum', 'Majid'
    ] AS fnames,
    ARRAY[
      'Malik', 'Farooq', 'Qureshi', 'Siddiqui', 'Mirza', 'Sheikh', 'Hashmi', 'Javed',
      'Ansari', 'Baig', 'Chaudhry', 'Rizvi', 'Iqbal', 'Niazi', 'Shah', 'Butt',
      'Awan', 'Gillani', 'Abbasi', 'Lodhi'
    ] AS lnames
)
INSERT INTO seatrush.staff (
  staff_id, user_id, first_name, last_name, email, dept_id, salary, hire_date, manager_id, is_active
)
OVERRIDING SYSTEM VALUE
SELECT
  s AS staff_id,
  CASE
    WHEN s = 1 THEN 1
    WHEN s BETWEEN 17 AND 26 THEN s
    ELSE NULL
  END AS user_id,
  initcap(sn.fnames[s]) AS first_name,
  initcap(sn.lnames[1 + ((s - 1) % array_length(sn.lnames, 1))]) AS last_name,
  format('staff%s.%s@seatrush.example', s, lower(sn.fnames[s])) AS email,
  CASE
    WHEN s = 1 THEN 1
    WHEN s BETWEEN 2 AND 6 THEN s
    WHEN s BETWEEN 7 AND 16 THEN 2 + ((s - 7) / 2)
    WHEN s BETWEEN 17 AND 26 THEN 4
    ELSE 2 + ((s - 27) % 5)
  END AS dept_id,
  CASE
    WHEN s = 1 THEN 450000.00
    WHEN s BETWEEN 2 AND 6 THEN 280000.00 + ((s - 2) * 12000.00)
    WHEN s BETWEEN 7 AND 16 THEN 175000.00 + ((s - 7) * 4500.00)
    ELSE 85000.00 + ((s - 17) * 2500.00)
  END AS salary,
  (DATE '2023-03-01' + ((s * 19) || ' days')::INTERVAL)::DATE AS hire_date,
  CASE
    WHEN s = 1 THEN NULL
    WHEN s BETWEEN 2 AND 6 THEN 1
    WHEN s BETWEEN 7 AND 16 THEN 2 + ((s - 7) / 2)
    WHEN s BETWEEN 17 AND 26 THEN 11 + ((s - 17) % 2)
    ELSE 7 + ((s - 27) % 10)
  END AS manager_id,
  (s <> 40) AS is_active
FROM generate_series(1, 40) AS s
CROSS JOIN staff_names sn;

SELECT setval(pg_get_serial_sequence('seatrush.staff', 'staff_id'), 40, true);

-- Trigger live salary raises (within 30% limit) to populate salary_history and audit_log
UPDATE seatrush.staff
SET salary = ROUND(salary * 1.10, 2)
WHERE staff_id IN (2, 7, 17);

-- -----------------------------------------------------------------------------
-- 3. venues (12 fictional venues; venue_id = 3 is Gulberg Arena in Lahore)
-- -----------------------------------------------------------------------------
INSERT INTO seatrush.venues (venue_id, name, city, address, capacity, lat, lng)
OVERRIDING SYSTEM VALUE
VALUES
  (1,  'Clifton Bay Amphitheatre',  'Karachi',    'Marine Promenade, Block 4, Clifton, Karachi',          1000, 24.813800, 67.029900),
  (2,  'Margalla Cultural Hall',    'Islamabad',  'Constitution Avenue, Sector F-5, Islamabad',           1000, 33.729400, 73.093100),
  (3,  'Gulberg Arena',             'Lahore',     'Main Boulevard, Block D-1, Gulberg III, Lahore',       1000, 31.520000, 74.350000),
  (4,  'Korangi Dome',              'Karachi',    ' Shahrah-e-Faisal North, Karsaz, Karachi',             1000, 24.877200, 67.088200),
  (5,  'Canal View Pavilion',       'Lahore',     'Canal Bank Road, Johar Town, Lahore',                  1000, 31.469700, 74.272800),
  (6,  'Potohar Grand Auditorium',  'Rawalpindi', 'Mall Road, Saddar Cantt, Rawalpindi',                  1000, 33.597300, 73.047900),
  (7,  'Lyallpur Expo Theatre',     'Faisalabad', 'Canal Expressway, Peoples Colony, Faisalabad',         1000, 31.418700, 73.079100),
  (8,  'Bahauddin Courtyard Stage', 'Multan',     'Bosan Road, Gulgasht Colony, Multan',                  1000, 30.220200, 71.485100),
  (9,  'Khyber Heritage Center',    'Peshawar',   'University Road, Hayatabad Phase 1, Peshawar',         1000, 33.999500, 71.482800),
  (10, 'Chiltan Performing Arts',   'Quetta',     'Zarghoon Road, Cantt Area, Quetta',                    1000, 30.199800, 67.018500),
  (11, 'Walled City Royal Lawn',    'Lahore',     'Fort Road Cultural Precinct, Lahore',                  1000, 31.588000, 74.310500),
  (12, 'Zero Point Convention Hub', 'Islamabad',  'Srinagar Highway, Sector H-8, Islamabad',              1000, 33.684400, 73.047900);

SELECT setval(pg_get_serial_sequence('seatrush.venues', 'venue_id'), 12, true);

-- -----------------------------------------------------------------------------
-- 4. seats (12,000 physical seats = 1,000 per venue)
--    5 sections ('A'..'E') x 10 rows ('A'..'J') x 20 seats (1..20)
-- -----------------------------------------------------------------------------
INSERT INTO seatrush.seats (venue_id, section, row_label, seat_number, tier)
SELECT
  v.venue_id,
  sec.section,
  rw.row_label,
  sn AS seat_number,
  CASE
    WHEN sec.section = 'A' AND rw.row_idx <= 4 THEN 'vip'
    WHEN sec.section IN ('A', 'B')             THEN 'premium'
    ELSE 'standard'
  END AS tier
FROM seatrush.venues v
CROSS JOIN (
  VALUES ('A', 1), ('B', 2), ('C', 3), ('D', 4), ('E', 5)
) AS sec(section, sec_idx)
CROSS JOIN (
  VALUES
    ('A', 1), ('B', 2), ('C', 3), ('D', 4), ('E', 5),
    ('F', 6), ('G', 7), ('H', 8), ('I', 9), ('J', 10)
) AS rw(row_label, row_idx)
CROSS JOIN generate_series(1, 20) AS sn
ORDER BY v.venue_id, sec.sec_idx, rw.row_idx, sn;

-- -----------------------------------------------------------------------------
-- 5. events (150 fictional events; event_id = 12 is "Qawwali Night" at venue 3)
--    Statuses:
--      1..5           -> sold_out  (5 events)
--      6..11, 13..21  -> completed (15 events)
--      12, 22..140    -> on_sale   (120 events)
--      141..145       -> draft     (5 events)
--      146..150       -> cancelled (5 events)
-- -----------------------------------------------------------------------------
WITH event_meta AS (
  SELECT
    ARRAY['music', 'comedy', 'theatre', 'sports', 'conference', 'festival'] AS categories,
    ARRAY[
      'Sufi Mehfil Evening', 'Stand-Up Gala', 'Classical Tabla Fusion', 'Tech Builders Summit',
      'Drama Festival Premiere', 'Indie Rock Showcase', 'Urdu Mushaira Night', 'Startup Pitch Arena',
      'Acoustic Sunset Session', 'Championship Watch Party', 'Folk Heritage Concert', 'Comedy Roast Live',
      'Symphony Under Stars', 'AI & Data Forum', 'Spring Cultural Carnival'
    ] AS titles
)
INSERT INTO seatrush.events (
  event_id, venue_id, organizer_id, title, category, starts_at, status, base_price, created_at
)
OVERRIDING SYSTEM VALUE
SELECT
  e AS event_id,
  CASE
    WHEN e = 12 THEN 3
    ELSE 1 + ((e - 1) % 12)
  END AS venue_id,
  CASE
    WHEN e = 12 THEN 2
    ELSE 2 + ((e - 1) % 15)
  END AS organizer_id,
  CASE
    WHEN e = 12 THEN 'Qawwali Night'
    ELSE em.titles[1 + ((e - 1) % array_length(em.titles, 1))] || ' #' || e
  END AS title,
  CASE
    WHEN e = 12 THEN 'music'
    ELSE em.categories[1 + ((e - 1) % array_length(em.categories, 1))]
  END AS category,
  CASE
    WHEN e = 12 THEN TIMESTAMPTZ '2027-02-14 19:00:00+00'
    WHEN e BETWEEN 6 AND 11 OR e BETWEEN 13 AND 21 THEN
      TIMESTAMPTZ '2026-10-01 18:00:00+00' + ((e * 3) || ' days')::INTERVAL
    ELSE
      TIMESTAMPTZ '2027-01-15 18:00:00+00' + (e || ' days')::INTERVAL
  END AS starts_at,
  CASE
    WHEN e BETWEEN 1 AND 5 THEN 'sold_out'
    WHEN e BETWEEN 6 AND 11 OR e BETWEEN 13 AND 21 THEN 'completed'
    WHEN e = 12 OR e BETWEEN 22 AND 140 THEN 'on_sale'
    WHEN e BETWEEN 141 AND 145 THEN 'draft'
    ELSE 'cancelled'
  END AS status,
  CASE
    WHEN e = 12 THEN 2500.00
    ELSE 1500.00 + ((e % 8) * 500.00)
  END AS base_price,
  TIMESTAMPTZ '2026-09-01 10:00:00+00' + ((e % 90) || ' days')::INTERVAL AS created_at
FROM generate_series(1, 150) AS e
CROSS JOIN event_meta em;

SELECT setval(pg_get_serial_sequence('seatrush.events', 'event_id'), 150, true);

-- -----------------------------------------------------------------------------
-- 6. Bulk load 150,000 event_seats, 50,000 bookings, 100,000 booking_items,
--    45,000 payments, and 50,000 synced outbox rows
-- -----------------------------------------------------------------------------
-- Disable user row triggers during deterministic set-based load, then re-enable
ALTER TABLE seatrush.event_seats DISABLE TRIGGER USER;
ALTER TABLE seatrush.bookings    DISABLE TRIGGER USER;
ALTER TABLE seatrush.payments    DISABLE TRIGGER USER;

INSERT INTO seatrush.event_seats (event_id, seat_id, price, status, held_by, held_until)
SELECT
  e.event_id,
  s.seat_id,
  CASE s.tier
    WHEN 'vip'     THEN ROUND(e.base_price * 2.50, 2)
    WHEN 'premium' THEN ROUND(e.base_price * 1.60, 2)
    ELSE e.base_price
  END AS price,
  'available' AS status,
  NULL AS held_by,
  NULL AS held_until
FROM seatrush.events e
JOIN seatrush.seats s
  ON s.venue_id = e.venue_id
ORDER BY e.event_id, s.seat_id;

-- Pair seats deterministically within each event: 500 disjoint 2-seat slots per event
CREATE TEMP TABLE tmp_event_slots ON COMMIT DROP AS
SELECT
  event_id,
  ((rn + 1) / 2)::INTEGER AS slot_k,
  MIN(seat_id) FILTER (WHERE rn % 2 = 1) AS seat_id_1,
  MIN(price)   FILTER (WHERE rn % 2 = 1) AS price_1,
  MIN(seat_id) FILTER (WHERE rn % 2 = 0) AS seat_id_2,
  MIN(price)   FILTER (WHERE rn % 2 = 0) AS price_2
FROM (
  SELECT
    es.event_id,
    es.seat_id,
    es.price,
    ROW_NUMBER() OVER (PARTITION BY es.event_id ORDER BY es.seat_id ASC) AS rn
  FROM seatrush.event_seats es
) numbered
GROUP BY event_id, ((rn + 1) / 2);

CREATE INDEX idx_tmp_event_slots ON tmp_event_slots (event_id, slot_k);

-- Plan all 50,000 bookings:
--   43,000 confirmed + 1,000 pending (disjoint active seat slots)
--   + 3,500 cancelled + 2,500 expired (inactive historical items)
CREATE TEMP TABLE tmp_booking_plan ON COMMIT DROP AS
WITH raw_plan AS (
  -- A. sold_out events 1..5: 5 * 500 = 2,500 confirmed bookings (100% sold)
  SELECT
    e AS event_id,
    k AS slot_k,
    'confirmed'::VARCHAR(10) AS status,
    true AS is_active,
    1 AS grp
  FROM generate_series(1, 5) AS e
  CROSS JOIN generate_series(1, 500) AS k

  UNION ALL

  -- B. event 12 ("Qawwali Night"): 290 confirmed (580 sold) + 4 pending (8 held) -> 412 available
  SELECT
    12 AS event_id,
    k AS slot_k,
    CASE WHEN k <= 290 THEN 'confirmed' ELSE 'pending' END::VARCHAR(10) AS status,
    true AS is_active,
    2 AS grp
  FROM generate_series(1, 294) AS k

  UNION ALL

  -- C. completed events (6..11, 13..21 = 15 events): 10*301 + 5*300 = 4,510 confirmed
  SELECT
    ev.event_id,
    k AS slot_k,
    'confirmed'::VARCHAR(10) AS status,
    true AS is_active,
    3 AS grp
  FROM (
    SELECT event_id, ROW_NUMBER() OVER (ORDER BY event_id) AS ord
    FROM seatrush.events
    WHERE status = 'completed'
  ) ev
  CROSS JOIN LATERAL generate_series(1, CASE WHEN ev.ord <= 10 THEN 301 ELSE 300 END) AS k

  UNION ALL

  -- D1. other 119 on_sale events (22..140): 119 * 300 = 35,700 confirmed
  SELECT
    e AS event_id,
    k AS slot_k,
    'confirmed'::VARCHAR(10) AS status,
    true AS is_active,
    4 AS grp
  FROM generate_series(22, 140) AS e
  CROSS JOIN generate_series(1, 300) AS k

  UNION ALL

  -- D2. other 119 on_sale events (22..140): 44*9 + 75*8 = 996 pending
  SELECT
    e AS event_id,
    k AS slot_k,
    'pending'::VARCHAR(10) AS status,
    true AS is_active,
    5 AS grp
  FROM generate_series(22, 140) AS e
  CROSS JOIN LATERAL generate_series(301, CASE WHEN e <= 65 THEN 309 ELSE 308 END) AS k

  UNION ALL

  -- E. 6,000 historical inactive bookings (3,500 cancelled + 2,500 expired) across 120 on_sale events
  SELECT
    ev.event_id,
    k AS slot_k,
    CASE
      WHEN ((ev.ord - 1) * 50 + k) <= 3500 THEN 'cancelled'
      ELSE 'expired'
    END::VARCHAR(10) AS status,
    false AS is_active,
    6 AS grp
  FROM (
    SELECT event_id, ROW_NUMBER() OVER (ORDER BY event_id) AS ord
    FROM seatrush.events
    WHERE status = 'on_sale'
  ) ev
  CROSS JOIN generate_series(1, 50) AS k
)
SELECT
  ROW_NUMBER() OVER (ORDER BY rp.grp, rp.event_id, rp.slot_k)::BIGINT AS booking_id,
  CASE
    -- Ensure Ayesha Khan (user_id = 101) owns the first confirmed booking on Qawwali Night (event 12)
    WHEN rp.event_id = 12 AND rp.slot_k = 1 AND rp.is_active THEN 101
    ELSE 27 + (((rp.event_id * 31 + rp.slot_k * 17 + rp.grp * 13) % (5000 - 27 + 1)))
  END::INTEGER AS user_id,
  rp.event_id,
  rp.slot_k,
  rp.status,
  rp.is_active,
  sl.seat_id_1,
  sl.price_1,
  sl.seat_id_2,
  sl.price_2,
  (sl.price_1 + sl.price_2)::NUMERIC(12, 2) AS total_amount,
  CASE
    WHEN rp.status = 'pending' THEN now() - INTERVAL '2 minutes'
    ELSE TIMESTAMPTZ '2026-10-01 08:00:00+00'
         + (((rp.event_id * 11 + rp.slot_k) % 80) || ' days')::INTERVAL
         + ((rp.slot_k % 12) || ' hours')::INTERVAL
  END AS created_at
FROM raw_plan rp
JOIN tmp_event_slots sl
  ON sl.event_id = rp.event_id
 AND sl.slot_k   = rp.slot_k;

-- Update event_seats for all active bookings (sold for confirmed, held for pending)
UPDATE seatrush.event_seats es
SET
  status     = CASE WHEN bp.status = 'confirmed' THEN 'sold' ELSE 'held' END,
  held_by    = CASE WHEN bp.status = 'pending' THEN bp.user_id ELSE NULL END,
  held_until = CASE WHEN bp.status = 'pending' THEN bp.created_at + INTERVAL '2 hours' ELSE NULL END
FROM (
  SELECT event_id, seat_id_1 AS seat_id, status, user_id, created_at
  FROM tmp_booking_plan
  WHERE is_active = true
  UNION ALL
  SELECT event_id, seat_id_2 AS seat_id, status, user_id, created_at
  FROM tmp_booking_plan
  WHERE is_active = true
) bp
WHERE es.event_id = bp.event_id
  AND es.seat_id  = bp.seat_id;

-- Insert 50,000 bookings
INSERT INTO seatrush.bookings (
  booking_id, user_id, event_id, status, total_amount, created_at, expires_at, confirmed_at
)
OVERRIDING SYSTEM VALUE
SELECT
  bp.booking_id,
  bp.user_id,
  bp.event_id,
  bp.status,
  bp.total_amount,
  bp.created_at,
  CASE
    WHEN bp.status = 'pending' THEN bp.created_at + INTERVAL '2 hours'
    ELSE bp.created_at + INTERVAL '10 minutes'
  END AS expires_at,
  CASE
    WHEN bp.status = 'confirmed' THEN bp.created_at + INTERVAL '3 minutes'
    ELSE NULL
  END AS confirmed_at
FROM tmp_booking_plan bp
ORDER BY bp.booking_id;

SELECT setval(pg_get_serial_sequence('seatrush.bookings', 'booking_id'), 50000, true);

-- Insert 100,000 booking_items (2 per booking)
INSERT INTO seatrush.booking_items (booking_id, event_id, seat_id, price, is_active)
SELECT booking_id, event_id, seat_id, price, is_active
FROM (
  SELECT booking_id, event_id, seat_id_1 AS seat_id, price_1 AS price, is_active
  FROM tmp_booking_plan
  UNION ALL
  SELECT booking_id, event_id, seat_id_2 AS seat_id, price_2 AS price, is_active
  FROM tmp_booking_plan
) items
ORDER BY booking_id, seat_id;

-- Insert 45,000 payments (43,000 succeeded for confirmed + 2,000 refunded for cancelled)
WITH payable_bookings AS (
  SELECT
    bp.booking_id,
    bp.total_amount,
    'succeeded'::VARCHAR(15) AS pay_status,
    bp.created_at + INTERVAL '3 minutes' AS paid_at
  FROM tmp_booking_plan bp
  WHERE bp.status = 'confirmed'

  UNION ALL

  SELECT
    c.booking_id,
    c.total_amount,
    'refunded'::VARCHAR(15) AS pay_status,
    c.created_at + INTERVAL '4 minutes' AS paid_at
  FROM (
    SELECT booking_id, total_amount, created_at
    FROM tmp_booking_plan
    WHERE status = 'cancelled'
    ORDER BY booking_id ASC
    LIMIT 2000
  ) c
)
INSERT INTO seatrush.payments (booking_id, amount, method, status, provider_ref, created_at)
SELECT
  pb.booking_id,
  pb.total_amount,
  (ARRAY['card', 'wallet', 'cash'])[1 + (pb.booking_id % 3)] AS method,
  pb.pay_status,
  format('seed_pay_%s', pb.booking_id) AS provider_ref,
  pb.paid_at
FROM payable_bookings pb
ORDER BY pb.booking_id;

-- Insert 50,000 already-processed outbox records (backlog = 0 after seed)
INSERT INTO seatrush.outbox (
  aggregate_type, aggregate_id, event_type, payload, created_at, processed_at
)
SELECT
  'booking' AS aggregate_type,
  bp.booking_id AS aggregate_id,
  CASE bp.status
    WHEN 'pending'   THEN 'booking.held'
    WHEN 'confirmed' THEN 'booking.confirmed'
    WHEN 'cancelled' THEN 'booking.cancelled'
    WHEN 'expired'   THEN 'booking.expired'
  END AS event_type,
  jsonb_build_object(
    'pgBookingId', bp.booking_id,
    'pgEventId', bp.event_id,
    'user', jsonb_build_object('pgUserId', bp.user_id, 'name', u.full_name),
    'event', jsonb_build_object('title', e.title, 'startsAt', e.starts_at),
    'seats', jsonb_build_array(
      jsonb_build_object('seatId', bp.seat_id_1, 'price', bp.price_1),
      jsonb_build_object('seatId', bp.seat_id_2, 'price', bp.price_2)
    ),
    'total', bp.total_amount,
    'status', bp.status,
    'createdAt', bp.created_at
  ) AS payload,
  bp.created_at,
  bp.created_at + INTERVAL '1 second' AS processed_at
FROM tmp_booking_plan bp
JOIN seatrush.users u  ON u.user_id  = bp.user_id
JOIN seatrush.events e ON e.event_id = bp.event_id
ORDER BY bp.booking_id;

-- Seed multi-month audit_log entries across 2026-10..2026-12 so range partition pruning
-- is immediately demonstrable on seeded bookings
INSERT INTO seatrush.audit_log (
  table_name, operation, row_pk, old_data, new_data, changed_by, changed_at
)
SELECT
  'bookings' AS table_name,
  'INSERT' AS operation,
  bp.booking_id::TEXT AS row_pk,
  NULL AS old_data,
  jsonb_build_object(
    'booking_id', bp.booking_id,
    'user_id', bp.user_id,
    'event_id', bp.event_id,
    'status', bp.status,
    'total_amount', bp.total_amount
  ) AS new_data,
  'seatrush_seed' AS changed_by,
  bp.created_at AS changed_at
FROM tmp_booking_plan bp
WHERE bp.booking_id <= 500
ORDER BY bp.booking_id;

-- Re-enable user triggers on all tables
ALTER TABLE seatrush.event_seats ENABLE TRIGGER USER;
ALTER TABLE seatrush.bookings    ENABLE TRIGGER USER;
ALTER TABLE seatrush.payments    ENABLE TRIGGER USER;

-- Refresh materialized view if already created so analytics queries reflect seeded sales immediately
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_matviews
    WHERE schemaname = 'seatrush'
      AND matviewname = 'mv_daily_sales'
  ) THEN
    REFRESH MATERIALIZED VIEW seatrush.mv_daily_sales;
  END IF;
END
$$;

COMMIT;
