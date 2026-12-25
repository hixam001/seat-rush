-- SeatRush Deterministic & Idempotent Seed Data (docs/03_DATA_MODEL.md)
BEGIN;
SET LOCAL search_path TO seatrush;
TRUNCATE payments, booking_items, bookings, event_seats, events, seats, venues,
         salary_history, staff, departments, outbox, audit_log, users RESTART IDENTITY CASCADE;

WITH np AS (
  SELECT string_to_array('Ayesha,Bilal,Zainab,Omar,Fatima,Usman,Sana,Hamza,Maryam,Ali,Hira,Saad,Nadia,Kamran,Amina,Danish,Zara,Tariq,Rabia,Faisal', ',') fn,
         string_to_array('Khan,Raza,Malik,Siddiqui,Qureshi,Sheikh,Chaudhry,Mirza,Baig,Javed,Hashmi,Iqbal,Ansari,Farooq,Butt,Niazi,Rizvi,Gillani,Awan,Shah', ',') ln,
         string_to_array('Lahore,Karachi,Islamabad,Rawalpindi,Faisalabad,Multan,Peshawar,Quetta', ',') ct
)
INSERT INTO users (user_id, email, password_hash, full_name, role, city, created_at) OVERRIDING SYSTEM VALUE
SELECT g,
  CASE WHEN g = 1 THEN 'admin@seatrush.example' WHEN g = 2 THEN 'bilal.raza@seatrush.example'
       WHEN g <= 16 THEN 'organizer' || g || '@seatrush.example' WHEN g <= 26 THEN 'boxoffice' || (g - 16) || '@seatrush.example'
       WHEN g = 101 THEN 'ayesha@example.com' ELSE lower(np.fn[1 + ((g * 7) % 20)] || '.' || np.ln[1 + ((g * 13) % 20)] || '.' || g || '@example.com') END,
  '$2a$10$1uCTEiOf46vSrDpUO9qF.uZtmYYOcESqav26H5AxizNTuTX9eLDRK',
  CASE WHEN g = 1 THEN 'Hammad Tariq' WHEN g = 2 THEN 'Bilal Raza' WHEN g = 101 THEN 'Ayesha Khan'
       ELSE np.fn[1 + ((g * 7) % 20)] || ' ' || np.ln[1 + ((g * 13) % 20)] END,
  CASE WHEN g = 1 THEN 'admin' WHEN g <= 16 THEN 'organizer' WHEN g <= 26 THEN 'box_office' ELSE 'customer' END,
  CASE WHEN g IN (1, 101) THEN 'Lahore' WHEN g = 2 THEN 'Karachi' ELSE np.ct[1 + ((g * 3) % 8)] END,
  TIMESTAMPTZ '2026-01-15 09:00:00+00' + ((g % 320) || ' days')::INTERVAL
FROM generate_series(1, 4996) g CROSS JOIN np;

-- Demo logins take user_ids 4997-5000 so the seed keeps 5000 users (LOCAL USE ONLY, see docs/SETUP.md). Password for all four: SeatRushDemo!2026
INSERT INTO users (user_id, email, password_hash, full_name, role, city, created_at) OVERRIDING SYSTEM VALUE VALUES
  (4997, 'demo.customer@seatrush.example', '$2a$10$XcAJV61iyfazuCEYv4XFIO.LzlSrtdPWpMhqj7IwGDErWfq8qkDR6', 'Demo Customer', 'customer', 'Lahore', TIMESTAMPTZ '2026-01-15 09:00:00+00'),
  (4998, 'demo.organizer@seatrush.example', '$2a$10$XcAJV61iyfazuCEYv4XFIO.LzlSrtdPWpMhqj7IwGDErWfq8qkDR6', 'Demo Organizer', 'organizer', 'Lahore', TIMESTAMPTZ '2026-01-15 09:00:00+00'),
  (4999, 'demo.admin@seatrush.example', '$2a$10$XcAJV61iyfazuCEYv4XFIO.LzlSrtdPWpMhqj7IwGDErWfq8qkDR6', 'Demo Admin', 'admin', 'Lahore', TIMESTAMPTZ '2026-01-15 09:00:00+00'),
  (5000, 'demo.boxoffice@seatrush.example', '$2a$10$XcAJV61iyfazuCEYv4XFIO.LzlSrtdPWpMhqj7IwGDErWfq8qkDR6', 'Demo Box Office', 'box_office', 'Lahore', TIMESTAMPTZ '2026-01-15 09:00:00+00');

