'use strict';

/**
 * npm run load:L5 — deliberate deadlock (docs/LOAD_TEST_PLAN.md L5).
 *
 * Scripted version of the two-psql-session demo:
 *   1. opposite order: session 1 locks seat A then B, session 2 locks B then A
 *      (SELECT ... FOR UPDATE). While session 1 waits, pg_locks shows its
 *      ungranted lock. PostgreSQL must abort exactly one session with 40P01.
 *   2. ascending order (what book_seats does): both lock A then B. The second
 *      session just waits for the first; no deadlock.
 */

const { Client } = require('pg');
const { pgOptions, startStack } = require('../stack');
const { check, logResult, run, sleep } = require('./lib');

const LOCK = 'SELECT seat_id FROM event_seats WHERE event_id = $1 AND seat_id = $2 FOR UPDATE';

async function session() {
  const c = new Client(pgOptions());
  await c.connect();
  const { rows } = await c.query('SELECT pg_backend_pid() AS pid');
  await c.query('BEGIN');
  return { c, pid: rows[0].pid };
}

async function waitingLocks(pool, pids) {
  for (let i = 0; i < 50; i += 1) {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM pg_locks WHERE pid = ANY($1::int[]) AND NOT granted', [pids]);
    if (rows[0].n > 0) return rows[0].n;
    await sleep(20);
  }
  return 0;
}

/**
 * One two-session round; returns { errors: [code...], waiting }.
 * pg queues queries per client, so session 2's second lock is sent as soon
 * as its first one is granted, exactly like typing both lines in psql.
 */
async function round(pool, eventId, order1, order2) {
  const [s1, s2] = [await session(), await session()];
  const settle = (p) => p.then(() => null, (e) => e.code || e.message);
  try {
    await s1.c.query(LOCK, [eventId, order1[0]]);
    const s2first = settle(s2.c.query(LOCK, [eventId, order2[0]]));
    const s2second = settle(s2.c.query(LOCK, [eventId, order2[1]]));
    await sleep(50);
    const s1second = settle(s1.c.query(LOCK, [eventId, order1[1]]));
    const waiting = await waitingLocks(pool, [s1.pid, s2.pid]);
    const e1 = await s1second;
    await s1.c.query(e1 ? 'ROLLBACK' : 'COMMIT').catch(() => {});
    const e2 = (await s2first) || (await s2second);
    await s2.c.query(e2 ? 'ROLLBACK' : 'COMMIT').catch(() => {});
    return { errors: [e1, e2].filter(Boolean), waiting };
  } finally {
    await s1.c.end().catch(() => {});
    await s2.c.end().catch(() => {});
  }
}

async function main() {
  const s = await startStack();
  try {
    const ev = await s.event({ seats: 2 });
    const [a, b] = ev.seatIds;
    const { rows: [{ deadlock_timeout: timeout }] } = await s.pool.query('SHOW deadlock_timeout');
    const opposite = await round(s.pool, ev.eventId, [a, b], [b, a]);
    const ascending = await round(s.pool, ev.eventId, [a, b], [a, b]);
    const checks = [
      check('opposite order: blocked session seen in pg_locks (granted = false)', opposite.waiting > 0, true),
      check('opposite order: aborted sessions', opposite.errors.length, 1),
      check('opposite order: error code', opposite.errors.join(','), '40P01'),
      check('ascending order: second session waited in pg_locks', ascending.waiting > 0, true),
      check('ascending order: aborted sessions', ascending.errors.length, 0),
    ];
    const pass = checks.every((c) => c.pass);
    logResult({
      scenario: 'L5 deliberate deadlock', eventId: ev.eventId,
      summary: { deadlockTimeout: timeout, opposite, ascending }, checks, pass,
    });
    return pass;
  } finally {
    await s.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
