'use strict';

/**
 * npm run load:prepare
 *
 * Creates fresh load-test data (docs/LOAD_TEST_PLAN.md, Setup):
 *   - 200 customer users + 1 organizer (upserted, emails @load.seatrush.test)
 *   - venue "LoadTest Arena" with 200 seats
 *   - three new on_sale events: L1 (100 seats), L2 (100 seats), L3 (200 seats)
 *   - L2: 100 pending bookings (one seat each) awaiting payment callbacks
 *   - L3: 200 confirmed bookings (one per user) ready to be reviewed
 *   - JWTs for every user signed with JWT_SECRET (no bcrypt login cost)
 * Previous load-test events are marked 'completed'. The schema is applied
 * from db/postgres/ only if it is missing. Nothing outside the load-test
 * rows is modified.
 * PostgreSQL: connects as SEATRUSH_SETUP_PG_USER (default postgres) with
 * PGPASSWORD or ~/.pgpass; host, port and database come from .env / src/config.
 * MongoDB: MONGO_URI / MONGO_DB from .env (src/config).
 */

const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { createTokenService } = require('../../src/auth/tokens');
const { ensureCollections } = require('../../db/mongo/collections');
const { loadConfig, adminConfig, connect, writeState, run } = require('./lib');
const { USERS, L1, L2, L3 } = require('./scenarios');

const TITLE_PREFIX = 'LOADTEST';
const VENUE = 'LoadTest Arena';
const HOLD_MINUTES = 240;
const SCHEMA_FILES = ['schema.sql', 'functions.sql', 'triggers.sql', 'views.sql'];

async function ensureSchema(pool) {
  const { rows } = await pool.query("SELECT to_regclass('seatrush.events') AS t");
  if (rows[0].t) return false;
  for (const f of SCHEMA_FILES) {
    await pool.query(fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'postgres', f), 'utf8'));
  }
  return true;
}

async function upsertUsers(client, hash) {
  const org = await client.query(
    `INSERT INTO users (email, password_hash, full_name, role, city)
     VALUES ('load.organizer@load.seatrush.test', $1, 'Load Organizer', 'organizer', 'Lahore')
     ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name RETURNING user_id`, [hash]);
  const { rows } = await client.query(
    `INSERT INTO users (email, password_hash, full_name, role, city)
     SELECT 'load.user' || lpad(g::text, 3, '0') || '@load.seatrush.test', $1, 'Load User ' || g, 'customer', 'Karachi'
     FROM generate_series(1, $2::int) g
     ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING user_id, email, role`, [hash, USERS]);
  const users = rows.sort((a, b) => a.email.localeCompare(b.email));
  const bad = users.filter((u) => u.role !== 'customer');
  if (bad.length) throw new Error(`Load users must be customers: ${bad.map((u) => u.email).join(', ')}`);
  return { organizerId: org.rows[0].user_id, users: users.map((u) => u.user_id) };
}

async function ensureVenueSeats(client, count) {
  let { rows } = await client.query('SELECT venue_id FROM venues WHERE name = $1 ORDER BY venue_id LIMIT 1', [VENUE]);
  if (!rows[0]) {
    ({ rows } = await client.query(
      `INSERT INTO venues (name, city, address, capacity) VALUES ($1, 'Lahore', 'Load Lane', $2) RETURNING venue_id`,
      [VENUE, count]));
  }
  const venueId = rows[0].venue_id;
  await client.query(
    `INSERT INTO seats (venue_id, section, row_label, seat_number, tier)
     SELECT $1, 'LT', 'A', g, 'standard' FROM generate_series(1, $2::int) g
     ON CONFLICT (venue_id, section, row_label, seat_number) DO NOTHING`, [venueId, count]);
  const seats = await client.query(
    `SELECT seat_id FROM seats WHERE venue_id = $1 AND section = 'LT' AND row_label = 'A' AND seat_number <= $2
     ORDER BY seat_number`, [venueId, count]);
  return { venueId, seatIds: seats.rows.map((r) => r.seat_id) };
}

