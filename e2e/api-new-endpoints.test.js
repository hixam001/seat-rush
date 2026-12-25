'use strict';

/**
 * New read endpoints against the real stack (e2e/harness.js): the app runs as
 * node src/app.js and connects to PostgreSQL as the least-privilege role seatrush_app.
 *   GET /bookings · GET /organizer/events · GET /admin/staff · GET /admin/reports/daily-sales
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startStack } = require('./harness');

describe('e2e: my bookings, my events, staff directory, daily sales', { concurrency: false }, () => {
  let s;
  const st = {};

  const expectError = (res, status, code) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.code, code);
  };

  before(async () => {
    s = await startStack();
    st.cust = await s.user('customer');
    st.other = await s.user('customer');
    st.orgA = await s.user('organizer');
    st.orgB = await s.user('organizer');
    st.box = await s.user('box_office');
    st.admin = await s.user('admin');
    st.eventA = (await s.event({ title: 'Mine Gala', organizerId: st.orgA.userId, seats: 8 })).eventId;
    st.eventB = (await s.event({ title: 'Theirs Mela', organizerId: st.orgB.userId, seats: 4 })).eventId;

    // Customer: one confirmed booking (2 seats) then one pending hold (1 seat); other customer: one hold.
    const paid = await s.http('POST', '/bookings', { token: st.cust.token, body: { eventId: st.eventA, quantity: 2 } });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    st.paid = paid.body.bookingId;
    const pay = await s.http('POST', `/bookings/${st.paid}/pay`, { token: st.cust.token, body: { method: 'card' } });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    const hold = await s.http('POST', '/bookings', { token: st.cust.token, body: { eventId: st.eventA, quantity: 1 } });
    assert.equal(hold.status, 201);
    st.hold = hold.body.bookingId;
    const theirs = await s.http('POST', '/bookings', { token: st.other.token, body: { eventId: st.eventB, quantity: 1 } });
    assert.equal(theirs.status, 201);

    st.boss = (await s.staff({ firstName: 'Sara', lastName: 'Boss' })).staffId;
    st.mid = (await s.staff({ firstName: 'Omar', lastName: 'Mid', managerId: st.boss })).staffId;
    st.leaf = (await s.staff({ firstName: 'Zoya', lastName: 'Leaf', managerId: st.mid })).staffId;
    await s.refreshDailySales();
    st.today = (await s.admin.query("SELECT ((now() AT TIME ZONE 'UTC')::date)::text d")).rows[0].d;
  });

  after(async () => {
    if (s) await s.stop();
  });

  test('the app is connected as seatrush_app, which is not a superuser and cannot write staff', async () => {
    const { rows } = await s.admin.query(
      'SELECT DISTINCT usename FROM pg_stat_activity WHERE datname = $1 AND usename <> $2', [s.env.PG_DATABASE, 'postgres']);
    assert.ok(rows.some((r) => r.usename === 'seatrush_app'), JSON.stringify(rows));
    const { rows: [r] } = await s.admin.query(`SELECT rolsuper,
      has_table_privilege('seatrush_app', 'seatrush.staff', 'INSERT') ins,
      has_table_privilege('seatrush_app', 'seatrush.mv_daily_sales', 'SELECT') sel
      FROM pg_roles WHERE rolname = 'seatrush_app'`);
    assert.deepEqual(r, { rolsuper: false, ins: false, sel: true });
  });

  test('GET /bookings returns only the caller\'s bookings, newest first, paged', async () => {
    const res = await s.http('GET', '/bookings', { token: st.cust.token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.total, 2);
    assert.equal(res.body.page, 1);
    assert.equal(res.body.limit, 20);
    assert.deepEqual(res.body.items.map((b) => b.bookingId), [st.hold, st.paid]);
    const paid = res.body.items[1];
    assert.equal(paid.status, 'confirmed');
    assert.equal(paid.seatCount, 2);
    assert.equal(paid.totalAmount, 5000);
    assert.equal(paid.eventTitle, 'Mine Gala');

    const page2 = await s.http('GET', '/bookings?page=2&limit=1', { token: st.cust.token, baseUrl: s.app.baseUrl.replace(/\/api\/v1$/, '/api') });
    assert.equal(page2.status, 200);
    assert.deepEqual(page2.body.items.map((b) => b.bookingId), [st.paid]);

    expectError(await s.http('GET', '/bookings'), 401, 'UNAUTHENTICATED');
    expectError(await s.http('GET', '/bookings?limit=500', { token: st.cust.token }), 400, 'VALIDATION_ERROR');
  });

  test('GET /organizer/events: own events for organizers, all for admin, 403 otherwise', async () => {
    const mine = await s.http('GET', '/organizer/events', { token: st.orgA.token });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.deepEqual(mine.body.items.map((e) => e.eventId), [st.eventA]);
    const a = mine.body.items[0];
    assert.deepEqual([a.ticketsSold, a.seatsHeld, a.seatsAvailable, a.revenue], [2, 1, 5, 5000]);

    const all = await s.http('GET', '/organizer/events', { token: st.admin.token });
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.items.map((e) => e.eventId).sort((x, y) => x - y), [st.eventA, st.eventB]);

    expectError(await s.http('GET', '/organizer/events', { token: st.cust.token }), 403, 'FORBIDDEN');
    expectError(await s.http('GET', '/organizer/events', { token: st.box.token }), 403, 'FORBIDDEN');
    expectError(await s.http('GET', '/organizer/events'), 401, 'UNAUTHENTICATED');
    expectError(await s.http('GET', '/organizer/events?all=1', { token: st.orgA.token }), 400, 'VALIDATION_ERROR');
  });

  test('GET /admin/staff returns the hierarchy for admin only', async () => {
    const res = await s.http('GET', '/admin/staff', { token: st.admin.token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const leaf = res.body.items.find((r) => r.staffId === st.leaf);
    assert.equal(leaf.managerId, st.mid);
    assert.equal(leaf.managerName, 'Omar Mid');
    assert.equal(leaf.level, 3);
    assert.equal(leaf.hierarchyPath, 'Sara Boss > Omar Mid > Zoya Leaf');
    assert.equal(leaf.hireDate, '2024-01-15');
    assert.equal(res.body.items.find((r) => r.staffId === st.boss).managerId, null);

    for (const u of [st.cust, st.orgA, st.box]) {
      expectError(await s.http('GET', '/admin/staff', { token: u.token }), 403, 'FORBIDDEN');
    }
    expectError(await s.http('GET', '/admin/staff'), 401, 'UNAUTHENTICATED');
    expectError(await s.http('GET', '/admin/staff?x=1', { token: st.admin.token }), 400, 'VALIDATION_ERROR');
  });

  test('GET /admin/reports/daily-sales returns mv_daily_sales rows for admin only', async () => {
    const res = await s.http('GET', `/admin/reports/daily-sales?from=${st.today}&to=${st.today}`, { token: st.admin.token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = res.body.items.find((r) => r.eventId === st.eventA);
    assert.deepEqual(
      { saleDate: row.saleDate, title: row.title, ticketsSold: row.ticketsSold, revenue: row.revenue },
      { saleDate: st.today, title: 'Mine Gala', ticketsSold: 2, revenue: 5000 });
    assert.equal(res.body.items.some((r) => r.eventId === st.eventB), false, 'unpaid holds are not sales');

    const past = await s.http('GET', '/admin/reports/daily-sales?to=2000-01-01', { token: st.admin.token });
    assert.equal(past.status, 200);
    assert.deepEqual(past.body.items, []);

    expectError(await s.http('GET', '/admin/reports/daily-sales?from=2027-02-30', { token: st.admin.token }), 400, 'VALIDATION_ERROR');
    for (const u of [st.cust, st.orgA, st.box]) {
      expectError(await s.http('GET', '/admin/reports/daily-sales', { token: u.token }), 403, 'FORBIDDEN');
    }
    expectError(await s.http('GET', '/admin/reports/daily-sales'), 401, 'UNAUTHENTICATED');
  });
});
