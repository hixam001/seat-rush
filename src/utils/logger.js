'use strict';

/**
 * Minimal structured logger for SeatRush.
 *
 * Emits one JSON line per record so logs stay machine-parseable:
 *   { "timestamp": "<ISO-8601>", "level": "info", "msg": "...", ...meta }
 *
 * Levels: debug < info < warn < error. Records below the configured level
 * are dropped. `child()` derives a logger that merges extra base fields
 * (e.g. requestId, route) into every record.
 */

const LEVELS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 50,
});

function createLogger({ level = 'info', base = {} } = {}) {
  const threshold = LEVELS[level] !== undefined ? LEVELS[level] : LEVELS.info;

  function write(lvl, msg, meta) {
    if (LEVELS[lvl] < threshold) return;
    const record = {
      timestamp: new Date().toISOString(),
      level: lvl,
      msg,
      ...base,
      ...(meta || {}),
    };
    const line = JSON.stringify(record);
    if (lvl === 'error') {
      process.stderr.write(line + '\n');
    } else {
      process.stdout.write(line + '\n');
    }
  }

  return {
    level,
    debug: (msg, meta) => write('debug', msg, meta),
    info: (msg, meta) => write('info', msg, meta),
    warn: (msg, meta) => write('warn', msg, meta),
    error: (msg, meta) => write('error', msg, meta),
    child: (extra) => createLogger({ level, base: { ...base, ...(extra || {}) } }),
  };
}

// Shared process-wide logger. Optional LOG_LEVEL env override (not a
// contract key; see .env.example / docs/ARCHITECTURE.md section 9).
const defaultLogger = createLogger({ level: process.env.LOG_LEVEL || 'info' });

module.exports = { createLogger, defaultLogger, LEVELS };