-- SeatRush PostgreSQL Views and Materialized Views (docs/03_DATA_MODEL.md)
SET search_path TO seatrush;

-- Organizer isolation scope for the current session (one row; not granted to anyone).
-- restricted: the session is an organizer login (listed in organizer_logins, or a
--   non-superuser member of seatrush_organizer, including that role itself or SET ROLE to it).
-- organizer_id: taken only from organizer_logins for session_user, which SET / SET ROLE
--   cannot change; NULL (no rows) when the login is not mapped. No GUC is consulted.
CREATE OR REPLACE VIEW seatrush.v_organizer_scope AS
SELECT (
         EXISTS (SELECT 1 FROM seatrush.organizer_logins m WHERE m.login_role IN (session_user, current_user))
         OR EXISTS (SELECT 1 FROM pg_roles o JOIN pg_roles cu ON cu.rolname = current_user
                    WHERE o.rolname = 'seatrush_organizer' AND NOT cu.rolsuper
                      AND pg_has_role(current_user, o.oid, 'MEMBER'))
       ) AS restricted,
       (SELECT m.organizer_id FROM seatrush.organizer_logins m WHERE m.login_role = session_user) AS organizer_id;

CREATE OR REPLACE VIEW seatrush.v_event_revenue AS
SELECT e.event_id, e.title, e.category, e.status, e.starts_at, e.base_price,
       e.venue_id, v.name venue_name, v.city, e.organizer_id, u.full_name organizer_name,
       COALESCE(ss.tot, 0)::INT total_seats, COALESCE(ss.sold, 0)::INT tickets_sold,
       COALESCE(ss.held, 0)::INT seats_held, COALESCE(ss.avail, 0)::INT seats_available,
       COALESCE(bs.cnt, 0)::INT confirmed_bookings, COALESCE(bs.rev, 0)::NUMERIC(14, 2) revenue
FROM events e JOIN venues v USING (venue_id) JOIN users u ON u.user_id = e.organizer_id
LEFT JOIN (
  SELECT event_id, COUNT(*) tot, COUNT(*) FILTER (WHERE status = 'sold') sold,
         COUNT(*) FILTER (WHERE status = 'held') held, COUNT(*) FILTER (WHERE status = 'available') avail
  FROM event_seats GROUP BY event_id
) ss USING (event_id)
LEFT JOIN (SELECT event_id, COUNT(*) cnt, SUM(total_amount) rev FROM bookings WHERE status = 'confirmed' GROUP BY event_id) bs USING (event_id)
CROSS JOIN seatrush.v_organizer_scope sc
WHERE NOT sc.restricted OR e.organizer_id = sc.organizer_id;

CREATE OR REPLACE VIEW seatrush.v_available_seats AS
SELECT es.event_id, e.title event_title, e.status event_status, e.starts_at,
       s.venue_id, v.name venue_name, v.city, es.seat_id, s.section, s.row_label, s.seat_number,
       (s.section || '-' || s.row_label || '-' || s.seat_number) seat_label, s.tier, es.price, es.status
FROM event_seats es JOIN seats s USING (seat_id) JOIN events e USING (event_id) JOIN venues v ON v.venue_id = s.venue_id
CROSS JOIN seatrush.v_organizer_scope sc
WHERE es.status = 'available' AND (NOT sc.restricted OR e.organizer_id = sc.organizer_id);

CREATE OR REPLACE VIEW seatrush.v_staff_directory AS
SELECT st.staff_id, st.user_id, st.first_name, st.last_name, (st.first_name || ' ' || st.last_name) full_name,
       st.email, st.dept_id, d.dept_name, d.location, st.hire_date, st.manager_id,
       (mgr.first_name || ' ' || mgr.last_name) manager_name, st.is_active
FROM staff st JOIN departments d USING (dept_id) LEFT JOIN staff mgr ON mgr.staff_id = st.manager_id;

CREATE OR REPLACE VIEW seatrush.v_org_hierarchy AS
WITH RECURSIVE ot AS (
  SELECT st.staff_id, st.first_name, st.last_name, (st.first_name || ' ' || st.last_name) full_name,
         st.email, st.dept_id, st.manager_id, NULL::TEXT manager_name, 1 level,
         (st.first_name || ' ' || st.last_name)::TEXT hierarchy_path, ARRAY[st.staff_id] vis, st.is_active
  FROM staff st WHERE st.manager_id IS NULL
  UNION ALL
  SELECT c.staff_id, c.first_name, c.last_name, (c.first_name || ' ' || c.last_name),
         c.email, c.dept_id, c.manager_id, p.full_name, p.level + 1,
         (p.hierarchy_path || ' > ' || c.first_name || ' ' || c.last_name), p.vis || c.staff_id, c.is_active
  FROM staff c JOIN ot p ON c.manager_id = p.staff_id WHERE NOT (c.staff_id = ANY(p.vis))
)
SELECT ot.staff_id, ot.first_name, ot.last_name, ot.full_name, ot.email, ot.dept_id, d.dept_name,
       ot.manager_id, ot.manager_name, ot.level, ot.hierarchy_path, ot.is_active
FROM ot JOIN departments d USING (dept_id);

CREATE OR REPLACE VIEW seatrush.v_booking_details AS
SELECT b.booking_id, b.status, b.user_id, u.full_name customer_name, u.email customer_email,
       b.event_id, e.title event_title, e.starts_at event_starts_at, v.venue_id, v.name venue_name, v.city venue_city,
       COALESCE(ia.cnt, 0)::INT seat_count, COALESCE(ia.seats, '[]'::jsonb) seats,
       b.total_amount, b.created_at, b.expires_at, b.confirmed_at,
       pay.payment_id, pay.method payment_method, pay.status payment_status, pay.amount payment_amount
FROM bookings b JOIN users u USING (user_id) JOIN events e USING (event_id) JOIN venues v ON v.venue_id = e.venue_id
LEFT JOIN LATERAL (
  SELECT COUNT(*) cnt, jsonb_agg(jsonb_build_object(
    'seatId', bi.seat_id, 'section', s.section, 'row', s.row_label,
    'number', s.seat_number, 'tier', s.tier, 'price', bi.price, 'isActive', bi.is_active
  ) ORDER BY bi.seat_id) seats
  FROM booking_items bi JOIN seats s USING (seat_id) WHERE bi.booking_id = b.booking_id
) ia ON true
LEFT JOIN LATERAL (
  SELECT payment_id, method, status, amount FROM payments WHERE booking_id = b.booking_id ORDER BY payment_id DESC LIMIT 1
) pay ON true;

CREATE MATERIALIZED VIEW IF NOT EXISTS seatrush.mv_daily_sales AS
SELECT ((COALESCE(b.confirmed_at, b.created_at) AT TIME ZONE 'UTC')::DATE) sale_date,
       b.event_id, e.title event_title, e.category, COUNT(DISTINCT b.booking_id)::INT confirmed_bookings,
       COUNT(bi.item_id)::INT tickets_sold, COALESCE(SUM(bi.price), 0)::NUMERIC(14, 2) gross_revenue
FROM bookings b JOIN events e USING (event_id) LEFT JOIN booking_items bi ON bi.booking_id = b.booking_id AND bi.is_active
WHERE b.status = 'confirmed'
GROUP BY ((COALESCE(b.confirmed_at, b.created_at) AT TIME ZONE 'UTC')::DATE), b.event_id, e.title, e.category
WITH DATA;

CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_daily_sales_date_event ON mv_daily_sales (sale_date, event_id);
REFRESH MATERIALIZED VIEW mv_daily_sales;
