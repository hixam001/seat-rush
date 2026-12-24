'use strict';

/**
 * Shared harness for the integration tests (tests/integration), the
 * L4-L8 load scripts and the demo dry run (scripts/demo-dry-run.js).
 *
 * Starts the real Express app (every router wired) on a random port against
 * the PostgreSQL database from PG_* and MongoDB from MONGO_URI / MONGO_DB
 * (a throwaway database, dropped on close, when MONGO_DB is unset).
 * Fixture rows (users, venue, seats, event) are tagged so they can be removed
 * again with cleanup(); nothing else in the database is touched.
 *
 * Unlike src/config, missing variables fall back to local defaults
 * (postgres@localhost/seatrush, mongodb://localhost:27017, a random JWT
 * secret) so the harness works on a fresh dev machine without a .env file.
 * The fixture SQL needs a role that may insert venues/events
 * (seatrush_admin or postgres), see HANDOFF.md.
 */

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { MongoClient } = require('mongodb');
const { ensureCollections } = require('../db/mongo/collections');
const { createApp } = require('../src/app');
const { createUsersRepo } = require('../src/repositories/users');
const { createTokenService } = require('../src/auth/tokens');
const { createEventsRepo } = require('../src/repositories/events');
const { createBookingsRepo } = require('../src/repositories/bookings');
const { createReviewsRepo } = require('../src/repositories/reviews');
const { createDashboardRepo } = require('../src/repositories/dashboard');

const SILENT = { info() {}, warn() {}, error() {} };

