'use strict';

/**
 * Booking endpoint tests (docs/04_TEST_PLAN.md T2 concurrency, T5 rollback).
 * Uses tests/bookings/fake-pg.js, so no database is needed. The real-DB
 * equivalents live in tests/db/postgres.test.js.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createBookingsRepo, mapBookingError } = require('../../src/repositories/bookings');
const { validateBookingRequest, validateSeatQuery, validateBookingId } = require('../../src/bookings/validation');
const { startHoldSweeper } = require('../../src/workers/holds');
const { createFakeDb, pgErr } = require('./fake-pg');

// Token "u<N>" authenticates as user N.
const tokens = { verify: (t) => (/^u\d+$/.test(t) ? { userId: Number(t.slice(1)), role: 'customer' } : null) };

function setup(t, dbOpts) {
  const db = createFakeDb(dbOpts);
  const bookings = createBookingsRepo(db.pool, { holdMinutes: 10, maxSeats: 6 });
  const app = createApp({ users: {}, tokens, bookings, logger: { error() {} } });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      t.after(() => server.close());
      const base = `http://127.0.0.1:${server.address().port}/api/v1`;
      const call = async (method, path, { user, body } = {}) => {
        const headers = { 'content-type': 'application/json' };
        if (user) headers.authorization = `Bearer u${user}`;
        const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
      };
      resolve({ db, call });
    });
  });
}

const seatStatus = (db, id) => db.state.seats.get(id).status;

describe('validation', () => {
  test('booking request: seatIds xor quantity, cap, ints, no duplicates', () => {
    assert.deepEqual(validateBookingRequest({ eventId: 12, seatIds: [5502, 5501] }, 6), { eventId: 12, seatIds: [5501, 5502] });
    assert.deepEqual(validateBookingRequest({ eventId: 12, quantity: 2 }, 6), { eventId: 12, quantity: 2 });
    for (const b of [null, [], {}, { eventId: 12 }, { eventId: 12, seatIds: [1], quantity: 1 },
      { eventId: '12', quantity: 1 }, { eventId: 12, quantity: 7 }, { eventId: 12, quantity: 0 },
      { eventId: 12, seatIds: [] }, { eventId: 12, seatIds: [1, 2, 3, 4, 5, 6, 7] }, { eventId: 12, seatIds: [1, 1] },
      { eventId: 12, seatIds: [1.5] }, { eventId: 12, seatIds: '1' }, { eventId: 12, quantity: 1, userId: 9 }]) {
      assert.throws(() => validateBookingRequest(b, 6), { code: 'VALIDATION_ERROR' }, JSON.stringify(b));
    }
  });
  test('seat query defaults and bounds', () => {
    assert.deepEqual(validateSeatQuery({}), { section: undefined, status: 'available', limit: 200 });
    assert.equal(validateSeatQuery({ limit: '1000', status: 'all' }).limit, 1000);
    for (const q of [{ limit: '1001' }, { limit: '0' }, { status: 'gone' }, { section: ['A'] }]) {
      assert.throws(() => validateSeatQuery(q), { code: 'VALIDATION_ERROR' });
    }
    assert.throws(() => validateBookingId('abc'), { code: 'VALIDATION_ERROR' });
  });
});

describe('mapBookingError', () => {
  test('maps function errors and sqlstates to contract codes', () => {
    const cases = [
      [pgErr('P0001', 'SEAT_UNAVAILABLE: Seat unavailable'), 'SEAT_UNAVAILABLE', 409],
      [pgErr('P0001', 'EVENT_NOT_ON_SALE: draft'), 'EVENT_NOT_ON_SALE', 409],
      [pgErr('P0002', 'NOT_FOUND: Event 9'), 'NOT_FOUND', 404],
      [pgErr('42501', 'FORBIDDEN: Not owner'), 'FORBIDDEN', 403],
      [pgErr('22023', 'VALIDATION_ERROR: Unknown seat'), 'VALIDATION_ERROR', 400],
      [pgErr('23505', 'duplicate key value violates unique constraint "uq_active_seat"'), 'SEAT_UNAVAILABLE', 409],
      [pgErr('40P01', 'deadlock detected'), 'RETRY_LATER', 503],
      [pgErr('ECONNREFUSED', 'connect'), 'DB_UNAVAILABLE', 503],
    ];
    for (const [err, code, status] of cases) assert.deepEqual([mapBookingError(err).code, mapBookingError(err).status], [code, status]);
    assert.equal(mapBookingError(pgErr('P0002', 'NOT_FOUND: Event 9')).message, 'Event not found.');
    const plain = new Error('boom');
    assert.equal(mapBookingError(plain), plain);
  });
});

describe('GET /events/:eventId/seats', () => {
  test('401 without token, 404 unknown event, 200 seat map', async (t) => {
    const { call } = await setup(t, { seats: 3, sold: [5503] });
    assert.equal((await call('GET', '/events/12/seats')).status, 401);
    assert.equal((await call('GET', '/events/99/seats', { user: 1 })).body.error.code, 'NOT_FOUND');
    const res = await call('GET', '/events/12/seats', { user: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.body.eventId, 12);
    assert.deepEqual(res.body.seats[0], {
      seatId: 5501, section: 'A', row: 'C', number: 1, price: 4000, tier: 'premium', status: 'available',
    });
    assert.equal(res.body.seats.length, 2);
    assert.equal((await call('GET', '/events/12/seats?status=all', { user: 1 })).body.seats.length, 3);
  });
});

describe('POST /bookings', () => {
  test('201 with seatIds: holds seats, writes outbox, userId from token', async (t) => {
    const { db, call } = await setup(t);
    const res = await call('POST', '/bookings', { user: 7, body: { eventId: 12, seatIds: [5502, 5501] } });
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body), ['bookingId', 'status', 'eventId', 'seats', 'totalAmount', 'expiresAt']);
    assert.equal(res.body.status, 'pending');
    assert.equal(res.body.totalAmount, 8000);
    assert.equal(res.body.expiresAt, '2027-01-10T12:10:00.000Z');
    assert.deepEqual(res.body.seats.map((s) => s.seatId), [5501, 5502]);
    assert.equal(seatStatus(db, 5501), 'held');
    assert.equal(db.state.bookings.get(res.body.bookingId).user_id, 7);
    assert.deepEqual(db.state.outbox, [{ aggregate_id: res.body.bookingId, event_type: 'booking.held' }]);
    const fn = db.state.sql.find((q) => q.sql.includes('book_seats'));
    assert.deepEqual(fn.params, [7, 12, [5501, 5502], 10, 6]);
  });

  test('201 with quantity uses book_best_available', async (t) => {
    const { db, call } = await setup(t, { sold: [5501] });
    const res = await call('POST', '/bookings', { user: 1, body: { eventId: 12, quantity: 2 } });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.seats.map((s) => s.seatId), [5502, 5503]);
    assert.ok(db.state.sql.some((q) => q.sql.includes('book_best_available')));
  });

  test('T2: concurrent requests for one seat -> exactly one 201, rest 409', async (t) => {
    const { db, call } = await setup(t);
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      call('POST', '/bookings', { user: i + 1, body: { eventId: 12, seatIds: [5505] } })));
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1);
    assert.equal(statuses.filter((s) => s === 409).length, 19);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'SEAT_UNAVAILABLE'));
    assert.equal(db.state.bookings.size, 1);
    assert.equal(db.state.outbox.length, 1);
    assert.equal(db.state.openTx, 0);
  });

  test('concurrent best-available never double-sells', async (t) => {
    const { db, call } = await setup(t, { seats: 5 });
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      call('POST', '/bookings', { user: i + 1, body: { eventId: 12, quantity: 2 } })));
    assert.equal(results.filter((r) => r.status === 201).length, 2);
    const held = results.filter((r) => r.status === 201).flatMap((r) => r.body.seats.map((s) => s.seatId));
    assert.equal(new Set(held).size, 4);
    assert.equal([...db.state.seats.values()].filter((s) => s.status === 'available').length, 1);
  });

  test('T5: partially unavailable request rolls back fully', async (t) => {
    const { db, call } = await setup(t, { sold: [5502] });
    const res = await call('POST', '/bookings', { user: 1, body: { eventId: 12, seatIds: [5501, 5502] } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'SEAT_UNAVAILABLE');
    assert.equal(seatStatus(db, 5501), 'available');
    assert.equal(db.state.bookings.size, 0);
    assert.equal(db.state.outbox.length, 0);
    assert.ok(db.state.sql.some((q) => q.sql === 'ROLLBACK'));
  });

  test('error mapping: 400, 401, 404 event, 409 not on sale', async (t) => {
    const { call } = await setup(t);
    assert.equal((await call('POST', '/bookings', { body: { eventId: 12, quantity: 1 } })).status, 401);
    assert.equal((await call('POST', '/bookings', { user: 1, body: { eventId: 12, quantity: 9 } })).status, 400);
    assert.equal((await call('POST', '/bookings', { user: 1, body: { eventId: 12, seatIds: [1] } })).status, 400);
    assert.equal((await call('POST', '/bookings', { user: 1, body: { eventId: 99, quantity: 1 } })).status, 404);
    const { call: call2 } = await setup(t, { eventStatus: 'draft' });
    const res = await call2('POST', '/bookings', { user: 1, body: { eventId: 12, quantity: 1 } });
    assert.deepEqual([res.status, res.body.error.code], [409, 'EVENT_NOT_ON_SALE']);
  });

  test('deadlock is retried; persistent lock errors give 503 RETRY_LATER', async (t) => {
    const { db, call } = await setup(t);
    db.state.failNext.push(pgErr('40P01', 'deadlock detected'));
    assert.equal((await call('POST', '/bookings', { user: 1, body: { eventId: 12, quantity: 1 } })).status, 201);
    db.state.failNext.push(...[1, 2, 3].map(() => pgErr('40P01', 'deadlock detected')));
    const res = await call('POST', '/bookings', { user: 1, body: { eventId: 12, quantity: 1 } });
    assert.deepEqual([res.status, res.body.error.code], [503, 'RETRY_LATER']);
    assert.equal(db.state.bookings.size, 1);
  });
});

describe('POST /bookings/:id/cancel', () => {
  test('owner cancels and seats are released; repeat 409; other user 403; unknown 404', async (t) => {
    const { db, call } = await setup(t);
    const { body } = await call('POST', '/bookings', { user: 3, body: { eventId: 12, seatIds: [5501] } });
    const path = `/bookings/${body.bookingId}/cancel`;
    const forbidden = await call('POST', path, { user: 4 });
    assert.deepEqual([forbidden.status, forbidden.body.error.code], [403, 'FORBIDDEN']);
    const ok = await call('POST', path, { user: 3 });
    assert.deepEqual([ok.status, ok.body], [200, { bookingId: body.bookingId, status: 'cancelled' }]);
    assert.equal(seatStatus(db, 5501), 'available');
    assert.deepEqual(db.state.outbox.map((o) => o.event_type), ['booking.held', 'booking.cancelled']);
    assert.equal((await call('POST', path, { user: 3 })).body.error.code, 'INVALID_STATE');
    assert.equal((await call('POST', '/bookings/1/cancel', { user: 3 })).status, 404);
    assert.equal((await call('POST', '/bookings/x/cancel', { user: 3 })).status, 400);
    assert.equal((await call('POST', path)).status, 401);
  });
});

describe('hold expiry', () => {
  test('sweeper calls release_expired_holds and survives errors', async () => {
    const db = createFakeDb();
    const repo = createBookingsRepo(db.pool);
    const sweeper = startHoldSweeper({ bookings: repo, intervalMs: 60_000 });
    try {
      assert.equal(await sweeper.tick(), 2);
      assert.ok(db.state.sql.some((q) => q.sql.includes('release_expired_holds')));
    } finally { sweeper.stop(); }
    const errors = [];
    const failing = startHoldSweeper({
      bookings: { releaseExpiredHolds: async () => { throw new Error('down'); } },
      logger: { error: (m) => errors.push(m) },
    });
    try { assert.equal(await failing.tick(), 0); } finally { failing.stop(); }
    assert.deepEqual(errors, ['hold sweeper failed']);
  });
});

describe('GET /bookings/:id', () => {
  test('owner reads booking (payment after pay); other customer 403; staff 200; unknown 404; bad id 400; signed out 401', async (t) => {
    const { call } = await setup(t);
    const { body } = await call('POST', '/bookings', { user: 3, body: { eventId: 12, seatIds: [5501] } });
    const path = `/bookings/${body.bookingId}`;
    const own = await call('GET', path, { user: 3 });
    assert.equal(own.status, 200);
    assert.deepEqual([own.body.bookingId, own.body.status, own.body.payment], [body.bookingId, 'pending', null]);
    assert.deepEqual(own.body.seats.map((s) => s.seatId), [5501]);
    const forbidden = await call('GET', path, { user: 4 });
    assert.deepEqual([forbidden.status, forbidden.body.error.code], [403, 'FORBIDDEN']);
    assert.equal((await call('POST', `${path}/pay`, { user: 3, body: { method: 'card' } })).status, 200);
    const paid = await call('GET', path, { user: 3 });
    assert.deepEqual([paid.body.status, paid.body.payment.method, paid.body.payment.status], ['confirmed', 'card', 'succeeded']);
    assert.equal((await call('GET', '/bookings/999', { user: 3 })).status, 404);
    assert.equal((await call('GET', '/bookings/x', { user: 3 })).status, 400);
    assert.equal((await call('GET', path)).status, 401);
  });

  test('box_office and admin may read any booking', async () => {
    const db = createFakeDb();
    const repo = createBookingsRepo(db.pool, { holdMinutes: 10, maxSeats: 6 });
    const b = await repo.create({ userId: 3, eventId: 12, seatIds: [5501] });
    for (const role of ['box_office', 'admin']) {
      assert.equal((await repo.get(b.bookingId, { userId: 99, role })).bookingId, b.bookingId);
    }
    await assert.rejects(repo.get(b.bookingId, { userId: 99, role: 'customer' }), (e) => e.code === 'FORBIDDEN');
  });
});
