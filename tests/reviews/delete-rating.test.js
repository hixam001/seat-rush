'use strict';

/**
 * DELETE /reviews/{id} recomputes event_catalog.rating (repo-level, with fakes).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ObjectId } = require('mongodb');
const { createReviewsRepo } = require('../../src/repositories/reviews');
const { createFakeMongo, createFakePool } = require('./fakes');

function setup(ratings, eventId = 12) {
  const mongo = createFakeMongo();
  const { pool } = createFakePool(new Map());
  const ids = ratings.map((rating, i) => {
    const _id = new ObjectId();
    mongo.docs.push({ _id, pgEventId: eventId, pgUserId: 100 + i, rating, body: 'x', createdAt: new Date(i) });
    return String(_id);
  });
  mongo.catalog.set(eventId, { rating: { avg: 9, count: 9 } });
  const repo = createReviewsRepo({ mongoDb: mongo.db, pool });
  return { mongo, repo, ids };
}

test('remove calls refreshRating with the deleted review pgEventId only when something was deleted', async () => {
  const { mongo, repo, ids } = setup([4, 2]);
  assert.equal(await repo.remove(ids[0]), true);
  assert.deepEqual(mongo.catalog.get(12).rating, { avg: 2, count: 1 });
  mongo.catalog.set(12, { rating: { avg: 7, count: 7 } });
  assert.equal(await repo.remove(ids[0]), false);
  assert.deepEqual(mongo.catalog.get(12).rating, { avg: 7, count: 7 });
});

test('deleting one of several reviews leaves the rounded average and count of the remaining reviews', async () => {
  const { mongo, repo, ids } = setup([5, 4, 4, 3]);
  assert.equal(await repo.remove(ids[0]), true);
  assert.deepEqual(mongo.catalog.get(12).rating, { avg: 3.67, count: 3 });
});

test('deleting the last review of an event sets the rating to { avg: 0, count: 0 }', async () => {
  const { mongo, repo, ids } = setup([5]);
  assert.equal(await repo.remove(ids[0]), true);
  assert.deepEqual(mongo.catalog.get(12).rating, { avg: 0, count: 0 });
});

test('deleting an unknown id returns false and leaves the rating unchanged', async () => {
  const { mongo, repo } = setup([5, 3]);
  assert.equal(await repo.remove(String(new ObjectId())), false);
  assert.deepEqual(mongo.catalog.get(12).rating, { avg: 9, count: 9 });
});

test('HANDOVER section 7 no longer lists the delete-rating limitation', () => {
  const doc = fs.readFileSync(path.join(__dirname, '../../docs/HANDOVER.md'), 'utf8');
  const s7 = doc.slice(doc.indexOf('## 7.'), doc.indexOf('\n## ', doc.indexOf('## 7.') + 1));
  assert.ok(!s7.includes('Deleting a review does not refresh the rating.'));
  for (const b of ['`event_catalog` is not synced after seeding.', 'Nothing writes `activity_logs`.',
    '`PAYMENT_FAILURE_RATE` is unused.', 'CI runs only lint and unit tests.']) assert.ok(s7.includes(b), b);
});
