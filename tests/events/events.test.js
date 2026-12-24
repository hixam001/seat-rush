'use strict';

/**
 * Events endpoint tests. Uses fake Mongo/pg objects so no database is needed;
 * the fakes record the filters the repository builds.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createEventsRepo, buildSearchQuery, normalizeCity } = require('../../src/repositories/events');
const { validateSearch } = require('../../src/events/validation');

const DOC = {
  pgEventId: 12, title: 'Qawwali Night', description: 'An evening of qawwali', category: 'music',
  tags: ['live', 'qawwali'], city: 'Lahore',
  venue: { pgVenueId: 3, name: 'Gulberg Arena', location: { type: 'Point', coordinates: [74.35, 31.52] } },
  startsAt: new Date('2027-02-14T19:00:00Z'), lineup: [{ name: 'Ustad A', slot: '20:00' }],
  attributes: { ageLimit: 12 }, priceFrom: 2500, rating: { avg: 4.6, count: 31 }, status: 'on_sale',
};

function fakeMongo({ docs = [DOC], total, fail } = {}) {
  const calls = [];
  const collection = {
    find(filter, opts) {
      const c = { filter, opts };
      calls.push(c);
      const cursor = {
        sort(s) { c.sort = s; return cursor; },
        skip(n) { c.skip = n; return cursor; },
        limit(n) { c.limit = n; return cursor; },
        async toArray() { if (fail) throw fail; return docs; },
      };
      return cursor;
    },
    async countDocuments(filter) { calls.push({ count: filter }); if (fail) throw fail; return total ?? docs.length; },
    async findOne(filter) {
      calls.push({ findOne: filter });
      if (fail) throw fail;
      return docs.find((d) => d.pgEventId === filter.pgEventId) || null;
    },
  };
  return { calls, db: { collection: (name) => { assert.equal(name, 'event_catalog'); return collection; } } };
}

function fakePool({ rows = [{ status: 'available', n: 412 }, { status: 'held', n: 8 }, { status: 'sold', n: 580 }], fail } = {}) {
  const calls = [];
  return { calls, async query(sql, params) { calls.push({ sql, params }); if (fail) throw fail; return { rows }; } };
}

function serve(t, deps) {
  const app = createApp({ users: {}, tokens: { verify() {} }, logger: { error() {} }, ...deps });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      t.after(() => server.close());
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve(async (path) => {
        const res = await fetch(base + path);
        return { status: res.status, body: await res.json() };
      });
    });
  });
}

function setup(t, opts = {}) {
  const mongo = fakeMongo(opts.mongo);
  const pool = fakePool(opts.pg);
  return serve(t, { events: createEventsRepo({ mongoDb: mongo.db, pool }) }).then((get) => ({ get, mongo, pool }));
}

describe('validateSearch', () => {
  test('defaults page 1, limit 20', () => {
    assert.deepEqual(validateSearch({}), { city: undefined, category: undefined, q: undefined, page: 1, limit: 20 });
  });
  test('accepts limit 100, rejects 101 and 0', () => {
    assert.equal(validateSearch({ limit: '100' }).limit, 100);
    for (const limit of ['101', '0', 'abc', '-1', '2.5']) {
      assert.throws(() => validateSearch({ limit }), { code: 'VALIDATION_ERROR' });
    }
  });
  test('geo: both coords required, radius aliases, default radius 10', () => {
    assert.deepEqual(validateSearch({ nearLat: '31.5', nearLng: '74.3' }).near, { lat: 31.5, lng: 74.3, radiusKm: 10 });
    assert.equal(validateSearch({ nearLat: '31.5', nearLng: '74.3', radius: '5' }).near.radiusKm, 5);
    assert.equal(validateSearch({ nearLat: '31.5', nearLng: '74.3', radiusKm: '2.5' }).near.radiusKm, 2.5);
    for (const q of [{ nearLat: '31.5' }, { radiusKm: '5' }, { nearLat: '91', nearLng: '0' },
      { nearLat: '0', nearLng: '181' }, { nearLat: '0', nearLng: '0', radiusKm: '0' },
      { nearLat: '0', nearLng: '0', radiusKm: '501' }, { nearLat: 'x', nearLng: '0' },
      { nearLat: '0', nearLng: '0', radius: '1', radiusKm: '1' }]) {
      assert.throws(() => validateSearch(q), { code: 'VALIDATION_ERROR' }, JSON.stringify(q));
    }
  });
  test('rejects arrays and overlong text', () => {
    assert.throws(() => validateSearch({ city: ['a', 'b'] }), { code: 'VALIDATION_ERROR' });
    assert.throws(() => validateSearch({ q: 'x'.repeat(101) }), { code: 'VALIDATION_ERROR' });
  });
});

describe('buildSearchQuery', () => {
  test('city/category are normalized exact matches; drafts hidden', () => {
    const { filter, sort } = buildSearchQuery({ city: 'lahore', category: 'MUSIC' });
    assert.deepEqual(filter, { status: { $nin: ['draft'] }, city: 'Lahore', category: 'music' });
    assert.deepEqual(sort, { startsAt: 1, pgEventId: 1 });
  });
  test('q uses $text and sorts by text score', () => {
    const { filter, sort, projection } = buildSearchQuery({ q: 'qawwali' });
    assert.deepEqual(filter.$text, { $search: 'qawwali' });
    assert.deepEqual(sort.score, { $meta: 'textScore' });
    assert.deepEqual(projection, { score: { $meta: 'textScore' } });
  });
  test('near uses $geoWithin $centerSphere in radians with [lng, lat]', () => {
    const { filter } = buildSearchQuery({ near: { lat: 31.52, lng: 74.35, radiusKm: 63.781 } });
    const [[lng, lat], r] = filter['venue.location'].$geoWithin.$centerSphere;
    assert.deepEqual([lng, lat], [74.35, 31.52]);
    assert.ok(Math.abs(r - 0.01) < 1e-9);
  });
  test('normalizeCity', () => {
    assert.equal(normalizeCity('LAHORE'), 'Lahore');
    assert.equal(normalizeCity('dera ghazi khan'), 'Dera Ghazi Khan');
  });
});

describe('GET /api/events', () => {
  test('returns contract-shaped page with filters applied', async (t) => {
    const { get, mongo } = await setup(t);
    const res = await get('/api/events?city=Lahore&q=concert');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      items: [{ eventId: 12, title: 'Qawwali Night', category: 'music', city: 'Lahore', venueName: 'Gulberg Arena',
        startsAt: '2027-02-14T19:00:00.000Z', priceFrom: 2500, ratingAvg: 4.6 }],
      page: 1, limit: 20, total: 1,
    });
    const find = mongo.calls.find((c) => c.filter);
    assert.equal(find.filter.city, 'Lahore');
    assert.deepEqual(find.filter.$text, { $search: 'concert' });
    assert.equal(find.skip, 0);
    assert.equal(find.limit, 20);
  });

  test('pagination computes skip and is served under /api/v1 too', async (t) => {
    const { get, mongo } = await setup(t, { mongo: { docs: [], total: 250 } });
    const res = await get('/api/v1/events?page=3&limit=50&category=sports');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { items: [], page: 3, limit: 50, total: 250 });
    const find = mongo.calls.find((c) => c.filter);
    assert.equal(find.skip, 100);
    assert.equal(find.filter.category, 'sports');
  });

  test('distance search passes a geo filter', async (t) => {
    const { get, mongo } = await setup(t);
    const res = await get('/api/events?nearLat=31.52&nearLng=74.35&radius=5');
    assert.equal(res.status, 200);
    assert.ok(mongo.calls.find((c) => c.filter).filter['venue.location'].$geoWithin);
  });

  test('invalid query -> 400 envelope', async (t) => {
    const { get } = await setup(t);
    const res = await get('/api/events?limit=500');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.equal(typeof res.body.error.message, 'string');
  });

  test('mongo down -> 503 DB_UNAVAILABLE', async (t) => {
    const err = Object.assign(new Error('no server'), { name: 'MongoServerSelectionError' });
    const { get } = await setup(t, { mongo: { fail: err } });
    const res = await get('/api/events');
    assert.equal(res.status, 503);
    assert.deepEqual(res.body, { error: { code: 'DB_UNAVAILABLE', message: 'A database is temporarily unavailable.' } });
  });

  test('unexpected error -> 500 INTERNAL without leaking details', async (t) => {
    const { get } = await setup(t, { mongo: { fail: new Error('secret stack') } });
    const res = await get('/api/events');
    assert.equal(res.status, 500);
    assert.equal(res.body.error.code, 'INTERNAL');
    assert.ok(!JSON.stringify(res.body).includes('secret'));
  });
});

describe('GET /api/events/:id', () => {
  test('returns detail plus live availability from PostgreSQL', async (t) => {
    const { get, pool, mongo } = await setup(t);
    const res = await get('/api/events/12');
    assert.equal(res.status, 200);
    assert.equal(res.body.eventId, 12);
    assert.deepEqual(res.body.venue, { name: 'Gulberg Arena', city: 'Lahore', location: DOC.venue.location });
    assert.deepEqual(res.body.rating, { avg: 4.6, count: 31 });
    assert.deepEqual(res.body.lineup, DOC.lineup);
    assert.deepEqual(res.body.attributes, { ageLimit: 12 });
    assert.equal(res.body.startsAt, '2027-02-14T19:00:00.000Z');
    assert.deepEqual(res.body.availability, { available: 412, held: 8, sold: 580 });
    assert.deepEqual(pool.calls[0].params, [12]);
    assert.match(pool.calls[0].sql, /event_seats/);
    assert.deepEqual(mongo.calls[0].findOne, { pgEventId: 12, status: { $nin: ['draft'] } });
  });

  test('missing statuses count as zero', async (t) => {
    const { get } = await setup(t, { pg: { rows: [{ status: 'sold', n: '3' }] } });
    const res = await get('/api/events/12');
    assert.deepEqual(res.body.availability, { available: 0, held: 0, sold: 3 });
  });

  test('unknown event -> 404 and no PostgreSQL query', async (t) => {
    const { get, pool } = await setup(t);
    const res = await get('/api/events/999');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
    assert.equal(pool.calls.length, 0);
  });

  test('non-numeric id -> 400', async (t) => {
    const { get } = await setup(t);
    for (const id of ['abc', '0', '1.5', '99999999999']) {
      const res = await get(`/api/events/${id}`);
      assert.equal(res.status, 400, id);
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    }
  });

  test('PostgreSQL down -> 503 DB_UNAVAILABLE', async (t) => {
    const { get } = await setup(t, { pg: { fail: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) } });
    const res = await get('/api/events/12');
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'DB_UNAVAILABLE');
  });
});

describe('app without events repo', () => {
  let get;
  const ctx = { after: (fn) => { ctx.close = fn; } };
  before(async () => { get = await serve(ctx, {}); });
  after(() => ctx.close());
  test('events routes are not mounted -> 404 envelope', async () => {
    const res = await get('/api/events');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });
});
