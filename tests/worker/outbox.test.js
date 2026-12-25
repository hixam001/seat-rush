'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  processBatch, getBacklog, startOutboxWorker, backoffDelay, SELECT_PENDING_SQL,
} = require('../../src/workers/outbox');

/** In-memory outbox table with transactional processed_at and row locks. */
function fakePool(rows) {
  const table = rows.map((r) => ({ processed_at: null, ...r }));
  const locked = new Set();
  const queries = [];
  const pool = {
    table, queries,
    async query(sql) {
      queries.push(sql);
      if (/count\(\*\)/.test(sql)) return { rows: [{ backlog: String(table.filter((r) => !r.processed_at).length) }] };
      throw new Error(`unexpected pool.query: ${sql}`);
    },
    async connect() {
      let mine = [];
      let pending = [];
      return {
        async query(sql, params) {
          queries.push(sql);
          if (sql === 'BEGIN') return { rows: [] };
          if (sql === SELECT_PENDING_SQL) {
            mine = table.filter((r) => !r.processed_at && !locked.has(r.outbox_id)).slice(0, params[0]);
            mine.forEach((r) => locked.add(r.outbox_id));
            return { rows: mine.map((r) => ({ ...r })) };
          }
          if (sql.startsWith('UPDATE outbox')) { pending = params[0]; return { rows: [] }; }
          const unlock = () => { mine.forEach((r) => locked.delete(r.outbox_id)); mine = []; pending = []; };
          if (sql === 'COMMIT') {
            pending.forEach((id) => { table.find((r) => String(r.outbox_id) === id).processed_at = new Date(); });
            unlock();
            return { rows: [] };
          }
          if (sql === 'ROLLBACK') { unlock(); return { rows: [] }; }
          throw new Error(`unexpected client.query: ${sql}`);
        },
        release() {},
      };
    },
  };
  return pool;
}

/** Minimal booking_snapshots collection honoring the applyOutboxEvent filter. */
function fakeDb({ failOn } = {}) {
  const docs = new Map();
  return {
    docs,
    collection() {
      return {
        async updateOne(filter, update) {
          const outboxId = filter['timeline.outboxId'].$ne;
          if (failOn && failOn.has(outboxId)) { failOn.delete(outboxId); throw new Error('mongo down'); }
          const doc = docs.get(filter.pgBookingId);
          if (doc && doc.timeline.some((t) => t.outboxId === outboxId)) {
            const e = new Error('dup'); e.code = 11000; throw e;
          }
          const next = doc || { pgBookingId: filter.pgBookingId, timeline: [], ...update.$setOnInsert };
          Object.assign(next, update.$set);
          next.timeline = [...next.timeline, ...update.$push.timeline.$each].sort((a, b) => a.outboxId - b.outboxId);
          docs.set(filter.pgBookingId, next);
          return { modifiedCount: doc ? 1 : 0, upsertedCount: doc ? 0 : 1 };
        },
      };
    },
  };
}

const row = (id, type, bookingId = 70001) => ({
  outbox_id: String(id), event_type: type, created_at: new Date('2026-01-01T00:00:00Z'),
  payload: { pgBookingId: bookingId, pgEventId: 1, total: 50 },
});

test('select uses FOR UPDATE SKIP LOCKED on pending rows in outbox_id order', () => {
  assert.match(SELECT_PENDING_SQL, /processed_at IS NULL/);
  assert.match(SELECT_PENDING_SQL, /ORDER BY outbox_id/);
  assert.match(SELECT_PENDING_SQL, /FOR UPDATE SKIP LOCKED/);
});

test('processBatch applies booking events and marks them processed', async () => {
  const pool = fakePool([row(1, 'booking.held'), row(2, 'booking.confirmed')]);
  const db = fakeDb();
  const stats = await processBatch({ pool, db });
  assert.deepEqual(stats, { processed: 2, applied: 2, skipped: 0 });
  const snap = db.docs.get(70001);
  assert.equal(snap.status, 'confirmed');
  assert.deepEqual(snap.timeline.map((t) => t.outboxId), [1, 2]);
  assert.ok(pool.table.every((r) => r.processed_at));
  assert.equal(await getBacklog(pool), 0);
});

