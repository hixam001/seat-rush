'use strict';

/**
 * MongoDB side of the transactional outbox (docs/03_DATA_MODEL.md).
 *
 * PostgreSQL writes `outbox` rows in the same transaction as the booking
 * change; the worker reads them in `outbox_id` order and calls
 * applyOutboxEvent() for each one. Each write is idempotent: the snapshot's
 * `timeline[].outboxId` records every applied row, so a replay (worker crash
 * before `processed_at` is set) changes nothing.
 */

const { OUTBOX_EVENT_TYPES } = require('./collections');

const STATUS_BY_TYPE = Object.freeze({
  'booking.held': 'pending',
  'booking.confirmed': 'confirmed',
  'booking.cancelled': 'cancelled',
  'booking.expired': 'expired',
});

const toDate = (v) => (v instanceof Date ? v : new Date(v));

/**
 * docs/05_APP_FLOW.md Flow B step 6: a confirmed booking creates a
 * `notifications` document for the customer. Keyed by outboxId, so a replay
 * of the same outbox row never creates a second notification.
 */
async function notifyConfirmed(db, eventType, outboxId, pgBookingId, p, at) {
  if (eventType !== 'booking.confirmed' || !p.user || p.user.pgUserId === undefined) return;
  const pgUserId = Number(p.user.pgUserId);
  const title = p.event && p.event.title ? ` for ${p.event.title}` : '';
  await db.collection('notifications').updateOne(
    { pgUserId, outboxId },
    {
      $setOnInsert: {
        pgUserId, outboxId, pgBookingId, type: 'booking.confirmed',
        message: `Your booking #${pgBookingId}${title} is confirmed.`, read: false, createdAt: at,
      },
    },
    { upsert: true },
  );
}

/**
 * Apply one PostgreSQL outbox row to `booking_snapshots` (and, for
 * booking.confirmed, `notifications`).
 *
 * @param {import('mongodb').Db} db
 * @param {{outboxId: number|string, eventType: string, payload: object, createdAt: Date|string}} row
 * @returns {Promise<{applied: boolean}>} applied=false when the row was already applied
 */
async function applyOutboxEvent(db, row) {
  if (!OUTBOX_EVENT_TYPES.includes(row.eventType)) {
    throw new Error(`Unknown outbox event type: ${row.eventType}`);
  }
  const outboxId = Number(row.outboxId);
  if (!Number.isSafeInteger(outboxId) || outboxId < 1) {
    throw new Error(`Invalid outboxId: ${row.outboxId}`);
  }
  const p = row.payload || {};
  const pgBookingId = Number(p.pgBookingId);
  const at = toDate(row.createdAt);

  const set = { pgEventId: Number(p.pgEventId), status: STATUS_BY_TYPE[row.eventType] };
  if (p.user) set.user = { pgUserId: Number(p.user.pgUserId), name: p.user.name };
  if (p.event) set.event = { title: p.event.title, startsAt: toDate(p.event.startsAt) };
  if (Array.isArray(p.seats)) {
    set.seats = p.seats.map((s) => {
      const seat = { seatId: Number(s.seatId), price: Number(s.price) };
      if (s.label) seat.label = s.label;
      return seat;
    });
  }
  if (p.total !== undefined) set.total = Number(p.total);

  let applied;
  try {
    const res = await db.collection('booking_snapshots').updateOne(
      { pgBookingId, 'timeline.outboxId': { $ne: outboxId } },
      {
        $set: set,
        $push: { timeline: { $each: [{ outboxId, type: row.eventType, at }], $sort: { outboxId: 1 } } },
        $setOnInsert: { createdAt: p.createdAt ? toDate(p.createdAt) : at },
      },
      { upsert: true },
    );
    applied = res.modifiedCount + res.upsertedCount > 0;
  } catch (err) {
    // The filter missed because outboxId is already in the timeline, so the
    // upsert tried to insert a second doc and hit uq_pgBookingId: a replay.
    if (!(err && err.code === 11000)) throw err;
    applied = false;
  }
  await notifyConfirmed(db, row.eventType, outboxId, pgBookingId, p, at);
  return { applied };
}

module.exports = { applyOutboxEvent, STATUS_BY_TYPE };
