'use strict';

/**
 * Reviews endpoint tests. Uses tests/reviews/fakes.js, so no database is needed.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createReviewsRepo } = require('../../src/repositories/reviews');
const { validateReviewInput, validateReviewQuery, validateReviewId } = require('../../src/reviews/validation');
const { createFakeMongo, createFakePool } = require('./fakes');

// Token "u<N>" is customer N; "a<N>" is admin N.
const tokens = {
  verify: (t) => {
    const m = /^([ua])(\d+)$/.exec(t);
    return m ? { userId: Number(m[2]), role: m[1] === 'a' ? 'admin' : 'customer' } : null;
  },
};

const BOOKINGS = () => new Map([
  [1, { user_id: 7, event_id: 12, status: 'confirmed', full_name: 'Ayesha Khan' }],
  [2, { user_id: 7, event_id: 13, status: 'pending', full_name: 'Ayesha Khan' }],
  [3, { user_id: 8, event_id: 12, status: 'confirmed', full_name: 'Bilal Ahmed' }],
  [4, { user_id: 7, event_id: 12, status: 'confirmed', full_name: 'Ayesha Khan' }],
  [5, { user_id: 9, event_id: 14, status: 'confirmed', full_name: 'Sara Ali' }],
]);

function setup(t, { mongoOpts, poolOpts } = {}) {
  const mongo = createFakeMongo(mongoOpts);
  const pg = createFakePool(BOOKINGS(), poolOpts);
  let tick = 0;
  const now = () => new Date(Date.UTC(2027, 1, 15, 9, 0, tick++));
  const reviews = createReviewsRepo({ mongoDb: mongo.db, pool: pg.pool, now });
  const app = createApp({ users: {}, tokens, reviews, logger: { error() {} } });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      t.after(() => server.close());
      const base = `http://127.0.0.1:${server.address().port}/api/v1`;
      const call = async (method, path, { token, body } = {}) => {
        const headers = { 'content-type': 'application/json' };
        if (token) headers.authorization = `Bearer ${token}`;
        const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : null };
      };
      resolve({ mongo, pg, call });
    });
  });
}

const good = { rating: 5, title: 'Unforgettable', body: 'Great sound and seating.' };

describe('validation', () => {
  test('review input: rating 1-5 integer, text required', () => {
    assert.deepEqual(validateReviewInput(good), good);
    assert.deepEqual(validateReviewInput({ rating: 1, text: ' ok ' }), { rating: 1, body: 'ok' });
    for (const b of [null, [], {}, { rating: 0, body: 'x' }, { rating: 6, body: 'x' }, { rating: 4.5, body: 'x' },
      { rating: '5', body: 'x' }, { rating: 5 }, { rating: 5, body: '   ' }, { rating: 5, body: 'x', text: 'y' },
      { rating: 5, body: 'x', title: '' }, { rating: 5, body: 'x'.repeat(5001) }, { rating: 5, body: 'x', userId: 1 }]) {
      assert.throws(() => validateReviewInput(b), { code: 'VALIDATION_ERROR' }, JSON.stringify(b));
    }
  });
  test('query and id', () => {
    assert.deepEqual(validateReviewQuery({}), {
      page: 1, limit: 20, eventId: undefined, userId: undefined, rating: undefined, minRating: undefined,
    });
    for (const q of [{ limit: '101' }, { page: '0' }, { rating: '6' }, { eventId: 'x' }, { rating: '3', minRating: '2' }, { foo: '1' }]) {
      assert.throws(() => validateReviewQuery(q), { code: 'VALIDATION_ERROR' }, JSON.stringify(q));
    }
    assert.throws(() => validateReviewId('abc'), { code: 'VALIDATION_ERROR' });
  });
});

describe('POST /reviews/:bookingId', () => {
  test('creates a review in MongoDB and writes an outbox event', async (t) => {
    const { mongo, pg, call } = await setup(t);
    const r = await call('POST', '/reviews/1', { token: 'u7', body: good });
    assert.equal(r.status, 201);
    assert.equal(r.body.eventId, 12);
    assert.equal(r.body.bookingId, 1);
    assert.equal(r.body.userName, 'Ayesha Khan');
    assert.equal(r.body.rating, 5);
    assert.match(r.body.reviewId, /^[0-9a-f]{24}$/);
    assert.equal(mongo.docs.length, 1);
    assert.equal(mongo.docs[0].pgUserId, 7);
    assert.equal(pg.outbox.length, 1);
    assert.equal(pg.outbox[0].payload.reviewId, r.body.reviewId);
    assert.equal(pg.outbox[0].aggregateId, 1);
  });

  test('one review per booking (and per event/user pair)', async (t) => {
    const { mongo, pg, call } = await setup(t);
    assert.equal((await call('POST', '/reviews/1', { token: 'u7', body: good })).status, 201);
    const again = await call('POST', '/reviews/1', { token: 'u7', body: good });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'ALREADY_REVIEWED');
    const sameEvent = await call('POST', '/reviews/4', { token: 'u7', body: good });
    assert.equal(sameEvent.body.error.code, 'ALREADY_REVIEWED');
    assert.equal(mongo.docs.length, 1);
    assert.equal(pg.outbox.length, 1);
  });

  test('auth, ownership, status, existence and validation errors', async (t) => {
    const { mongo, call } = await setup(t);
    assert.equal((await call('POST', '/reviews/1', { body: good })).status, 401);
    assert.equal((await call('POST', '/reviews/3', { token: 'u7', body: good })).status, 403);
    assert.equal((await call('POST', '/reviews/2', { token: 'u7', body: good })).status, 403);
    assert.equal((await call('POST', '/reviews/99', { token: 'u7', body: good })).status, 404);
    assert.equal((await call('POST', '/reviews/abc', { token: 'u7', body: good })).status, 400);
    const bad = await call('POST', '/reviews/1', { token: 'u7', body: { rating: 9, body: 'x' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    assert.equal(mongo.docs.length, 0);
  });

  test('outbox failure removes the review again', async (t) => {
    const { mongo, call } = await setup(t, { poolOpts: { failOutbox: true } });
    const r = await call('POST', '/reviews/1', { token: 'u7', body: good });
    assert.equal(r.status, 500);
    assert.equal(mongo.docs.length, 0);
  });

  test('MongoDB down maps to 503 DB_UNAVAILABLE', async (t) => {
    const { call } = await setup(t, { mongoOpts: { fail: true } });
    const r = await call('POST', '/reviews/1', { token: 'u7', body: good });
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, 'DB_UNAVAILABLE');
  });
});

describe('GET and DELETE /reviews', () => {
  async function seeded(t) {
    const ctx = await setup(t);
    await ctx.call('POST', '/reviews/1', { token: 'u7', body: { rating: 5, body: 'a' } });
    await ctx.call('POST', '/reviews/3', { token: 'u8', body: { rating: 2, body: 'b' } });
    await ctx.call('POST', '/reviews/5', { token: 'u9', body: { rating: 4, body: 'c' } });
    return ctx;
  }

  test('lists with pagination (newest first) and filters', async (t) => {
    const { call } = await seeded(t);
    const all = await call('GET', '/reviews');
    assert.equal(all.status, 200);
    assert.equal(all.body.total, 3);
    assert.deepEqual(all.body.items.map((r) => r.userId), [9, 8, 7]);
    const p2 = await call('GET', '/reviews?limit=2&page=2');
    assert.deepEqual([p2.body.page, p2.body.limit, p2.body.total, p2.body.items.length], [2, 2, 3, 1]);
    assert.equal((await call('GET', '/reviews?eventId=12')).body.total, 2);
    assert.equal((await call('GET', '/reviews?minRating=4')).body.total, 2);
    assert.equal((await call('GET', '/reviews?rating=2')).body.items[0].userId, 8);
    assert.equal((await call('GET', '/reviews?userId=9')).body.total, 1);
    assert.equal((await call('GET', '/reviews?limit=0')).status, 400);
  });

  test('gets one review by id', async (t) => {
    const { call } = await seeded(t);
    const [first] = (await call('GET', '/reviews?userId=7')).body.items;
    const one = await call('GET', `/reviews/${first.reviewId}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.body, 'a');
    assert.equal((await call('GET', '/reviews/0123456789abcdef01234567')).status, 404);
    assert.equal((await call('GET', '/reviews/nope')).status, 400);
  });

  test('delete is admin only', async (t) => {
    const { mongo, call } = await seeded(t);
    const id = String(mongo.docs[0]._id);
    assert.equal((await call('DELETE', `/reviews/${id}`)).status, 401);
    const forbidden = await call('DELETE', `/reviews/${id}`, { token: 'u7' });
    assert.equal(forbidden.status, 403);
    assert.equal((await call('DELETE', `/reviews/${id}`, { token: 'a1' })).status, 204);
    assert.equal(mongo.docs.length, 2);
    assert.equal((await call('DELETE', `/reviews/${id}`, { token: 'a1' })).status, 404);
  });
});

describe('POST /events/:eventId/reviews (contract path)', () => {
  test('201 with the caller\'s confirmed booking for the event, then 409 ALREADY_REVIEWED', async (t) => {
    const { call, pg, mongo } = await setup(t);
    mongo.catalog.set(12, {});
    const res = await call('POST', '/events/12/reviews', { token: 'u7', body: good });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.eventId, 12);
    assert.equal(res.body.rating, 5);
    assert.equal(res.body.bookingId, 1);
    assert.match(res.body.reviewId, /^[0-9a-f]{24}$/);
    assert.equal(res.body.createdAt, '2027-02-15T09:00:00.000Z');
    assert.equal(mongo.docs.length, 1);
    assert.equal(pg.outbox.length, 1);
    assert.deepEqual(mongo.catalog.get(12).rating, { avg: 5, count: 1 });
    const other = await call('POST', '/events/12/reviews', { token: 'u8', body: { rating: 2, body: 'Too loud.' } });
    assert.equal(other.status, 201);
    assert.deepEqual(mongo.catalog.get(12).rating, { avg: 3.5, count: 2 });
    const again = await call('POST', '/events/12/reviews', { token: 'u7', body: good });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'ALREADY_REVIEWED');
  });

  test('400, 401, 403 and 404 paths', async (t) => {
    const { call, mongo } = await setup(t);
    const code = async (path, opts) => {
      const r = await call('POST', path, opts);
      return [r.status, r.body.error && r.body.error.code];
    };
    assert.deepEqual(await code('/events/12/reviews', { body: good }), [401, 'UNAUTHENTICATED']);
    assert.deepEqual(await code('/events/12/reviews', { token: 'bad', body: good }), [401, 'UNAUTHENTICATED']);
    assert.deepEqual(await code('/events/abc/reviews', { token: 'u7', body: good }), [400, 'VALIDATION_ERROR']);
    assert.deepEqual(await code('/events/12/reviews', { token: 'u7', body: { rating: 9, body: 'x' } }),
      [400, 'VALIDATION_ERROR']);
    // u7 only has a pending booking for event 13; u9 has no booking for event 12.
    assert.deepEqual(await code('/events/13/reviews', { token: 'u7', body: good }), [403, 'FORBIDDEN']);
    assert.deepEqual(await code('/events/12/reviews', { token: 'u9', body: good }), [403, 'FORBIDDEN']);
    assert.deepEqual(await code('/events/999/reviews', { token: 'u7', body: good }), [404, 'NOT_FOUND']);
    assert.equal(mongo.docs.length, 0);
  });
});