INSERT INTO departments (dept_id, dept_name, budget, location) OVERRIDING SYSTEM VALUE VALUES
  (1,'Executive',18000000,'Lahore'),(2,'Engineering',42000000,'Lahore'),(3,'Event Operations',28000000,'Karachi'),
  (4,'Box Office',19000000,'Lahore'),(5,'Marketing & Partnerships',22000000,'Islamabad'),(6,'Finance & Audit',16000000,'Karachi');

WITH sn AS (
  SELECT string_to_array('Zainab,Omar,Samina,Kashif,Nadia,Farhan,Sadia,Adeel,Tahira,Junaid,Lubna,Rizwan,Fouzia,Shahzad,Amna,Waqar,Huma,Naveed,Saima,Irfan', ',') fn,
         string_to_array('Malik,Farooq,Qureshi,Siddiqui,Mirza,Sheikh,Hashmi,Javed,Ansari,Baig,Chaudhry,Rizvi,Iqbal,Niazi,Shah,Butt,Awan,Gillani,Abbasi,Lodhi', ',') ln
)
INSERT INTO staff (staff_id, user_id, first_name, last_name, email, dept_id, salary, hire_date, manager_id, is_active) OVERRIDING SYSTEM VALUE
SELECT s, CASE WHEN s = 1 THEN 1 WHEN s BETWEEN 17 AND 26 THEN s END,
  sn.fn[1 + ((s - 1) % 20)], sn.ln[1 + ((s * 3) % 20)], 'staff' || s || '@seatrush.example',
  CASE WHEN s = 1 THEN 1 WHEN s <= 6 THEN s WHEN s <= 16 THEN 2 + ((s - 7) / 2) WHEN s <= 26 THEN 4 ELSE 2 + ((s - 27) % 5) END,
  CASE WHEN s = 1 THEN 450000 WHEN s <= 6 THEN 280000 + ((s - 2) * 12000) WHEN s <= 16 THEN 175000 + ((s - 7) * 4500) ELSE 85000 + ((s - 17) * 2500) END,
  (DATE '2023-03-01' + ((s * 19) || ' days')::INTERVAL)::DATE,
  CASE WHEN s = 1 THEN NULL WHEN s <= 6 THEN 1 WHEN s <= 16 THEN 2 + ((s - 7) / 2) WHEN s <= 26 THEN 11 + ((s - 17) % 2) ELSE 7 + ((s - 27) % 10) END,
  (s <> 40)
FROM generate_series(1, 40) s CROSS JOIN sn;
UPDATE staff SET salary = ROUND(salary * 1.10, 2) WHERE staff_id IN (2, 7, 17);

INSERT INTO venues (venue_id, name, city, address, capacity, lat, lng) OVERRIDING SYSTEM VALUE VALUES
  (1,'Clifton Amphitheatre','Karachi','Clifton',1000,24.81,67.03),(2,'Margalla Hall','Islamabad','F-5',1000,33.73,73.09),
  (3,'Gulberg Arena','Lahore','Gulberg III',1000,31.52,74.35),(4,'Korangi Dome','Karachi','Karsaz',1000,24.88,67.09),
  (5,'Canal Pavilion','Lahore','Johar Town',1000,31.47,74.27),(6,'Potohar Auditorium','Rawalpindi','Saddar',1000,33.60,73.05),
  (7,'Lyallpur Theatre','Faisalabad','Canal Rd',1000,31.42,73.08),(8,'Bahauddin Stage','Multan','Bosan Rd',1000,30.22,71.49),
  (9,'Khyber Center','Peshawar','Hayatabad',1000,34.00,71.48),(10,'Chiltan Arts','Quetta','Zarghoon Rd',1000,30.20,67.02),
  (11,'Walled City Lawn','Lahore','Fort Rd',1000,31.59,74.31),(12,'Zero Point Hub','Islamabad','H-8',1000,33.68,73.05);

