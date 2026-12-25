'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');

const SQL_DIR = path.join(__dirname, '..', '..', 'db', 'postgres');
const SQL_FILES = ['schema.sql', 'functions.sql', 'triggers.sql', 'views.sql', 'roles.sql', 'seed.sql'];
const REQUIRE_DB = process.env.SEATRUSH_REQUIRE_DB === '1';
const readSql = (f) => fs.readFileSync(path.join(SQL_DIR, f), 'utf8');

function pgOpts() {
  const e = process.env;
  const pick = (...ks) => ks.map((k) => e[k]).find(Boolean);
  return {
    host: pick('SEATRUSH_TEST_PG_HOST', 'PG_HOST', 'PGHOST') || 'localhost',
    port: Number(pick('SEATRUSH_TEST_PG_PORT', 'PG_PORT', 'PGPORT') || 5432),
    user: pick('SEATRUSH_TEST_PG_USER', 'PGUSER', 'PG_USER') || 'postgres',
    password: e.SEATRUSH_TEST_PG_PASSWORD ?? e.PGPASSWORD ?? e.PG_PASSWORD,
    database: pick('SEATRUSH_TEST_PG_DATABASE', 'PGDATABASE', 'PG_DATABASE') || 'seatrush',
    options: '-c search_path=seatrush,public',
    max: 25,
  };
}

