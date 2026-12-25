'use strict';

/**
 * Load-test scenario sizes (ticket t_c833db2a, docs/LOAD_TEST_PLAN.md).
 * Windows can be shortened for quick local runs with LOAD_L2_WINDOW_MS /
 * LOAD_L3_WINDOW_MS; counts are fixed so the verification values are exact.
 */

function windowMs(envName, fallback) {
  const raw = process.env[envName];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${envName} must be a non-negative integer (got "${raw}")`);
  return n;
}

const USERS = 200;

/** L1: 50 users race for 100 seats; every seat is requested by 2 different users at once. */
const L1 = { users: 50, seats: 100, requestsPerSeat: 2 };

/** L2: 100 pending bookings, 10 payment callbacks each = 1000 callbacks in 10 s. */
const L2 = { bookings: 100, callbacksPerBooking: 10, get windowMs() { return windowMs('LOAD_L2_WINDOW_MS', 10000); } };

/** L3: 200 reviews (one per confirmed booking) in 30 s, plus 20 concurrent duplicate submissions. */
const L3 = { reviews: 200, duplicates: 20, get windowMs() { return windowMs('LOAD_L3_WINDOW_MS', 30000); } };

/** Pairs [seatIndex, userIndex] for L1: seat k is wanted by users k%50 and (k+25)%50. */
function l1Requests(seatCount = L1.seats, userCount = L1.users) {
  const out = [];
  for (let k = 0; k < seatCount; k += 1) {
    out.push([k, k % userCount]);
    out.push([k, (k + Math.floor(userCount / 2)) % userCount]);
  }
  return out;
}

module.exports = { USERS, L1, L2, L3, l1Requests, windowMs };
