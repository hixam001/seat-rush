'use strict';

/**
 * Hold-expiry sweeper: periodically calls release_expired_holds() so pending
 * bookings older than HOLD_MINUTES become `expired` and their seats return to
 * `available`. Runs inside the API process; overlapping ticks are skipped.
 */

const DEFAULT_INTERVAL_MS = 30_000;

/**
 * @param {{bookings: {releaseExpiredHolds: () => Promise<number>}, intervalMs?: number, logger?: object}} opts
 * @returns {{ stop: () => void, tick: () => Promise<number> }}
 */
function startHoldSweeper({ bookings, intervalMs = DEFAULT_INTERVAL_MS, logger }) {
  let running = false;
  async function tick() {
    if (running) return 0;
    running = true;
    try {
      const n = await bookings.releaseExpiredHolds();
      if (n > 0 && logger) logger.info('expired holds released', { bookings: n });
      return n;
    } catch (err) {
      if (logger) logger.error('hold sweeper failed', { err: err.message });
      return 0;
    } finally {
      running = false;
    }
  }
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return { stop: () => clearInterval(timer), tick };
}

module.exports = { startHoldSweeper, DEFAULT_INTERVAL_MS };