INSERT INTO seats (venue_id, section, row_label, seat_number, tier)
SELECT v.venue_id, chr(64 + si), chr(64 + ri), sn, CASE WHEN si = 1 AND ri <= 4 THEN 'vip' WHEN si <= 2 THEN 'premium' ELSE 'standard' END
FROM venues v CROSS JOIN generate_series(1, 5) si CROSS JOIN generate_series(1, 10) ri CROSS JOIN generate_series(1, 20) sn
ORDER BY v.venue_id, si, ri, sn;

WITH em AS (
  SELECT string_to_array('music,comedy,theatre,sports,conference,festival', ',') cats,
         string_to_array('Sufi Mehfil,Stand-Up Gala,Tabla Fusion,Tech Summit,Drama Premiere,Indie Showcase,Mushaira Night,Pitch Arena,Folk Concert,AI Forum', ',') titles
)
INSERT INTO events (event_id, venue_id, organizer_id, title, category, starts_at, status, base_price, created_at) OVERRIDING SYSTEM VALUE
SELECT e, CASE WHEN e = 12 THEN 3 ELSE 1 + ((e - 1) % 12) END, CASE WHEN e = 12 THEN 2 ELSE 2 + ((e - 1) % 15) END,
  CASE WHEN e = 12 THEN 'Qawwali Night' ELSE em.titles[1 + ((e - 1) % 10)] || ' #' || e END,
  CASE WHEN e = 12 THEN 'music' ELSE em.cats[1 + ((e - 1) % 6)] END,
  CASE WHEN e = 12 THEN TIMESTAMPTZ '2027-02-14 19:00:00+00'
       WHEN e BETWEEN 6 AND 11 OR e BETWEEN 13 AND 21 THEN TIMESTAMPTZ '2026-10-01 18:00:00+00' + ((e * 3) || ' days')::INTERVAL
       ELSE TIMESTAMPTZ '2027-01-15 18:00:00+00' + (e || ' days')::INTERVAL END,
  CASE WHEN e <= 5 THEN 'sold_out' WHEN e BETWEEN 6 AND 11 OR e BETWEEN 13 AND 21 THEN 'completed'
       WHEN e = 12 OR e BETWEEN 22 AND 140 THEN 'on_sale' WHEN e <= 145 THEN 'draft' ELSE 'cancelled' END,
  CASE WHEN e = 12 THEN 2500 ELSE 1500 + ((e % 8) * 500) END,
  TIMESTAMPTZ '2026-09-01 10:00:00+00' + ((e % 90) || ' days')::INTERVAL
FROM generate_series(1, 150) e CROSS JOIN em;
-- Demo organizer (user 4998) owns on-sale event 140; mirrored in db/mongo/seed.js.
UPDATE events SET organizer_id = 4998 WHERE event_id = 140;

ALTER TABLE event_seats DISABLE TRIGGER USER;
ALTER TABLE bookings DISABLE TRIGGER USER;
ALTER TABLE payments DISABLE TRIGGER USER;

INSERT INTO event_seats (event_id, seat_id, price, status)
SELECT e.event_id, s.seat_id, CASE s.tier WHEN 'vip' THEN ROUND(e.base_price * 2.5, 2) WHEN 'premium' THEN ROUND(e.base_price * 1.6, 2) ELSE e.base_price END, 'available'
FROM events e JOIN seats s USING (venue_id) ORDER BY e.event_id, s.seat_id;

