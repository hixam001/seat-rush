'use strict';

/**
 * Comprehensive PostgreSQL database layer tests for SeatRush.
 *
 * Verifies:
 *   - Idempotent execution of schema.sql, functions.sql, triggers.sql,
 *     views.sql, roles.sql, and seed.sql
 *   - All 13 tables, constraints, monthly audit_log partitions, and key indexes
 *   - Atomic booking functions (book_seats, book_best_available, confirm_booking,
 *     cancel_booking, release_expired_holds) and concurrent seat contention
 *   - All triggers (fn_audit, fn_salary_validate, fn_salary_history,
 *     fn_event_sold_out, fn_outbox_booking, fn_validate_event_organizer)
 *   - All views (v_event_revenue, v_available_seats, v_staff_directory,
 *     v_org_hierarchy, v_booking_details) and mv_daily_sales
 *   - Least-privilege roles per docs/SECURITY.md (seatrush_app, seatrush_admin,
 *     seatrush_organizer, seatrush_boxoffice, seatrush_analyst)
 *   - Seed data volumes and docs/LOAD_TEST_PLAN.md consistency invariants
 */

const fs = require('node:fs');
const path = require('node:path');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');

const SQL_DIR = path.join(__dirname, '..', '..', 'db', 'postgres');
const SQL_FILES = [
  'schema.sql',
  'functions.sql',
  'triggers.sql',
  'views.sql',
  'roles.sql',
  'seed.sql',
];

const REQUIRE_DB = process.env.SEATRUSH_REQUIRE_DB === '1';

function resolvePgOptions() {
  const host =
    process.env.SEATRUSH_TEST_PG_HOST ||
    process.env.PG_HOST ||
    process.env.PGHOST ||
    'localhost';
  const port = Number(
    process.env.SEATRUSH_TEST_PG_PORT ||
      process.env.PG_PORT ||
      process.env.PGPORT ||
      5432,
  );
  const user =
    process.env.SEATRUSH_TEST_PG_USER ||
    process.env.PGUSER ||
    process.env.PG_USER ||
    'postgres';
  const password =
    process.env.SEATRUSH_TEST_PG_PASSWORD ??
    process.env.PGPASSWORD ??
    process.env.PG_PASSWORD ??
    undefined;
  const database =
    process.env.SEATRUSH_TEST_PG_DATABASE ||
    process.env.PGDATABASE ||
    process.env.PG_DATABASE ||
    'seatrush';

  return { host, port, user, password, database, max: 25 };
}

function readSql(filename) {
  return fs.readFileSync(path.join(SQL_DIR, filename), 'utf8');
}

/**
 * Run `fn(client)` inside a transaction that ALWAYS rolls back so single-session
 * constraint, trigger, and role assertions leave the seeded dataset untouched.
 */
