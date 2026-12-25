'use strict';

/**
 * npm run load:L1 — concurrent bookings.
 * 50 users fire 200 POST /bookings at the same moment for the 100 seats of
 * the L1 event; every seat is requested by two different users. Expected:
 * exactly 100 x 201, 100 x 409 SEAT_UNAVAILABLE, no 5xx, no seat won twice.
 */

const { readState, startTarget, request, runBurst, shuffle, summarize, check, logResult, run } = require('./lib');
const { L1, l1Requests } = require('./scenarios');
const { performance } = require('node:perf_hooks');

async function main() {
  const state = readState();
  const eventId = state.events.L1;
  const target = await startTarget();
  try {
    const tasks = shuffle(l1Requests(L1.seats, L1.users), 101);
    const t0 = performance.now();
    const results = await runBurst(tasks, async ([seatIndex, userIndex]) => {
      const r = await request(target.baseUrl, 'POST', '/bookings', {
        token: state.users[userIndex].token,
        body: { eventId, seatIds: [state.seats.L1[seatIndex]] },
      });
      return { ...r, seatId: state.seats.L1[seatIndex] };
    });
    const summary = summarize(results, performance.now() - t0);
    const won = results.filter((r) => r.status === 201).map((r) => r.seatId);
    const conflictCodes = new Set(results.filter((r) => r.status === 409).map((r) => r.body && r.body.error && r.body.error.code));
    const checks = [
      check('requests sent', summary.total, L1.seats * L1.requestsPerSeat),
      check('201 created', summary.byStatus[201] || 0, L1.seats),
      check('409 conflicts', summary.byStatus[409] || 0, L1.seats * (L1.requestsPerSeat - 1)),
      check('5xx errors', summary.errors5xx, 0),
      check('timeouts / network errors', summary.timeouts + summary.networkErrors, 0),
      check('distinct seats won', new Set(won).size, L1.seats),
      check('409 code(s)', [...conflictCodes].join(','), L1.requestsPerSeat > 1 ? 'SEAT_UNAVAILABLE' : ''),
    ];
    const pass = checks.every((c) => c.pass);
    logResult({
      scenario: 'L1 concurrent bookings', eventId, target: target.mode, pool: target.poolMax ?? null,
      users: L1.users, seats: L1.seats, summary, checks, pass,
    });
    return pass;
  } finally {
    await target.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
