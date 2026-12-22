'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * Smoke tests for the test harness itself. The DB helpers are importable
 * WITHOUT a live database (psql/mongod may be absent in CI), which is what
 * these assertions verify.
 */

test('tests/setup.js exposes database connection helpers', () => {
  const setup = require('../setup.js');
  for (const fn of ['connectPostgres', 'connectMongo', 'disconnectAll', 'hasTestDatabase']) {
    assert.equal(typeof setup[fn], 'function', `setup.${fn} must be a function`);
  }
  assert.equal(typeof setup.hasTestDatabase(), 'boolean');
});

test('tests/helpers/db.js exposes reset helpers', () => {
  const db = require('../helpers/db.js');
  for (const fn of ['resetPostgres', 'resetMongo', 'resetAll']) {
    assert.equal(typeof db[fn], 'function', `db.${fn} must be a function`);
  }
});