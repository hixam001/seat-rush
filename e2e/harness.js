'use strict';

/**
 * End-to-end harness (npm run e2e). Starts everything the service needs and
 * then the service itself, exactly as `npm start` / `npm run worker` would:
 *
 *  - PostgreSQL: a throwaway cluster (initdb) in a temp directory on a free
 *    port, with db/postgres/{schema,functions,triggers,views,roles}.sql
 *    applied. No existing PostgreSQL server or database is touched.
 *  - MongoDB: a scratch database `seatrush_e2e_<tag>` on SEATRUSH_E2E_MONGO_URI
 *    (default mongodb://127.0.0.1:27017), created with db/mongo/collections.js
 *    and dropped on stop.
 *  - `node src/app.js` and `node src/workers/outbox.js` as child processes on a
 *    free port, connecting as the least-privilege role seatrush_app.
 *
 * Fixtures that have no API (organizer users, venues, events, catalog docs)
 * are inserted directly as the cluster superuser.
 */

const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { MongoClient } = require('mongodb');
const { ensureCollections } = require('../db/mongo/collections');

const ROOT = path.join(__dirname, '..');
const PG_FILES = ['schema', 'functions', 'triggers', 'views', 'roles'];

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function pgBin(name) {
  if (process.env.SEATRUSH_E2E_PG_BINDIR) return path.join(process.env.SEATRUSH_E2E_PG_BINDIR, name);
  try {
    const dir = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
    if (fs.existsSync(path.join(dir, name))) return path.join(dir, name);
  } catch { /* fall back to PATH */ }
  return name;
}

function run(cmd, args, opts = {}) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  } catch (err) {
    throw new Error(`${cmd} ${args.join(' ')} failed: ${err.stderr || err.message}`);
  }
}

/** Start a private PostgreSQL cluster and load the SeatRush schema. */
async function startPostgres(tmp) {
  const port = await freePort();
  const data = path.join(tmp, 'pgdata');
  run(pgBin('initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-sync']);
  run(pgBin('pg_ctl'), ['-D', data, '-l', path.join(tmp, 'pg.log'), '-w', '-t', '60', 'start',
    '-o', `-p ${port} -k ${tmp} -c listen_addresses=127.0.0.1 -c fsync=off`]);
  const database = 'seatrush_e2e';
  const psql = (db, args) => run(pgBin('psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1',
    '-p', String(port), '-U', 'postgres', '-d', db, ...args],
  { cwd: ROOT, env: { ...process.env, PGOPTIONS: '-c client_min_messages=warning' } });
  psql('postgres', ['-c', `CREATE DATABASE ${database}`]);
  for (const f of PG_FILES) psql(database, ['-f', `db/postgres/${f}.sql`]);
  const stop = () => {
    try { run(pgBin('pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop']); } catch { /* already down */ }
  };
  return { port, database, stop };
}

function spawnNode(script, env, logFile) {
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, [script], {
    cwd: ROOT, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, stdio: ['ignore', out, out],
  });
  child.exited = new Promise((resolve) => child.once('exit', resolve));
  return child;
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  await child.exited;
  clearTimeout(timer);
}

async function waitForHttp(url, child, logFile, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`app exited early:\n${fs.readFileSync(logFile, 'utf8')}`);
    try {
      await fetch(url);
      return;
    } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error(`app did not answer on ${url}:\n${fs.readFileSync(logFile, 'utf8')}`);
}

/**
 * Start the app (node src/app.js) against the given databases. `overrides`
 * replace env vars, e.g. a dead MONGO_URI or PG_PORT for outage checks.
 */
async function startApp(base, overrides = {}) {
  const port = await freePort();
  const env = { ...base, PORT: String(port), ...overrides };
  const logFile = path.join(env.E2E_TMP, `app-${port}.log`);
  const child = spawnNode('src/app.js', env, logFile);
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;
  await waitForHttp(`${baseUrl}/no-such-route`, child, logFile);
  return { baseUrl, child, logFile, stop: () => stopChild(child) };
}

