'use strict';

/**
 * GET /bookings (the caller's own bookings, paged). In-memory fake pool, no database.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createBookingsRepo } = require('../../src/repositories/bookings');
const { validateListQuery } = require('../../src/bookings/validation');

const tokens = { verify: (t) => (/^u\d+$/.test(t) ? { userId: Number(t.slice(1)), role: 'customer' } : null) };

const BOOKINGS = [1, 2, 3, 4, 5].map((i) => ({
  booking_id: String(100 + i), user_id: i <= 3 ? 7 : 8, event_id: 12, title: 'Qawwali Night',
  starts_at: new Date(Date.UTC(2027, 1, 1)), status: i === 1 ? 'confirmed' : 'pending', total_amount: '4000.00',
  created_at: new Date(Date.UTC(2027, 0, i)), expires_at: new Date(Date.UTC(2027, 0, i, 0, 10)),
  confirmed_at: i === 1 ? new Date(Date.UTC(2027, 0, 1, 0, 5)) : null, seat_count: 1,
}));

function fakePool({ down = false } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      const mine = BOOKINGS.filter((b) => b.user_id === params[0]);
      if (/COUNT\(\*\)::INT AS n/.test(sql)) return { rows: [{ n: mine.length }] };
      const sorted = [...mine].sort((a, b) => b.created_at - a.created_at);
      return { rows: sorted.slice(params[2], params[2] + params[1]) };
    },
  };
}

function setup(t, poolOpts) {
  const pool = fakePool(poolOpts);
  const app = createApp({ users: {}, tokens, bookings: createBookingsRepo(pool), logger: { error() {} } });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      t.after(() => server.close());
      const port = server.address().port;
      const get = async (path, user, prefix = '/api/v1') => {
        const headers = user ? { authorization: `Bearer u${user}` } : {};
        const res = await fetch(`http://127.0.0.1:${port}${prefix}${path}`, { headers });
        return { status: res.status, body: await res.json() };
      };
      resolve({ pool, get });
    });
  });
}

describe('GET /bookings', () => {
  test('returns only the caller\'s bookings, newest first, with paging metadata', async (t) => {
    const { pool, get } = await setup(t);
    const res = await get('/bookings', 7);
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['items', 'limit', 'page', 'total']);
    assert.equal(res.body.total, 3);
    assert.equal(res.body.page, 1);
    assert.equal(res.body.limit, 20);
    assert.deepEqual(res.body.items.map((b) => b.bookingId), [103, 102, 101]);
    const first = res.body.items[2];
    assert.equal(first.status, 'confirmed');
    assert.equal(first.totalAmount, 4000);
    assert.equal(first.eventTitle, 'Qawwali Night');
    assert.equal(first.confirmedAt, '2027-01-01T00:05:00.000Z');
    assert.equal(res.body.items[0].confirmedAt, null);
    assert.ok(pool.calls.every((c) => c.params[0] === 7), 'userId comes from the token');
  });

  test('page and limit are applied and the /api alias works', async (t) => {
    const { pool, get } = await setup(t);
    const res = await get('/bookings?page=2&limit=2', 7, '/api');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((b) => b.bookingId), [101]);
    assert.equal(res.body.total, 3);
    assert.deepEqual(pool.calls.find((c) => /LIMIT/.test(c.sql)).params, [7, 2, 2]);
  });

  test('401 without a token', async (t) => {
    const { get } = await setup(t);
    const res = await get('/bookings');
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'UNAUTHENTICATED');
  });

  for (const q of ['limit=0', 'limit=101', 'page=0', 'page=abc', 'limit=1.5', 'userId=8', 'page=1&page=2']) {
    test(`400 VALIDATION_ERROR for ?${q}`, async (t) => {
      const { pool, get } = await setup(t);
      const res = await get(`/bookings?${q}`, 7);
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
      assert.equal(pool.calls.length, 0);
    });
  }

  test('503 when PostgreSQL is down', async (t) => {
    const { get } = await setup(t, { down: true });
    const res = await get('/bookings', 7);
    assert.equal(res.status, 503);
  });

  test('validateListQuery defaults', () => {
    assert.deepEqual(validateListQuery({}), { page: 1, limit: 20 });
    assert.deepEqual(validateListQuery({ page: '3', limit: '100' }), { page: 3, limit: 100 });
  });
});
