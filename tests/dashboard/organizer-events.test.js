'use strict';

/**
 * GET /organizer/events (events the caller organizes; admin sees all). Fake pool, no database.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createDashboardRepo } = require('../../src/repositories/dashboard');

// Token "<letter><N>": c customer, o organizer, a admin, b box_office.
const ROLES = { c: 'customer', o: 'organizer', a: 'admin', b: 'box_office' };
const tokens = {
  verify: (t) => {
    const m = /^([coab])(\d+)$/.exec(t);
    return m ? { userId: Number(m[2]), role: ROLES[m[1]] } : null;
  },
};

const ROWS = [
  { event_id: 12, title: 'Qawwali Night', category: 'music', status: 'on_sale', starts_at: new Date(Date.UTC(2027, 1, 1)),
    venue_name: 'Hall', city: 'Lahore', organizer_id: 3, total_seats: 1000, tickets_sold: 580, seats_held: 8,
    seats_available: 412, confirmed_bookings: 300, revenue: '1740000.00' },
  { event_id: 13, title: 'Empty Gig', category: 'comedy', status: 'on_sale', starts_at: new Date(Date.UTC(2027, 2, 1)),
    venue_name: 'Club', city: 'Karachi', organizer_id: 4, total_seats: 100, tickets_sold: 0, seats_held: 0,
    seats_available: 100, confirmed_bookings: 0, revenue: '0.00' },
];

function fakePool({ down = false } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      assert.match(sql, /FROM v_event_revenue/);
      return { rows: ROWS.filter((r) => params[0] === null || r.organizer_id === params[0]) };
    },
  };
}

function setup(t, poolOpts) {
  const pool = fakePool(poolOpts);
  const dashboard = createDashboardRepo({ pool, mongoDb: null });
  const app = createApp({ users: {}, tokens, dashboard, logger: { error() {} } });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      t.after(() => server.close());
      const port = server.address().port;
      const get = async (path, token, prefix = '/api/v1') => {
        const headers = token ? { authorization: `Bearer ${token}` } : {};
        const res = await fetch(`http://127.0.0.1:${port}${prefix}${path}`, { headers });
        return { status: res.status, body: await res.json() };
      };
      resolve({ pool, get });
    });
  });
}

describe('GET /organizer/events', () => {
  test('organizer sees only own events with sales counts and revenue', async (t) => {
    const { pool, get } = await setup(t);
    const res = await get('/organizer/events', 'o3');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((e) => e.eventId), [12]);
    const e = res.body.items[0];
    assert.equal(e.ticketsSold, 580);
    assert.equal(e.seatsHeld, 8);
    assert.equal(e.seatsAvailable, 412);
    assert.equal(e.revenue, 1740000);
    assert.equal(e.organizerId, 3);
    assert.equal(e.startsAt, '2027-02-01T00:00:00.000Z');
    assert.deepEqual(pool.calls[0].params, [3]);
  });

  test('admin sees every event (also on the /api alias)', async (t) => {
    const { pool, get } = await setup(t);
    const res = await get('/organizer/events', 'a1', '/api');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((e) => e.eventId), [12, 13]);
    assert.deepEqual(pool.calls[0].params, [null]);
  });

  test('401 without a token', async (t) => {
    const { get } = await setup(t);
    assert.equal((await get('/organizer/events')).status, 401);
  });

  for (const token of ['c5', 'b6']) {
    test(`403 for ${ROLES[token[0]]}`, async (t) => {
      const { pool, get } = await setup(t);
      const res = await get('/organizer/events', token);
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN');
      assert.equal(pool.calls.length, 0);
    });
  }

  test('400 VALIDATION_ERROR for unknown query parameters', async (t) => {
    const { pool, get } = await setup(t);
    const res = await get('/organizer/events?organizerId=4', 'o3');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.equal(pool.calls.length, 0);
  });

  test('503 when PostgreSQL is down', async (t) => {
    const { get } = await setup(t, { down: true });
    assert.equal((await get('/organizer/events', 'o3')).status, 503);
  });
});
