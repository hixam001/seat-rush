'use strict';

/**
 * npm run load:L8 — consistency after load (docs/LOAD_TEST_PLAN.md L8).
 *
 * 100 customers race for an 80-seat event through the API; every second
 * winner pays and every fifth winner cancels. The outbox worker runs during
 * the load, is stopped ("restarted") mid-run, and a fresh worker drains the
 * rest. Then PostgreSQL and MongoDB counts are compared per status, and every
 * booking outbox row must appear exactly once in a snapshot timeline.
 *
 * NOTE: like the real worker, this drains the whole outbox table (including
 * rows from load:L1-L3) into MONGO_DB, so load:verify still sees those
 * snapshots. Do not point it at a database another worker is draining
 * into a different MONGO_DB.
 */

const { startStack } = require('../stack');
const { request, check, logResult, run, sleep } = require('./lib');
const { startOutboxWorker, processBatch, getBacklog } = require('../../src/workers/outbox-core');

const CLIENTS = 100;
const SEATS = 80;

async function main() {
  const s = await startStack();
  try {
    while ((await processBatch({ pool: s.pool, db: s.mongoDb, batchSize: 500 })).processed > 0) { /* old backlog */ }
    const ev = await s.event({ seats: SEATS });
    const users = [];
    for (let i = 0; i < CLIENTS; i += 1) users.push(await s.user());

    const worker1 = startOutboxWorker({ pool: s.pool, db: s.mongoDb, batchSize: 10, pollMs: 10 });
    const booked = await Promise.all(users.map((u) => request(s.baseUrl, 'POST', '/bookings', {
      token: u.token, body: { eventId: ev.eventId, quantity: 1 },
    }).then((r) => ({ u, r }))));
    const winners = booked.filter((x) => x.r.status === 201);
    await Promise.all(winners.map(({ u, r }, i) => {
      if (i % 5 === 0) return request(s.baseUrl, 'POST', `/bookings/${r.body.bookingId}/cancel`, { token: u.token });
      if (i % 2 === 0) return request(s.baseUrl, 'POST', `/bookings/${r.body.bookingId}/pay`, { token: u.token, body: { method: 'card' } });
      return null;
    }));
    await worker1.stop(); // restart mid-run
    const backlogAtRestart = await getBacklog(s.pool);
    await sleep(50);
    const worker2 = startOutboxWorker({ pool: s.pool, db: s.mongoDb, batchSize: 10, pollMs: 10, once: true });
    await worker2.done;

    const pgCounts = Object.fromEntries((await s.pool.query(
      'SELECT status, COUNT(*)::int AS n FROM bookings WHERE event_id = $1 GROUP BY status', [ev.eventId]))
      .rows.map((r) => [r.status, r.n]));
    const snaps = s.mongoDb.collection('booking_snapshots');
    const mongoCounts = Object.fromEntries((await snaps.aggregate([
      { $match: { pgEventId: ev.eventId } }, { $group: { _id: '$status', n: { $sum: 1 } } },
    ]).toArray()).map((r) => [r._id, r.n]));
    const { rows: [ob] } = await s.pool.query(
      `SELECT COUNT(*)::int AS n FROM outbox o JOIN bookings b ON b.booking_id = o.aggregate_id
       WHERE o.aggregate_type = 'booking' AND b.event_id = $1`, [ev.eventId]);
    const [tl] = await snaps.aggregate([
      { $match: { pgEventId: ev.eventId } },
      { $project: { n: { $size: '$timeline' }, u: { $size: { $setUnion: ['$timeline.outboxId', []] } } } },
      { $group: { _id: null, entries: { $sum: '$n' }, unique: { $sum: '$u' } } },
    ]).toArray();

    const statuses = ['pending', 'confirmed', 'cancelled'];
    const checks = [
      check('bookings won', winners.length, SEATS),
      check('outbox backlog after drain', await getBacklog(s.pool), 0),
      check('Mongo snapshots = PG bookings', await snaps.countDocuments({ pgEventId: ev.eventId }), winners.length),
      ...statuses.map((st) => check(`Mongo ${st} = PG ${st}`, mongoCounts[st] || 0, pgCounts[st] || 0)),
      check('timeline entries = booking outbox rows', tl ? tl.entries : 0, ob.n),
      check('no outbox row applied twice', tl ? tl.unique : 0, tl ? tl.entries : 0),
    ];
    const pass = checks.every((c) => c.pass);
    logResult({
      scenario: 'L8 consistency after load', eventId: ev.eventId,
      summary: { backlogAtRestart, pgCounts, mongoCounts, outboxRows: ob.n }, checks, pass,
    });
    return pass;
  } finally {
    await s.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
