'use strict';

/**
 * npm run load:L6 — connection pool sizing (docs/LOAD_TEST_PLAN.md L6).
 *
 * For PG_POOL_MAX = 5, 20, 50 (override with LOAD_L6_POOLS=5,20,50) the real
 * app is started in-process and 200 customers fire POST /bookings
 * (best-available, quantity 1) at once against a 200-seat event, so seats
 * never run out. Records latency per pool size and PostgreSQL
 * max_connections (shared by the API, the worker and psql).
 * Pass per pool: 200 x 201, no 5xx, no timeouts, no duplicate active seats.
 */

const { performance } = require('node:perf_hooks');
const { startStack } = require('../stack');
const { request, summarize, check, logResult, run } = require('./lib');

const CLIENTS = 200;

function pools() {
  const raw = process.env.LOAD_L6_POOLS || '5,20,50';
  const list = raw.split(',').map((x) => Number(x.trim()));
  if (!list.every((n) => Number.isInteger(n) && n > 0)) throw new Error(`LOAD_L6_POOLS invalid: "${raw}"`);
  return list;
}

async function onePool(poolMax) {
  const s = await startStack({ poolMax });
  try {
    const ev = await s.event({ seats: CLIENTS });
    const users = [];
    for (let i = 0; i < CLIENTS; i += 1) users.push(await s.user());
    const t0 = performance.now();
    const results = await Promise.all(users.map((u) => request(s.baseUrl, 'POST', '/bookings', {
      token: u.token, body: { eventId: ev.eventId, quantity: 1 },
    })));
    const summary = summarize(results, performance.now() - t0);
    const { rows: [db] } = await s.pool.query(
      `SELECT (SELECT COUNT(*)::int FROM (SELECT 1 FROM booking_items WHERE event_id = $1 AND is_active
                GROUP BY seat_id HAVING COUNT(*) > 1) d) AS dup,
              current_setting('max_connections')::int AS max_connections`, [ev.eventId]);
    const checks = [
      check(`pool ${poolMax}: 201 created`, summary.byStatus[201] || 0, CLIENTS),
      check(`pool ${poolMax}: 5xx errors`, summary.errors5xx, 0),
      check(`pool ${poolMax}: timeouts / network errors`, summary.timeouts + summary.networkErrors, 0),
      check(`pool ${poolMax}: duplicate active seats`, db.dup, 0),
    ];
    return { poolMax, maxConnections: db.max_connections, summary, checks };
  } finally {
    await s.close();
  }
}

async function main() {
  const runs = [];
  for (const p of pools()) runs.push(await onePool(p));
  const checks = runs.flatMap((r) => r.checks);
  const pass = checks.every((c) => c.pass);
  logResult({
    scenario: 'L6 connection pool sizing', clients: CLIENTS, maxConnections: runs[0].maxConnections,
    summary: Object.fromEntries(runs.map((r) => [`pool${r.poolMax}`, r.summary])), checks, pass,
  });
  return pass;
}

if (require.main === module) run(main);

module.exports = { main };
