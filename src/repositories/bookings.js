'use strict';

/**
 * Bookings repository (PostgreSQL, docs/03_DATA_MODEL.md).
 *
 * Correctness is decided by the database: seats are locked and held by the
 * `book_seats` / `book_best_available` functions (row locks + uq_active_seat),
 * so of N concurrent requests for one seat exactly one commits and the rest
 * get SEAT_UNAVAILABLE. Each operation runs in one transaction; any failure
 * rolls back, leaving no held seats or orphan rows. Outbox rows for the
 * MongoDB sync are written by the trg_bookings_outbox trigger in that same
 * transaction.
 */

const { ApiError, isErrorCode } = require('../errors/codes');
const { isConnectionError } = require('./users');

const UNIQUE_VIOLATION = '23505';
const TRANSIENT = new Set(['40P01', '40001', '55P03']); // deadlock, serialization, lock not available
const MAX_ATTEMPTS = 3;

/** Map a pg error to an ApiError. Function errors are raised as 'CODE: detail'. */
function mapBookingError(err) {
  if (err instanceof ApiError) return err;
  if (!err) return new ApiError('INTERNAL');
  if (isConnectionError(err)) return new ApiError('DB_UNAVAILABLE');
  if (err.code === UNIQUE_VIOLATION) return new ApiError('SEAT_UNAVAILABLE');
  if (TRANSIENT.has(err.code)) return new ApiError('RETRY_LATER');
  const m = /^([A-Z_]+):/.exec(typeof err.message === 'string' ? err.message : '');
  if (m && isErrorCode(m[1]) && ['P0001', 'P0002', '22023', '42501'].includes(err.code)) {
    const code = m[1];
    if (code === 'NOT_FOUND') {
      const what = /^NOT_FOUND:\s*(\w+)/.exec(err.message)[1];
      return new ApiError('NOT_FOUND', `${what} not found.`);
    }
    if (code === 'VALIDATION_ERROR') return new ApiError(code, err.message.slice(code.length + 1).trim() + '.');
    return new ApiError(code);
  }
  return err;
}

const toNum = (v) => (v === null || v === undefined ? v : Number(v));
const toIso = (v) => (v instanceof Date ? v.toISOString() : v);

function seatRow(r) {
  return { seatId: r.seat_id, section: r.section, row: r.row_label, number: r.seat_number, price: toNum(r.price) };
}

const SEATS_SQL = `
  SELECT es.seat_id, s.section, s.row_label, s.seat_number, s.tier, es.price, es.status
  FROM event_seats es JOIN seats s ON s.seat_id = es.seat_id
  WHERE es.event_id = $1 AND ($2::text IS NULL OR s.section = $2) AND ($3::text = 'all' OR es.status = $3)
  ORDER BY s.section, s.row_label, s.seat_number
  LIMIT $4`;

const BOOKING_SQL = `
  SELECT booking_id, user_id, event_id, status, total_amount, created_at, expires_at, confirmed_at
  FROM bookings WHERE booking_id = $1`;

const PAYMENT_SQL = `
  SELECT payment_id, amount, method, status, created_at
  FROM payments WHERE booking_id = $1 ORDER BY payment_id DESC LIMIT 1`;

const STAFF_ROLES = new Set(['box_office', 'admin']);

const ITEMS_SQL = `
  SELECT bi.seat_id, s.section, s.row_label, s.seat_number, bi.price
  FROM booking_items bi JOIN seats s ON s.seat_id = bi.seat_id
  WHERE bi.booking_id = $1 ORDER BY bi.seat_id`;

const LIST_SQL = `
  SELECT b.booking_id, b.event_id, e.title, e.starts_at, b.status, b.total_amount,
         b.created_at, b.expires_at, b.confirmed_at,
         (SELECT COUNT(*)::INT FROM booking_items bi WHERE bi.booking_id = b.booking_id AND bi.is_active) seat_count
  FROM bookings b JOIN events e ON e.event_id = b.event_id
  WHERE b.user_id = $1
  ORDER BY b.created_at DESC, b.booking_id DESC
  LIMIT $2 OFFSET $3`;

const COUNT_SQL = 'SELECT COUNT(*)::INT AS n FROM bookings WHERE user_id = $1';

/**
 * @param {import('pg').Pool} pool
 * @param {{holdMinutes?: number, maxSeats?: number}} [opts]
 */
