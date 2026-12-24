'use strict';

/**
 * npm run load:L2 — payment callback flood.
 * 1000 POST /bookings/:id/pay callbacks (10 per pending L2 booking, shuffled)
 * spread evenly over 10 s. Duplicate callbacks for one booking race each
 * other. Expected: exactly one 200 per booking (100), 900 x 409
 * INVALID_STATE, no 5xx, every booking charged once.
 */

const { performance } = require('node:perf_hooks');
const { readState, startTarget, request, runPaced, shuffle, summarize, check, logResult, run } = require('./lib');
const { L2 } = require('./scenarios');

const METHODS = ['card', 'wallet', 'cash'];

async function main() {
  const state = readState();
  const target = await startTarget();
  try {
    const tasks = [];
    for (const b of state.l2Bookings) {
      for (let i = 0; i < L2.callbacksPerBooking; i += 1) tasks.push({ ...b, method: METHODS[i % METHODS.length] });
    }
    const windowMs = L2.windowMs;
    const t0 = performance.now();
    const results = await runPaced(shuffle(tasks, 202), windowMs, async (t) => {
      const r = await request(target.baseUrl, 'POST', `/bookings/${t.bookingId}/pay`, {
        token: state.users[t.userIndex].token, body: { method: t.method },
      });
      return { ...r, bookingId: t.bookingId };
    });
    const summary = summarize(results, performance.now() - t0);
    const ok = results.filter((r) => r.status === 200);
    const paidBookings = new Set(ok.map((r) => r.bookingId));
    const paymentIds = new Set(ok.map((r) => r.body && r.body.paymentId));
    const conflictCodes = new Set(results.filter((r) => r.status === 409).map((r) => r.body && r.body.error && r.body.error.code));
    const total = L2.bookings * L2.callbacksPerBooking;
    const checks = [
      check('callbacks sent', summary.total, total),
      check('200 paid', summary.byStatus[200] || 0, L2.bookings),
      check('409 already paid', summary.byStatus[409] || 0, total - L2.bookings),
      check('5xx errors', summary.errors5xx, 0),
      check('timeouts / network errors', summary.timeouts + summary.networkErrors, 0),
      check('distinct bookings paid', paidBookings.size, L2.bookings),
      check('distinct payment ids', paymentIds.size, L2.bookings),
      check('409 code(s)', [...conflictCodes].join(','), 'INVALID_STATE'),
      check(`sent within window (${windowMs} ms + 2 s)`, summary.durationMs <= windowMs + 2000, true),
    ];
    const pass = checks.every((c) => c.pass);
    logResult({
      scenario: 'L2 payment callback flood', eventId: state.events.L2, target: target.mode, pool: target.poolMax ?? null,
      windowMs, summary, checks, pass,
    });
    return pass;
  } finally {
    await target.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
