-- =============================================================================
-- SeatRush PostgreSQL Views and Materialized Views
-- Source: docs/03_DATA_MODEL.md, docs/02_API_CONTRACT.md, docs/SECURITY.md
-- Views: v_event_revenue, v_available_seats, v_staff_directory,
--        v_org_hierarchy, v_booking_details
-- Materialized View: mv_daily_sales
-- Idempotent: safe to run multiple times.
-- =============================================================================

SET search_path TO seatrush, public;

-- -----------------------------------------------------------------------------
-- 1. v_event_revenue
-- Aggregated seat availability and confirmed revenue per event for the organizer
-- dashboard and analyst reporting. Supports optional session-level organizer
-- scoping via `SET seatrush.organizer_id = '<user_id>'`.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW seatrush.v_event_revenue AS
SELECT
  e.event_id,
  e.title,
  e.category,
  e.status,
  e.starts_at,
  e.base_price,
  e.venue_id,
  v.name AS venue_name,
  v.city,
  e.organizer_id,
  u.full_name AS organizer_name,
  COALESCE(seat_stats.total_seats, 0)::INTEGER AS total_seats,
  COALESCE(seat_stats.tickets_sold, 0)::INTEGER AS tickets_sold,
  COALESCE(seat_stats.seats_held, 0)::INTEGER AS seats_held,
  COALESCE(seat_stats.seats_available, 0)::INTEGER AS seats_available,
  COALESCE(booking_stats.confirmed_bookings, 0)::INTEGER AS confirmed_bookings,
  COALESCE(booking_stats.revenue, 0)::NUMERIC(14, 2) AS revenue
FROM seatrush.events e
JOIN seatrush.venues v
  ON v.venue_id = e.venue_id
JOIN seatrush.users u
  ON u.user_id = e.organizer_id
LEFT JOIN (
  SELECT
    es.event_id,
    COUNT(*) AS total_seats,
    COUNT(*) FILTER (WHERE es.status = 'sold') AS tickets_sold,
    COUNT(*) FILTER (WHERE es.status = 'held') AS seats_held,
    COUNT(*) FILTER (WHERE es.status = 'available') AS seats_available
  FROM seatrush.event_seats es
  GROUP BY es.event_id
) seat_stats
  ON seat_stats.event_id = e.event_id
LEFT JOIN (
  SELECT
    b.event_id,
    COUNT(*) AS confirmed_bookings,
    SUM(b.total_amount) AS revenue
  FROM seatrush.bookings b
  WHERE b.status = 'confirmed'
  GROUP BY b.event_id
) booking_stats
  ON booking_stats.event_id = e.event_id
WHERE (
  NULLIF(current_setting('seatrush.organizer_id', true), '') IS NULL
  OR e.organizer_id = NULLIF(current_setting('seatrush.organizer_id', true), '')::INTEGER
);

-- -----------------------------------------------------------------------------
-- 2. v_available_seats
-- Available seats joined with seat position/tier and event/venue context.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW seatrush.v_available_seats AS
SELECT
  es.event_id,
  e.title AS event_title,
  e.status AS event_status,
  e.starts_at,
  s.venue_id,
  v.name AS venue_name,
  v.city,
  es.seat_id,
  s.section,
  s.row_label,
  s.seat_number,
  format('%s-%s-%s', s.section, s.row_label, s.seat_number) AS seat_label,
  s.tier,
  es.price,
  es.status
FROM seatrush.event_seats es
JOIN seatrush.seats s
  ON s.seat_id = es.seat_id
JOIN seatrush.events e
  ON e.event_id = es.event_id
JOIN seatrush.venues v
  ON v.venue_id = s.venue_id
WHERE es.status = 'available'
  AND (
    NULLIF(current_setting('seatrush.organizer_id', true), '') IS NULL
    OR e.organizer_id = NULLIF(current_setting('seatrush.organizer_id', true), '')::INTEGER
  );

-- -----------------------------------------------------------------------------
-- 3. v_staff_directory (no salary column exposed!)
-- Least-privilege staff directory view hiding salary and department budget.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW seatrush.v_staff_directory AS
SELECT
  st.staff_id,
  st.user_id,
  st.first_name,
  st.last_name,
  (st.first_name || ' ' || st.last_name) AS full_name,
  st.email,
  st.dept_id,
  d.dept_name,
  d.location,
  st.hire_date,
  st.manager_id,
  CASE
    WHEN mgr.staff_id IS NOT NULL THEN (mgr.first_name || ' ' || mgr.last_name)
    ELSE NULL
  END AS manager_name,
  st.is_active
FROM seatrush.staff st
JOIN seatrush.departments d
  ON d.dept_id = st.dept_id
LEFT JOIN seatrush.staff mgr
  ON mgr.staff_id = st.manager_id;

