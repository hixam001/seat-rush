'use strict';

/**
 * Shared helpers for the load-test scripts (docs/LOAD_TEST_PLAN.md).
 *
 * Target API: LOAD_BASE_URL (e.g. http://localhost:3000/api/v1) when set;
 * otherwise the real Express app is started in-process on a random port,
 * wired to the PostgreSQL / MongoDB configured in .env (src/config).
 * Scenario state (event ids, tokens, bookings) lives in scripts/load/out/,
 * results are appended to scripts/load/out/results.jsonl. Both are gitignored.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const OUT_DIR = path.join(__dirname, 'out');
const STATE_FILE = path.join(OUT_DIR, 'state.json');
const RESULTS_FILE = path.join(OUT_DIR, 'results.jsonl');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Nearest-rank percentile of an ascending-sorted numeric array. */
function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** Summarise request outcomes: status counts, 5xx, timeouts, latency, rps. */
function summarize(results, durationMs) {
  const byStatus = {};
  let errors5xx = 0;
  let timeouts = 0;
  let networkErrors = 0;
  for (const r of results) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    if (r.status >= 500) errors5xx += 1;
    if (r.status === 0 && r.error === 'timeout') timeouts += 1;
    else if (r.status === 0) networkErrors += 1;
  }
  const lat = results.map((r) => r.ms).sort((a, b) => a - b);
  const round = (v) => (v === null ? null : Math.round(v * 10) / 10);
  return {
    total: results.length, byStatus, errors5xx, timeouts, networkErrors,
    p50: round(percentile(lat, 50)), p95: round(percentile(lat, 95)), p99: round(percentile(lat, 99)),
    durationMs: Math.round(durationMs),
    rps: durationMs > 0 ? Math.round((results.length / durationMs) * 10000) / 10 : null,
  };
}

/** Build a check record; pass when actual strictly equals expected. */
function check(name, actual, expected) {
  return { name, actual, expected, pass: actual === expected };
}

/** Deterministic Fisher-Yates shuffle (seeded LCG) so runs are repeatable. */
function shuffle(items, seed = 42) {
  const a = [...items];
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i -= 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Launch fn(item) for every item at once; resolves to the flattened results. */
async function runBurst(items, fn) {
  return (await Promise.all(items.map((it) => fn(it)))).flat();
}

/** Launch fn(item) evenly spread across windowMs (not waiting for responses). */
async function runPaced(items, windowMs, fn) {
  const start = performance.now();
  const step = items.length > 1 ? windowMs / items.length : 0;
  const pending = [];
  for (let i = 0; i < items.length; i += 1) {
    const wait = start + i * step - performance.now();
    if (wait > 1) await sleep(wait);
    pending.push(fn(items[i]));
  }
  return (await Promise.all(pending)).flat();
}

/** One HTTP request with latency measurement. Never throws. */
async function request(baseUrl, method, urlPath, { token, body, timeoutMs = 15000 } = {}) {
  const headers = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const t0 = performance.now();
  try {
    const res = await fetch(baseUrl + urlPath, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, body: json, ms: performance.now() - t0 };
  } catch (err) {
    const error = err && (err.name === 'TimeoutError' || err.name === 'AbortError') ? 'timeout' : String(err && err.message);
    return { status: 0, error, body: null, ms: performance.now() - t0 };
  }
}

function loadConfig() {
  return require('../../src/config').config;
}

/**
 * Config for scripts that write fixture rows (load:prepare): the app role
 * (PG_USER, usually seatrush_app) may not insert events, so connect as the
 * admin setup user SEATRUSH_SETUP_PG_USER (default postgres), like db:setup.
 * The password comes from PGPASSWORD; when it is unset, pg falls back to ~/.pgpass.
 */
function adminConfig(config, envVars = process.env) {
  return {
    ...config,
    PG_USER: envVars.SEATRUSH_SETUP_PG_USER || 'postgres',
    PG_PASSWORD: envVars.PGPASSWORD || undefined,
  };
}

/** PostgreSQL pool + MongoDB handle built from src/config. */
async function connect(config = loadConfig()) {
  const { createPool } = require('../../src/db/postgres');
  const { createMongo } = require('../../src/db/mongo');
  const pool = createPool(config);
  pool.on('error', () => {});
  const mongo = createMongo(config);
  await mongo.client.connect();
  return {
    pool, mongoDb: mongo.db,
    close: async () => { await pool.end().catch(() => {}); await mongo.client.close().catch(() => {}); },
  };
}

/** Resolve the API base URL, starting the app in-process if LOAD_BASE_URL is unset. */
async function startTarget() {
  if (process.env.LOAD_BASE_URL) {
    return { baseUrl: process.env.LOAD_BASE_URL.replace(/\/$/, ''), mode: 'external', close: async () => {} };
  }
  const config = loadConfig();
  const { createApp } = require('../../src/app');
  const { createUsersRepo } = require('../../src/repositories/users');
  const { createTokenService } = require('../../src/auth/tokens');
  const { createBookingsRepo } = require('../../src/repositories/bookings');
  const { createReviewsRepo } = require('../../src/repositories/reviews');
  const conn = await connect(config);
  const app = createApp({
    users: createUsersRepo(conn.pool),
    tokens: createTokenService({ secret: config.JWT_SECRET, expiresIn: config.JWT_EXPIRES_IN }),
    bookings: createBookingsRepo(conn.pool, { holdMinutes: config.HOLD_MINUTES, maxSeats: config.MAX_SEATS_PER_BOOKING }),
    reviews: createReviewsRepo({ mongoDb: conn.mongoDb, pool: conn.pool }),
    logger: { info() {}, warn() {}, error() {} },
  });
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  server.keepAliveTimeout = 30000;
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/api/v1`, mode: 'in-process', poolMax: config.PG_POOL_MAX,
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(() => r()));
      await conn.close();
    },
  };
}

function writeState(state) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function readState() {
  if (!fs.existsSync(STATE_FILE)) throw new Error(`No load state at ${STATE_FILE}; run "npm run load:prepare" first.`);
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
}

function gitCommit() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
}

/** Append one result entry to results.jsonl and print a readable summary. */
function logResult(entry) {
  const full = { date: new Date().toISOString(), commit: gitCommit(), ...entry };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.appendFileSync(RESULTS_FILE, JSON.stringify(full) + '\n');
  const out = process.stdout;
  out.write(`\n== ${full.scenario} (${full.pass ? 'PASS' : 'FAIL'}) ==\n`);
  if (full.summary) out.write(`${JSON.stringify(full.summary)}\n`);
  for (const c of full.checks || []) {
    out.write(`  [${c.pass ? 'ok' : 'FAIL'}] ${c.name}: ${JSON.stringify(c.actual)} (expected ${JSON.stringify(c.expected)})\n`);
  }
  out.write(`results appended to ${path.relative(process.cwd(), RESULTS_FILE)}\n`);
  return full;
}

/** Run main(), set the exit code (1 on failure or error). */
function run(main) {
  main().then((ok) => { process.exitCode = ok ? 0 : 1; }).catch((err) => {
    process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  OUT_DIR, STATE_FILE, RESULTS_FILE, sleep, percentile, summarize, check, shuffle,
  runBurst, runPaced, request, loadConfig, adminConfig, connect, startTarget, writeState, readState, logResult, run,
};
