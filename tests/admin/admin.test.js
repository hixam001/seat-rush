'use strict';

/**
 * Admin read endpoints: GET /admin/staff and GET /admin/reports/daily-sales.
 * Fake pool, no database.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { createAdminRepo } = require('../../src/repositories/admin');
const { validateDateRange } = require('../../src/bookings/validation');

const ROLES = { c: 'customer', o: 'organizer', a: 'admin', b: 'box_office' };
const tokens = {
  verify: (t) => {
    const m = /^([coab])(\d+)$/.exec(t);
    return m ? { userId: Number(m[2]), role: ROLES[m[1]] } : null;
  },
};

const STAFF = [
  { staff_id: 1, user_id: null, first_name: 'Sara', last_name: 'Ali', full_name: 'Sara Ali', email: 's@x', dept_id: 1,
    dept_name: 'Ops', location: 'Lahore', hire_date: '2020-01-02', manager_id: null, manager_name: null, is_active: true,
    level: 1, hierarchy_path: 'Sara Ali' },
  { staff_id: 2, user_id: 9, first_name: 'Omar', last_name: 'Khan', full_name: 'Omar Khan', email: 'o@x', dept_id: 1,
    dept_name: 'Ops', location: 'Lahore', hire_date: '2021-03-04', manager_id: 1, manager_name: 'Sara Ali', is_active: true,
    level: 2, hierarchy_path: 'Sara Ali > Omar Khan' },
];

const SALES = [
  { sale_date: '2027-01-02', event_id: 12, event_title: 'Qawwali Night', category: 'music', confirmed_bookings: 2,
    tickets_sold: 3, gross_revenue: '12000.00' },
  { sale_date: '2027-01-01', event_id: 12, event_title: 'Qawwali Night', category: 'music', confirmed_bookings: 1,
    tickets_sold: 2, gross_revenue: '8000.00' },
];

function fakePool({ down = false } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      if (/v_staff_directory/.test(sql)) return { rows: STAFF };
      assert.match(sql, /FROM mv_daily_sales/);
      const [from, to] = params;
      return { rows: SALES.filter((r) => (!from || r.sale_date >= from) && (!to || r.sale_date <= to)) };
    },
  };
}

function setup(t, poolOpts) {
  const pool = fakePool(poolOpts);
  const app = createApp({ users: {}, tokens, admin: createAdminRepo({ pool }), logger: { error() {} } });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      t.after(() => server.close());
      const port = server.address().port;
      const get = async (path, token, prefix = '/api/v1') => {
        const headers = token ? { authorization: `Bearer ${token}` } : {};
        const res = await fetch(`http://127.0.0.1:${port}${prefix}${path}`, { headers });
        return { status: res.status, body: await res.json() };
      };
      resolve({ pool, get });
    });
  });
}

const STAFF_PATH = '/admin/staff';
const SALES_PATH = '/admin/reports/daily-sales';

describe('GET /admin/staff', () => {
  test('admin gets the directory with manager, level and hierarchy path', async (t) => {
    const { get } = await setup(t);
    const res = await get(STAFF_PATH, 'a1');
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 2);
    const omar = res.body.items[1];
    assert.equal(omar.staffId, 2);
    assert.equal(omar.managerId, 1);
    assert.equal(omar.managerName, 'Sara Ali');
    assert.equal(omar.level, 2);
    assert.equal(omar.hierarchyPath, 'Sara Ali > Omar Khan');
    assert.equal(omar.hireDate, '2021-03-04');
    assert.equal(res.body.items[0].managerId, null);
    assert.equal((await get(STAFF_PATH, 'a1', '/api')).status, 200);
  });

  test('401 without a token', async (t) => {
    const { get } = await setup(t);
    assert.equal((await get(STAFF_PATH)).status, 401);
  });

  for (const token of ['c5', 'o3', 'b6']) {
    test(`403 for ${ROLES[token[0]]}`, async (t) => {
      const { pool, get } = await setup(t);
      const res = await get(STAFF_PATH, token);
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN');
      assert.equal(pool.calls.length, 0);
    });
  }

  test('400 VALIDATION_ERROR for unknown query parameters', async (t) => {
    const { get } = await setup(t);
    const res = await get(`${STAFF_PATH}?dept=1`, 'a1');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  });

  test('503 when PostgreSQL is down', async (t) => {
    const { get } = await setup(t, { down: true });
    assert.equal((await get(STAFF_PATH, 'a1')).status, 503);
  });
});

describe('GET /admin/reports/daily-sales', () => {
  test('admin gets every row without filters', async (t) => {
    const { pool, get } = await setup(t);
    const res = await get(SALES_PATH, 'a1');
    assert.equal(res.status, 200);
    assert.equal(res.body.from, null);
    assert.equal(res.body.to, null);
    assert.deepEqual(res.body.items[0], {
      saleDate: '2027-01-02', eventId: 12, title: 'Qawwali Night', category: 'music',
      confirmedBookings: 2, ticketsSold: 3, revenue: 12000,
    });
    assert.deepEqual(pool.calls[0].params, [null, null]);
  });

  test('from/to are passed as parameters', async (t) => {
    const { pool, get } = await setup(t);
    const res = await get(`${SALES_PATH}?from=2027-01-01&to=2027-01-01`, 'a1', '/api');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((r) => r.saleDate), ['2027-01-01']);
    assert.deepEqual(pool.calls[0].params, ['2027-01-01', '2027-01-01']);
  });

  test('401 without a token', async (t) => {
    const { get } = await setup(t);
    assert.equal((await get(SALES_PATH)).status, 401);
  });

  for (const token of ['c5', 'o3', 'b6']) {
    test(`403 for ${ROLES[token[0]]}`, async (t) => {
      const { get } = await setup(t);
      assert.equal((await get(SALES_PATH, token)).status, 403);
    });
  }

  for (const q of ['from=2027-02-30', 'to=2027/01/01', 'from=yesterday', 'from=2027-1-1',
    'from=2027-01-05&to=2027-01-01', 'event=12', 'from=2027-01-01&from=2027-01-02']) {
    test(`400 VALIDATION_ERROR for ?${q}`, async (t) => {
      const { pool, get } = await setup(t);
      const res = await get(`${SALES_PATH}?${q}`, 'a1');
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
      assert.equal(pool.calls.length, 0);
    });
  }

  test('validateDateRange accepts leap days', () => {
    assert.deepEqual(validateDateRange({ from: '2028-02-29' }), { from: '2028-02-29', to: null });
  });
});
