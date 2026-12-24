'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { percentile, summarize, check, shuffle, runPaced, runBurst } = require('../../scripts/load/lib');
const { L1, L2, L3, l1Requests, windowMs } = require('../../scripts/load/scenarios');
const { SQL, PG_CHECKS } = require('../../scripts/load/checks');

test('percentile uses nearest rank', () => {
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(percentile(xs, 50), 5);
  assert.equal(percentile(xs, 95), 10);
  assert.equal(percentile(xs, 1), 1);
  assert.equal(percentile([], 50), null);
});

test('summarize counts statuses, 5xx and timeouts', () => {
  const s = summarize([
    { status: 201, ms: 10 }, { status: 409, ms: 20 }, { status: 503, ms: 30 },
    { status: 0, error: 'timeout', ms: 40 }, { status: 0, error: 'ECONNRESET', ms: 50 },
  ], 1000);
  assert.deepEqual(s.byStatus, { 201: 1, 409: 1, 503: 1, 0: 2 });
  assert.equal(s.errors5xx, 1);
  assert.equal(s.timeouts, 1);
  assert.equal(s.networkErrors, 1);
  assert.equal(s.p50, 30);
  assert.equal(s.rps, 5);
});

test('check passes only on strict equality', () => {
  assert.equal(check('a', 1, 1).pass, true);
  assert.equal(check('a', '1', 1).pass, false);
});

test('shuffle is deterministic and a permutation', () => {
  const xs = Array.from({ length: 50 }, (_, i) => i);
  assert.deepEqual(shuffle(xs, 7), shuffle(xs, 7));
  assert.deepEqual([...shuffle(xs, 7)].sort((a, b) => a - b), xs);
});

test('runBurst and runPaced flatten results and respect the window', async () => {
  assert.deepEqual(await runBurst([1, 2], async (x) => [x, x]), [1, 1, 2, 2]);
  const t0 = Date.now();
  const out = await runPaced([1, 2, 3, 4], 80, async (x) => x * 2);
  assert.deepEqual(out, [2, 4, 6, 8]);
  assert.ok(Date.now() - t0 >= 50);
});

test('L1 plan: every seat requested by two different users, 4 requests per user', () => {
  const reqs = l1Requests();
  assert.equal(reqs.length, L1.seats * L1.requestsPerSeat);
  const perSeat = new Map();
  const perUser = new Map();
  for (const [seat, user] of reqs) {
    perSeat.set(seat, [...(perSeat.get(seat) || []), user]);
    perUser.set(user, (perUser.get(user) || 0) + 1);
  }
  assert.equal(perSeat.size, L1.seats);
  for (const users of perSeat.values()) assert.equal(new Set(users).size, 2);
  assert.equal(perUser.size, L1.users);
  for (const n of perUser.values()) assert.equal(n, 4);
});

test('scenario sizes match the ticket', () => {
  assert.equal(L2.bookings * L2.callbacksPerBooking, 1000);
  assert.equal(L2.windowMs, 10000);
  assert.equal(L3.reviews, 200);
  assert.equal(L3.windowMs, 30000);
});

test('windowMs reads and validates the environment', () => {
  process.env.LOAD_TEST_X = '250';
  assert.equal(windowMs('LOAD_TEST_X', 1), 250);
  process.env.LOAD_TEST_X = 'abc';
  assert.throws(() => windowMs('LOAD_TEST_X', 1), /non-negative integer/);
  delete process.env.LOAD_TEST_X;
  assert.equal(windowMs('LOAD_TEST_X', 9), 9);
});

test('every verification check references a defined query', () => {
  for (const list of Object.values(PG_CHECKS)) {
    for (const [, key] of list) assert.ok(SQL[key], `missing SQL ${key}`);
  }
});
