'use strict';

/**
 * Verification queries for L1-L3 (docs/LOAD_TEST_PLAN.md "Verification
 * queries"). Each PostgreSQL query takes the event id as $1 and returns one
 * row with a single integer/text column `v`. The same SQL, written for psql,
 * is in scripts/load/sql/verify.sql.
 */

const { L1, L2, L3 } = require('./scenarios');

const SQL = {
  duplicateActiveSeats: `SELECT COUNT(*)::int AS v FROM (
    SELECT event_id, seat_id FROM booking_items WHERE is_active AND event_id = $1
    GROUP BY 1, 2 HAVING COUNT(*) > 1) d`,
  activeItems: 'SELECT COUNT(*)::int AS v FROM booking_items WHERE event_id = $1 AND is_active',
  seats: 'SELECT COUNT(*)::int AS v FROM event_seats WHERE event_id = $1',
  seatsAvailable: "SELECT COUNT(*)::int AS v FROM event_seats WHERE event_id = $1 AND status = 'available'",
  seatsHeld: "SELECT COUNT(*)::int AS v FROM event_seats WHERE event_id = $1 AND status = 'held'",
  seatsSold: "SELECT COUNT(*)::int AS v FROM event_seats WHERE event_id = $1 AND status = 'sold'",
  bookings: 'SELECT COUNT(*)::int AS v FROM bookings WHERE event_id = $1',
  bookingsPending: "SELECT COUNT(*)::int AS v FROM bookings WHERE event_id = $1 AND status = 'pending'",
  bookingsConfirmed: "SELECT COUNT(*)::int AS v FROM bookings WHERE event_id = $1 AND status = 'confirmed'",
  orphanBookings: `SELECT COUNT(*)::int AS v FROM bookings b LEFT JOIN booking_items i USING (booking_id)
    WHERE b.event_id = $1 AND i.item_id IS NULL`,
  heldOrSoldWithoutItem: `SELECT COUNT(*)::int AS v FROM event_seats es
    LEFT JOIN booking_items i ON i.event_id = es.event_id AND i.seat_id = es.seat_id AND i.is_active
    WHERE es.event_id = $1 AND es.status IN ('held', 'sold') AND i.item_id IS NULL`,
  seatStatusMismatch: `SELECT COUNT(*)::int AS v FROM booking_items i
    JOIN bookings b USING (booking_id) JOIN event_seats es ON es.event_id = i.event_id AND es.seat_id = i.seat_id
    WHERE i.event_id = $1 AND i.is_active AND NOT (
      (b.status = 'pending' AND es.status = 'held' AND es.held_by = b.user_id) OR (b.status = 'confirmed' AND es.status = 'sold'))`,
  paymentsSucceeded: `SELECT COUNT(*)::int AS v FROM payments p JOIN bookings b USING (booking_id)
    WHERE b.event_id = $1 AND p.status = 'succeeded'`,
  bookingsPaidTwice: `SELECT COUNT(*)::int AS v FROM (SELECT p.booking_id FROM payments p JOIN bookings b USING (booking_id)
    WHERE b.event_id = $1 GROUP BY 1 HAVING COUNT(*) > 1) d`,
  confirmedWithoutPayment: `SELECT COUNT(*)::int AS v FROM bookings b
    WHERE b.event_id = $1 AND b.status = 'confirmed'
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.booking_id AND p.status = 'succeeded')`,
  paymentAmountMismatch: `SELECT COUNT(*)::int AS v FROM payments p JOIN bookings b USING (booking_id)
    WHERE b.event_id = $1 AND p.amount <> b.total_amount`,
  eventStatus: 'SELECT status AS v FROM events WHERE event_id = $1',
  reviewOutboxRows: `SELECT COUNT(*)::int AS v FROM outbox
    WHERE event_type = 'review.created' AND (payload->>'pgEventId')::int = $1`,
};

/** [label, sql key, expected] per scenario; event id is taken from state.events[scenario]. */
const PG_CHECKS = {
  L1: [
    ['duplicate active seats', 'duplicateActiveSeats', 0],
    ['active items = seats won', 'activeItems', L1.seats],
    ['seats in event', 'seats', L1.seats],
    ['seats held', 'seatsHeld', L1.seats],
    ['seats available', 'seatsAvailable', 0],
    ['bookings created', 'bookings', L1.seats],
    ['bookings pending', 'bookingsPending', L1.seats],
    ['orphan bookings (no items)', 'orphanBookings', 0],
    ['held/sold seats without active item', 'heldOrSoldWithoutItem', 0],
    ['item/seat/booking status mismatch', 'seatStatusMismatch', 0],
  ],
  L2: [
    ['duplicate active seats', 'duplicateActiveSeats', 0],
    ['bookings confirmed', 'bookingsConfirmed', L2.bookings],
    ['bookings still pending', 'bookingsPending', 0],
    ['succeeded payments', 'paymentsSucceeded', L2.bookings],
    ['bookings paid more than once', 'bookingsPaidTwice', 0],
    ['confirmed without payment', 'confirmedWithoutPayment', 0],
    ['payment amount != booking total', 'paymentAmountMismatch', 0],
    ['seats sold', 'seatsSold', L2.bookings],
    ['held/sold seats without active item', 'heldOrSoldWithoutItem', 0],
    ['item/seat/booking status mismatch', 'seatStatusMismatch', 0],
    ['event status (sold-out trigger)', 'eventStatus', 'sold_out'],
  ],
  L3: [
    ['duplicate active seats', 'duplicateActiveSeats', 0],
    ['bookings confirmed', 'bookingsConfirmed', L3.reviews],
    ['review.created outbox rows', 'reviewOutboxRows', L3.reviews],
    ['item/seat/booking status mismatch', 'seatStatusMismatch', 0],
  ],
};

module.exports = { SQL, PG_CHECKS };
