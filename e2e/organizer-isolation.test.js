'use strict';

/**
 * Organizer data isolation in the PostgreSQL views (docs/SECURITY.md), run
 * against the throwaway cluster from e2e/harness.js.
 *  1. seatrush_organizer with no mapped identity sees no rows in any view it is granted.
 *  2. A mapped organizer login sees only its own rows, even after
 *     SET seatrush.organizer_id / SET ROLE; the identity comes from organizer_logins.
 *  3. seatrush_admin, seatrush_app and the organizer dashboard endpoint are unchanged.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { startStack } = require('./harness');

// Views granted to seatrush_organizer in db/postgres/roles.sql.
const ORGANIZER_VIEWS = ['v_event_revenue', 'v_available_seats'];

describe('e2e: organizer data isolation in the database views', { concurrency: false }, () => {
  let s;
  const pools = [];
  const st = {};

  /** One client connected as `user` (trust auth on the throwaway cluster). */
  async function connectAs(user) {
    const pool = new Pool({ host: '127.0.0.1', port: Number(s.env.PG_PORT), database: s.env.PG_DATABASE, user, max: 1 });
    pools.push(pool);
    return pool.connect();
  }

  // v_available_seats has no organizer_id column, so compare event ids there.
  const ids = async (c, view) => (await c.query(`SELECT ARRAY(SELECT DISTINCT ${
    view === 'v_event_revenue' ? 'organizer_id' : 'event_id'} FROM ${view} ORDER BY 1) ids`)).rows[0].ids;
  const count = async (c, view) => (await c.query(`SELECT COUNT(*)::int n FROM ${view}`)).rows[0].n;

  before(async () => {
    s = await startStack();
    st.orgA = await s.user('organizer');
    st.orgB = await s.user('organizer');
    st.admin = await s.user('admin');
    st.eventA = (await s.event({ title: 'Org A Gala', organizerId: st.orgA.userId, seats: 6 })).eventId;
    st.eventB = (await s.event({ title: 'Org B Mela', organizerId: st.orgB.userId, seats: 4 })).eventId;
    st.loginA = `org_login_a_${s.tag}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    // Organizer login set-up exactly as documented in docs/SECURITY.md.
    await s.admin.query(`CREATE ROLE ${st.loginA} LOGIN IN ROLE seatrush_organizer`);
    await s.admin.query('INSERT INTO seatrush.organizer_logins (login_role, organizer_id) VALUES ($1, $2)',
      [st.loginA, st.orgA.userId]);
  });

  after(async () => {
    await Promise.allSettled(pools.map((p) => p.end()));
    if (s) await s.stop();
  });

  test('seatrush_organizer with no organizer identity gets no rows from every granted view', async () => {
    const c = await connectAs('seatrush_organizer');
    try {
      for (const view of ORGANIZER_VIEWS) assert.equal(await count(c, view), 0, `${view} leaked rows`);
      await c.query(`SET seatrush.organizer_id = '${st.orgB.userId}'`);
      for (const view of ORGANIZER_VIEWS) assert.equal(await count(c, view), 0, `${view} honoured the GUC`);
      await assert.rejects(c.query('SELECT * FROM organizer_logins'), { code: '42501' });
    } finally { c.release(); }
  });

  test('a mapped organizer login sees only its own rows and cannot switch identity', async () => {
    const c = await connectAs(st.loginA);
    try {
      const check = async (label) => {
        for (const view of ORGANIZER_VIEWS) {
          const own = view === 'v_event_revenue' ? st.orgA.userId : st.eventA;
          assert.deepEqual(await ids(c, view), [own], `${label}: ${view}`);
        }
        assert.equal(await count(c, 'v_available_seats'), 6, label);
      };
      await check('no setting');
      await c.query(`SET seatrush.organizer_id = '${st.orgB.userId}'`);
      await check('after SET seatrush.organizer_id');
      await c.query('SET ROLE seatrush_organizer');
      await check('after SET ROLE seatrush_organizer');
      await c.query('RESET ROLE');
      await assert.rejects(c.query(`UPDATE organizer_logins SET organizer_id = ${st.orgB.userId}`), { code: '42501' });
      await assert.rejects(c.query(`INSERT INTO organizer_logins VALUES ('x', ${st.orgB.userId})`), { code: '42501' });
    } finally { c.release(); }
  });

  test('only seatrush_admin can write organizer_logins; v_organizer_scope is granted to nobody', async () => {
    const a = await connectAs('seatrush_admin');
    try {
      await a.query('INSERT INTO seatrush.organizer_logins (login_role, organizer_id) VALUES ($1, $2)',
        ['tmp_mapping_login', st.orgB.userId]);
      assert.equal((await a.query("DELETE FROM seatrush.organizer_logins WHERE login_role = 'tmp_mapping_login'")).rowCount, 1);
      await assert.rejects(a.query('SELECT * FROM seatrush.v_organizer_scope'), { code: '42501' });
    } finally { a.release(); }
    for (const role of ['seatrush_app', 'seatrush_boxoffice', 'seatrush_analyst', 'seatrush_organizer']) {
      const c = await connectAs(role);
      try {
        await assert.rejects(c.query(`INSERT INTO seatrush.organizer_logins VALUES ('x', ${st.orgB.userId})`),
          { code: '42501' }, role);
        await assert.rejects(c.query(`UPDATE seatrush.organizer_logins SET organizer_id = ${st.orgB.userId}`),
          { code: '42501' }, role);
        await assert.rejects(c.query('SELECT * FROM seatrush.v_organizer_scope'), { code: '42501' }, role);
      } finally { c.release(); }
    }
  });

  test('seatrush_admin and seatrush_app still see every organizer', async () => {
    const all = (await s.admin.query(
      'SELECT COUNT(*)::int n, ARRAY_AGG(DISTINCT organizer_id ORDER BY organizer_id) ids FROM events')).rows[0];
    const seats = (await s.admin.query(`SELECT COUNT(*)::int n FROM event_seats es JOIN seats USING (seat_id)
      WHERE es.status = 'available'`)).rows[0].n;
    for (const role of ['seatrush_admin', 'seatrush_app']) {
      const c = await connectAs(role);
      try {
        assert.equal(await count(c, 'v_event_revenue'), all.n, role);
        assert.deepEqual(await ids(c, 'v_event_revenue'), all.ids, role);
        assert.equal(await count(c, 'v_available_seats'), seats, role);
      } finally { c.release(); }
    }
  });

  test('organizer dashboard endpoint returns the same results as before', async () => {
    const path = (id) => `/organizer/events/${id}/dashboard`;
    const a = await s.http('GET', path(st.eventA), { token: st.orgA.token });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.title, 'Org A Gala');
    assert.equal(a.body.ticketsSold, 0);
    assert.equal(a.body.revenue, 0);
    const b = await s.http('GET', path(st.eventB), { token: st.admin.token });
    assert.equal(b.status, 200, JSON.stringify(b.body));
    assert.equal(b.body.title, 'Org B Mela');
    assert.equal((await s.http('GET', path(st.eventB), { token: st.orgA.token })).status, 403);
  });
});
