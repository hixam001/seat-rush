'use strict';

/**
 * Overlapping refreshes of event_catalog.rating: a slower, older aggregate must
 * not overwrite the result of a newer one (repo-level, with fakes).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const { createReviewsRepo } = require('../../src/repositories/reviews');
const { createFakeMongo, createFakePool } = require('./fakes');

const EVENT = 12;

function setup(ratings, { failOutbox } = {}) {
  const mongo = createFakeMongo();
  const bookings = new Map([[1, { user_id: 1, event_id: EVENT, status: 'confirmed', full_name: 'Ana' }]]);
  const { pool } = createFakePool(bookings, { failOutbox });
  const ids = ratings.map((rating, i) => {
    const _id = new ObjectId();
    mongo.docs.push({ _id, pgEventId: EVENT, pgUserId: 100 + i, rating, body: 'x', createdAt: new Date(i) });
    return String(_id);
  });
  mongo.catalog.set(EVENT, { rating: { avg: 0, count: 0 } });
  const repo = createReviewsRepo({ mongoDb: mongo.db, pool });
  return { mongo, repo, ids };
}

/** Pause the next aggregation after it has read the reviews, until release() is called. */
function holdNextAggregate(mongo) {
  const col = mongo.db.collection('reviews');
  const original = col.aggregate;
  let release;
  let reached;
  const released = new Promise((resolve) => { release = resolve; });
  const read = new Promise((resolve) => { reached = resolve; });
  col.aggregate = (pipeline) => {
    col.aggregate = original;
    return {
      async toArray() {
        const result = await original(pipeline).toArray();
        reached();
        await released;
        return result;
      },
    };
  };
  return { read, release };
}

const newReview = { bookingId: 1, userId: 1, rating: 1, body: 'late' };

test('a slow delete refresh does not overwrite the rating of a later delete', async () => {
  const { mongo, repo, ids } = setup([5, 3, 1]);
  const slow = holdNextAggregate(mongo);
  const first = repo.remove(ids[0]);
  await slow.read;
  await repo.remove(ids[1]);
  slow.release();
  await first;
  assert.deepEqual(mongo.catalog.get(EVENT).rating, { avg: 1, count: 1 });
});

test('a slow delete refresh does not overwrite the rating of a later create', async () => {
  const { mongo, repo, ids } = setup([5, 3]);
  const slow = holdNextAggregate(mongo);
  const removal = repo.remove(ids[0]);
  await slow.read;
  await repo.create(newReview);
  slow.release();
  await removal;
  assert.deepEqual(mongo.catalog.get(EVENT).rating, { avg: 2, count: 2 });
});

test('a slow create refresh does not overwrite the rating of a later delete', async () => {
  const { mongo, repo, ids } = setup([5, 3]);
  const slow = holdNextAggregate(mongo);
  const creation = repo.create(newReview);
  await slow.read;
  await repo.remove(ids[0]);
  slow.release();
  await creation;
  assert.deepEqual(mongo.catalog.get(EVENT).rating, { avg: 2, count: 2 });
});

test('an older refresh still lands when the newer one fails', async () => {
  const { mongo, repo, ids } = setup([5, 3, 1]);
  const slow = holdNextAggregate(mongo);
  const first = repo.remove(ids[0]);
  await slow.read;
  const col = mongo.db.collection('reviews');
  const { aggregate } = col;
  col.aggregate = () => ({ async toArray() { throw new Error('boom'); } });
  await repo.remove(ids[1]);
  col.aggregate = aggregate;
  slow.release();
  await first;
  assert.deepEqual(mongo.catalog.get(EVENT).rating, { avg: 2, count: 2 });
});

test('a create rolled back after an outbox failure does not stay in the rating', async () => {
  const { mongo, repo, ids } = setup([5, 3], { failOutbox: true });
  const col = mongo.db.collection('reviews');
  const { deleteOne } = col;
  let other;
  // A delete refreshes the rating while the doomed review is still stored.
  col.deleteOne = async (filter) => {
    col.deleteOne = deleteOne;
    other = await repo.remove(ids[0]);
    return deleteOne(filter);
  };
  await assert.rejects(repo.create(newReview));
  assert.equal(other, true);
  assert.deepEqual(mongo.catalog.get(EVENT).rating, { avg: 3, count: 1 });
});