CREATE TEMP TABLE tmp_slots ON COMMIT DROP AS
SELECT event_id, ((rn + 1) / 2)::INT slot_k, MIN(seat_id) FILTER (WHERE rn % 2 = 1) s1, MIN(price) FILTER (WHERE rn % 2 = 1) p1,
       MIN(seat_id) FILTER (WHERE rn % 2 = 0) s2, MIN(price) FILTER (WHERE rn % 2 = 0) p2
FROM (SELECT event_id, seat_id, price, ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY seat_id) rn FROM event_seats) n
GROUP BY event_id, ((rn + 1) / 2);
CREATE INDEX idx_tmp_slots ON tmp_slots (event_id, slot_k);

CREATE TEMP TABLE tmp_plan ON COMMIT DROP AS
WITH rp AS (
  SELECT e event_id, k slot_k, CASE WHEN (e = 12 AND k > 290) OR (e >= 22 AND k > 300) THEN 'pending' ELSE 'confirmed' END::VARCHAR(10) status, true is_active, 1 grp
  FROM generate_series(1, 140) e
  CROSS JOIN LATERAL generate_series(1, CASE WHEN e <= 5 THEN 500 WHEN e = 12 THEN 294 WHEN e <= 16 THEN 301 WHEN e <= 21 THEN 300 WHEN e <= 65 THEN 309 ELSE 308 END) k
  UNION ALL
  SELECT ev.event_id, k, CASE WHEN ((ev.ord - 1) * 50 + k) <= 3500 THEN 'cancelled' ELSE 'expired' END, false, 2
  FROM (SELECT event_id, ROW_NUMBER() OVER (ORDER BY event_id) ord FROM events WHERE status = 'on_sale') ev CROSS JOIN generate_series(1, 50) k
)
SELECT ROW_NUMBER() OVER (ORDER BY rp.grp, rp.event_id, rp.slot_k)::BIGINT booking_id,
  CASE WHEN rp.event_id = 12 AND rp.slot_k = 1 AND rp.is_active THEN 101 ELSE 27 + (((rp.event_id * 31 + rp.slot_k * 17 + rp.grp * 13) % 4974)) END::INT user_id,
  rp.event_id, rp.status, rp.is_active, sl.s1, sl.p1, sl.s2, sl.p2, (sl.p1 + sl.p2)::NUMERIC(12, 2) total_amount,
  CASE WHEN rp.status = 'pending' THEN now() - INTERVAL '2 minutes'
       ELSE TIMESTAMPTZ '2026-10-01 08:00:00+00' + (((rp.event_id * 11 + rp.slot_k) % 80) || ' days')::INTERVAL + ((rp.slot_k % 12) || ' hours')::INTERVAL END created_at
FROM rp JOIN tmp_slots sl USING (event_id, slot_k);

UPDATE event_seats es SET status = CASE WHEN bp.status = 'confirmed' THEN 'sold' ELSE 'held' END,
  held_by = CASE WHEN bp.status = 'pending' THEN bp.user_id END,
  held_until = CASE WHEN bp.status = 'pending' THEN bp.created_at + INTERVAL '2 hours' END
FROM (SELECT event_id, s1 seat_id, status, user_id, created_at FROM tmp_plan WHERE is_active
      UNION ALL SELECT event_id, s2, status, user_id, created_at FROM tmp_plan WHERE is_active) bp
WHERE es.event_id = bp.event_id AND es.seat_id = bp.seat_id;

INSERT INTO bookings (booking_id, user_id, event_id, status, total_amount, created_at, expires_at, confirmed_at) OVERRIDING SYSTEM VALUE
SELECT booking_id, user_id, event_id, status, total_amount, created_at,
       CASE WHEN status = 'pending' THEN created_at + INTERVAL '2 hours' ELSE created_at + INTERVAL '10 minutes' END,
       CASE WHEN status = 'confirmed' THEN created_at + INTERVAL '3 minutes' END