function env(name, fallback) {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function pgOptions(overrides = {}) {
  return {
    host: env('PG_HOST', 'localhost'),
    port: Number(env('PG_PORT', 5432)),
    user: env('PG_USER', 'postgres'),
    password: env('PG_PASSWORD', undefined),
    database: env('PG_DATABASE', 'seatrush'),
    max: Number(env('PG_POOL_MAX', 10)),
    options: '-c search_path=seatrush,public',
    connectionTimeoutMillis: 5000,
    ...overrides,
  };
}

const mongoUri = () => env('MONGO_URI', 'mongodb://localhost:27017');
const jwtSecret = env('JWT_SECRET', crypto.randomBytes(24).toString('hex'));

/** Resolve to an error message when PostgreSQL or MongoDB is unreachable, else null. */
async function probe() {
  const pool = new Pool({ ...pgOptions(), max: 1 });
  const client = new MongoClient(mongoUri(), { serverSelectionTimeoutMS: 2000 });
  try {
    await pool.query("SELECT to_regclass('seatrush.events') AS t").then(({ rows }) => {
      if (!rows[0].t) throw new Error('schema seatrush missing (apply db/postgres/*.sql)');
    });
    await client.db('admin').command({ ping: 1 });
    return null;
  } catch (err) {
    return err.message;
  } finally {
    await pool.end().catch(() => {});
    await client.close().catch(() => {});
  }
}

/**
 * Start the full app.
 * @param {{mongoDbName?: string, mongoUri?: string, poolMax?: number}} [opts]
 */
async function startStack(opts = {}) {
  const tag = `it${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  const pool = new Pool(pgOptions(opts.poolMax ? { max: opts.poolMax } : {}));
  pool.on('error', () => {});
  const mongo = new MongoClient(opts.mongoUri || mongoUri(), { serverSelectionTimeoutMS: opts.mongoTimeoutMs || 3000 });
  // Default to the configured MONGO_DB: draining the outbox (worker, T9, L8,
  // dry run) must land in the database the real worker and load:verify use.
  const sharedDb = opts.mongoDbName || env('MONGO_DB', null);
  const mongoDbName = sharedDb || `seatrush_${tag}`;
  const mongoDb = mongo.db(mongoDbName);
  if (!opts.mongoUri) {
    await mongo.connect();
    await ensureCollections(mongoDb);
  }
  const tokens = createTokenService({ secret: jwtSecret, expiresIn: '1h' });
  const bookings = createBookingsRepo(pool, { holdMinutes: 10, maxSeats: 6 });
  const app = createApp({
    users: createUsersRepo(pool),
    tokens,
    events: createEventsRepo({ mongoDb, pool }),
    bookings,
    reviews: createReviewsRepo({ mongoDb, pool }),
    dashboard: createDashboardRepo({ pool, mongoDb }),
    bcryptRounds: 4,
    logger: SILENT,
  });
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  const created = { events: [], venues: [], emails: [] };

  async function http(method, path, { token, body } = {}) {
    const headers = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, body: json, code: json && json.error ? json.error.code : undefined };
  }

  /** Insert a user directly (any role) and return { userId, email, token }. */
  async function user(role = 'customer') {
    const email = `${tag}.${role}.${created.emails.length}@it.seatrush.test`;
    const hash = await bcrypt.hash('Passw0rd!x', 4);
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role, city)
       VALUES ($1, $2, $3, $4, 'Lahore') RETURNING user_id`, [email, hash, `IT ${role}`, role]);
    created.emails.push(email);
    const userId = Number(rows[0].user_id);
    return { userId, email, token: tokens.sign({ userId, role }).token };
  }

  /** Create venue + seats + event (+ event_seats). Returns { eventId, venueId, seatIds }. */
  async function event({ seats = 10, organizerId, status = 'on_sale', title } = {}) {
    const org = organizerId || (await user('organizer')).userId;
    const { rows } = await pool.query(
      `WITH v AS (INSERT INTO venues (name, city, capacity) VALUES ($1, 'Lahore', $2) RETURNING venue_id),
       s AS (INSERT INTO seats (venue_id, section, row_label, seat_number, tier)
         SELECT (SELECT venue_id FROM v), 'A', 'R', g, 'standard' FROM generate_series(1, $2::int) g
         RETURNING seat_id),
       e AS (INSERT INTO events (venue_id, organizer_id, title, category, starts_at, status, base_price)
         VALUES ((SELECT venue_id FROM v), $3, $1, 'music', now() + INTERVAL '30 days', $4, 1000) RETURNING event_id),
       es AS (INSERT INTO event_seats (event_id, seat_id, price, status)
         SELECT (SELECT event_id FROM e), seat_id, 1000, 'available' FROM s)
       SELECT (SELECT venue_id FROM v) AS vid, (SELECT event_id FROM e) AS eid,
              (SELECT array_agg(seat_id ORDER BY seat_id) FROM s) AS sids`,
      [title || `IT ${tag} ${created.events.length}`, seats, org, status]);
    const r = rows[0];
    created.events.push(r.eid);
    created.venues.push(r.vid);
    return { eventId: Number(r.eid), venueId: Number(r.vid), organizerId: org, seatIds: r.sids.map(Number) };
  }

  /** Remove every row created through this stack (best effort, in FK order). */
  async function cleanup() {
    for (const eid of created.events) {
      await pool.query(
        `WITH b AS (SELECT booking_id FROM bookings WHERE event_id = $1),
         dp AS (DELETE FROM payments WHERE booking_id IN (SELECT booking_id FROM b) RETURNING payment_id::text pk),
         d_o AS (DELETE FROM outbox WHERE aggregate_id IN (SELECT booking_id FROM b)
                 AND aggregate_type IN ('booking', 'review')),
         db AS (DELETE FROM bookings WHERE booking_id IN (SELECT booking_id FROM b) RETURNING booking_id::text pk)
         DELETE FROM audit_log WHERE (table_name = 'bookings' AND row_pk IN (SELECT pk FROM db))
            OR (table_name = 'payments' AND row_pk IN (SELECT pk FROM dp))`, [eid]).catch(() => {});
      await pool.query('DELETE FROM events WHERE event_id = $1', [eid]).catch(() => {});
    }
    for (const vid of created.venues) await pool.query('DELETE FROM venues WHERE venue_id = $1', [vid]).catch(() => {});
    if (created.emails.length > 0) {
      await pool.query('DELETE FROM users WHERE email = ANY($1::text[])', [created.emails]).catch(() => {});
    }
    created.events.length = 0;
    created.venues.length = 0;
    created.emails.length = 0;
  }

  /** Delete fixture documents (by pgEventId) from a shared MongoDB database. */
  async function purgeMongo() {
    const ids = created.events.map(Number);
    if (ids.length === 0 || opts.mongoUri) return;
    for (const name of ['event_catalog', 'reviews', 'booking_snapshots']) {
      await mongoDb.collection(name).deleteMany({ pgEventId: { $in: ids } }).catch(() => {});
    }
  }

  async function close({ dropMongo = !sharedDb } = {}) {
    server.closeAllConnections();
    await new Promise((r) => server.close(() => r()));
    if (!dropMongo) await purgeMongo();
    await cleanup();
    if (dropMongo && !opts.mongoUri) await mongoDb.dropDatabase().catch(() => {});
    await mongo.close().catch(() => {});
    await pool.end().catch(() => {});
  }

  const trackEmail = (email) => { created.emails.push(email); };
  return { tag, baseUrl, pool, mongo, mongoDb, tokens, http, user, event, trackEmail, cleanup, close };
}

module.exports = { pgOptions, mongoUri, probe, startStack, SILENT };
