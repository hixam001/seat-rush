'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// src/config/index.js validates process.env at require time; supply the
// required secrets first so the module loads cleanly for testing.
process.env.PG_USER = 'test_user';
process.env.PG_PASSWORD = 'test_password';
process.env.MONGO_URI = 'mongodb://localhost:27017';
process.env.JWT_SECRET = 'test_secret';

const { buildConfig, REQUIRED } = require('../../src/config/index.js');

const VALID_ENV = {
  PG_USER: 'seatrush_app',
  PG_PASSWORD: 's3cret',
  MONGO_URI: 'mongodb://localhost:27017',
  JWT_SECRET: 'jwt-shhh',
};

test('buildConfig returns typed defaults for optional keys', () => {
  const config = buildConfig({ ...VALID_ENV });
  assert.equal(config.PORT, 3000);
  assert.equal(config.PG_PORT, 5432);
  assert.equal(config.PG_DATABASE, 'seatrush');
  assert.equal(config.PG_POOL_MAX, 10);
  assert.equal(config.MONGO_DB, 'seatrush');
  assert.equal(config.JWT_EXPIRES_IN, '1h');
  assert.equal(config.HOLD_MINUTES, 10);
  assert.equal(config.MAX_SEATS_PER_BOOKING, 6);
  assert.equal(config.DEMO_MODE, false);
  assert.equal(config.PAYMENT_FAILURE_RATE, 0);
  assert.equal(config.OUTBOX_POLL_MS, 500);
  assert.equal(config.PG_USER, 'seatrush_app');
  assert.equal(config.JWT_SECRET, 'jwt-shhh');
});

test('buildConfig coerces numeric and boolean overrides', () => {
  const config = buildConfig({
    ...VALID_ENV,
    PORT: '8080',
    PG_POOL_MAX: '25',
    DEMO_MODE: 'true',
    PAYMENT_FAILURE_RATE: '0.25',
    OUTBOX_POLL_MS: '100',
    HOLD_MINUTES: '5',
  });
  assert.equal(config.PORT, 8080);
  assert.equal(config.PG_POOL_MAX, 25);
  assert.equal(config.DEMO_MODE, true);
  assert.equal(config.PAYMENT_FAILURE_RATE, 0.25);
  assert.equal(config.OUTBOX_POLL_MS, 100);
  assert.equal(config.HOLD_MINUTES, 5);
});

test('buildConfig accepts "0.0" for PAYMENT_FAILURE_RATE', () => {
  const config = buildConfig({ ...VALID_ENV, PAYMENT_FAILURE_RATE: '0.0' });
  assert.equal(config.PAYMENT_FAILURE_RATE, 0);
});

test('buildConfig throws listing ALL missing required variables', () => {
  assert.throws(
    () => buildConfig({}),
    (err) => {
      for (const name of REQUIRED) {
        assert.match(err.message, new RegExp(`${name} is required`));
      }
      return true;
    },
  );
});

test('buildConfig rejects out-of-range PORT and bad DEMO_MODE together', () => {
  assert.throws(
    () => buildConfig({ ...VALID_ENV, PORT: '70000', DEMO_MODE: 'yes' }),
    (err) => {
      assert.match(err.message, /PORT must be between 1 and 65535/);
      assert.match(err.message, /DEMO_MODE must be "true" or "false"/);
      return true;
    },
  );
});

test('buildConfig rejects non-integer PORT and negative HOLD_MINUTES', () => {
  assert.throws(
    () => buildConfig({ ...VALID_ENV, PORT: '3000.5', HOLD_MINUTES: '-1' }),
    (err) => {
      assert.match(err.message, /PORT must be an integer/);
      assert.match(err.message, /HOLD_MINUTES must be >= 1/);
      return true;
    },
  );
});

test('buildConfig rejects PAYMENT_FAILURE_RATE above 1', () => {
  assert.throws(
    () => buildConfig({ ...VALID_ENV, PAYMENT_FAILURE_RATE: '1.5' }),
    /PAYMENT_FAILURE_RATE must be between 0 and 1/,
  );
});