async function startStack() {
  const tag = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seatrush-e2e-'));
  const pg = await startPostgres(tmp);
  const mongoUri = process.env.SEATRUSH_E2E_MONGO_URI || 'mongodb://127.0.0.1:27017';
  const mongoDbName = `seatrush_e2e_${tag}`;
  const mongo = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
  await mongo.connect();
  const mongoDb = mongo.db(mongoDbName);
  await ensureCollections(mongoDb);
  const admin = new Pool({ host: '127.0.0.1', port: pg.port, user: 'postgres', database: pg.database,
    options: '-c search_path=seatrush,public', max: 4 });

  const env = {
    E2E_TMP: tmp, NODE_ENV: 'test', LOG_LEVEL: 'warn',
    PG_HOST: '127.0.0.1', PG_PORT: String(pg.port), PG_DATABASE: pg.database,
    PG_USER: 'seatrush_app', PG_PASSWORD: crypto.randomBytes(16).toString('hex'), PG_POOL_MAX: '10',
    MONGO_URI: mongoUri, MONGO_DB: mongoDbName, JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    JWT_EXPIRES_IN: '1h', HOLD_MINUTES: '10', MAX_SEATS_PER_BOOKING: '6', PAYMENT_FAILURE_RATE: '0',
    DEMO_MODE: 'false', OUTBOX_POLL_MS: '100',
  };
  const apps = [];
  const app = await startApp(env);
  apps.push(app);
  const worker = spawnNode('src/workers/outbox.js', env, path.join(tmp, 'worker.log'));

  async function http(method, p, { token, body, baseUrl = app.baseUrl, raw } = {}) {
    const headers = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const payload = raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body));
    const res = await fetch(baseUrl + p, { method, headers, body: payload });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, body: json, code: json && json.error ? json.error.code : undefined };
  }

  let seq = 0;
  /** Insert a user of any role (registration only creates customers). */
  async function user(role) {
    seq += 1;
    const email = `${role}.${seq}.${tag}@e2e.seatrush.test`;
    const hash = await bcrypt.hash('Passw0rd!x', 4);
    await admin.query(`INSERT INTO users (email, password_hash, full_name, role, city)
      VALUES ($1, $2, $3, $4, 'Lahore')`, [email, hash, `E2E ${role} ${seq}`, role]);
    const login = await http('POST', '/auth/login', { body: { email, password: 'Passw0rd!x' } });
    if (login.status !== 200) throw new Error(`fixture login failed: ${JSON.stringify(login.body)}`);
    return { email, userId: login.body.user.userId, token: login.body.token };
  }

  /** Venue + seats + event (+ event_seats) in PostgreSQL and its catalog doc in MongoDB. */
  async function event({ title, organizerId, status = 'on_sale', seats = 12, city = 'Lahore', category = 'music' }) {
    const { rows: [r] } = await admin.query(
      `WITH v AS (INSERT INTO venues (name, city, capacity, lat, lng) VALUES ($1 || ' Hall', $5, $2, 31.52, 74.35) RETURNING venue_id),
       s AS (INSERT INTO seats (venue_id, section, row_label, seat_number, tier)
         SELECT (SELECT venue_id FROM v), CASE WHEN g % 2 = 0 THEN 'B' ELSE 'A' END, 'R', g, 'standard'
           FROM generate_series(1, $2::int) g RETURNING seat_id),
       e AS (INSERT INTO events (venue_id, organizer_id, title, category, starts_at, status, base_price)
         VALUES ((SELECT venue_id FROM v), $3, $1, $6, now() + INTERVAL '30 days', $4, 2500) RETURNING event_id, starts_at),
       es AS (INSERT INTO event_seats (event_id, seat_id, price, status)
         SELECT (SELECT event_id FROM e), seat_id, 2500, 'available' FROM s)
       SELECT (SELECT venue_id FROM v) AS vid, (SELECT event_id FROM e) AS eid, (SELECT starts_at FROM e) AS starts_at`,
      [title, seats, organizerId, status, city, category]);
    const eventId = Number(r.eid);
    await mongoDb.collection('event_catalog').insertOne({
      pgEventId: eventId, title, category, city, status, tags: ['live', 'e2e'], description: `${title} (e2e)`,
      venue: { pgVenueId: Number(r.vid), name: `${title} Hall`, location: { type: 'Point', coordinates: [74.35, 31.52] } },
      startsAt: r.starts_at, priceFrom: 2500, rating: { avg: 0, count: 0 }, updatedAt: new Date(),
    });
    return { eventId };
  }

  /** Department (created once per name) + staff member, inserted as the setup superuser. */
  async function staff({ firstName, lastName, managerId = null, dept = `E2E Ops ${tag}` }) {
    seq += 1;
    const { rows: [r] } = await admin.query(
      `WITH d AS (INSERT INTO departments (dept_name, location) VALUES ($1, 'Lahore')
         ON CONFLICT (dept_name) DO UPDATE SET location = EXCLUDED.location RETURNING dept_id)
       INSERT INTO staff (first_name, last_name, email, dept_id, salary, hire_date, manager_id)
       VALUES ($2, $3, $4, (SELECT dept_id FROM d), 100000, DATE '2024-01-15', $5) RETURNING staff_id`,
      [dept, firstName, lastName, `staff.${seq}.${tag}@e2e.seatrush.test`.toLowerCase(), managerId]);
    return { staffId: Number(r.staff_id) };
  }

  /** REFRESH mv_daily_sales as the owner (seatrush_app cannot and is not granted to). */
  async function refreshDailySales() {
    await admin.query('REFRESH MATERIALIZED VIEW mv_daily_sales');
  }

  /** Poll fn() until it returns a truthy value. */
  async function eventually(fn, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > deadline) throw new Error('condition not met in time');
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function stop() {
    await Promise.allSettled([...apps.map((a) => a.stop()), stopChild(worker)]);
    await admin.end().catch(() => {});
    await mongoDb.dropDatabase().catch(() => {});
    await mongo.close().catch(() => {});
    pg.stop();
    if (!process.env.SEATRUSH_E2E_KEEP) fs.rmSync(tmp, { recursive: true, force: true });
  }

  /** Extra app instance (e.g. with a dead database URI); stopped with the stack. */
  async function extraApp(overrides) {
    const a = await startApp(env, overrides);
    apps.push(a);
    return a;
  }

  return {
    tag, env, app, admin, mongoDb, http, user, event, staff, refreshDailySales, eventually, extraApp, freePort, stop,
  };
}

module.exports = { startStack };