describe('PostgreSQL database layer', () => {
  let pool = null;
  let dbReady = false;
  const q = (sql, p) => pool.query(sql, p);
  const q1 = async (sql, p) => (await pool.query(sql, p)).rows[0];
  const rej = (sql, p, re) => assert.rejects(() => q(sql, p), re);
  const tryQ = (sql, p) => q(sql, p).then(() => null, (e) => e.message);
  const dbTest = (name, fn) => test(name, async (t) => (dbReady ? fn() : t.skip('PostgreSQL unreachable')));
  const counts = (ns) => q1(`SELECT ${ns.map((n) => `(SELECT COUNT(*)::int FROM seatrush.${n}) ${n}`).join(',')}`);

  async function inTx(fn) {
    const c = await pool.connect();
    try { await c.query('BEGIN'); return await fn(c); }
    finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  }

  async function txErr(c, sql, params, match) {
    const [vals, exp] = match === undefined ? [[], params] : [params, match];
    await c.query('SAVEPOINT sp');
    try { await assert.rejects(() => c.query(sql, vals), exp); }
    finally { await c.query('ROLLBACK TO SAVEPOINT sp'); }
  }

  async function badSql(c, list) {
    for (const [sql, code] of list) await txErr(c, sql, { code });
  }

  async function withFx({ seats = 10, users = 4, status = 'on_sale' }, fn) {
    const tag = `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const uids = Array.from({ length: users }, (_, i) => 4001 + i);
    const fx = await q1(
      `WITH v AS (INSERT INTO venues (name,city,capacity) VALUES ($1,'Lahore',$2) RETURNING venue_id),
       s AS (INSERT INTO seats (venue_id,section,row_label,seat_number,tier)
         SELECT (SELECT venue_id FROM v),'A','R',g,CASE WHEN g=1 THEN 'vip' WHEN g<=3 THEN 'premium' ELSE 'standard' END
         FROM generate_series(1,$2::int) g ORDER BY g RETURNING seat_id,tier),
       e AS (INSERT INTO events (venue_id,organizer_id,title,category,starts_at,status,base_price)
         VALUES ((SELECT venue_id FROM v),2,$1,'music',now()+INTERVAL '30d',$3,1000) RETURNING event_id),
       es AS (INSERT INTO event_seats (event_id,seat_id,price,status)
         SELECT (SELECT event_id FROM e),seat_id,CASE tier WHEN 'vip' THEN 2500 WHEN 'premium' THEN 1600 ELSE 1000 END,'available' FROM s)
       SELECT (SELECT venue_id FROM v) vid,(SELECT event_id FROM e) eid,(SELECT array_agg(seat_id ORDER BY seat_id) FROM s) sids`,
      [tag, seats, status],
    );
    try { await fn({ ...fx, uids }); }
    finally {
      await q(
        `WITH b AS (SELECT booking_id FROM bookings WHERE event_id=$1),
         dp AS (DELETE FROM payments WHERE booking_id IN (SELECT booking_id FROM b) RETURNING payment_id::text pk),
         do_ AS (DELETE FROM outbox WHERE aggregate_type='booking' AND aggregate_id IN (SELECT booking_id FROM b)),
         db AS (DELETE FROM bookings WHERE booking_id IN (SELECT booking_id FROM b) RETURNING booking_id::text pk)
         DELETE FROM audit_log WHERE (table_name='bookings' AND row_pk IN (SELECT pk FROM db)) OR (table_name='payments' AND row_pk IN (SELECT pk FROM dp))`,
        [fx.eid],
      );
      await q('DELETE FROM events WHERE event_id=$1', [fx.eid]);
      await q('DELETE FROM venues WHERE venue_id=$1', [fx.vid]);
    }
  }

  before(async () => {
    const opts = pgOpts();
    let cand = new Pool(opts);
    try {
      const { rows } = await cand.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user');
      if (!rows[0]?.rolsuper && !process.env.SEATRUSH_TEST_PG_USER && !process.env.PGUSER && opts.user !== 'postgres') {
        const adm = new Pool({ ...opts, user: 'postgres', password: undefined });
        try { await adm.query('SELECT 1'); await cand.end(); cand = adm; } catch { await adm.end().catch(() => {}); }
      }
      pool = cand;
      dbReady = true;
    } catch (err) {
      await cand.end().catch(() => {});
      if (REQUIRE_DB) throw new Error(`PostgreSQL unreachable: ${err.message}`);
      return;
    }
    if (!(await q1(`SELECT to_regclass('seatrush.venues') r`)).r || !(await q1('SELECT COUNT(*)::int c FROM seatrush.venues')).c) {
      for (const f of SQL_FILES) await q(readSql(f));
    }
  });

  after(async () => { if (pool) await pool.end(); });

  dbTest('idempotency: all 6 SQL scripts re-run cleanly', async () => {
    for (const f of SQL_FILES) await q(readSql(f));
    assert.deepEqual(await counts(['venues', 'events', 'users', 'departments', 'staff']),
      { venues: 12, events: 150, users: 5000, departments: 6, staff: 40 });
  });

  dbTest('schema: 14 tables, monthly audit_log partitions, and required indexes', async () => {
    const tbls = await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='seatrush' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY c.relname`);
    assert.deepEqual(tbls.rows.map((r) => r.relname), [
      'audit_log', 'booking_items', 'bookings', 'departments', 'event_seats', 'events',
      'organizer_logins', 'outbox', 'payments', 'salary_history', 'seats', 'staff', 'users', 'venues',
    ]);
    assert.ok((await q1(`SELECT COUNT(*)::int c FROM pg_inherits i JOIN pg_class p ON p.oid=i.inhparent
      JOIN pg_namespace n ON n.oid=p.relnamespace WHERE n.nspname='seatrush' AND p.relname='audit_log'`)).c >= 25);
    const idxs = new Set((await q(`SELECT indexname FROM pg_indexes WHERE schemaname='seatrush'`)).rows.map((r) => r.indexname));
    for (const idx of [
      'uq_active_seat', 'uq_users_email_lower', 'idx_event_seats_event_status', 'idx_bookings_user_created',
      'idx_bookings_event_status', 'idx_booking_items_booking', 'idx_payments_booking', 'idx_staff_dept',
      'idx_staff_manager', 'idx_outbox_unprocessed', 'idx_events_status_starts',
    ]) assert.ok(idxs.has(idx), idx);
  });

  dbTest('constraints: users reject invalid roles and duplicate emails', () =>
    inTx((c) => badSql(c, [
      [`INSERT INTO users (email,password_hash,full_name,role) VALUES ('b@t.io','h','B','root')`, '23514'],
      [`INSERT INTO users (email,password_hash,full_name) VALUES ('AYESHA@EXAMPLE.COM','h','D')`, '23505'],
    ])));

  dbTest('constraints: venues, seats, and events enforce checks and organizer role', () =>
    inTx((c) => badSql(c, [
      [`INSERT INTO venues (name,city,capacity) VALUES ('Z','Lahore',0)`, '23514'],
      [`INSERT INTO seats (venue_id,section,row_label,seat_number,tier) VALUES (3,'Z','Z',1,'gold')`, '23514'],
      [`INSERT INTO seats (venue_id,section,row_label,seat_number,tier) VALUES (3,'A','A',1,'vip')`, '23505'],
      [`INSERT INTO events (venue_id,organizer_id,title,category,starts_at,base_price) VALUES (3,101,'E','music',now(),100)`, '23514'],
      [`UPDATE users SET role='customer' WHERE user_id=2`, '23514'],
    ])));

  dbTest('constraints: staff, bookings, payments, outbox, geo and partition pruning', () =>
    inTx(async (c) => {
      await badSql(c, [
        [`INSERT INTO departments (dept_name,budget) VALUES ('Bad',-1)`, '23514'],
        [`INSERT INTO departments (dept_name) VALUES ('Engineering')`, '23505'],
        [`INSERT INTO staff (first_name,last_name,email,dept_id,salary) VALUES ('Z','P','z@t.io',2,0)`, '23514'],
        [`UPDATE staff SET manager_id=staff_id WHERE staff_id=1`, '23514'],
        [`INSERT INTO venues (name,city,capacity,lat,lng) VALUES ('G','Lahore',10,95,74)`, '23514'],
        [`INSERT INTO events (venue_id,organizer_id,title,category,starts_at,status,base_price) VALUES (3,2,'B','music',now(),'archived',1)`, '23514'],
        [`UPDATE event_seats SET status='reserved' WHERE event_id=12 AND seat_id=2001`, '23514'],
        [`INSERT INTO bookings (user_id,event_id,status,total_amount,expires_at) VALUES (101,12,'paid',100,now())`, '23514'],
        [`INSERT INTO booking_items (booking_id,event_id,seat_id,price,is_active) VALUES (1,12,50,100,false)`, '23503'],
        [`INSERT INTO payments (booking_id,amount,method,status) VALUES (1,100,'crypto','succeeded')`, '23514'],
        [`INSERT INTO payments (booking_id,amount,method,status) VALUES (1,100,'card','settled')`, '23514'],
        [`INSERT INTO outbox (aggregate_type,aggregate_id,event_type,payload) VALUES ('booking',1,'booking.deleted','{}')`, '23514'],
      ]);
      const plan = JSON.stringify((await c.query(`EXPLAIN (FORMAT JSON) SELECT * FROM audit_log WHERE changed_at>='2026-11-01Z' AND changed_at<'2026-12-01Z'`)).rows[0]);
      assert.ok(plan.includes('audit_log_2026_11') && !plan.includes('audit_log_2026_05'));
    }));

  dbTest('D5: uq_active_seat blocks duplicate active seat and allows inactive history', () =>
    inTx(async (c) => {
      const it = (await c.query('SELECT event_id,seat_id,price FROM booking_items WHERE event_id=12 AND is_active LIMIT 1')).rows[0];
      const bid = (await c.query(`INSERT INTO bookings (user_id,event_id,total_amount,expires_at) VALUES (101,12,$1,now()+INTERVAL '5m') RETURNING booking_id`, [it.price])).rows[0].booking_id;
      const ins = 'INSERT INTO booking_items (booking_id,event_id,seat_id,price,is_active) VALUES ($1,$2,$3,$4,$5)';
      await txErr(c, ins, [bid, it.event_id, it.seat_id, it.price, true], { code: '23505' });
      assert.equal((await c.query(ins, [bid, it.event_id, it.seat_id, it.price, false])).rowCount, 1);
    }));

  dbTest('D1 & D2: salary update logs history + audit; >30% raise fails', () =>
    inTx(async (c) => {
      const oldS = Number((await c.query('SELECT salary FROM staff WHERE staff_id=10')).rows[0].salary);
      const newS = Number((oldS * 1.15).toFixed(2));
      await c.query('UPDATE staff SET salary=$1 WHERE staff_id=10', [newS]);
      const h = (await c.query('SELECT old_salary o,new_salary n FROM salary_history WHERE staff_id=10 ORDER BY history_id DESC LIMIT 1')).rows[0];
      const a = (await c.query(`SELECT old_data->>'salary' o,new_data->>'salary' n FROM audit_log WHERE table_name='staff' AND row_pk='10' AND operation='UPDATE' ORDER BY audit_id DESC LIMIT 1`)).rows[0];
      assert.deepEqual([Number(h.o), Number(h.n), Number(a.o), Number(a.n)], [oldS, newS, oldS, newS]);
      await txErr(c, 'UPDATE staff SET salary=$1 WHERE staff_id=10', [Number((newS * 1.5).toFixed(2))],
        (e) => e.code === '23514' && /30%/i.test(e.message));
    }));

  dbTest('D4: selling last seat marks event sold_out; cancelling restores on_sale', () =>
    withFx({ seats: 2, users: 1 }, async ({ eid, sids, uids: [uid] }) => {
      const { bid } = await q1('SELECT book_seats($1,$2,$3) bid', [uid, eid, sids]);
      const st = async () => (await q1('SELECT status FROM events WHERE event_id=$1', [eid])).status;
      assert.equal(await st(), 'on_sale');
      await q(`SELECT confirm_booking($1,$2,'card')`, [bid, uid]);
      assert.equal(await st(), 'sold_out');
      await q('SELECT cancel_booking($1,$2)', [bid, uid]);
      assert.equal(await st(), 'on_sale');
    }));

  dbTest('T1: book_seats -> confirm_booking -> cancel_booking lifecycle and outbox', () =>
    withFx({ seats: 4, users: 2 }, async ({ eid, sids, uids: [uA, uB] }) => {
      const target = [sids[1], sids[0]];
      const { bid } = await q1('SELECT book_seats($1,$2,$3) bid', [uA, eid, target]);
      const b = await q1('SELECT status,total_amount FROM bookings WHERE booking_id=$1', [bid]);
      assert.deepEqual([b.status, Number(b.total_amount)], ['pending', 4100]);
      const ob = await q1(`SELECT event_type,payload FROM outbox WHERE aggregate_type='booking' AND aggregate_id=$1`, [bid]);
      assert.deepEqual([ob.event_type, ob.payload.seats.length], ['booking.held', 2]);

      await rej(`SELECT confirm_booking($1,$2,'card')`, [bid, uB], /FORBIDDEN/);
      await rej('SELECT cancel_booking($1,$2)', [bid, uB], /FORBIDDEN/);
      const { pid } = await q1(`SELECT confirm_booking($1,$2,'wallet') pid`, [bid, uA]);
      await rej(`SELECT confirm_booking($1,$2,'wallet')`, [bid, uA], /INVALID_STATE/);
      for (const r of (await q('SELECT status,held_by,held_until FROM event_seats WHERE event_id=$1 AND seat_id=ANY($2::int[])', [eid, target])).rows) {
        assert.deepEqual(r, { status: 'sold', held_by: null, held_until: null });
      }
      await q('SELECT cancel_booking($1,$2)', [bid, uA]);
      await rej('SELECT cancel_booking($1,$2)', [bid, uA], /INVALID_STATE/);
      assert.equal((await q1('SELECT status FROM payments WHERE payment_id=$1', [pid])).status, 'refunded');
      assert.deepEqual((await q(`SELECT event_type FROM outbox WHERE aggregate_type='booking' AND aggregate_id=$1 ORDER BY outbox_id`, [bid])).rows.map((r) => r.event_type),
        ['booking.held', 'booking.confirmed', 'booking.cancelled']);
    }));

  dbTest('T6: book_seats and book_best_available enforce bounds and event status', () =>
    withFx({ seats: 8, users: 1, status: 'draft' }, async ({ eid, sids, uids: [uid] }) => {
      await rej('SELECT book_seats($1,$2,$3)', [uid, eid, [sids[0]]], /EVENT_NOT_ON_SALE/);
      await rej('SELECT book_best_available($1,$2,2)', [uid, eid], /EVENT_NOT_ON_SALE/);
      await q(`UPDATE events SET status='on_sale' WHERE event_id=$1`, [eid]);
      for (const [sql, args] of [
        ['SELECT book_seats($1,$2,$3)', [uid, eid, []]],
        ['SELECT book_seats($1,$2,$3)', [uid, eid, sids.slice(0, 7)]],
        ['SELECT book_seats($1,$2,$3)', [uid, eid, [sids[0], sids[0]]]],
        ['SELECT book_best_available($1,$2,0)', [uid, eid]],
        ['SELECT book_best_available($1,$2,7)', [uid, eid]],
      ]) await rej(sql, args, /VALIDATION_ERROR/);
    }));

  dbTest('T7: late payment fails with HOLD_EXPIRED and release_expired_holds frees seats', () =>
    withFx({ seats: 3, users: 2 }, async ({ eid, sids, uids: [uA, uB] }) => {
      const pair = [sids[0], sids[1]];
      const { bid } = await q1('SELECT book_seats($1,$2,$3) bid', [uA, eid, pair]);
      await q(`UPDATE bookings SET expires_at=now()-INTERVAL '1m' WHERE booking_id=$1`, [bid]);
      await q(`UPDATE event_seats SET held_until=now()-INTERVAL '1m' WHERE event_id=$1 AND seat_id=ANY($2::int[])`, [eid, pair]);
      await rej(`SELECT confirm_booking($1,$2,'card')`, [bid, uA], /HOLD_EXPIRED/);
      assert.ok((await q1('SELECT release_expired_holds() r')).r >= 1);
      await rej(`SELECT confirm_booking($1,$2,'card')`, [bid, uA], /HOLD_EXPIRED/);
      assert.equal((await q1('SELECT status FROM bookings WHERE booking_id=$1', [bid])).status, 'expired');
      assert.ok((await q1('SELECT book_seats($1,$2,$3) bid', [uB, eid, pair])).bid);
    }));

  dbTest('T2: concurrent overlapping book_seats yields 1 winner and 0 partial holds', () =>
    withFx({ seats: 3, users: 6 }, async ({ eid, sids, uids }) => {
      const errs = (await Promise.all(uids.map((u, i) =>
        tryQ('SELECT book_seats($1,$2,$3)', [u, eid, i % 2 === 0 ? [sids[0], sids[1]] : [sids[1], sids[2]]])))).filter(Boolean);
      assert.equal(errs.length, 5);
      for (const m of errs) assert.match(m, /SEAT_UNAVAILABLE/);
      assert.deepEqual((await q('SELECT status,COUNT(*)::int cnt FROM event_seats WHERE event_id=$1 GROUP BY status ORDER BY status', [eid])).rows,
        [{ status: 'available', cnt: 1 }, { status: 'held', cnt: 2 }]);
    }));

  dbTest('T3: 20 concurrent book_best_available vs 10 seats -> 10 win, 10 fail, 0 duplicates', () =>
    withFx({ seats: 10, users: 20 }, async ({ eid, uids }) => {
      const errs = (await Promise.all(uids.map((u) => tryQ('SELECT book_best_available($1,$2,1)', [u, eid])))).filter(Boolean);
      assert.equal(errs.length, 10);
      for (const m of errs) assert.match(m, /SEAT_UNAVAILABLE/);
      assert.equal((await q('SELECT seat_id FROM booking_items WHERE event_id=$1 AND is_active GROUP BY seat_id HAVING COUNT(*)>1', [eid])).rowCount, 0);
    }));

  dbTest('views: all 5 views and mv_daily_sales return accurate data without sensitive fields', async () => {
    const rev = await q1('SELECT title,venue_name,total_seats,tickets_sold,seats_held,seats_available,revenue FROM v_event_revenue WHERE event_id=12');
    assert.deepEqual([rev.title, rev.venue_name, rev.total_seats, rev.tickets_sold, rev.seats_held, rev.seats_available],
      ['Qawwali Night', 'Gulberg Arena', 1000, 580, 8, 412]);
    assert.ok(Number(rev.revenue) > 0);
    assert.equal((await q1('SELECT COUNT(*)::int c FROM v_available_seats WHERE event_id=12')).c, 412);
    const dir = (await q('SELECT * FROM v_staff_directory')).rows;
    assert.ok(dir.length === 40 && !('salary' in dir[0]) && !('budget' in dir[0]));
    const org = (await q('SELECT level,hierarchy_path FROM v_org_hierarchy ORDER BY level,staff_id')).rows;
    assert.ok(org.length === 40 && org[0].level === 1 && org.some((r) => r.level >= 4 && r.hierarchy_path.includes(' > ')) && !('salary' in org[0]));
    const bd = await q1('SELECT * FROM v_booking_details WHERE event_id=12 LIMIT 1');
    assert.ok(!('password_hash' in bd) && bd.seats.length === 2);
    await q('REFRESH MATERIALIZED VIEW CONCURRENTLY mv_daily_sales');
    const mv = await q1('SELECT COUNT(*)::int c,COALESCE(SUM(tickets_sold),0)::int sold FROM mv_daily_sales');
    assert.ok(mv.c > 0 && mv.sold === 86000);
  });

  dbTest('D3 & SECURITY.md: least-privilege database roles enforce exact permissions', async () => {
    for (const [role, guc, allowed, denied] of [
      ['seatrush_analyst', null,
        [['SELECT COUNT(*)::int c FROM mv_daily_sales', (r) => r.c > 0],
         ['SELECT COUNT(*)::int c FROM v_event_revenue', (r) => r.c === 150],
         ['SELECT COUNT(*)::int c FROM v_staff_directory', (r) => r.c === 40]],
        ['SELECT * FROM payments', 'SELECT * FROM users', 'SELECT * FROM staff', 'SELECT release_expired_holds()']],
      ['seatrush_boxoffice', null,
        [['SELECT COUNT(*)::int c FROM (SELECT 1 FROM v_booking_details LIMIT 3) t', (r) => r.c === 3]],
        [`UPDATE bookings SET status='cancelled' WHERE booking_id=1`, 'SELECT cancel_booking(1,101)', 'SELECT * FROM payments', 'SELECT * FROM users']],
      ['seatrush_organizer', `INSERT INTO organizer_logins (login_role, organizer_id) VALUES (session_user, 2)`,
        [['SELECT ARRAY_AGG(DISTINCT organizer_id) ids FROM v_event_revenue', (r) => r.ids.length === 1 && r.ids[0] === 2]],
        ['SELECT * FROM payments', 'SELECT * FROM users', 'SELECT * FROM bookings']],
    ]) {
      await inTx(async (c) => {
        if (guc) await c.query(guc); // setup as the connecting superuser (maps this login to organizer 2)
        await c.query(`SET LOCAL ROLE ${role}`);
        for (const [sql, ok] of allowed) assert.ok(ok((await c.query(sql)).rows[0]));
        for (const sql of denied) await txErr(c, sql, { code: '42501' });
      });
    }
    await inTx(async (c) => {
      await c.query('SET LOCAL ROLE seatrush_app');
      const sid = (await c.query(`SELECT seat_id FROM event_seats WHERE event_id=12 AND status='available' ORDER BY seat_id LIMIT 1`)).rows[0].seat_id;
      await txErr(c, `UPDATE event_seats SET status='sold' WHERE event_id=12 AND seat_id=$1`, [sid], { code: '42501' });
      await txErr(c, 'DELETE FROM audit_log', { code: '42501' });
      await txErr(c, 'CREATE TABLE seatrush.unauthorised_tbl (id int)', { code: '42501' });
      assert.ok((await c.query('SELECT book_seats(101,12,ARRAY[$1]::int[]) bid', [sid])).rows[0].bid);
    });
  });

  dbTest('seed: planned volumes and LOAD_TEST_PLAN.md consistency invariants hold', async () => {
    assert.deepEqual(
      await counts(['venues', 'seats', 'events', 'event_seats', 'users', 'bookings', 'booking_items', 'payments', 'departments', 'staff']),
      { venues: 12, seats: 12000, events: 150, event_seats: 150000, users: 5000, bookings: 50000, booking_items: 100000, payments: 45000, departments: 6, staff: 40 },
    );
    assert.deepEqual(
      await q1(`SELECT
        (SELECT COUNT(*)::int FROM (SELECT 1 FROM booking_items WHERE is_active GROUP BY event_id,seat_id HAVING COUNT(*)>1) d) dup,
        (SELECT COUNT(*)::int FROM bookings b LEFT JOIN booking_items i USING (booking_id) WHERE i.item_id IS NULL) orp,
        (SELECT COUNT(*)::int FROM event_seats es LEFT JOIN booking_items i ON i.event_id=es.event_id AND i.seat_id=es.seat_id AND i.is_active WHERE es.status IN ('held','sold') AND i.item_id IS NULL) unl,
        (SELECT COUNT(*)::int FROM booking_items i JOIN event_seats es USING (event_id,seat_id) WHERE i.is_active AND es.status='available') act,
        (SELECT COUNT(*)::int FROM outbox WHERE processed_at IS NULL) bkl`),
      { dup: 0, orp: 0, unl: 0, act: 0, bkl: 0 },
    );
  });
});