-- -----------------------------------------------------------------------------
-- 4. v_org_hierarchy (recursive CTE view)
-- Traverses the staff manager_id tree from top-level executives downward with
-- cycle protection and omits salary.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW seatrush.v_org_hierarchy AS
WITH RECURSIVE org_tree AS (
  SELECT
    st.staff_id,
    st.first_name,
    st.last_name,
    (st.first_name || ' ' || st.last_name) AS full_name,
    st.email,
    st.dept_id,
    st.manager_id,
    CAST(NULL AS TEXT) AS manager_name,
    1 AS level,
    (st.first_name || ' ' || st.last_name)::TEXT AS hierarchy_path,
    ARRAY[st.staff_id] AS visited_ids,
    st.is_active
  FROM seatrush.staff st
  WHERE st.manager_id IS NULL

  UNION ALL

  SELECT
    c.staff_id,
    c.first_name,
    c.last_name,
    (c.first_name || ' ' || c.last_name) AS full_name,
    c.email,
    c.dept_id,
    c.manager_id,
    p.full_name AS manager_name,
    p.level + 1 AS level,
    (p.hierarchy_path || ' > ' || c.first_name || ' ' || c.last_name) AS hierarchy_path,
    p.visited_ids || c.staff_id AS visited_ids,
    c.is_active
  FROM seatrush.staff c
  JOIN org_tree p
    ON c.manager_id = p.staff_id
  WHERE NOT (c.staff_id = ANY(p.visited_ids))
)
SELECT
  ot.staff_id,
  ot.first_name,
  ot.last_name,
  ot.full_name,
  ot.email,
  ot.dept_id,
  d.dept_name,
  ot.manager_id,
  ot.manager_name,
  ot.level,
  ot.hierarchy_path,
  ot.is_active
FROM org_tree ot
JOIN seatrush.departments d
  ON d.dept_id = ot.dept_id;

-- -----------------------------------------------------------------------------
-- 5. v_booking_details
-- Read-only lookup view for box_office and API booking details (never exposes
-- users.password_hash).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW seatrush.v_booking_details AS
SELECT
  b.booking_id,
  b.status,
  b.user_id,
  u.full_name AS customer_name,
  u.email AS customer_email,
  b.event_id,
  e.title AS event_title,
  e.starts_at AS event_starts_at,
  v.venue_id,
  v.name AS venue_name,
  v.city AS venue_city,
  COALESCE(item_agg.seat_count, 0)::INTEGER AS seat_count,
  COALESCE(item_agg.seats, '[]'::jsonb) AS seats,
  b.total_amount,
  b.created_at,
  b.expires_at,
  b.confirmed_at,
  pay.payment_id,
  pay.method AS payment_method,
  pay.status AS payment_status,
  pay.amount AS payment_amount
FROM seatrush.bookings b
JOIN seatrush.users u
  ON u.user_id = b.user_id
JOIN seatrush.events e
  ON e.event_id = b.event_id
JOIN seatrush.venues v
  ON v.venue_id = e.venue_id
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) AS seat_count,
    jsonb_agg(
      jsonb_build_object(
        'seatId', bi.seat_id,
        'section', s.section,
        'row', s.row_label,
        'number', s.seat_number,
        'tier', s.tier,
        'price', bi.price,
        'isActive', bi.is_active
      )
      ORDER BY bi.seat_id ASC
    ) AS seats
  FROM seatrush.booking_items bi
  JOIN seatrush.seats s
    ON s.seat_id = bi.seat_id
  WHERE bi.booking_id = b.booking_id
) item_agg ON true
LEFT JOIN LATERAL (
  SELECT
    p.payment_id,
    p.method,
    p.status,
    p.amount
  FROM seatrush.payments p
  WHERE p.booking_id = b.booking_id
  ORDER BY p.payment_id DESC
  LIMIT 1
) pay ON true;

-- -----------------------------------------------------------------------------
-- 6. mv_daily_sales (Materialized View)
-- Pre-aggregated daily sales and ticket counts per event for fast analytics.
-- Includes a unique index on (sale_date, event_id) to allow CONCURRENT refresh.
-- -----------------------------------------------------------------------------
CREATE MATERIALIZED VIEW IF NOT EXISTS seatrush.mv_daily_sales AS
SELECT
  ((COALESCE(b.confirmed_at, b.created_at) AT TIME ZONE 'UTC')::DATE) AS sale_date,
  b.event_id,
  e.title AS event_title,
  e.category,
  COUNT(DISTINCT b.booking_id)::INTEGER AS confirmed_bookings,
  COUNT(bi.item_id)::INTEGER AS tickets_sold,
  COALESCE(SUM(bi.price), 0)::NUMERIC(14, 2) AS gross_revenue
FROM seatrush.bookings b
JOIN seatrush.events e
  ON e.event_id = b.event_id
LEFT JOIN seatrush.booking_items bi
  ON bi.booking_id = b.booking_id
 AND bi.is_active  = true
WHERE b.status = 'confirmed'
GROUP BY
  ((COALESCE(b.confirmed_at, b.created_at) AT TIME ZONE 'UTC')::DATE),
  b.event_id,
  e.title,
  e.category
WITH DATA;

CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_daily_sales_date_event
  ON seatrush.mv_daily_sales (sale_date, event_id);

REFRESH MATERIALIZED VIEW seatrush.mv_daily_sales;