function createBookingsRepo(pool, { holdMinutes = 10, maxSeats = 6 } = {}) {
  /** Run fn(client) inside BEGIN/COMMIT; ROLLBACK on any error; retry transient lock errors. */
  async function inTransaction(fn) {
    for (let attempt = 1; ; attempt += 1) {
      let client;
      try {
        client = await pool.connect();
      } catch (err) {
        throw mapBookingError(err);
      }
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        if (err && TRANSIENT.has(err.code) && attempt < MAX_ATTEMPTS) continue;
        throw mapBookingError(err);
      } finally {
        client.release();
      }
    }
  }

  async function loadBooking(db, bookingId) {
    const { rows } = await db.query(BOOKING_SQL, [bookingId]);
    if (!rows[0]) return null;
    const b = rows[0];
    const items = await db.query(ITEMS_SQL, [bookingId]);
    return {
      bookingId: Number(b.booking_id), status: b.status, eventId: b.event_id, userId: b.user_id,
      seats: items.rows.map(seatRow), totalAmount: toNum(b.total_amount),
      expiresAt: toIso(b.expires_at), createdAt: toIso(b.created_at), confirmedAt: toIso(b.confirmed_at) ?? null,
    };
  }

  return {
    maxSeats,
    holdMinutes,

    /** Seat map for an event, or null when the event does not exist (drafts are hidden). */
    async seats(eventId, { section, status, limit }) {
      try {
        const ev = await pool.query('SELECT status FROM events WHERE event_id = $1', [eventId]);
        if (!ev.rows[0] || ev.rows[0].status === 'draft') return null;
        const { rows } = await pool.query(SEATS_SQL, [eventId, section ?? null, status, limit]);
        return rows.map((r) => ({ ...seatRow(r), tier: r.tier, status: r.status }));
      } catch (err) {
        throw mapBookingError(err);
      }
    },

    /** Hold seats (explicit seatIds or best-available quantity) for userId. */
    async create({ userId, eventId, seatIds, quantity }) {
      return inTransaction(async (client) => {
        const { rows } = seatIds
          ? await client.query('SELECT book_seats($1, $2, $3::int[], $4, $5) AS booking_id',
            [userId, eventId, seatIds, holdMinutes, maxSeats])
          : await client.query('SELECT book_best_available($1, $2, $3, $4, $5) AS booking_id',
            [userId, eventId, quantity, holdMinutes, maxSeats]);
        return loadBooking(client, rows[0].booking_id);
      });
    },

    /** Cancel a pending/confirmed booking owned by userId and release its seats. */
    async cancel(bookingId, userId) {
      return inTransaction(async (client) => {
        await client.query('SELECT cancel_booking($1, $2)', [bookingId, userId]);
        return { bookingId, status: 'cancelled' };
      });
    },

    /**
     * Simulated payment: confirm_booking locks the booking and its seats, checks
     * owner / expiry / state, marks seats sold, inserts a succeeded payment and
     * confirms the booking (the outbox row comes from trg_bookings_outbox), all
     * in this one transaction. A second call sees status 'confirmed' and fails
     * with INVALID_STATE, so a booking is never charged twice.
     */
    async pay(bookingId, userId, method) {
      return inTransaction(async (client) => {
        const { rows } = await client.query('SELECT confirm_booking($1, $2, $3) AS payment_id',
          [bookingId, userId, method]);
        const b = await loadBooking(client, bookingId);
        return { bookingId, status: b.status, paymentId: Number(rows[0].payment_id), confirmedAt: b.confirmedAt };
      });
    },

    /**
     * GET /bookings/:id — owner, box_office or admin only. Unknown id is
     * NOT_FOUND; another customer's booking is FORBIDDEN.
     */
    async get(bookingId, { userId, role }) {
      try {
        const b = await loadBooking(pool, bookingId);
        if (!b) throw new ApiError('NOT_FOUND', 'Booking not found.');
        if (Number(b.userId) !== Number(userId) && !STAFF_ROLES.has(role)) throw new ApiError('FORBIDDEN');
        const { rows } = await pool.query(PAYMENT_SQL, [bookingId]);
        const p = rows[0];
        const payment = p ? {
          paymentId: Number(p.payment_id), amount: toNum(p.amount), method: p.method,
          status: p.status, createdAt: toIso(p.created_at),
        } : null;
        return {
          bookingId: b.bookingId, status: b.status, eventId: b.eventId, seats: b.seats,
          totalAmount: b.totalAmount, expiresAt: b.expiresAt, payment,
          createdAt: b.createdAt, confirmedAt: b.confirmedAt,
        };
      } catch (err) {
        throw mapBookingError(err);
      }
    },

    /** The caller's own bookings, newest first, paged: { items, page, limit, total }. */
    async listForUser(userId, { page, limit }) {
      try {
        const [list, count] = await Promise.all([
          pool.query(LIST_SQL, [userId, limit, (page - 1) * limit]),
          pool.query(COUNT_SQL, [userId]),
        ]);
        const items = list.rows.map((r) => ({
          bookingId: Number(r.booking_id), status: r.status, eventId: Number(r.event_id), eventTitle: r.title,
          eventStartsAt: toIso(r.starts_at), seatCount: Number(r.seat_count), totalAmount: toNum(r.total_amount),
          createdAt: toIso(r.created_at), expiresAt: toIso(r.expires_at), confirmedAt: toIso(r.confirmed_at) ?? null,
        }));
        return { items, page, limit, total: Number(count.rows[0].n) };
      } catch (err) {
        throw mapBookingError(err);
      }
    },

    /** Expire pending bookings past expires_at and free stale holds. Returns bookings expired. */
    async releaseExpiredHolds() {
      try {
        const { rows } = await pool.query('SELECT release_expired_holds() AS n');
        return Number(rows[0].n);
      } catch (err) {
        throw mapBookingError(err);
      }
    },
  };
}

module.exports = { createBookingsRepo, mapBookingError };