async function createEvent(client, { venueId, organizerId, label, seatIds, stamp }) {
  const { rows } = await client.query(
    `INSERT INTO events (venue_id, organizer_id, title, category, starts_at, status, base_price)
     VALUES ($1, $2, $3, 'load-test', now() + interval '30 days', 'on_sale', 1000) RETURNING event_id`,
    [venueId, organizerId, `${TITLE_PREFIX} ${label} ${stamp}`]);
  const eventId = rows[0].event_id;
  await client.query(
    'INSERT INTO event_seats (event_id, seat_id, price, status) SELECT $1, s, 1000, \'available\' FROM unnest($2::int[]) s',
    [eventId, seatIds]);
  return eventId;
}

async function main() {
  const config = loadConfig();
  // Fixture rows (events, venues, seats) need the admin setup user, not PG_USER.
  const conn = await connect(adminConfig(config));
  try {
    const applied = await ensureSchema(conn.pool);
    await ensureCollections(conn.mongoDb);
    const hash = bcrypt.hashSync('LoadTest!2026', 4);
    const stamp = new Date().toISOString();
    const client = await conn.pool.connect();
    let data;
    try {
      await client.query('BEGIN');
      const retired = await client.query(
        `UPDATE events SET status = 'completed' WHERE title LIKE $1 AND status IN ('on_sale', 'sold_out', 'draft')`,
        [`${TITLE_PREFIX} %`]);
      const { organizerId, users } = await upsertUsers(client, hash);
      const { venueId, seatIds } = await ensureVenueSeats(client, Math.max(L1.seats, L2.bookings, L3.reviews));
      const seats = { L1: seatIds.slice(0, L1.seats), L2: seatIds.slice(0, L2.bookings), L3: seatIds.slice(0, L3.reviews) };
      const events = {};
      for (const label of ['L1', 'L2', 'L3']) {
        events[label] = await createEvent(client, { venueId, organizerId, label, seatIds: seats[label], stamp });
      }
      const l2Bookings = [];
      for (let k = 0; k < L2.bookings; k += 1) {
        const userIndex = k % L1.users;
        const r = await client.query('SELECT book_seats($1, $2, $3::int[], $4, 6) AS id',
          [users[userIndex], events.L2, [seats.L2[k]], HOLD_MINUTES]);
        l2Bookings.push({ bookingId: Number(r.rows[0].id), userIndex });
      }
      const l3Bookings = [];
      for (let k = 0; k < L3.reviews; k += 1) {
        const r = await client.query('SELECT book_seats($1, $2, $3::int[], $4, 6) AS id',
          [users[k], events.L3, [seats.L3[k]], HOLD_MINUTES]);
        const bookingId = Number(r.rows[0].id);
        await client.query("SELECT confirm_booking($1, $2, 'card')", [bookingId, users[k]]);
        l3Bookings.push({ bookingId, userIndex: k });
      }
      await client.query('COMMIT');
      data = { retired: retired.rowCount, organizerId, users, venueId, seats, events, l2Bookings, l3Bookings };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const tokens = createTokenService({ secret: config.JWT_SECRET, expiresIn: '12h' });
    const state = {
      createdAt: stamp,
      events: data.events,
      seats: data.seats,
      users: data.users.map((userId) => ({ userId, token: tokens.sign({ userId, role: 'customer' }).token })),
      l2Bookings: data.l2Bookings,
      l3Bookings: data.l3Bookings,
    };
    writeState(state);
    process.stdout.write(`${JSON.stringify({
      schemaApplied: applied, retiredEvents: data.retired, events: data.events, users: state.users.length,
      l2PendingBookings: data.l2Bookings.length, l3ConfirmedBookings: data.l3Bookings.length,
    })}\n`);
    return true;
  } finally {
    await conn.close();
  }
}

if (require.main === module) run(main);

module.exports = { main, TITLE_PREFIX };
