'use strict';

/** Plain-words "why" for each database step shown by Under the hood mode. */

const SQL = [
  [/^BEGIN/i, 'Start a transaction: everything until COMMIT happens completely or not at all.'],
  [/^COMMIT/i, 'Make the whole transaction permanent and release its row locks.'],
  [/^ROLLBACK/i, 'Undo the whole transaction and release its row locks. No half-booking is left behind.'],
  [/book_seats\(/, 'Locks the chosen seat rows in seat-id order (no deadlocks), checks they are free, marks them held and creates the booking. A second buyer of the same seat waits on the lock, then sees it is taken. Triggers write the audit and outbox rows in the same transaction.'],
  [/book_best_available\(/, 'Takes any free seats with FOR UPDATE SKIP LOCKED, so buyers get different seats instead of queuing behind each other.'],
  [/confirm_booking\(/, 'Locks the booking and its seats, checks owner and expiry, marks the seats sold and records the payment in one transaction.'],
  [/cancel_booking\(/, 'Frees the seats and marks the booking cancelled. Rows are kept as history; a payment becomes refunded.'],
  [/release_expired_holds\(/, 'Expires unpaid holds and frees their seats.'],
  [/INSERT INTO outbox/i, 'Saves a message for MongoDB in PostgreSQL, because one transaction cannot span two databases.'],
  [/FROM event_seats[\s\S]*GROUP BY status/i, 'Counts seats by status from PostgreSQL, the source of truth for availability.'],
  [/FROM event_seats/i, 'Reads the seat map for one event, using the index on (event_id, status).'],
  [/v_event_revenue/, 'A view that joins events, seats and bookings, so sales figures come from one definition.'],
  [/mv_daily_sales/, 'A materialized view: the report is stored in advance, so it is fast but only as fresh as its last refresh.'],
  [/v_org_hierarchy/, 'A recursive query that walks the manager chain.'],
  [/v_staff_directory/, 'A view that joins staff, departments and managers.'],
  [/FROM booking_items/i, 'Reads the seats in a booking, using the index on booking_id.'],
  [/FROM payments/i, 'Reads the latest payment for a booking.'],
  [/FROM bookings/i, 'Reads bookings from PostgreSQL, the source of truth for money and seats.'],
  [/users/i, 'Reads or writes the account. Values are hidden here.'],
  [/FROM events/i, 'Checks that the event exists and may be shown.'],
];

const MONGO = {
  'find event_catalog': 'The catalog lives in MongoDB because each category has different fields.',
  'aggregate event_catalog': 'Counts matching catalog documents for the page total.',
  'update event_catalog': 'Copies the new average rating onto the event, so lists need not recalculate it.',
  'findAndModify event_catalog': 'Numbers this rating refresh, so an older one that finishes late cannot overwrite it.',
  'find reviews': 'Reviews are documents with nested replies, read through an index.',
  'aggregate reviews': 'Calculates the rating average and count inside MongoDB.',
  'insert reviews': 'Stores the review. A unique index allows one review per user and event.',
  'delete reviews': 'Removes a review.',
};

function explainSql(text) {
  const hit = SQL.find(([pattern]) => pattern.test(text.trim()));
  return hit ? hit[1] : '';
}

function explainMongo(command, collection) {
  return MONGO[`${command} ${collection}`] || '';
}

module.exports = { explainSql, explainMongo };
