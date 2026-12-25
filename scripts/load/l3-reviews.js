'use strict';

/**
 * npm run load:L3 — review flood.
 * 200 POST /reviews/:bookingId (one per confirmed L3 booking) spread over
 * 30 s; the first 20 are sent twice at the same instant to race the
 * duplicate guard. Expected: 200 x 201, 20 x 409 ALREADY_REVIEWED, no 5xx.
 */

const { performance } = require('node:perf_hooks');
const { readState, startTarget, request, runPaced, shuffle, summarize, check, logResult, run } = require('./lib');
const { L3 } = require('./scenarios');

async function main() {
  const state = readState();
  const target = await startTarget();
  try {
    const groups = state.l3Bookings.slice(0, L3.reviews).map((b, k) => ({ ...b, k, copies: k < L3.duplicates ? 2 : 1 }));
    const send = (g) => request(target.baseUrl, 'POST', `/reviews/${g.bookingId}`, {
      token: state.users[g.userIndex].token,
      body: { rating: (g.k % 5) + 1, title: `Load review ${g.k + 1}`, body: `Load test review #${g.k + 1} for booking ${g.bookingId}.` },
    }).then((r) => ({ ...r, bookingId: g.bookingId }));
    const windowMs = L3.windowMs;
    const t0 = performance.now();
    const results = await runPaced(shuffle(groups, 303), windowMs,
      (g) => Promise.all(Array.from({ length: g.copies }, () => send(g))));
    const summary = summarize(results, performance.now() - t0);
    const created = results.filter((r) => r.status === 201);
    const conflictCodes = new Set(results.filter((r) => r.status === 409).map((r) => r.body && r.body.error && r.body.error.code));
    const checks = [
      check('review requests sent', summary.total, L3.reviews + L3.duplicates),
      check('201 created', summary.byStatus[201] || 0, L3.reviews),
      check('409 duplicates rejected', summary.byStatus[409] || 0, L3.duplicates),
      check('5xx errors', summary.errors5xx, 0),
      check('timeouts / network errors', summary.timeouts + summary.networkErrors, 0),
      check('distinct bookings reviewed', new Set(created.map((r) => r.bookingId)).size, L3.reviews),
      check('409 code(s)', [...conflictCodes].join(','), L3.duplicates > 0 ? 'ALREADY_REVIEWED' : ''),
      check(`sent within window (${windowMs} ms + 2 s)`, summary.durationMs <= windowMs + 2000, true),
    ];
    const pass = checks.every((c) => c.pass);
    logResult({
      scenario: 'L3 review flood', eventId: state.events.L3, target: target.mode, pool: target.poolMax ?? null,
      windowMs, summary, checks, pass,
    });
    return pass;
  } finally {
    await target.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
