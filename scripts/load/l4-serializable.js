'use strict';

/**
 * npm run load:L4 — isolation and retries (docs/LOAD_TEST_PLAN.md L4).
 *
 * L2-style sell-out (200 clients, 50 seats, best-available, quantity 1) run
 * twice directly against PostgreSQL:
 *   - READ COMMITTED (the API's mode, row locks + SKIP LOCKED) as baseline;
 *   - SERIALIZABLE with client-side retry on 40001/40P01 (up to 10 attempts).
 * Records retries and latency. Pass: both runs sell exactly 50 seats, the
 * other 150 get SEAT_UNAVAILABLE (or 503 once retries are exhausted under
 * SERIALIZABLE), 0 duplicates, 0 unexpected errors.
 * Connections: LOAD_L4_POOL (default 40, below max_connections).
 */

const { performance } = require('node:perf_hooks');
const { startStack } = require('../stack');
const { summarize, check, logResult, run, sleep } = require('./lib');

const CLIENTS = 200;
const SEATS = 50;
const MAX_ATTEMPTS = 10;
const RETRYABLE = new Set(['40001', '40P01']);

async function attempt(pool, isolation, userId, eventId) {
  let retries = 0;
  const t0 = performance.now();
  for (let n = 1; ; n += 1) {
    const c = await pool.connect();
    try {
      await c.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      await c.query('SELECT book_best_available($1, $2, 1, 10, 6)', [userId, eventId]);
      await c.query('COMMIT');
      return { status: 201, retries, ms: performance.now() - t0 };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      if (RETRYABLE.has(err.code) && n < MAX_ATTEMPTS) {
        retries += 1;
        await sleep(Math.random() * 5 * n);
        continue;
      }
      const conflict = /^SEAT_UNAVAILABLE/.test(err.message || '');
      let status = conflict ? 409 : 500;
      if (RETRYABLE.has(err.code)) status = 503; // retries exhausted (RETRY_LATER in the API)
      return { status, retries, ms: performance.now() - t0, error: err.code || err.message };
    } finally {
      c.release();
    }
  }
}

async function scenario(s, users, isolation) {
  const ev = await s.event({ seats: SEATS });
  const t0 = performance.now();
  const results = await Promise.all(users.map((u) => attempt(s.pool, isolation, u.userId, ev.eventId)));
  const summary = summarize(results, performance.now() - t0);
  summary.retries = results.reduce((a, r) => a + r.retries, 0);
  summary.requestsRetried = results.filter((r) => r.retries > 0).length;
  const { rows: [db] } = await s.pool.query(
    `SELECT (SELECT COUNT(*)::int FROM booking_items WHERE event_id = $1 AND is_active) AS active,
            (SELECT COUNT(*)::int FROM (SELECT 1 FROM booking_items WHERE event_id = $1 AND is_active
              GROUP BY seat_id HAVING COUNT(*) > 1) d) AS dup`, [ev.eventId]);
  const checks = [
    check(`${isolation}: successes`, summary.byStatus[201] || 0, SEATS),
    check(`${isolation}: SEAT_UNAVAILABLE + retry-exhausted 503`, (summary.byStatus[409] || 0) + (summary.byStatus[503] || 0), CLIENTS - SEATS),
    check(`${isolation}: unexpected errors`, summary.byStatus[500] || 0, 0),
    check(`${isolation}: active seats in PostgreSQL`, db.active, SEATS),
    check(`${isolation}: duplicate active seats`, db.dup, 0),
  ];
  return { isolation, eventId: ev.eventId, summary, checks };
}

async function main() {
  const poolMax = Number(process.env.LOAD_L4_POOL || 40);
  const s = await startStack({ poolMax });
  try {
    const users = [];
    for (let i = 0; i < CLIENTS; i += 1) users.push(await s.user());
    const runs = [await scenario(s, users, 'READ COMMITTED'), await scenario(s, users, 'SERIALIZABLE')];
    const checks = runs.flatMap((r) => r.checks);
    const pass = checks.every((c) => c.pass);
    logResult({
      scenario: 'L4 isolation and retries', pool: poolMax, clients: CLIENTS, seats: SEATS,
      summary: Object.fromEntries(runs.map((r) => [r.isolation, r.summary])), checks, pass,
    });
    return pass;
  } finally {
    await s.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
