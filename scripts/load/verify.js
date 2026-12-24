'use strict';

/**
 * npm run load:verify [-- --no-drain]
 *
 * Runs the verification queries for L1-L3 against the events created by the
 * last load:prepare, after load:L1, load:L2 and load:L3 have run:
 *   - PostgreSQL consistency checks (scripts/load/checks.js)
 *   - MongoDB review checks for L3
 *   - L8-style PostgreSQL <-> MongoDB comparison: the outbox is drained
 *     in-process (same code as the worker), then booking_snapshots counts
 *     must equal PostgreSQL booking counts per event.
 * Exit code 1 when any check fails.
 */

const { readState, connect, check, logResult, run } = require('./lib');
const { SQL, PG_CHECKS } = require('./checks');
const { L3 } = require('./scenarios');
const { processBatch, getBacklog } = require('../../src/workers/outbox-core');

const one = async (pool, sql, params) => (await pool.query(sql, params)).rows[0].v;

async function drainOutbox(pool, mongoDb, maxBatches = 1000) {
  let total = 0;
  for (let i = 0; i < maxBatches; i += 1) {
    const { processed } = await processBatch({ pool, db: mongoDb, batchSize: 500 });
    total += processed;
    if (processed === 0) break;
  }
  return total;
}

async function main(argv = process.argv.slice(2)) {
  const drain = !argv.includes('--no-drain');
  const state = readState();
  const conn = await connect();
  const { pool, mongoDb } = conn;
  try {
    const checks = [];
    checks.push(check('ALL: duplicate active seats (any event)', await one(pool,
      'SELECT COUNT(*)::int AS v FROM (SELECT 1 FROM booking_items WHERE is_active GROUP BY event_id, seat_id HAVING COUNT(*) > 1) d'), 0));

    for (const [scenario, list] of Object.entries(PG_CHECKS)) {
      const eventId = state.events[scenario];
      for (const [label, key, expected] of list) {
        checks.push(check(`${scenario}: ${label}`, await one(pool, SQL[key], [eventId]), expected));
      }
    }

    const reviews = mongoDb.collection('reviews');
    const l3 = state.events.L3;
    const l3BookingIds = state.l3Bookings.map((b) => b.bookingId);
    checks.push(check('L3: Mongo reviews for event', await reviews.countDocuments({ pgEventId: l3 }), L3.reviews));
    checks.push(check('L3: Mongo distinct reviewers', (await reviews.distinct('pgUserId', { pgEventId: l3 })).length, L3.reviews));
    checks.push(check('L3: Mongo reviews with unknown booking',
      await reviews.countDocuments({ pgEventId: l3, pgBookingId: { $nin: l3BookingIds } }), 0));

    let drained = null;
    if (drain) {
      drained = await drainOutbox(pool, mongoDb);
      checks.push(check('OUTBOX: backlog after drain', await getBacklog(pool), 0));
      const snaps = mongoDb.collection('booking_snapshots');
      for (const scenario of Object.keys(PG_CHECKS)) {
        const eventId = state.events[scenario];
        checks.push(check(`${scenario}: Mongo snapshots = PG bookings`,
          await snaps.countDocuments({ pgEventId: eventId }), await one(pool, SQL.bookings, [eventId])));
        checks.push(check(`${scenario}: Mongo confirmed snapshots = PG confirmed`,
          await snaps.countDocuments({ pgEventId: eventId, status: 'confirmed' }), await one(pool, SQL.bookingsConfirmed, [eventId])));
      }
    }

    const pass = checks.every((c) => c.pass);
    logResult({ scenario: 'verify', events: state.events, outboxDrained: drained, checks, pass });
    return pass;
  } finally {
    await conn.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