FROM tmp_plan ORDER BY booking_id;

SELECT setval(pg_get_serial_sequence('seatrush.users','user_id'),5010,true), setval(pg_get_serial_sequence('seatrush.departments','dept_id'),6,true),
       setval(pg_get_serial_sequence('seatrush.staff','staff_id'),40,true), setval(pg_get_serial_sequence('seatrush.venues','venue_id'),12,true),
       setval(pg_get_serial_sequence('seatrush.events','event_id'),150,true), setval(pg_get_serial_sequence('seatrush.bookings','booking_id'),50000,true);

INSERT INTO booking_items (booking_id, event_id, seat_id, price, is_active)
SELECT booking_id, event_id, seat_id, price, is_active FROM (
  SELECT booking_id, event_id, s1 seat_id, p1 price, is_active FROM tmp_plan
  UNION ALL SELECT booking_id, event_id, s2, p2, is_active FROM tmp_plan
) i ORDER BY booking_id, seat_id;

INSERT INTO payments (booking_id, amount, method, status, provider_ref, created_at)
SELECT booking_id, total_amount, (ARRAY['card','wallet','cash'])[1 + (booking_id % 3)], pay_status, 'seed_pay_' || booking_id, paid_at
FROM (
  SELECT booking_id, total_amount, 'succeeded'::VARCHAR(15) pay_status, created_at + INTERVAL '3 minutes' paid_at FROM tmp_plan WHERE status = 'confirmed'
  UNION ALL SELECT booking_id, total_amount, 'refunded', created_at + INTERVAL '4 minutes'
  FROM (SELECT booking_id, total_amount, created_at FROM tmp_plan WHERE status = 'cancelled' ORDER BY booking_id LIMIT 2000) c
) p ORDER BY booking_id;

INSERT INTO outbox (aggregate_type, aggregate_id, event_type, payload, created_at, processed_at)
SELECT 'booking', bp.booking_id,
  CASE bp.status WHEN 'pending' THEN 'booking.held' WHEN 'confirmed' THEN 'booking.confirmed' WHEN 'cancelled' THEN 'booking.cancelled' ELSE 'booking.expired' END,
  jsonb_build_object(
    'pgBookingId', bp.booking_id, 'pgEventId', bp.event_id, 'user', jsonb_build_object('pgUserId', bp.user_id, 'name', u.full_name),
    'event', jsonb_build_object('title', e.title, 'startsAt', e.starts_at),
    'seats', jsonb_build_array(jsonb_build_object('seatId', bp.s1, 'price', bp.p1), jsonb_build_object('seatId', bp.s2, 'price', bp.p2)),
    'total', bp.total_amount, 'status', bp.status, 'createdAt', bp.created_at
  ), bp.created_at, bp.created_at + INTERVAL '1 second'
FROM tmp_plan bp JOIN users u USING (user_id) JOIN events e USING (event_id) ORDER BY bp.booking_id;

INSERT INTO audit_log (table_name, operation, row_pk, new_data, changed_by, changed_at)
SELECT 'bookings', 'INSERT', booking_id::TEXT,
       jsonb_build_object('booking_id', booking_id, 'user_id', user_id, 'event_id', event_id, 'status', status, 'total_amount', total_amount),
       'seatrush_seed', created_at
FROM tmp_plan WHERE booking_id <= 500 ORDER BY booking_id;

ALTER TABLE event_seats ENABLE TRIGGER USER;
ALTER TABLE bookings ENABLE TRIGGER USER;
ALTER TABLE payments ENABLE TRIGGER USER;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_matviews WHERE schemaname = 'seatrush' AND matviewname = 'mv_daily_sales') THEN
    REFRESH MATERIALIZED VIEW seatrush.mv_daily_sales;
  END IF;
END $$;
COMMIT;
