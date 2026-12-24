'use strict';

/**
 * Organizer dashboard tests. Uses in-memory fakes, so no database is needed.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createDashboardRepo } = require('../../src/repositories/dashboard');

// Token "c<N>" customer, "o<N>" organizer, "a<N>" admin.
const ROLES = { c: 'customer', o: 'organizer', a: 'admin' };
const tokens = {
  verify: (t) => {
    const m = /^([coa])(\d+)$/.exec(t);
    return m ? { userId: Number(m[2]), role: ROLES[m[1]] } : null;
  },
};

const EVENTS = {
  12: { event_id: 12, title: 'Qawwali Night', organizer_id: 3, tickets_sold: 580, seats_held: 8,
    seats_available: 412, revenue: '1740000.00' },
  13: { event_id: 13, title: 'Empty Gig', organizer_id: 4, tickets_sold: 0, seats_held: 0,
    seats_available: 100, revenue: '0.00' },
};

const REVIEWS = Array.from({ length: 7 }, (_, i) => ({
  _id: `r${i}`, pgEventId: 12, rating: i % 2 ? 4 : 5, title: `T${i}`, body: 'b', userName: 'U',
  createdAt: new Date(Date.UTC(2027, 0, 1 + i)),
})).concat([{ _id: 'x', pgEventId: 99, rating: 1, body: 'other', createdAt: new Date() }]);

function fakePool({ down = false } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      const row = EVENTS[params[0]];
      return { rows: row ? [row] : [] };
    },
  };
}

function fakeMongo({ down = false } = {}) {
  const fail = () => { throw Object.assign(new Error('Server selection timed out'), { name: 'MongoServerSelectionError' }); };
  return {
    collection: (name) => {
      assert.equal(name, 'reviews');
      return {
        aggregate: (pipeline) => ({
          toArray: async () => {
            if (down) fail();
            const ev = pipeline[0].$match.pgEventId;
            const docs = REVIEWS.filter((r) => r.pgEventId === ev);
            if (!docs.length) return [];
            return [{ _id: null, avg: docs.reduce((s, d) => s + d.rating, 0) / docs.length, count: docs.length }];
          },
        }),
        find: (filter) => {
          let lim = Infinity;
          const cur = {
            sort: () => cur,
            limit: (n) => { lim = n; return cur; },
            toArray: async () => {
              if (down) fail();
              return REVIEWS.filter((r) => r.pgEventId === filter.pgEventId)
                .sort((a, b) => b.createdAt - a.createdAt).slice(0, lim);
            },
          };
          return cur;
        },
      };
    },
  };
}

function setup(t, { pgDown, mongoDown } = {}) {
  const pool = fakePool({ down: pgDown });
  const dashboard = createDashboardRepo({ pool, mongoDb: fakeMongo({ down: mongoDown }) });
  const app = createApp({ users: {}, tokens, dashboard, logger: { error() {} } });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      t.after(() => server.close());
      const base = `http://127.0.0.1:${server.address().port}`;
      const get = async (path, token) => {
        const headers = token ? { authorization: `Bearer ${token}` } : {};
        const res = await fetch(base + path, { headers });
        return { status: res.status, body: await res.json() };
      };
      resolve({ get, pool });
    });
  });
}

const path = (id) => `/api/organizer/events/${id}/dashboard`;

describe('GET /organizer/events/:eventId/dashboard', () => {
  test('owner gets combined PostgreSQL + MongoDB data', async (t) => {
    const { get, pool } = await setup(t);
    const res = await get(path(12), 'o3');
    assert.equal(res.status, 200);
    const b = res.body;
    assert.equal(b.eventId, 12);
    assert.equal(b.title, 'Qawwali Night');
    assert.equal(b.ticketsSold, 580);
    assert.equal(b.seatsHeld, 8);
    assert.equal(b.seatsAvailable, 412);
    assert.equal(b.revenue, 1740000);
    assert.deepEqual(b.ratings, { avg: 4.6, count: 7 });
    assert.equal(b.recentReviews.length, 5);
    assert.equal(b.recentReviews[0].title, 'T6');
    assert.equal(b.recentReviews[0].createdAt, '2027-01-07T00:00:00.000Z');
    assert.deepEqual(b.sources, { postgres: 'ok', mongo: 'ok' });
    assert.deepEqual(pool.calls[0].params, [12]);
  });

  test('v1 path works and admin can view any event', async (t) => {
    const { get } = await setup(t);
    const res = await get(`/api/v1/organizer/events/13/dashboard`, 'a1');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.ratings, { avg: null, count: 0 });
    assert.deepEqual(res.body.recentReviews, []);
    assert.equal(res.body.revenue, 0);
  });

  test('401 without a valid token', async (t) => {
    const { get } = await setup(t);
    assert.equal((await get(path(12))).status, 401);
    assert.equal((await get(path(12), 'bogus')).status, 401);
  });

  test('403 for a non-owner organizer or a customer', async (t) => {
    const { get } = await setup(t);
    for (const tok of ['o4', 'c3']) {
      const res = await get(path(12), tok);
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN');
    }
  });

  test('404 for an unknown event, 400 for a bad id', async (t) => {
    const { get } = await setup(t);
    assert.equal((await get(path(555), 'a1')).status, 404);
    const bad = await get(path('abc'), 'a1');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  });

  test('MongoDB down: 200 with PostgreSQL data and mongo flagged unavailable', async (t) => {
    const { get } = await setup(t, { mongoDown: true });
    const res = await get(path(12), 'o3');
    assert.equal(res.status, 200);
    assert.equal(res.body.ticketsSold, 580);
    assert.equal(res.body.ratings, null);
    assert.deepEqual(res.body.recentReviews, []);
    assert.deepEqual(res.body.sources, { postgres: 'ok', mongo: 'unavailable' });
  });

  test('PostgreSQL down: 503 DB_UNAVAILABLE', async (t) => {
    const { get } = await setup(t, { pgDown: true });
    const res = await get(path(12), 'o3');
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'DB_UNAVAILABLE');
  });
});
