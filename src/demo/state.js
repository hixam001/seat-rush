'use strict';

/** What both databases hold for one event right now. No names or emails. */

const { ApiError } = require('../errors/codes');
const { isConnectionError } = require('../repositories/users');

function createStateRepo({ pool, mongoDb }) {
  async function postgres(eventId) {
    const q = (sql, params) => pool.query(sql, params).then((r) => r.rows);
    const [counts, seats, bookings, outbox, backlog] = await Promise.all([
      q('SELECT status, COUNT(*)::int AS n FROM event_seats WHERE event_id = $1 GROUP BY status', [eventId]),
      q(`SELECT s.section || '-' || s.row_label || '-' || s.seat_number AS seat, es.status, es.held_until AS "heldUntil"
           FROM event_seats es JOIN seats s USING (seat_id)
          WHERE es.event_id = $1 AND es.status <> 'available'
          ORDER BY es.held_until DESC NULLS LAST, es.seat_id LIMIT 12`, [eventId]),
      q(`SELECT booking_id::int AS "bookingId", status, total_amount::float AS total, created_at AS "createdAt"
           FROM bookings WHERE event_id = $1 ORDER BY booking_id DESC LIMIT 6`, [eventId]),
      q(`SELECT outbox_id::int AS "outboxId", event_type AS "eventType", aggregate_id::int AS "bookingId",
                processed_at AS "processedAt"
           FROM outbox WHERE payload ->> 'pgEventId' = $1::text ORDER BY outbox_id DESC LIMIT 6`, [String(eventId)]),
      q('SELECT COUNT(*)::int AS n FROM outbox WHERE processed_at IS NULL', []),
    ]);
    const ids = bookings.map((b) => String(b.bookingId));
    const audit = await q(
      `SELECT audit_id::int AS "auditId", table_name AS "table", operation, row_pk AS "rowPk",
              old_data ->> 'status' AS "from", new_data ->> 'status' AS "to", changed_at AS "changedAt"
         FROM audit_log
        WHERE (table_name = 'bookings' AND row_pk = ANY($1::text[]))
           OR (table_name = 'payments' AND new_data ->> 'booking_id' = ANY($1::text[]))
        ORDER BY audit_id DESC LIMIT 8`,
      [ids],
    );
    const totals = { available: 0, held: 0, sold: 0 };
    for (const r of counts) totals[r.status] = r.n;
    return { counts: totals, seats, bookings, outbox, backlog: backlog[0].n, audit };
  }

  async function mongo(eventId) {
    try {
      const docs = await mongoDb.collection('booking_snapshots')
        .find({ pgEventId: eventId }, { projection: { _id: 0, pgBookingId: 1, status: 1, timeline: 1 } })
        .sort({ pgBookingId: -1 }).limit(6).toArray();
      return {
        snapshots: docs.map((d) => ({
          bookingId: d.pgBookingId, status: d.status, timeline: d.timeline.map((t) => t.type),
        })),
      };
    } catch {
      return null;
    }
  }

  return {
    async get(eventId) {
      let pg;
      try {
        pg = await postgres(eventId);
      } catch (err) {
        if (isConnectionError(err)) throw new ApiError('DB_UNAVAILABLE');
        throw err;
      }
      return { postgres: pg, mongo: await mongo(eventId) };
    },
  };
}

module.exports = { createStateRepo };
