'use strict';

/**
 * Critical tests T1-T10 (docs/04_TEST_PLAN.md) against the real app, a real
 * PostgreSQL database (PG_*) and a throwaway MongoDB database.
 *
 * Runs only with SEATRUSH_REQUIRE_DB=1 (npm run test:integration, fails when
 * a database is unreachable) or SEATRUSH_INTEGRATION=1 (skips instead).
 * `npm test` alone skips this file so CI without databases stays green.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { probe, startStack } = require('../../scripts/stack');
const { processBatch, startOutboxWorker } = require('../../src/workers/outbox-core');

const REQUIRE_DB = process.env.SEATRUSH_REQUIRE_DB === '1';
const ENABLED = REQUIRE_DB || process.env.SEATRUSH_INTEGRATION === '1';

describe('integration: critical tests T1-T10', () => {
  let s = null;
  let skipReason = ENABLED ? null : 'set SEATRUSH_REQUIRE_DB=1 or SEATRUSH_INTEGRATION=1';
  const it = (name, fn) => test(name, async (t) => (skipReason ? t.skip(skipReason) : fn()));

  before(async () => {
    if (skipReason) return;
    const problem = await probe();
    if (problem) {
      if (REQUIRE_DB) throw new Error(`database unreachable: ${problem}`);
      skipReason = `database unreachable: ${problem}`;
      return;
    }
    s = await startStack();
  });

  after(async () => { if (s) await s.close(); });

  const seatStatus = async (eventId, seatIds) => (await s.pool.query(
    'SELECT status FROM event_seats WHERE event_id = $1 AND seat_id = ANY($2::int[]) ORDER BY seat_id',
    [eventId, seatIds])).rows.map((r) => r.status);

  it('T1: register, log in, book 2 seats, pay -> confirmed, sold, succeeded', async () => {
    const ev = await s.event({ seats: 6 });
    const email = `${s.tag}.t1@it.seatrush.test`;
    const reg = await s.http('POST', '/auth/register', {
      body: { email, password: 'Passw0rd!x', fullName: 'T1 Customer', city: 'Lahore' },
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    s.trackEmail(email);
    const login = await s.http('POST', '/auth/login', { body: { email, password: 'Passw0rd!x' } });
    assert.equal(login.status, 200);
    const token = login.body.token;
    const book = await s.http('POST', '/bookings', { token, body: { eventId: ev.eventId, seatIds: ev.seatIds.slice(0, 2) } });
    assert.equal(book.status, 201, JSON.stringify(book.body));
    assert.equal(book.body.status, 'pending');
    const pay = await s.http('POST', `/bookings/${book.body.bookingId}/pay`, { token, body: { method: 'card' } });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    assert.equal(pay.body.status, 'confirmed');
    assert.deepEqual(await seatStatus(ev.eventId, ev.seatIds.slice(0, 2)), ['sold', 'sold']);
    const p = await s.pool.query('SELECT status FROM payments WHERE booking_id = $1', [book.body.bookingId]);
    assert.deepEqual(p.rows.map((r) => r.status), ['succeeded']);
  });

  it('T2: two customers book the same seat at once -> one 201, one 409 SEAT_UNAVAILABLE', async () => {
    const ev = await s.event({ seats: 2 });
    const [a, b] = [await s.user(), await s.user()];
    const body = { eventId: ev.eventId, seatIds: [ev.seatIds[0]] };
    const res = await Promise.all([a, b].map((u) => s.http('POST', '/bookings', { token: u.token, body })));
    assert.deepEqual(res.map((r) => r.status).sort(), [201, 409]);
    assert.equal(res.find((r) => r.status === 409).code, 'SEAT_UNAVAILABLE');
  });

  it('T3: 200 clients compete for 50 seats -> 50 x 201, 150 x 409, zero duplicates', async () => {
    const ev = await s.event({ seats: 50 });
    const users = [];
    for (let i = 0; i < 200; i += 1) users.push(await s.user());
    const res = await Promise.all(users.map((u) => s.http('POST', '/bookings', {
      token: u.token, body: { eventId: ev.eventId, quantity: 1 },
    })));
    const by = (st) => res.filter((r) => r.status === st).length;
    assert.equal(by(201), 50);
    assert.equal(by(409), 150);
    const dup = await s.pool.query(
      `SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM booking_items WHERE event_id = $1 AND is_active
       GROUP BY seat_id HAVING COUNT(*) > 1) d`, [ev.eventId]);
    assert.equal(dup.rows[0].n, 0);
    const active = await s.pool.query('SELECT COUNT(*)::int AS n FROM booking_items WHERE event_id = $1 AND is_active', [ev.eventId]);
    assert.equal(active.rows[0].n, 50);
  });

  it('T4: signed-out request to a protected endpoint -> 401', async () => {
    const r = await s.http('POST', '/bookings', { body: { eventId: 1, quantity: 1 } });
    assert.equal(r.status, 401);
    assert.equal((await s.http('GET', '/auth/me')).status, 401);
    assert.equal((await s.http('GET', '/organizer/events/1/dashboard')).status, 401);
  });

  it("T5: customer B reads, pays or cancels customer A's booking -> 403", async () => {
    const ev = await s.event({ seats: 2 });
    const [a, b] = [await s.user(), await s.user()];
    const book = await s.http('POST', '/bookings', { token: a.token, body: { eventId: ev.eventId, seatIds: [ev.seatIds[0]] } });
    assert.equal(book.status, 201);
    const id = book.body.bookingId;
    assert.equal((await s.http('POST', `/bookings/${id}/cancel`, { token: b.token })).status, 403);
    assert.equal((await s.http('POST', `/bookings/${id}/pay`, { token: b.token, body: { method: 'card' } })).status, 403);
    const readB = await s.http('GET', `/bookings/${id}`, { token: b.token });
    assert.equal(readB.status, 403);
    assert.equal(readB.body.error.code, 'FORBIDDEN');
    const readA = await s.http('GET', `/bookings/${id}`, { token: a.token });
    assert.equal(readA.status, 200);
    assert.equal(readA.body.bookingId, id);
    assert.equal(readA.body.payment, null);
    assert.equal((await s.http('POST', `/bookings/${id}/cancel`, { token: a.token })).status, 200);
  });

  it('T6: empty body, 0 seats, 7 seats, bad rating, unknown mode -> 400 VALIDATION_ERROR', async () => {
    const ev = await s.event({ seats: 8 });
    const u = await s.user();
    const cases = [
      ['POST', '/bookings', {}],
      ['POST', '/bookings', { eventId: ev.eventId, quantity: 0 }],
      ['POST', '/bookings', { eventId: ev.eventId, seatIds: [] }],
      ['POST', '/bookings', { eventId: ev.eventId, quantity: 7 }],
      ['POST', '/bookings', { eventId: ev.eventId, seatIds: ev.seatIds.slice(0, 7) }],
      ['POST', '/bookings', { eventId: ev.eventId, quantity: 1, mode: 'turbo' }],
      ['POST', '/reviews/1', { rating: 6, body: 'Too good to be true' }],
      ['POST', '/reviews/1', { rating: 0, body: 'Too bad to be true' }],
    ];
    for (const [method, path, body] of cases) {
      const r = await s.http(method, path, { token: u.token, body });
      assert.equal(r.status, 400, `${path} ${JSON.stringify(body)} -> ${r.status}`);
      assert.equal(r.code, 'VALIDATION_ERROR');
    }
  });

  it('T7: pay after the hold expired -> 409 HOLD_EXPIRED; seats available after sweep', async () => {
    const ev = await s.event({ seats: 3 });
    const u = await s.user();
    const seats = ev.seatIds.slice(0, 2);
    const book = await s.http('POST', '/bookings', { token: u.token, body: { eventId: ev.eventId, seatIds: seats } });
    assert.equal(book.status, 201);
    await s.pool.query("UPDATE bookings SET expires_at = now() - INTERVAL '1 second' WHERE booking_id = $1", [book.body.bookingId]);
    const pay = await s.http('POST', `/bookings/${book.body.bookingId}/pay`, { token: u.token, body: { method: 'card' } });
    assert.equal(pay.status, 409);
    assert.equal(pay.code, 'HOLD_EXPIRED');
    await s.pool.query('SELECT release_expired_holds()');
    assert.deepEqual(await seatStatus(ev.eventId, seats), ['available', 'available']);
    const b = await s.pool.query('SELECT status FROM bookings WHERE booking_id = $1', [book.body.bookingId]);
    assert.equal(b.rows[0].status, 'expired');
  });

  it('T8: MongoDB down -> dashboard 200 with ratings null and sources.mongo unavailable', async () => {
    const down = await startStack({ mongoUri: 'mongodb://127.0.0.1:1', mongoTimeoutMs: 300 });
    try {
      const org = await down.user('organizer');
      const ev = await down.event({ seats: 2, organizerId: org.userId });
      const r = await down.http('GET', `/organizer/events/${ev.eventId}/dashboard`, { token: org.token });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.ratings, null);
      assert.equal(r.body.sources.mongo, 'unavailable');
      assert.equal(r.body.sources.postgres, 'ok');
    } finally {
      await down.close();
    }
  });

  it('T9: outbox worker restarted mid-run -> no lost or duplicated snapshots', async () => {
    // Drain unrelated backlog first so the counts below only cover this test's rows.
    while ((await processBatch({ pool: s.pool, db: s.mongoDb, batchSize: 500 })).processed > 0) { /* drain */ }
    const ev = await s.event({ seats: 30 });
    const ids = [];
    for (let i = 0; i < 30; i += 1) {
      const u = await s.user();
      const r = await s.http('POST', '/bookings', { token: u.token, body: { eventId: ev.eventId, seatIds: [ev.seatIds[i]] } });
      assert.equal(r.status, 201);
      if (i % 2 === 0) {
        assert.equal((await s.http('POST', `/bookings/${r.body.bookingId}/pay`, { token: u.token, body: { method: 'card' } })).status, 200);
      }
      ids.push(r.body.bookingId);
    }
    const first = startOutboxWorker({ pool: s.pool, db: s.mongoDb, batchSize: 5, pollMs: 5 });
    await new Promise((r) => setTimeout(r, 15));
    await first.stop(); // "crash" part-way through the backlog
    // Simulate a crash after Mongo writes but before the outbox commit: replay 5 rows.
    await s.pool.query(
      `UPDATE outbox SET processed_at = NULL WHERE outbox_id IN (SELECT outbox_id FROM outbox
       WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1::bigint[]) AND processed_at IS NOT NULL
       ORDER BY outbox_id LIMIT 5)`, [ids]);
    const second = startOutboxWorker({ pool: s.pool, db: s.mongoDb, batchSize: 5, pollMs: 5, once: true });
    await second.done;
    const pending = await s.pool.query(
      "SELECT COUNT(*)::int AS n FROM outbox WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1::bigint[]) AND processed_at IS NULL", [ids]);
    assert.equal(pending.rows[0].n, 0);
    const snaps = s.mongoDb.collection('booking_snapshots');
    assert.equal(await snaps.countDocuments({ pgEventId: ev.eventId }), 30);
    assert.equal(await snaps.countDocuments({ pgEventId: ev.eventId, status: 'confirmed' }), 15);
    const rows = await s.pool.query(
      "SELECT COUNT(*)::int AS n FROM outbox WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1::bigint[])", [ids]);
    const [{ entries, unique }] = await snaps.aggregate([
      { $match: { pgEventId: ev.eventId } },
      { $project: { n: { $size: '$timeline' }, u: { $size: { $setUnion: ['$timeline.outboxId', []] } } } },
      { $group: { _id: null, entries: { $sum: '$n' }, unique: { $sum: '$u' } } },
    ]).toArray();
    assert.equal(unique, entries, 'no outbox row applied twice');
    assert.equal(entries, rows.rows[0].n, 'every outbox row appears exactly once in a timeline');
  });

  it("T10: organizer opens another organizer's dashboard -> 403", async () => {
    const [own, other] = [await s.user('organizer'), await s.user('organizer')];
    const ev = await s.event({ seats: 2, organizerId: own.userId });
    const path = `/organizer/events/${ev.eventId}/dashboard`;
    assert.equal((await s.http('GET', path, { token: other.token })).status, 403);
    const ok = await s.http('GET', path, { token: own.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.sources.mongo, 'ok');
  });
});
