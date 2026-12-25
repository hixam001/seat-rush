'use strict';

/**
 * Payment endpoint tests: POST /bookings/:id/pay (docs/02_API_CONTRACT.md).
 * Covers payment confirmation (booking confirmed, seats sold, payment
 * succeeded, outbox row), owner check, double payment and hold expiry.
 * Uses tests/bookings/fake-pg.js, so no database is needed.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createBookingsRepo } = require('../../src/repositories/bookings');
const { validatePaymentRequest } = require('../../src/bookings/validation');
const { createFakeDb, pgErr } = require('./fake-pg');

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

async function hold(call, user = 3, seatIds = [5501, 5502]) {
  const { status, body } = await call('POST', '/bookings', { user, body: { eventId: 12, seatIds } });
  assert.equal(status, 201);
  return body.bookingId;
}

const seatStatus = (db, id) => db.state.seats.get(id).status;
const errOf = (r) => [r.status, r.body.error && r.body.error.code];

describe('validatePaymentRequest', () => {
  test('accepts card, wallet, cash; rejects everything else', () => {
    for (const method of ['card', 'wallet', 'cash']) assert.deepEqual(validatePaymentRequest({ method }), { method });
    for (const b of [null, [], {}, { method: 'bitcoin' }, { method: 1 }, { method: 'card', amount: 5 }]) {
      assert.throws(() => validatePaymentRequest(b), { code: 'VALIDATION_ERROR' }, JSON.stringify(b));
    }
  });
});

describe('POST /bookings/:id/pay', () => {
  test('T3 payment confirmation: booking confirmed, seats sold, payment succeeded, outbox written', async (t) => {
    const { db, call } = await setup(t);
    const id = await hold(call);
    const r = await call('POST', `/bookings/${id}/pay`, { user: 3, body: { method: 'card' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { bookingId: id, status: 'confirmed', paymentId: 88001, confirmedAt: '2027-01-10T12:04:10.000Z' });
    assert.equal(seatStatus(db, 5501), 'sold');
    assert.equal(seatStatus(db, 5502), 'sold');
    assert.equal(db.state.bookings.get(id).status, 'confirmed');
    assert.deepEqual(db.state.payments.map((p) => [p.booking_id, p.method, p.status, p.amount]),
      [[id, 'card', 'succeeded', '8000.00']]);
    assert.deepEqual(db.state.outbox.map((o) => o.event_type), ['booking.held', 'booking.confirmed']);
    assert.ok(db.state.sql.some((q) => q.sql.startsWith('SELECT confirm_booking') && q.params[1] === 3));
    assert.equal(db.state.openTx, 0);
  });

  test('wallet and cash are supported', async (t) => {
    const { db, call } = await setup(t);
    for (const [i, method] of ['wallet', 'cash'].entries()) {
      const id = await hold(call, 3, [5501 + i]);
      assert.equal((await call('POST', `/bookings/${id}/pay`, { user: 3, body: { method } })).status, 200);
    }
    assert.deepEqual(db.state.payments.map((p) => p.method), ['wallet', 'cash']);
  });

  test('double payment returns 409 INVALID_STATE and charges once', async (t) => {
    const { db, call } = await setup(t);
    const id = await hold(call);
    const path = `/bookings/${id}/pay`;
    const [a, b] = await Promise.all([
      call('POST', path, { user: 3, body: { method: 'card' } }),
      call('POST', path, { user: 3, body: { method: 'card' } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal([a, b].find((r) => r.status === 409).body.error.code, 'INVALID_STATE');
    assert.deepEqual(errOf(await call('POST', path, { user: 3, body: { method: 'wallet' } })), [409, 'INVALID_STATE']);
    assert.equal(db.state.payments.length, 1);
    assert.equal(db.state.outbox.filter((o) => o.event_type === 'booking.confirmed').length, 1);
  });

  test('only the owner can pay: 403 for others, 401 without token', async (t) => {
    const { db, call } = await setup(t);
    const id = await hold(call);
    const path = `/bookings/${id}/pay`;
    assert.deepEqual(errOf(await call('POST', path, { user: 4, body: { method: 'card' } })), [403, 'FORBIDDEN']);
    assert.deepEqual(errOf(await call('POST', path, { body: { method: 'card' } })), [401, 'UNAUTHENTICATED']);
    assert.equal(seatStatus(db, 5501), 'held');
    assert.equal(db.state.payments.length, 0);
  });

  test('payment after hold expiry returns 409 HOLD_EXPIRED; before expiry is allowed', async (t) => {
    const { db, call } = await setup(t, { now: '2027-01-10T12:10:01Z' });
    const id = await hold(call);
    assert.deepEqual(errOf(await call('POST', `/bookings/${id}/pay`, { user: 3, body: { method: 'card' } })),
      [409, 'HOLD_EXPIRED']);
    assert.equal(db.state.payments.length, 0);
    assert.equal(db.state.bookings.get(id).status, 'pending');
    db.state.now = new Date('2027-01-10T12:09:59Z');
    assert.equal((await call('POST', `/bookings/${id}/pay`, { user: 3, body: { method: 'card' } })).status, 200);
  });

  test('cancelled booking cannot be paid', async (t) => {
    const { call } = await setup(t);
    const id = await hold(call);
    await call('POST', `/bookings/${id}/cancel`, { user: 3 });
    assert.deepEqual(errOf(await call('POST', `/bookings/${id}/pay`, { user: 3, body: { method: 'card' } })),
      [409, 'INVALID_STATE']);
  });

  test('400 bad method or id, 404 unknown booking, failure rolls back', async (t) => {
    const { db, call } = await setup(t);
    const id = await hold(call);
    assert.deepEqual(errOf(await call('POST', `/bookings/${id}/pay`, { user: 3, body: { method: 'gold' } })),
      [400, 'VALIDATION_ERROR']);
    assert.deepEqual(errOf(await call('POST', `/bookings/${id}/pay`, { user: 3 })), [400, 'VALIDATION_ERROR']);
    assert.deepEqual(errOf(await call('POST', '/bookings/x/pay', { user: 3, body: { method: 'card' } })),
      [400, 'VALIDATION_ERROR']);
    assert.deepEqual(errOf(await call('POST', '/bookings/1/pay', { user: 3, body: { method: 'card' } })),
      [404, 'NOT_FOUND']);
    db.state.failNext.push(pgErr('55P03', 'lock'), pgErr('55P03', 'lock'), pgErr('55P03', 'lock'));
    assert.deepEqual(errOf(await call('POST', `/bookings/${id}/pay`, { user: 3, body: { method: 'card' } })),
      [503, 'RETRY_LATER']);
    assert.equal(seatStatus(db, 5501), 'held');
    assert.equal(db.state.payments.length, 0);
    assert.equal(db.state.openTx, 0);
  });
});
