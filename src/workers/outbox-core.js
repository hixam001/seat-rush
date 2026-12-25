'use strict';

/**
 * Outbox worker core (docs/ARCHITECTURE.md section 6).
 *
 * Each batch runs in one PostgreSQL transaction:
 *   SELECT ... FROM outbox WHERE processed_at IS NULL
 *     ORDER BY outbox_id LIMIT n FOR UPDATE SKIP LOCKED
 *   -> applyOutboxEvent() to MongoDB (idempotent upsert by pgBookingId,
 *      de-duplicated by outboxId)
 *   -> UPDATE outbox SET processed_at = now() for the rows applied
 *   COMMIT
 *
 * Delivery is at-least-once: a crash after the Mongo write but before COMMIT
 * leaves the row pending (and unlocks it), and the replay is a no-op.
 */

const { applyOutboxEvent } = require('../../db/mongo/outbox');

const DEFAULT_BATCH_SIZE = 100;
const DEFAULT_POLL_MS = 500;
const DEFAULT_MAX_BACKOFF_MS = 30_000;

const BOOKING_EVENT_PREFIX = 'booking.';

const SELECT_PENDING_SQL = `SELECT outbox_id, event_type, payload, created_at
  FROM outbox
  WHERE processed_at IS NULL
  ORDER BY outbox_id
  LIMIT $1
  FOR UPDATE SKIP LOCKED`;

const MARK_PROCESSED_SQL = 'UPDATE outbox SET processed_at = now() WHERE outbox_id = ANY($1::bigint[])';

const BACKLOG_SQL = 'SELECT count(*)::bigint AS backlog FROM outbox WHERE processed_at IS NULL';

/** Exponential backoff: base * 2^(attempt-1), capped at max. attempt starts at 1. */
function backoffDelay(attempt, baseMs = DEFAULT_POLL_MS, maxMs = DEFAULT_MAX_BACKOFF_MS) {
  const base = Math.max(1, baseMs);
  const exp = Math.min(Math.max(0, attempt - 1), 30);
  return Math.min(maxMs, base * 2 ** exp);
}

/** Count of unprocessed outbox rows (the backlog metric). */
async function getBacklog(pool) {
  const { rows } = await pool.query(BACKLOG_SQL);
  return Number(rows[0].backlog);
}

/**
 * Apply one row. Booking events go to booking_snapshots; review.created is
 * already written to MongoDB by the API, so it is only acknowledged.
 */
async function applyRow(db, row) {
  if (!String(row.event_type).startsWith(BOOKING_EVENT_PREFIX)) return { applied: false, skipped: true };
  return applyOutboxEvent(db, {
    outboxId: row.outbox_id,
    eventType: row.event_type,
    payload: row.payload,
    createdAt: row.created_at,
  });
}

/**
 * Process one batch of pending rows. Rows are applied in outbox_id order;
 * on the first failure the batch stops, the rows applied so far are marked
 * processed and committed, and the error is rethrown with `.processed` set.
 *
 * @returns {Promise<{processed: number, applied: number, skipped: number}>}
 */
async function processBatch({ pool, db, batchSize = DEFAULT_BATCH_SIZE, logger }) {
  const client = await pool.connect();
  const stats = { processed: 0, applied: 0, skipped: 0 };
  let failure = null;
  let released = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(SELECT_PENDING_SQL, [batchSize]);
    const done = [];
    for (const row of rows) {
      try {
        const res = await applyRow(db, row);
        done.push(String(row.outbox_id));
        if (res.skipped) stats.skipped += 1;
        else if (res.applied) stats.applied += 1;
      } catch (err) {
        err.outboxId = String(row.outbox_id);
        failure = err;
        break;
      }
    }
    if (done.length > 0) await client.query(MARK_PROCESSED_SQL, [done]);
    await client.query('COMMIT');
    stats.processed = done.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release(err);
    released = true;
    throw err;
  } finally {
    if (!released) client.release();
  }
  if (failure) {
    if (logger) logger.error('outbox event failed', { outboxId: failure.outboxId, err: failure.message });
    failure.processed = stats.processed;
    throw failure;
  }
  return stats;
}

/**
 * Start the polling loop. Drains full batches immediately, sleeps pollMs when
 * idle, and backs off exponentially (capped) after consecutive failures.
 *
 * @returns {{ stop: () => Promise<void>, done: Promise<void> }}
 */
function startOutboxWorker({
  pool, db, logger, batchSize = DEFAULT_BATCH_SIZE, pollMs = DEFAULT_POLL_MS,
  maxBackoffMs = DEFAULT_MAX_BACKOFF_MS, once = false,
}) {
  let stopped = false;
  let wake = null;
  const sleep = (ms) => new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    wake = () => { clearTimeout(t); resolve(); };
  });

  async function loop() {
    let failures = 0;
    while (!stopped) {
      let delay = pollMs;
      try {
        const stats = await processBatch({ pool, db, batchSize, logger });
        if (failures > 0 && logger) logger.info('outbox worker recovered', { afterFailures: failures });
        failures = 0;
        if (stats.processed > 0 && logger) logger.info('outbox batch processed', stats);
        if (stats.processed === batchSize) delay = 0;
        else if (once) break;
      } catch (err) {
        failures += 1;
        delay = backoffDelay(failures, pollMs, maxBackoffMs);
        if (logger) logger.error('outbox batch failed', { err: err.message, attempt: failures, retryInMs: delay });
        if (once) throw err;
      }
      if (!stopped && delay > 0) await sleep(delay);
    }
  }

  const done = loop();
  return {
    done,
    stop: async () => {
      stopped = true;
      if (wake) wake();
      await done.catch(() => {});
    },
  };
}

module.exports = {
  processBatch, getBacklog, startOutboxWorker, backoffDelay,
  SELECT_PENDING_SQL, MARK_PROCESSED_SQL, BACKLOG_SQL,
  DEFAULT_BATCH_SIZE, DEFAULT_POLL_MS, DEFAULT_MAX_BACKOFF_MS,
};