async function withRollback(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path TO seatrush, public');
    return await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

/**
 * Provision an isolated, committed test event with `seatCount` fresh seats and
 * `userCount` test customers (+ 1 test organizer), and return a cleanup() fn
 * that removes every row created for the fixture.
 */
async function createCommittedFixture(pool, { seatCount = 10, userCount = 4, eventStatus = 'on_sale' } = {}) {
  const tag = `test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const client = await pool.connect();
  let organizerId;
  const customerIds = [];
  let venueId;
  let eventId;
  const seatIds = [];

  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path TO seatrush, public');

    const orgRes = await client.query(
      `INSERT INTO seatrush.users (email, password_hash, full_name, role, city)
       VALUES ($1, '$2a$10$test_hash_value', 'Test Organizer', 'organizer', 'Lahore')
       RETURNING user_id`,
      [`org_${tag}@test.local`],
    );
    organizerId = orgRes.rows[0].user_id;

    for (let i = 0; i < userCount; i += 1) {
      const uRes = await client.query(
        `INSERT INTO seatrush.users (email, password_hash, full_name, role, city)
         VALUES ($1, '$2a$10$test_hash_value', $2, 'customer', 'Lahore')
         RETURNING user_id`,
        [`cust_${i}_${tag}@test.local`, `Test Customer ${i}`],
      );
      customerIds.push(uRes.rows[0].user_id);
    }

    const venueRes = await client.query(
      `INSERT INTO seatrush.venues (name, city, address, capacity, lat, lng)
       VALUES ($1, 'Lahore', 'Test Boulevard', $2, 31.520000, 74.350000)
       RETURNING venue_id`,
      [`Venue ${tag}`, seatCount],
    );
    venueId = venueRes.rows[0].venue_id;

    for (let i = 1; i <= seatCount; i += 1) {
      const tier = i === 1 ? 'vip' : i <= 3 ? 'premium' : 'standard';
      const sRes = await client.query(
        `INSERT INTO seatrush.seats (venue_id, section, row_label, seat_number, tier)
         VALUES ($1, 'A', 'R', $2, $3)
         RETURNING seat_id`,
        [venueId, i, tier],
      );
      seatIds.push(sRes.rows[0].seat_id);
    }

    const evRes = await client.query(
      `INSERT INTO seatrush.events (venue_id, organizer_id, title, category, starts_at, status, base_price)
       VALUES ($1, $2, $3, 'music', now() + INTERVAL '30 days', $4, 1000.00)
       RETURNING event_id`,
      [venueId, organizerId, `Event ${tag}`, eventStatus],
    );
    eventId = evRes.rows[0].event_id;

    await client.query(
      `INSERT INTO seatrush.event_seats (event_id, seat_id, price, status)
       SELECT $1, s.seat_id,
              CASE s.tier WHEN 'vip' THEN 2500.00 WHEN 'premium' THEN 1600.00 ELSE 1000.00 END,
              'available'
       FROM seatrush.seats s
       WHERE s.venue_id = $2
       ORDER BY s.seat_id ASC`,
      [eventId, venueId],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  async function cleanup() {
    const cleanClient = await pool.connect();
    try {
      await cleanClient.query('BEGIN');
      const bookingRes = await cleanClient.query(
        'SELECT booking_id FROM seatrush.bookings WHERE event_id = $1',
        [eventId],
      );
      const bIds = bookingRes.rows.map((r) => r.booking_id);
      if (bIds.length > 0) {
        const payRes = await cleanClient.query(
          'DELETE FROM seatrush.payments WHERE booking_id = ANY($1::bigint[]) RETURNING payment_id::text AS pk',
          [bIds],
        );
        await cleanClient.query(
          'DELETE FROM seatrush.outbox WHERE aggregate_type = \'booking\' AND aggregate_id = ANY($1::bigint[])',
          [bIds],
        );
        await cleanClient.query(
          'DELETE FROM seatrush.bookings WHERE booking_id = ANY($1::bigint[])',
          [bIds],
        );
        const bIdStrings = bIds.map(String);
        const pIdStrings = payRes.rows.map((r) => r.pk);
        await cleanClient.query(
          `DELETE FROM seatrush.audit_log
           WHERE (table_name = 'bookings' AND row_pk = ANY($1::text[]))
              OR (table_name = 'payments' AND row_pk = ANY($2::text[]))`,
          [bIdStrings, pIdStrings],
        );
      }
      await cleanClient.query('DELETE FROM seatrush.events WHERE event_id = $1', [eventId]);
      await cleanClient.query('DELETE FROM seatrush.venues WHERE venue_id = $1', [venueId]);
      await cleanClient.query(
        'DELETE FROM seatrush.users WHERE user_id = ANY($1::int[])',
        [[organizerId, ...customerIds]],
      );
      await cleanClient.query('COMMIT');
    } catch (err) {
      await cleanClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      cleanClient.release();
    }
  }

  return { organizerId, customerIds, venueId, eventId, seatIds, cleanup };
}

describe('PostgreSQL database layer', () => {
  let pool = null;
  let dbReady = false;

  before(async () => {
    const opts = resolvePgOptions();
    let candidate = new Pool(opts);
    try {
      const roleCheck = await candidate.query(
        'SELECT rolsuper FROM pg_roles WHERE rolname = current_user',
      );
      // If PG_USER=seatrush_app was exported for the app, switch to postgres for DDL & SET ROLE tests
      if (
        !roleCheck.rows[0]?.rolsuper &&
        !process.env.SEATRUSH_TEST_PG_USER &&
        !process.env.PGUSER &&
        opts.user !== 'postgres'
      ) {
        const adminPool = new Pool({ ...opts, user: 'postgres', password: undefined });
        try {
          await adminPool.query('SELECT 1');
          await candidate.end().catch(() => {});
          candidate = adminPool;
        } catch {
          await adminPool.end().catch(() => {});
        }
      }
      pool = candidate;
      dbReady = true;
    } catch (err) {
      await candidate.end().catch(() => {});
      if (REQUIRE_DB) {
        throw new Error(
          `PostgreSQL test database is required (SEATRUSH_REQUIRE_DB=1) but unreachable: ${err.message}`,
        );
      }
      return;
    }

    // Ensure the full database layer + seed exist even if `npm test` runs before psql commands
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS cnt
       FROM information_schema.tables
       WHERE table_schema = 'seatrush'
         AND table_type IN ('BASE TABLE', 'VIEW')`,
    );
    const venueCount =
      rows[0].cnt >= 10
        ? (await pool.query('SELECT COUNT(*)::int AS cnt FROM seatrush.venues')).rows[0].cnt
        : 0;

    if (rows[0].cnt < 15 || venueCount === 0) {
      for (const file of SQL_FILES) {
        await pool.query(readSql(file));
      }
    }
  });

  after(async () => {
    if (pool) {
      await pool.end();
    }
  });

  function guardSkip(t) {
    if (!dbReady) {
      t.skip('PostgreSQL is not reachable in this environment');
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // 1. Idempotency & Schema Structure
  // ---------------------------------------------------------------------------
  test('all 6 SQL scripts are idempotent when re-executed sequentially', async (t) => {
    if (guardSkip(t)) return;

    for (const file of SQL_FILES) {
      await pool.query(readSql(file));
    }

    const counts = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM seatrush.venues) AS venues,
        (SELECT COUNT(*)::int FROM seatrush.events) AS events,
        (SELECT COUNT(*)::int FROM seatrush.users) AS users,
        (SELECT COUNT(*)::int FROM seatrush.departments) AS departments,
        (SELECT COUNT(*)::int FROM seatrush.staff) AS staff
    `);
    assert.deepEqual(counts.rows[0], {
      venues: 12,
      events: 150,
      users: 5000,
      departments: 6,
      staff: 40,
    });
  });

  test('all 13 documented tables, monthly audit_log partitions, and key indexes exist', async (t) => {
    if (guardSkip(t)) return;

    const expectedTables = [
      'audit_log',
      'booking_items',
      'bookings',
      'departments',
      'event_seats',
      'events',
      'outbox',
      'payments',
      'salary_history',
      'seats',
      'staff',
      'users',
      'venues',
    ];

    const tblRes = await pool.query(
      `SELECT c.relname
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'seatrush'
         AND c.relkind IN ('r', 'p')
         AND NOT c.relispartition
       ORDER BY c.relname ASC`,
    );
    assert.deepEqual(
      tblRes.rows.map((r) => r.relname),
      expectedTables,
    );

    // Verify audit_log is partitioned by RANGE with monthly partitions
    const partRes = await pool.query(
      `SELECT COUNT(*)::int AS part_count
       FROM pg_inherits i
       JOIN pg_class p ON p.oid = i.inhparent
       JOIN pg_namespace n ON n.oid = p.relnamespace
       WHERE n.nspname = 'seatrush'
         AND p.relname = 'audit_log'`,
    );
    assert.ok(partRes.rows[0].part_count >= 25, 'Expected >= 24 monthly partitions + default');

    // Verify key indexes from docs/03_DATA_MODEL.md
    const expectedIndexes = [
      'uq_active_seat',
      'uq_users_email_lower',
      'idx_event_seats_event_status',
      'idx_bookings_user_created',
      'idx_bookings_event_status',
      'idx_booking_items_booking',
      'idx_payments_booking',
      'idx_staff_dept',
      'idx_staff_manager',
      'idx_outbox_unprocessed',
      'idx_events_status_starts',
    ];
    const idxRes = await pool.query(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'seatrush'`,
    );
    const presentIndexes = new Set(idxRes.rows.map((r) => r.indexname));
    for (const idx of expectedIndexes) {
      assert.ok(presentIndexes.has(idx), `Missing required index: ${idx}`);
    }
  });

  // ---------------------------------------------------------------------------
  // 2. Constraints (Users, Staff, Venues, Seats, Events, Bookings, Payments)
  // ---------------------------------------------------------------------------
  test('users constraints reject invalid roles and case-insensitive duplicate emails', async (t) => {
    if (guardSkip(t)) return;

    await withRollback(pool, async (client) => {
      await client.query('SAVEPOINT sp1');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO seatrush.users (email, password_hash, full_name, role)
             VALUES ('badrole@test.local', 'hash', 'Bad Role', 'superuser')`,
          ),
        { code: '23514' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp1');

      // Case-insensitive duplicate of seeded 'ayesha@example.com'
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO seatrush.users (email, password_hash, full_name, role)
             VALUES ('AYESHA@EXAMPLE.COM', 'hash', 'Duplicate Email', 'customer')`,
          ),
        { code: '23505' },
      );
    });
  });

  test('venues, seats, and events enforce domain checks and organizer role rule', async (t) => {
    if (guardSkip(t)) return;

    await withRollback(pool, async (client) => {
      await client.query('SAVEPOINT sp_cap');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO seatrush.venues (name, city, capacity) VALUES ('Zero Cap', 'Lahore', 0)`,
          ),
        { code: '23514' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_cap');

      await client.query('SAVEPOINT sp_tier');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO seatrush.seats (venue_id, section, row_label, seat_number, tier)
             VALUES (3, 'Z', 'Z', 1, 'gold')`,
          ),
        { code: '23514' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_tier');

      // Duplicate seat position within same venue
      await client.query('SAVEPOINT sp_dup_seat');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO seatrush.seats (venue_id, section, row_label, seat_number, tier)
             VALUES (3, 'A', 'A', 1, 'vip')`,
          ),
        { code: '23505' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_dup_seat');

      // Event organizer_id must reference a user with role = 'organizer' (user 101 is customer)
      await client.query('SAVEPOINT sp_org_role');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO seatrush.events (venue_id, organizer_id, title, category, starts_at, status, base_price)
             VALUES (3, 101, 'Illegal Customer Event', 'music', now() + INTERVAL '5 days', 'draft', 1000)`,
          ),
        { code: '23514' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_org_role');

      // Demoting an organizer who owns events must fail
      await assert.rejects(
        () => client.query(`UPDATE seatrush.users SET role = 'customer' WHERE user_id = 2`),
        { code: '23514' },
      );
    });
  });

  test('departments, staff, bookings, payments, outbox, and geo constraints reject invalid values', async (t) => {
    if (guardSkip(t)) return;

    await withRollback(pool, async (client) => {
      const invalidCases = [
        // Negative department budget
        [
          `INSERT INTO seatrush.departments (dept_name, budget) VALUES ('Bad Dept', -10)`,
          '23514',
        ],
        // Duplicate department name
        [
          `INSERT INTO seatrush.departments (dept_name, budget) VALUES ('Engineering', 1000)`,
          '23505',
        ],
        // Non-positive staff salary
        [
          `INSERT INTO seatrush.staff (first_name, last_name, email, dept_id, salary)
           VALUES ('Zero', 'Pay', 'zeropay@test.local', 2, 0)`,
          '23514',
        ],
        // Staff self-manager check
        [
          `UPDATE seatrush.staff SET manager_id = staff_id WHERE staff_id = 1`,
          '23514',
        ],
        // Out-of-range latitude / longitude
        [
          `INSERT INTO seatrush.venues (name, city, capacity, lat, lng)
           VALUES ('Bad Geo', 'Lahore', 100, 95.0, 74.0)`,
          '23514',
        ],
        // Invalid event status
        [
          `INSERT INTO seatrush.events (venue_id, organizer_id, title, category, starts_at, status, base_price)
           VALUES (3, 2, 'Bad Status', 'music', now(), 'archived', 500)`,
          '23514',
        ],
        // Invalid event_seats status
        [
          `UPDATE seatrush.event_seats SET status = 'reserved' WHERE event_id = 12 AND seat_id = 2001`,
          '23514',
        ],
        // Invalid booking status
        [
          `INSERT INTO seatrush.bookings (user_id, event_id, status, total_amount, expires_at)
           VALUES (101, 12, 'paid', 2500, now() + INTERVAL '10 minutes')`,
          '23514',
        ],
        // Composite FK violation on booking_items (seat 50 belongs to venue 1, not event 12 at venue 3)
        [
          `INSERT INTO seatrush.booking_items (booking_id, event_id, seat_id, price, is_active)
           VALUES (1, 12, 50, 2500, false)`,
          '23503',
        ],
        // Invalid payment method and status
        [
          `INSERT INTO seatrush.payments (booking_id, amount, method, status)
           VALUES (1, 2500, 'crypto', 'succeeded')`,
          '23514',
        ],
        [
          `INSERT INTO seatrush.payments (booking_id, amount, method, status)
           VALUES (1, 2500, 'card', 'settled')`,
          '23514',
        ],
        // Invalid outbox event_type
        [
          `INSERT INTO seatrush.outbox (aggregate_type, aggregate_id, event_type, payload)
           VALUES ('booking', 1, 'booking.deleted', '{}'::jsonb)`,
          '23514',
        ],
      ];

      for (const [sql, expectedCode] of invalidCases) {
        await client.query('SAVEPOINT sp_case');
        await assert.rejects(() => client.query(sql), { code: expectedCode });
        await client.query('ROLLBACK TO SAVEPOINT sp_case');
      }

      // Verify partition pruning on audit_log for a single month (2026-11)
      const planRes = await client.query(
        `EXPLAIN (FORMAT JSON)
         SELECT * FROM seatrush.audit_log
         WHERE changed_at >= TIMESTAMPTZ '2026-11-01 00:00:00+00'
           AND changed_at <  TIMESTAMPTZ '2026-12-01 00:00:00+00'`,
      );
      const planText = JSON.stringify(planRes.rows[0]);
      assert.ok(planText.includes('audit_log_2026_11'), 'Expected 2026_11 partition in plan');
      assert.ok(!planText.includes('audit_log_2026_05'), 'Expected non-matching partitions to be pruned');
    });
  });

  test('D5: uq_active_seat rejects duplicate active (event_id, seat_id) while allowing inactive history', async (t) => {
    if (guardSkip(t)) return;

    await withRollback(pool, async (client) => {
      // Find an already-active booking_item on event 12
      const activeRes = await client.query(
        `SELECT event_id, seat_id, price
         FROM seatrush.booking_items
         WHERE event_id = 12 AND is_active = true
         LIMIT 1`,
      );
      const item = activeRes.rows[0];

      const bRes = await client.query(
        `INSERT INTO seatrush.bookings (user_id, event_id, status, total_amount, expires_at)
         VALUES (101, 12, 'pending', $1, now() + INTERVAL '10 minutes')
         RETURNING booking_id`,
        [item.price],
      );
      const dupBookingId = bRes.rows[0].booking_id;

      await client.query('SAVEPOINT sp_active_dup');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO seatrush.booking_items (booking_id, event_id, seat_id, price, is_active)
             VALUES ($1, $2, $3, $4, true)`,
            [dupBookingId, item.event_id, item.seat_id, item.price],
          ),
        { code: '23505' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_active_dup');

      // Inactive item for the same (event_id, seat_id) must be permitted
      const inactiveInsert = await client.query(
        `INSERT INTO seatrush.booking_items (booking_id, event_id, seat_id, price, is_active)
         VALUES ($1, $2, $3, $4, false)
         RETURNING item_id`,
        [dupBookingId, item.event_id, item.seat_id, item.price],
      );
      assert.ok(inactiveInsert.rows[0].item_id);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Triggers (D1, D2, D4, Audit, Outbox)
  // ---------------------------------------------------------------------------
  test('D1 & D2: staff salary update logs salary_history and audit_log; >30% raise fails', async (t) => {
    if (guardSkip(t)) return;

    await withRollback(pool, async (client) => {
      const beforeStaff = await client.query(
        'SELECT salary FROM seatrush.staff WHERE staff_id = 10',
      );
      const oldSalary = Number(beforeStaff.rows[0].salary);
      const validNewSalary = Number((oldSalary * 1.15).toFixed(2));

      await client.query(
        'UPDATE seatrush.staff SET salary = $1 WHERE staff_id = 10',
        [validNewSalary],
      );

      const histRes = await client.query(
        `SELECT old_salary, new_salary
         FROM seatrush.salary_history
         WHERE staff_id = 10
         ORDER BY history_id DESC
         LIMIT 1`,
      );
      assert.equal(Number(histRes.rows[0].old_salary), oldSalary);
      assert.equal(Number(histRes.rows[0].new_salary), validNewSalary);

      const auditRes = await client.query(
        `SELECT operation, old_data->>'salary' AS old_sal, new_data->>'salary' AS new_sal
         FROM seatrush.audit_log
         WHERE table_name = 'staff' AND row_pk = '10' AND operation = 'UPDATE'
         ORDER BY audit_id DESC
         LIMIT 1`,
      );
      assert.equal(auditRes.rows.length, 1);
      assert.equal(Number(auditRes.rows[0].old_sal), oldSalary);
      assert.equal(Number(auditRes.rows[0].new_sal), validNewSalary);

      // D2: >30% single raise must raise check exception 23514
      const excessiveSalary = Number((validNewSalary * 1.5).toFixed(2));
      await assert.rejects(
        () =>
          client.query(
            'UPDATE seatrush.staff SET salary = $1 WHERE staff_id = 10',
            [excessiveSalary],
          ),
        (err) => {
          assert.equal(err.code, '23514');
          assert.match(err.message, /exceeds maximum allowed 30%/i);
          return true;
        },
      );
    });
  });

  test('D4: selling the last seat transitions event to sold_out; cancellation restores on_sale', async (t) => {
    if (guardSkip(t)) return;

    const fx = await createCommittedFixture(pool, { seatCount: 2, userCount: 1 });
    try {
      const [customerId] = fx.customerIds;
      const bRes = await pool.query(
        'SELECT seatrush.book_seats($1, $2, $3) AS booking_id',
        [customerId, fx.eventId, fx.seatIds],
      );
      const bookingId = bRes.rows[0].booking_id;

      // Still on_sale while seats are only held
      let evRes = await pool.query(
        'SELECT status FROM seatrush.events WHERE event_id = $1',
        [fx.eventId],
      );
      assert.equal(evRes.rows[0].status, 'on_sale');

      // Confirming marks all 2 seats sold -> trigger sets event to sold_out
      await pool.query(
        `SELECT seatrush.confirm_booking($1, $2, 'card')`,
        [bookingId, customerId],
      );

      evRes = await pool.query(
        'SELECT status FROM seatrush.events WHERE event_id = $1',
        [fx.eventId],
      );
      assert.equal(evRes.rows[0].status, 'sold_out');

      // Cancelling returns seats to available -> trigger restores event to on_sale
      await pool.query(
        'SELECT seatrush.cancel_booking($1, $2)',
        [bookingId, customerId],
      );

      evRes = await pool.query(
        'SELECT status FROM seatrush.events WHERE event_id = $1',
        [fx.eventId],
      );
      assert.equal(evRes.rows[0].status, 'on_sale');
    } finally {
      await fx.cleanup();
    }
  });

  // ---------------------------------------------------------------------------
  // 4. Booking Lifecycle Functions & Validation
  // ---------------------------------------------------------------------------
  test('T1: book_seats -> confirm_booking -> cancel_booking updates seats, payments, audit_log, and outbox', async (t) => {
    if (guardSkip(t)) return;

    const fx = await createCommittedFixture(pool, { seatCount: 4, userCount: 2 });
    try {
      const [userA, userB] = fx.customerIds;
      const targetSeats = [fx.seatIds[1], fx.seatIds[0]]; // deliberately unsorted input

      const holdRes = await pool.query(
        'SELECT seatrush.book_seats($1, $2, $3) AS booking_id',
        [userA, fx.eventId, targetSeats],
      );
      const bookingId = holdRes.rows[0].booking_id;
      assert.ok(bookingId);

      // Verify seats held, total_amount = vip(2500) + premium(1600) = 4100
      const bookingCheck = await pool.query(
        'SELECT status, total_amount FROM seatrush.bookings WHERE booking_id = $1',
        [bookingId],
      );
      assert.equal(bookingCheck.rows[0].status, 'pending');
      assert.equal(Number(bookingCheck.rows[0].total_amount), 4100);

      // Outbox must already have booking.held WITH both seats in payload
      const heldOutbox = await pool.query(
        `SELECT event_type, payload
         FROM seatrush.outbox
         WHERE aggregate_type = 'booking' AND aggregate_id = $1
         ORDER BY outbox_id ASC`,
        [bookingId],
      );
      assert.equal(heldOutbox.rows.length, 1);
      assert.equal(heldOutbox.rows[0].event_type, 'booking.held');
      assert.equal(heldOutbox.rows[0].payload.seats.length, 2);

      // Non-owner cannot confirm or cancel (FORBIDDEN)
      await assert.rejects(
        () => pool.query(`SELECT seatrush.confirm_booking($1, $2, 'card')`, [bookingId, userB]),
        /FORBIDDEN/,
      );
      await assert.rejects(
        () => pool.query('SELECT seatrush.cancel_booking($1, $2)', [bookingId, userB]),
        /FORBIDDEN/,
      );

      // Owner confirms payment
      const payRes = await pool.query(
        `SELECT seatrush.confirm_booking($1, $2, 'wallet') AS payment_id`,
        [bookingId, userA],
      );
      const paymentId = payRes.rows[0].payment_id;
      assert.ok(paymentId);

      // Paying twice returns INVALID_STATE
      await assert.rejects(
        () => pool.query(`SELECT seatrush.confirm_booking($1, $2, 'wallet')`, [bookingId, userA]),
        /INVALID_STATE/,
      );

      const soldSeats = await pool.query(
        `SELECT status, held_by, held_until
         FROM seatrush.event_seats
         WHERE event_id = $1 AND seat_id = ANY($2::int[])`,
        [fx.eventId, targetSeats],
      );
      for (const row of soldSeats.rows) {
        assert.equal(row.status, 'sold');
        assert.equal(row.held_by, null);
        assert.equal(row.held_until, null);
      }

      // Owner cancels confirmed booking -> payment marked refunded, seats available, items inactive
      await pool.query('SELECT seatrush.cancel_booking($1, $2)', [bookingId, userA]);

      // Cancelling twice fails with INVALID_STATE
      await assert.rejects(
        () => pool.query('SELECT seatrush.cancel_booking($1, $2)', [bookingId, userA]),
        /INVALID_STATE/,
      );

      const refundedPay = await pool.query(
        'SELECT status FROM seatrush.payments WHERE payment_id = $1',
        [paymentId],
      );
      assert.equal(refundedPay.rows[0].status, 'refunded');

      const outboxEvents = await pool.query(
        `SELECT event_type
         FROM seatrush.outbox
         WHERE aggregate_type = 'booking' AND aggregate_id = $1
         ORDER BY outbox_id ASC`,
        [bookingId],
      );
      assert.deepEqual(
        outboxEvents.rows.map((r) => r.event_type),
        ['booking.held', 'booking.confirmed', 'booking.cancelled'],
      );
    } finally {
      await fx.cleanup();
    }
  });

  test('book_seats and book_best_available enforce input bounds and event status', async (t) => {
    if (guardSkip(t)) return;

    const fx = await createCommittedFixture(pool, { seatCount: 8, userCount: 1, eventStatus: 'draft' });
    try {
      const [userId] = fx.customerIds;

      // Draft event -> EVENT_NOT_ON_SALE
      await assert.rejects(
        () => pool.query('SELECT seatrush.book_seats($1, $2, $3)', [userId, fx.eventId, [fx.seatIds[0]]]),
        /EVENT_NOT_ON_SALE/,
      );
      await assert.rejects(
        () => pool.query('SELECT seatrush.book_best_available($1, $2, 2)', [userId, fx.eventId]),
        /EVENT_NOT_ON_SALE/,
      );

      await pool.query(`UPDATE seatrush.events SET status = 'on_sale' WHERE event_id = $1`, [fx.eventId]);

      // Empty array, > 6 seats, duplicate seats, 0 quantity, 7 quantity -> VALIDATION_ERROR
      await assert.rejects(
        () => pool.query('SELECT seatrush.book_seats($1, $2, $3)', [userId, fx.eventId, []]),
        /VALIDATION_ERROR/,
      );
      await assert.rejects(
        () =>
          pool.query('SELECT seatrush.book_seats($1, $2, $3)', [
            userId,
            fx.eventId,
            fx.seatIds.slice(0, 7),
          ]),
        /VALIDATION_ERROR/,
      );
      await assert.rejects(
        () =>
          pool.query('SELECT seatrush.book_seats($1, $2, $3)', [
            userId,
            fx.eventId,
            [fx.seatIds[0], fx.seatIds[0]],
          ]),
        /VALIDATION_ERROR/,
      );
      await assert.rejects(
        () => pool.query('SELECT seatrush.book_best_available($1, $2, 0)', [userId, fx.eventId]),
        /VALIDATION_ERROR/,
      );
      await assert.rejects(
        () => pool.query('SELECT seatrush.book_best_available($1, $2, 7)', [userId, fx.eventId]),
        /VALIDATION_ERROR/,
      );
    } finally {
      await fx.cleanup();
    }
  });

  test('T7: late payment fails with HOLD_EXPIRED and release_expired_holds sweeps seats back to available', async (t) => {
    if (guardSkip(t)) return;

    const fx = await createCommittedFixture(pool, { seatCount: 3, userCount: 2 });
    try {
      const [userA, userB] = fx.customerIds;
      const bRes = await pool.query(
        'SELECT seatrush.book_seats($1, $2, $3) AS booking_id',
        [userA, fx.eventId, [fx.seatIds[0], fx.seatIds[1]]],
      );
      const bookingId = bRes.rows[0].booking_id;

      // Backdate expiry into the past
      await pool.query(
        `UPDATE seatrush.bookings
         SET expires_at = now() - INTERVAL '1 minute'
         WHERE booking_id = $1`,
        [bookingId],
      );
      await pool.query(
        `UPDATE seatrush.event_seats
         SET held_until = now() - INTERVAL '1 minute'
         WHERE event_id = $1 AND seat_id = ANY($2::int[])`,
        [fx.eventId, [fx.seatIds[0], fx.seatIds[1]]],
      );

      // Late payment before sweep must fail with HOLD_EXPIRED
      await assert.rejects(
        () => pool.query(`SELECT seatrush.confirm_booking($1, $2, 'card')`, [bookingId, userA]),
        /HOLD_EXPIRED/,
      );

      // Sweep releases the expired hold
      const sweepRes = await pool.query('SELECT seatrush.release_expired_holds() AS released');
      assert.ok(sweepRes.rows[0].released >= 1);

      // Late payment after sweep also fails with HOLD_EXPIRED
      await assert.rejects(
        () => pool.query(`SELECT seatrush.confirm_booking($1, $2, 'card')`, [bookingId, userA]),
        /HOLD_EXPIRED/,
      );

      const bState = await pool.query(
        'SELECT status FROM seatrush.bookings WHERE booking_id = $1',
        [bookingId],
      );
      assert.equal(bState.rows[0].status, 'expired');

      // User B can now book those exact seats cleanly
      const rebookRes = await pool.query(
        'SELECT seatrush.book_seats($1, $2, $3) AS booking_id',
        [userB, fx.eventId, [fx.seatIds[0], fx.seatIds[1]]],
      );
      assert.ok(rebookRes.rows[0].booking_id);
    } finally {
      await fx.cleanup();
    }
  });

  // ---------------------------------------------------------------------------
  // 5. Concurrency & Contention (T2 & Parallel Sell-Out Race)
  // ---------------------------------------------------------------------------
  test('T2: concurrent book_seats requests for overlapping seats allow exactly 1 winner and 0 partial holds', async (t) => {
    if (guardSkip(t)) return;

    const fx = await createCommittedFixture(pool, { seatCount: 3, userCount: 6 });
    try {
      const targetSeat = fx.seatIds[1];
      const attempts = fx.customerIds.map((uid, idx) => {
        const requested = idx % 2 === 0 ? [fx.seatIds[0], targetSeat] : [targetSeat, fx.seatIds[2]];
        return pool
          .query('SELECT seatrush.book_seats($1, $2, $3) AS booking_id', [
            uid,
            fx.eventId,
            requested,
          ])
          .then((res) => ({ ok: true, bookingId: res.rows[0].booking_id }))
          .catch((err) => ({ ok: false, message: err.message }));
      });

      const results = await Promise.all(attempts);
      const winners = results.filter((r) => r.ok);
      const losers = results.filter((r) => !r.ok);

      assert.equal(winners.length, 1, 'Exactly one overlapping booking must win');
      assert.equal(losers.length, 5, 'All other overlapping bookings must fail');
      for (const l of losers) {
        assert.match(l.message, /SEAT_UNAVAILABLE/);
      }

      // Only the 2 seats of the winning booking may be held; the 3rd seat must remain available
      const seatStates = await pool.query(
        `SELECT status, COUNT(*)::int AS cnt
         FROM seatrush.event_seats
         WHERE event_id = $1
         GROUP BY status
         ORDER BY status`,
        [fx.eventId],
      );
      assert.deepEqual(seatStates.rows, [
        { status: 'available', cnt: 1 },
        { status: 'held', cnt: 2 },
      ]);
    } finally {
      await fx.cleanup();
    }
  });

  test('sell-out contention: 20 concurrent book_best_available clients vs 10 seats -> 10 succeed, 10 conflict, 0 duplicates', async (t) => {
    if (guardSkip(t)) return;

    const fx = await createCommittedFixture(pool, { seatCount: 10, userCount: 20 });
    try {
      const results = await Promise.all(
        fx.customerIds.map((uid) =>
          pool
            .query('SELECT seatrush.book_best_available($1, $2, 1) AS booking_id', [
              uid,
              fx.eventId,
            ])
            .then((res) => ({ ok: true, bookingId: res.rows[0].booking_id }))
            .catch((err) => ({ ok: false, message: err.message })),
        ),
      );

      const successes = results.filter((r) => r.ok);
      const failures = results.filter((r) => !r.ok);

      assert.equal(successes.length, 10);
      assert.equal(failures.length, 10);
      for (const f of failures) {
        assert.match(f.message, /SEAT_UNAVAILABLE/);
      }

      const dupCheck = await pool.query(
        `SELECT seat_id, COUNT(*)::int
         FROM seatrush.booking_items
         WHERE event_id = $1 AND is_active = true
         GROUP BY seat_id
         HAVING COUNT(*) > 1`,
        [fx.eventId],
      );
      assert.equal(dupCheck.rows.length, 0, 'Zero duplicate active seats allowed');
    } finally {
      await fx.cleanup();
    }
  });

  // ---------------------------------------------------------------------------
  // 6. Views & Materialized View
  // ---------------------------------------------------------------------------
  test('all 5 views and mv_daily_sales return expected data and hide sensitive columns', async (t) => {
    if (guardSkip(t)) return;

    // 1. v_event_revenue on seeded Event 12 ("Qawwali Night")
    const revRes = await pool.query(
      `SELECT event_id, title, venue_name, city, total_seats, tickets_sold, seats_held, seats_available, revenue
       FROM seatrush.v_event_revenue
       WHERE event_id = 12`,
    );
    assert.equal(revRes.rows.length, 1);
    assert.equal(revRes.rows[0].title, 'Qawwali Night');
    assert.equal(revRes.rows[0].venue_name, 'Gulberg Arena');
    assert.equal(revRes.rows[0].total_seats, 1000);
    assert.equal(revRes.rows[0].tickets_sold, 580);
    assert.equal(revRes.rows[0].seats_held, 8);
    assert.equal(revRes.rows[0].seats_available, 412);
    assert.ok(Number(revRes.rows[0].revenue) > 0);

    // 2. v_available_seats matches seats_available count for Event 12
    const availRes = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM seatrush.v_available_seats WHERE event_id = 12',
    );
    assert.equal(availRes.rows[0].cnt, 412);

    // 3. v_staff_directory returns 40 rows and omits salary/budget
    const dirRes = await pool.query('SELECT * FROM seatrush.v_staff_directory');
    assert.equal(dirRes.rows.length, 40);
    assert.equal(Object.prototype.hasOwnProperty.call(dirRes.rows[0], 'salary'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(dirRes.rows[0], 'budget'), false);

    // 4. v_org_hierarchy recursively traverses all 40 staff across multiple levels without salary
    const orgRes = await pool.query(
      'SELECT staff_id, level, hierarchy_path FROM seatrush.v_org_hierarchy ORDER BY level ASC, staff_id ASC',
    );
    assert.equal(orgRes.rows.length, 40);
    assert.equal(orgRes.rows[0].level, 1);
    assert.ok(orgRes.rows.some((r) => r.level >= 4 && r.hierarchy_path.includes(' > ')));
    assert.equal(Object.prototype.hasOwnProperty.call(orgRes.rows[0], 'salary'), false);

    // 5. v_booking_details returns booking details without exposing password_hash
    const bdRes = await pool.query(
      'SELECT * FROM seatrush.v_booking_details WHERE event_id = 12 LIMIT 1',
    );
    assert.equal(bdRes.rows.length, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(bdRes.rows[0], 'password_hash'), false);
    assert.equal(Array.isArray(bdRes.rows[0].seats), true);
    assert.equal(bdRes.rows[0].seats.length, 2);

    // 6. mv_daily_sales is populated and supports CONCURRENT refresh
    await pool.query('REFRESH MATERIALIZED VIEW CONCURRENTLY seatrush.mv_daily_sales');
    const mvRes = await pool.query(
      'SELECT COUNT(*)::int AS cnt, COALESCE(SUM(tickets_sold), 0)::int AS sold FROM seatrush.mv_daily_sales',
    );
    assert.ok(mvRes.rows[0].cnt > 0);
    assert.equal(mvRes.rows[0].sold, 86000);
  });

  // ---------------------------------------------------------------------------
  // 7. Least-Privilege Roles (docs/SECURITY.md & Test Plan D3)
  // ---------------------------------------------------------------------------
  test('D3 & SECURITY.md: least-privilege database roles enforce exact table, view, and function permissions', async (t) => {
    if (guardSkip(t)) return;

    // 1. seatrush_analyst: can read reporting views & mv_daily_sales; CANNOT read payments, users, or staff
    await withRollback(pool, async (client) => {
      await client.query('SET LOCAL ROLE seatrush_analyst');

      const sales = await client.query('SELECT COUNT(*)::int AS cnt FROM seatrush.mv_daily_sales');
      assert.ok(sales.rows[0].cnt > 0);

      const rev = await client.query('SELECT COUNT(*)::int AS cnt FROM seatrush.v_event_revenue');
      assert.equal(rev.rows[0].cnt, 150);

      const dir = await client.query('SELECT COUNT(*)::int AS cnt FROM seatrush.v_staff_directory');
      assert.equal(dir.rows[0].cnt, 40);

      for (const forbiddenSql of [
        'SELECT * FROM seatrush.payments LIMIT 1',
        'SELECT * FROM seatrush.users LIMIT 1',
        'SELECT * FROM seatrush.staff LIMIT 1',
        'SELECT seatrush.release_expired_holds()',
      ]) {
        await client.query('SAVEPOINT sp_analyst');
        await assert.rejects(() => client.query(forbiddenSql), { code: '42501' });
        await client.query('ROLLBACK TO SAVEPOINT sp_analyst');
      }
    });

    // 2. seatrush_boxoffice: can read v_booking_details; CANNOT modify bookings or read payments/users
    await withRollback(pool, async (client) => {
      await client.query('SET LOCAL ROLE seatrush_boxoffice');

      const details = await client.query('SELECT booking_id FROM seatrush.v_booking_details LIMIT 3');
      assert.equal(details.rows.length, 3);

      for (const forbiddenSql of [
        `UPDATE seatrush.bookings SET status = 'cancelled' WHERE booking_id = 1`,
        'SELECT seatrush.cancel_booking(1, 101)',
        'SELECT * FROM seatrush.payments LIMIT 1',
        'SELECT * FROM seatrush.users LIMIT 1',
      ]) {
        await client.query('SAVEPOINT sp_boxoffice');
        await assert.rejects(() => client.query(forbiddenSql), { code: '42501' });
        await client.query('ROLLBACK TO SAVEPOINT sp_boxoffice');
      }
    });

    // 3. seatrush_organizer: can read v_event_revenue (scoped when GUC set); CANNOT read payments/users/bookings
    await withRollback(pool, async (client) => {
      await client.query('SET LOCAL ROLE seatrush_organizer');
      await client.query(`SET LOCAL seatrush.organizer_id = '2'`);

      const ownEvents = await client.query(
        'SELECT DISTINCT organizer_id FROM seatrush.v_event_revenue',
      );
      assert.deepEqual(ownEvents.rows, [{ organizer_id: 2 }]);

      for (const forbiddenSql of [
        'SELECT * FROM seatrush.payments LIMIT 1',
        'SELECT * FROM seatrush.users LIMIT 1',
        'SELECT * FROM seatrush.bookings LIMIT 1',
      ]) {
        await client.query('SAVEPOINT sp_org');
        await assert.rejects(() => client.query(forbiddenSql), { code: '42501' });
        await client.query('ROLLBACK TO SAVEPOINT sp_org');
      }
    });

    // 4. seatrush_app: can read event_seats and execute booking functions;
    //    CANNOT directly UPDATE event_seats, modify audit_log, or run DDL
    await withRollback(pool, async (client) => {
      await client.query('SET LOCAL ROLE seatrush_app');

      const avail = await client.query(
        `SELECT seat_id
         FROM seatrush.event_seats
         WHERE event_id = 12 AND status = 'available'
         ORDER BY seat_id ASC
         LIMIT 1`,
      );
      const seatId = avail.rows[0].seat_id;

      // Direct UPDATE on event_seats.status must be denied
      await client.query('SAVEPOINT sp_app_direct');
      await assert.rejects(
        () =>
          client.query(
            `UPDATE seatrush.event_seats SET status = 'sold' WHERE event_id = 12 AND seat_id = $1`,
            [seatId],
          ),
        { code: '42501' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_app_direct');

      // Direct DELETE on audit_log and DDL in schema seatrush must be denied
      await client.query('SAVEPOINT sp_app_audit');
      await assert.rejects(
        () => client.query('DELETE FROM seatrush.audit_log'),
        { code: '42501' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_app_audit');

      await client.query('SAVEPOINT sp_app_ddl');
      await assert.rejects(
        () => client.query('CREATE TABLE seatrush.unauthorised_tbl (id int)'),
        { code: '42501' },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_app_ddl');

      // Booking via SECURITY DEFINER function succeeds for seatrush_app!
      const bookRes = await client.query(
        'SELECT seatrush.book_seats(101, 12, ARRAY[$1]::int[]) AS booking_id',
        [seatId],
      );
      assert.ok(bookRes.rows[0].booking_id);
    });
  });

  // ---------------------------------------------------------------------------
  // 8. Seed Volumes & Global Consistency Verification (docs/LOAD_TEST_PLAN.md)
  // ---------------------------------------------------------------------------
  test('seed data matches planned volumes and passes all LOAD_TEST_PLAN.md consistency checks', async (t) => {
    if (guardSkip(t)) return;

    const volRes = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM seatrush.venues) AS venues,
        (SELECT COUNT(*)::int FROM seatrush.seats) AS seats,
        (SELECT COUNT(*)::int FROM seatrush.events) AS events,
        (SELECT COUNT(*)::int FROM seatrush.event_seats) AS event_seats,
        (SELECT COUNT(*)::int FROM seatrush.users) AS users,
        (SELECT COUNT(*)::int FROM seatrush.bookings) AS bookings,
        (SELECT COUNT(*)::int FROM seatrush.booking_items) AS booking_items,
        (SELECT COUNT(*)::int FROM seatrush.payments) AS payments,
        (SELECT COUNT(*)::int FROM seatrush.departments) AS departments,
        (SELECT COUNT(*)::int FROM seatrush.staff) AS staff
    `);
    assert.deepEqual(volRes.rows[0], {
      venues: 12,
      seats: 12000,
      events: 150,
      event_seats: 150000,
      users: 5000,
      bookings: 50000,
      booking_items: 100000,
      payments: 45000,
      departments: 6,
      staff: 40,
    });

    const consistency = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM (
          SELECT event_id, seat_id FROM seatrush.booking_items WHERE is_active GROUP BY 1, 2 HAVING COUNT(*) > 1
        ) dup) AS duplicate_active_seats,
        (SELECT COUNT(*)::int FROM seatrush.bookings b
          LEFT JOIN seatrush.booking_items i USING (booking_id)
          WHERE i.item_id IS NULL) AS orphan_bookings,
        (SELECT COUNT(*)::int FROM seatrush.event_seats es
          LEFT JOIN seatrush.booking_items i
            ON i.event_id = es.event_id AND i.seat_id = es.seat_id AND i.is_active
          WHERE es.status IN ('held', 'sold') AND i.item_id IS NULL) AS held_or_sold_without_item,
        (SELECT COUNT(*)::int FROM seatrush.booking_items i
          JOIN seatrush.event_seats es
            ON es.event_id = i.event_id AND es.seat_id = i.seat_id
          WHERE i.is_active AND es.status = 'available') AS active_item_with_available_seat,
        (SELECT COUNT(*)::int FROM seatrush.outbox WHERE processed_at IS NULL) AS outbox_backlog
    `);

    assert.deepEqual(consistency.rows[0], {
      duplicate_active_seats: 0,
      orphan_bookings: 0,
      held_or_sold_without_item: 0,
      active_item_with_available_seat: 0,
      outbox_backlog: 0,
    });
  });
});
