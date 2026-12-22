'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createLogger, LEVELS } = require('../../src/utils/logger.js');

/** Capture stdout/stderr so logger output can be asserted without polluting test output. */
function captureLogger(level = 'info') {
  const out = [];
  const err = [];
  const logger = createLogger({ level });
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;
  process.stdout.write = (chunk) => { out.push(chunk); return true; };
  process.stderr.write = (chunk) => { err.push(chunk); return true; };
  return {
    logger,
    out,
    err,
    restore: () => {
      process.stdout.write = origOut;
      process.stderr.write = origErr;
    },
  };
}

test('logger emits one JSON line with timestamp, level and msg', () => {
  const { logger, out, restore } = captureLogger();
  try {
    logger.info('booking started', { requestId: 'r1' });
    assert.equal(out.length, 1);
    const record = JSON.parse(out[0]);
    assert.equal(record.level, 'info');
    assert.equal(record.msg, 'booking started');
    assert.equal(record.requestId, 'r1');
    assert.ok(typeof record.timestamp === 'string' && record.timestamp.length > 0);
  } finally {
    restore();
  }
});

test('records below the configured level are dropped', () => {
  const { logger, out, err, restore } = captureLogger('warn');
  try {
    logger.debug('noise');
    logger.info('noise');
    logger.warn('real');
    logger.error('serious');
    assert.equal(out.length + err.length, 2);
    assert.deepEqual([...out, ...err].map((l) => JSON.parse(l).level).sort(), ['error', 'warn']);
  } finally {
    restore();
  }
});

test('errors go to stderr, info/warn to stdout', () => {
  const { logger, out, err, restore } = captureLogger();
  try {
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    assert.deepEqual(out.map((l) => JSON.parse(l).level), ['info', 'warn']);
    assert.deepEqual(err.map((l) => JSON.parse(l).level), ['error']);
  } finally {
    restore();
  }
});

test('child() merges base fields into every record', () => {
  const { logger, out, restore } = captureLogger();
  try {
    const child = logger.child({ requestId: 'abc', route: '/api/book' });
    child.info('handled');
    assert.equal(out.length, 1);
    const record = JSON.parse(out[0]);
    assert.equal(record.requestId, 'abc');
    assert.equal(record.route, '/api/book');
    assert.equal(record.msg, 'handled');
  } finally {
    restore();
  }
});

test('LEVELS are ordered debug < info < warn < error', () => {
  assert.ok(LEVELS.debug < LEVELS.info);
  assert.ok(LEVELS.info < LEVELS.warn);
  assert.ok(LEVELS.warn < LEVELS.error);
});