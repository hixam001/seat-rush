'use strict';

/**
 * MongoDB database layer (db/mongo). Runs against throwaway databases so the
 * real `seatrush` / `lab_practice` data is never touched. Skips when MongoDB
 * is unreachable unless SEATRUSH_REQUIRE_DB=1 (npm run test:mongo).
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { MongoClient } = require('mongodb');
const { setup } = require('../../db/mongo/setup');
const { COLLECTIONS, ACTIVITY_TTL_SECONDS } = require('../../db/mongo/collections');
const { VOLUMES } = require('../../db/mongo/seed');
const { applyOutboxEvent } = require('../../db/mongo/outbox');
const mirror = require('../../db/mongo/pg-mirror');

const REQUIRE_DB = process.env.SEATRUSH_REQUIRE_DB === '1';
const URI = process.env.SEATRUSH_TEST_MONGO_URI || process.env.MONGO_URI || 'mongodb://localhost:27017';
const DB = `seatrush_test_${process.pid}`;
const LAB_DB = `lab_practice_test_${process.pid}`;
const SCALE = 0.02;
const OPTS = { dbName: DB, labDbName: LAB_DB, scale: SCALE };

describe('MongoDB database layer', () => {
  let client = null;
  let db = null;
  let ready = false;
  let counts = null;
  const dbTest = (name, fn) => test(name, async (t) => (ready ? fn() : t.skip('MongoDB unreachable')));
  const winningStages = (plan) => {
    const out = [];
    for (let s = plan; s; s = s.inputStage || (s.inputStages && s.inputStages[0])) out.push(s.stage);
    return out;
  };

  before(async () => {
    const cand = new MongoClient(URI, { serverSelectionTimeoutMS: 2000 });
    try {
      await cand.connect();
      await cand.db('admin').command({ ping: 1 });
    } catch (err) {
      await cand.close().catch(() => {});
      if (REQUIRE_DB) throw new Error(`MongoDB unreachable: ${err.message}`);
      return;
    }
    client = cand;
    db = client.db(DB);
    counts = await setup(client, OPTS);
    ready = true;
  });

  after(async () => {
    if (!client) return;
    await client.db(DB).dropDatabase().catch(() => {});
    await client.db(LAB_DB).dropDatabase().catch(() => {});
    await client.close();
  });

  dbTest('creates every data-model collection with a strict $jsonSchema validator', async () => {
    const infos = await db.listCollections().toArray();
    const byName = Object.fromEntries(infos.map((c) => [c.name, c]));
    for (const name of ['event_catalog', 'reviews', 'activity_logs', 'booking_snapshots', 'notifications']) {
      assert.ok(byName[name], `${name} missing`);
      assert.ok(byName[name].options.validator.$jsonSchema, `${name} has no validator`);
      assert.equal(byName[name].options.validationAction, 'error');
    }
  });

  dbTest('creates the indexes listed in docs/03_DATA_MODEL.md', async () => {
    const idx = async (c) => Object.fromEntries((await db.collection(c).indexes()).map((i) => [i.name, i]));
    const cat = await idx('event_catalog');
    assert.equal(cat.uq_pgEventId.unique, true);
    assert.deepEqual(cat.geo_venue_location.key, { 'venue.location': '2dsphere' });
    assert.deepEqual(Object.keys(cat.txt_catalog.weights).sort(), ['description', 'lineup.name', 'tags', 'title']);
    assert.deepEqual(cat.city_category_startsAt.key, { city: 1, category: 1, startsAt: 1 });
    const rev = await idx('reviews');
    assert.equal(rev.uq_event_user.unique, true);
    assert.deepEqual(rev.event_createdAt.key, { pgEventId: 1, createdAt: -1 });
    assert.deepEqual(rev.event_rating.key, { pgEventId: 1, rating: 1 });
    const act = await idx('activity_logs');
    assert.equal(act.ttl_ts.expireAfterSeconds, ACTIVITY_TTL_SECONDS);
    assert.deepEqual(act.event_type_ts.key, { pgEventId: 1, type: 1, ts: -1 });
    const snap = await idx('booking_snapshots');
    assert.equal(snap.uq_pgBookingId.unique, true);
    assert.deepEqual(snap.user_createdAt.key, { 'user.pgUserId': 1, createdAt: -1 });
    assert.deepEqual(snap.event_status.key, { pgEventId: 1, status: 1 });
    assert.deepEqual((await idx('notifications')).user_read_createdAt.key, { pgUserId: 1, read: 1, createdAt: -1 });
  });

  dbTest('seeds the planned volumes (scaled) and links to PostgreSQL ids', async () => {
    const want = { event_catalog: 150 };
    for (const [k, v] of Object.entries(VOLUMES)) want[k] = Math.round(v * SCALE);
    assert.deepEqual(counts.seatrush, want);
    for (const [k, v] of Object.entries(want)) assert.equal(await db.collection(k).countDocuments(), v, k);
    const q = await db.collection('event_catalog').findOne({ pgEventId: 12 });
    assert.equal(q.title, 'Qawwali Night');
    assert.equal(q.venue.name, 'Gulberg Arena');
    assert.deepEqual(q.venue.location.coordinates, [74.35, 31.52]);
    assert.equal(q.priceFrom, 2500);
    const snap = await db.collection('booking_snapshots').findOne({ pgBookingId: 1 });
    assert.equal(snap.user.pgUserId, 88);
    assert.deepEqual(snap.timeline.map((t) => t.outboxId), [1]);
    assert.equal(mirror.bookings().length, 50000);
  });

  dbTest('catalog ratings match an aggregation over reviews', async () => {
    const [agg] = await db.collection('reviews').aggregate([
      { $group: { _id: '$pgEventId', avg: { $avg: '$rating' }, count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 1 },
    ]).toArray();
    const doc = await db.collection('event_catalog').findOne({ pgEventId: agg._id });
    assert.equal(doc.rating.count, agg.count);
    assert.equal(doc.rating.avg, Math.round(agg.avg * 10) / 10);
  });

  dbTest('text, geo and compound queries return results through indexes', async () => {
    const cat = db.collection('event_catalog');
    const text = await cat.find({ $text: { $search: 'qawwali' } }).toArray();
    assert.ok(text.some((d) => d.pgEventId === 12));
    const near = await cat.find({ 'venue.location': { $near: { $geometry: { type: 'Point', coordinates: [74.35, 31.52] }, $maxDistance: 10000 } } }).toArray();
    assert.ok(near.length > 0 && near.every((d) => d.city === 'Lahore'));
    const plan = await cat.find({ city: 'Lahore', category: 'music' }).sort({ startsAt: 1 }).explain('executionStats');
    assert.ok(winningStages(plan.queryPlanner.winningPlan).includes('IXSCAN'));
    assert.ok(plan.executionStats.nReturned > 0);
    const act = await db.collection('activity_logs').find({ pgEventId: 12, type: 'view_event' }).sort({ ts: -1 }).explain('executionStats');
    assert.ok(winningStages(act.queryPlanner.winningPlan).includes('IXSCAN'));
  });

  dbTest('review duplicate check and GET /reviews sorts run on indexes (docs/PERFORMANCE.md)', async () => {
    const rev = db.collection('reviews');
    const sort = { createdAt: -1, _id: -1 };
    const stagesOf = async (cur) => {
      const wp = (await cur.explain('executionStats')).queryPlanner.winningPlan;
      return winningStages(wp.queryPlan || wp);
    };
    const dup = await stagesOf(rev.find({ $or: [{ pgBookingId: 987654321 }, { pgEventId: 12, pgUserId: 987654321 }] }).limit(1));
    assert.ok(!dup.includes('COLLSCAN'), `duplicate check: ${dup}`);
    for (const filter of [{}, { pgEventId: 12 }, { pgUserId: 7 }]) {
      const stages = await stagesOf(rev.find(filter).sort(sort).limit(20));
      assert.ok(stages.includes('IXSCAN') && !stages.includes('SORT') && !stages.includes('COLLSCAN'),
        `${JSON.stringify(filter)}: ${stages}`);
    }
  });

  dbTest('validators reject bad documents and unique indexes reject duplicates', async () => {
    const now = new Date();
    await assert.rejects(db.collection('reviews').insertOne({ pgEventId: 12, pgUserId: 99999, userName: 'X', rating: 6, createdAt: now }), { code: 121 });
    await assert.rejects(db.collection('activity_logs').insertOne({ ts: now, sessionId: 's', type: 'unknown' }), { code: 121 });
    await assert.rejects(db.collection('event_catalog').insertOne({ pgEventId: 999, title: 'x' }), { code: 121 });
    const r = await db.collection('reviews').findOne({});
    const { _id: _ignored, ...dup } = r;
    await assert.rejects(db.collection('reviews').insertOne(dup), { code: 11000 });
    await assert.rejects(db.collection('event_catalog').insertOne({ ...(await db.collection('event_catalog').findOne({ pgEventId: 1 }, { projection: { _id: 0 } })) }), { code: 11000 });
  });

  dbTest('outbox: applyOutboxEvent builds the snapshot timeline idempotently', async () => {
    const payload = { pgBookingId: 990001, pgEventId: 12, user: { pgUserId: 101, name: 'Ayesha Khan' },
      event: { title: 'Qawwali Night', startsAt: '2027-02-14T19:00:00Z' }, seats: [{ seatId: 2001, price: 4000 }], total: 4000, createdAt: '2027-01-10T12:00:00Z' };
    const held = { outboxId: 900001, eventType: 'booking.held', payload, createdAt: '2027-01-10T12:00:01Z' };
    const confirmed = { outboxId: '900002', eventType: 'booking.confirmed', payload, createdAt: '2027-01-10T12:04:10Z' };
    assert.deepEqual(await applyOutboxEvent(db, held), { applied: true });
    assert.deepEqual(await applyOutboxEvent(db, held), { applied: false });
    assert.deepEqual(await applyOutboxEvent(db, confirmed), { applied: true });
    assert.deepEqual(await applyOutboxEvent(db, confirmed), { applied: false });
    const snap = await db.collection('booking_snapshots').findOne({ pgBookingId: 990001 });
    assert.equal(snap.status, 'confirmed');
    assert.deepEqual(snap.timeline.map((t) => [t.outboxId, t.type]), [[900001, 'booking.held'], [900002, 'booking.confirmed']]);
    assert.equal(snap.createdAt.toISOString(), '2027-01-10T12:00:00.000Z');
    await assert.rejects(applyOutboxEvent(db, { ...held, eventType: 'booking.unknown' }), /Unknown outbox event type/);
  });

  dbTest('lab_practice: lab collections exist with indexed, explainable data', async () => {
    const lab = client.db(LAB_DB);
    const names = (await lab.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
    assert.deepEqual(names, ['authors', 'books', 'categories', 'departments', 'employees', 'members', 'orders',
      'posts', 'products', 'projects', 'reviews', 'students', 'users']);
    assert.ok((await lab.collection('employees').countDocuments()) >= 10000);
    const plan = await lab.collection('employees').find({ deptId: 3, salary: { $gt: 200000 } }).explain('executionStats');
    assert.ok(winningStages(plan.queryPlanner.winningPlan).includes('IXSCAN'));
    assert.ok((await lab.collection('products').find({ $text: { $search: 'electronics' } }).toArray()).length > 0);
    const [top] = await lab.collection('orders').aggregate([{ $unwind: '$items' },
      { $group: { _id: '$items.category', revenue: { $sum: { $multiply: ['$items.qty', '$items.price'] } } } }, { $sort: { revenue: -1 } }]).toArray();
    assert.ok(top.revenue > 0);
  });

  dbTest('re-running setup is idempotent', async () => {
    const again = await setup(client, OPTS);
    assert.deepEqual(again, counts);
    assert.equal(await db.collection('booking_snapshots').countDocuments({ pgBookingId: 990001 }), 0);
    await setup(client, { ...OPTS, seed: false });
    assert.equal(await db.collection('event_catalog').countDocuments(), 150);
    assert.deepEqual(Object.keys(COLLECTIONS).sort(), (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort());
  });
});
