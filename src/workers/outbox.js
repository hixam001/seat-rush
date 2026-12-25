'use strict';

/**
 * Outbox worker process: `npm run worker`.
 * Pass `--once` to drain the current backlog and exit.
 * Logs the backlog (unprocessed outbox rows) on start and every BACKLOG_LOG_MS.
 * SIGINT/SIGTERM stop the loop after the in-flight batch and exit 0.
 */

const core = require('./outbox-core');

const BACKLOG_LOG_MS = 60_000;

async function main(argv = process.argv.slice(2)) {
  const { config } = require('../config');
  const { createPool } = require('../db/postgres');
  const { createMongo } = require('../db/mongo');
  const { defaultLogger } = require('../utils/logger');

  const logger = defaultLogger.child({ component: 'outbox-worker' });
  const once = argv.includes('--once');
  const pool = createPool(config);
  pool.on('error', (err) => logger.error('pg pool error', { err: err.message }));
  const mongo = createMongo(config);

  const logBacklog = () => core.getBacklog(pool)
    .then((backlog) => logger.info('outbox backlog', { backlog }))
    .catch((err) => logger.warn('outbox backlog unavailable', { err: err.message }));

  await logBacklog();
  const timer = setInterval(logBacklog, BACKLOG_LOG_MS);
  timer.unref();

  const worker = core.startOutboxWorker({
    pool, db: mongo.db, logger, pollMs: config.OUTBOX_POLL_MS, once,
  });
  logger.info('outbox worker started', { pollMs: config.OUTBOX_POLL_MS, once });

  const shutdown = async (signal) => {
    logger.info('outbox worker stopping', { signal });
    await worker.stop();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  let exitCode = 0;
  try {
    await worker.done;
    if (once) await logBacklog();
  } catch (err) {
    logger.error('outbox worker exited with error', { err: err.message });
    exitCode = 1;
  } finally {
    clearInterval(timer);
    await Promise.allSettled([pool.end(), mongo.client.close()]);
  }
  logger.info('outbox worker stopped');
  return exitCode;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`outbox worker failed to start: ${err.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { ...core, main };
