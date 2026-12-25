'use strict';

/**
 * booking.confirmed creates one notifications document per outbox row
 * (docs/05_APP_FLOW.md Flow B step 6), also when the row is replayed.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyOutboxEvent } = require('../../db/mongo/outbox');

function fakeDb() {
  const snapshots = new Map();
  const notifications = [];
  const collections = {
    booking_snapshots: {
      async updateOne(filter, update) {
        const doc = snapshots.get(filter.pgBookingId);
        const outboxId = filter['timeline.outboxId'].$ne;
        if (doc && doc.timeline.some((t) => t.outboxId === outboxId)) {
          const e = new Error('dup'); e.code = 11000; throw e;
        }
        const next = doc || { timeline: [] };
        next.timeline.push(...update.$push.timeline.$each);
        snapshots.set(filter.pgBookingId, next);
        return { modifiedCount: doc ? 1 : 0, upsertedCount: doc ? 0 : 1 };
      },
    },
    notifications: {
      async updateOne(filter, update) {
        if (!notifications.some((n) => n.pgUserId === filter.pgUserId && n.outboxId === filter.outboxId)) {
          notifications.push({ ...update.$setOnInsert });
        }
        return {};
      },
    },
  };
  return { notifications, collection: (name) => collections[name] };
}

const row = (outboxId, eventType) => ({
  outboxId, eventType, createdAt: new Date('2027-01-10T12:04:10Z'),
  payload: { pgBookingId: 70001, pgEventId: 12, user: { pgUserId: 101, name: 'Ayesha Khan' },
    event: { title: 'Qawwali Night', startsAt: '2027-02-14T19:00:00Z' } },
});

test('only booking.confirmed notifies, once per outbox row', async () => {
  const db = fakeDb();
  assert.deepEqual(await applyOutboxEvent(db, row(1, 'booking.held')), { applied: true });
  assert.equal(db.notifications.length, 0);
  assert.deepEqual(await applyOutboxEvent(db, row(2, 'booking.confirmed')), { applied: true });
  assert.deepEqual(await applyOutboxEvent(db, row(2, 'booking.confirmed')), { applied: false });
  assert.equal(db.notifications.length, 1);
  const n = db.notifications[0];
  assert.equal(n.pgUserId, 101);
  assert.equal(n.type, 'booking.confirmed');
  assert.equal(n.read, false);
  assert.equal(n.message, 'Your booking #70001 for Qawwali Night is confirmed.');
  assert.deepEqual(n.createdAt, new Date('2027-01-10T12:04:10Z'));
});