test('replaying an already-applied event changes nothing (dedupe by outboxId)', async () => {
  const db = fakeDb();
  await processBatch({ pool: fakePool([row(1, 'booking.held')]), db });
  const before = JSON.stringify(db.docs.get(70001));
  // Simulate a crash after the Mongo write but before processed_at was committed.
  const stats = await processBatch({ pool: fakePool([row(1, 'booking.held')]), db });
  assert.deepEqual(stats, { processed: 1, applied: 0, skipped: 0 });
  assert.equal(JSON.stringify(db.docs.get(70001)), before);
});

test('review.created rows are acknowledged without touching snapshots', async () => {
  const pool = fakePool([{ outbox_id: '5', event_type: 'review.created', created_at: new Date(), payload: {} }]);
  const db = fakeDb();
  const stats = await processBatch({ pool, db });
  assert.deepEqual(stats, { processed: 1, applied: 0, skipped: 1 });
  assert.equal(db.docs.size, 0);
});

test('failure commits earlier rows, leaves the failed row pending, and rethrows', async () => {
  const pool = fakePool([row(1, 'booking.held'), row(2, 'booking.confirmed'), row(3, 'booking.held', 70002)]);
  const db = fakeDb({ failOn: new Set([2]) });
  await assert.rejects(processBatch({ pool, db }), (err) => err.outboxId === '2' && err.processed === 1);
  assert.deepEqual(pool.table.map((r) => Boolean(r.processed_at)), [true, false, false]);
  assert.equal(await getBacklog(pool), 2);
  const stats = await processBatch({ pool, db });
  assert.equal(stats.processed, 2);
  assert.equal(db.docs.get(70001).status, 'confirmed');
});

test('concurrent batches never take the same row (SKIP LOCKED)', async () => {
  const pool = fakePool([1, 2, 3, 4].map((i) => row(i, 'booking.held', 70000 + i)));
  const db = fakeDb();
  const [a, b] = await Promise.all([
    processBatch({ pool, db, batchSize: 2 }), processBatch({ pool, db, batchSize: 2 }),
  ]);
  assert.equal(a.processed + b.processed, 4);
  assert.equal(db.docs.size, 4);
});

test('backoffDelay grows exponentially and is capped', () => {
  assert.deepEqual([1, 2, 3, 4].map((n) => backoffDelay(n, 100, 1000)), [100, 200, 400, 800]);
  assert.equal(backoffDelay(10, 100, 1000), 1000);
  assert.equal(backoffDelay(1000, 100, 1000), 1000);
});

test('worker loop retries after an error and drains the backlog', async () => {
  const pool = fakePool([row(1, 'booking.held'), row(2, 'booking.confirmed')]);
  const db = fakeDb({ failOn: new Set([1]) });
  const errors = [];
  const logger = { info() {}, warn() {}, error: (msg, meta) => errors.push(meta) };
  const worker = startOutboxWorker({ pool, db, logger, pollMs: 1, maxBackoffMs: 5 });
  for (let i = 0; i < 200 && (await getBacklog(pool)) > 0; i += 1) await new Promise((r) => setTimeout(r, 2));
  await worker.stop();
  assert.equal(await getBacklog(pool), 0);
  assert.ok(errors.some((m) => m.attempt === 1 && m.retryInMs === 1));
  assert.equal(db.docs.get(70001).status, 'confirmed');
});

test('once mode drains full batches and exits', async () => {
  const pool = fakePool([1, 2, 3, 4, 5].map((i) => row(i, 'booking.held', 70000 + i)));
  const worker = startOutboxWorker({ pool, db: fakeDb(), pollMs: 1, batchSize: 2, once: true });
  await worker.done;
  assert.equal(await getBacklog(pool), 0);
});
