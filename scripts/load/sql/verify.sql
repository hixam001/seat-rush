-- SeatRush load-test verification queries (docs/LOAD_TEST_PLAN.md), psql edition.
-- Same checks as scripts/load/checks.js. Event ids are printed by `npm run load:prepare`
-- (also in scripts/load/out/state.json). Usage:
--   psql -v l1=151 -v l2=152 -v l3=153 -f scripts/load/sql/verify.sql
-- Expected values are given in each column alias.
SET search_path TO seatrush, public;

\echo '== ALL: duplicate active seats (expect 0 rows)'
SELECT event_id, seat_id, COUNT(*) FROM booking_items WHERE is_active GROUP BY 1, 2 HAVING COUNT(*) > 1;

\echo '== L1: concurrent bookings (50 users, 100 seats)'
SELECT
  (SELECT COUNT(*) FROM booking_items WHERE event_id = :l1 AND is_active)                       AS active_items_exp_100,
  (SELECT COUNT(*) FROM event_seats WHERE event_id = :l1 AND status = 'held')                   AS seats_held_exp_100,
  (SELECT COUNT(*) FROM event_seats WHERE event_id = :l1 AND status = 'available')              AS seats_available_exp_0,
  (SELECT COUNT(*) FROM bookings WHERE event_id = :l1)                                          AS bookings_exp_100,
  (SELECT COUNT(*) FROM bookings b LEFT JOIN booking_items i USING (booking_id)
     WHERE b.event_id = :l1 AND i.item_id IS NULL)                                              AS orphan_bookings_exp_0,
  (SELECT COUNT(*) FROM event_seats es LEFT JOIN booking_items i
     ON i.event_id = es.event_id AND i.seat_id = es.seat_id AND i.is_active
     WHERE es.event_id = :l1 AND es.status IN ('held', 'sold') AND i.item_id IS NULL)          AS seat_without_item_exp_0;

\echo '== L2: payment callback flood (100 bookings x 10 callbacks)'
SELECT
  (SELECT COUNT(*) FROM bookings WHERE event_id = :l2 AND status = 'confirmed')                 AS confirmed_exp_100,
  (SELECT COUNT(*) FROM bookings WHERE event_id = :l2 AND status = 'pending')                   AS pending_exp_0,
  (SELECT COUNT(*) FROM payments p JOIN bookings b USING (booking_id)
     WHERE b.event_id = :l2 AND p.status = 'succeeded')                                         AS payments_exp_100,
  (SELECT COUNT(*) FROM (SELECT p.booking_id FROM payments p JOIN bookings b USING (booking_id)
     WHERE b.event_id = :l2 GROUP BY 1 HAVING COUNT(*) > 1) d)                                 AS paid_twice_exp_0,
  (SELECT COUNT(*) FROM payments p JOIN bookings b USING (booking_id)
     WHERE b.event_id = :l2 AND p.amount <> b.total_amount)                                     AS amount_mismatch_exp_0,
  (SELECT COUNT(*) FROM event_seats WHERE event_id = :l2 AND status = 'sold')                   AS seats_sold_exp_100,
  (SELECT status FROM events WHERE event_id = :l2)                                              AS event_status_exp_sold_out;

\echo '== L3: review flood (200 reviews)'
SELECT
  (SELECT COUNT(*) FROM bookings WHERE event_id = :l3 AND status = 'confirmed')                 AS confirmed_exp_200,
  (SELECT COUNT(*) FROM outbox WHERE event_type = 'review.created'
     AND (payload->>'pgEventId')::int = :l3)                                                    AS review_outbox_rows_exp_200;

\echo '== Outbox backlog (expect 0 after the worker drains)'
SELECT COUNT(*) AS backlog_exp_0 FROM outbox WHERE processed_at IS NULL;

-- MongoDB (mongosh), replace E with the L3 event id:
--   db.reviews.countDocuments({ pgEventId: E })                       // 200
--   db.reviews.distinct('pgUserId', { pgEventId: E }).length          // 200
--   db.booking_snapshots.countDocuments({ pgEventId: E })             // = PG bookings for the event
--   db.booking_snapshots.countDocuments({ pgEventId: E, status: 'confirmed' })
