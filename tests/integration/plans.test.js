'use strict';

/**
 * Database-level plan tests D6 (PostgreSQL EXPLAIN ANALYZE before/after
 * indexes) and D7 (MongoDB explain before/after indexes) from
 * docs/04_TEST_PLAN.md. Gated like api.test.js (SEATRUSH_REQUIRE_DB=1 or
 * SEATRUSH_INTEGRATION=1). D6 needs the seed volumes (npm run db:seed or a
 * prior run of tests/db/postgres.test.js); indexes are dropped inside a
 * transaction that is always rolled back.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { MongoClient } = require('mongodb');
const { pgOptions, mongoUri, probe } = require('../../scripts/stack');
const { insertActivity, createIndexes, explainAll } = require('../../scripts/load/mongo-explain');

const REQUIRE_DB = process.env.SEATRUSH_REQUIRE_DB === '1';
const ENABLED = REQUIRE_DB || process.env.SEATRUSH_INTEGRATION === '1';

function planNodes(plan, out = []) {
  out.push(plan['Node Type']);
  for (const p of plan.Plans || []) planNodes(p, out);
  return out;
}

describe('integration: query plans D6-D7', () => {
  let pool = null;
  let skipReason = ENABLED ? null : 'set SEATRUSH_REQUIRE_DB=1 or SEATRUSH_INTEGRATION=1';
  const it = (name, fn) => test(name, async (t) => (skipReason ? t.skip(skipReason) : fn(t)));

  before(async () => {
    if (skipReason) return;
    const problem = await probe();
    if (problem) {
      if (REQUIRE_DB) throw new Error(`database unreachable: ${problem}`);
      skipReason = `database unreachable: ${problem}`;
      return;
    }
    pool = new Pool({ ...pgOptions(), max: 2 });
  });

  after(async () => { if (pool) await pool.end(); });

  it('D6: key booking queries go from Seq Scan to Index/Bitmap scan', async (t) => {
    const { rows: [{ n }] } = await pool.query('SELECT COUNT(*)::int AS n FROM bookings');
    if (n < 5000) {
      if (REQUIRE_DB) assert.fail(`bookings has ${n} rows; load the seed first (npm run db:seed)`);
      t.skip(`bookings has ${n} rows; seed not loaded`);
      return;
    }
    const { rows: [pick] } = await pool.query(
      'SELECT user_id, event_id FROM bookings GROUP BY 1, 2 ORDER BY COUNT(*) DESC LIMIT 1');
    const queries = [
      ['customer booking history', 'idx_bookings_user_created',
        'SELECT booking_id, status FROM bookings WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20', [pick.user_id]],
      ['confirmed bookings of an event', 'idx_bookings_event_status',
        "SELECT COUNT(*) FROM bookings WHERE event_id = $1 AND status = 'confirmed'", [pick.event_id]],
    ];
    const explain = async (c, sql, params) => {
      const { rows } = await c.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params);
      const root = rows[0]['QUERY PLAN'][0];
      return { nodes: planNodes(root.Plan), ms: root['Execution Time'] };
    };
    for (const [label, index, sql, params] of queries) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query('ANALYZE bookings');
        const withIdx = await explain(c, sql, params);
        await c.query(`DROP INDEX ${index}`);
        const without = await explain(c, sql, params);
        t.diagnostic(`D6 ${label}: before ${without.nodes.join('>')} ${without.ms.toFixed(2)} ms; `
          + `after ${withIdx.nodes.join('>')} ${withIdx.ms.toFixed(2)} ms`);
        assert.ok(without.nodes.includes('Seq Scan'), `${label} without index: ${without.nodes}`);
        assert.ok(withIdx.nodes.some((x) => /Index|Bitmap/.test(x)), `${label} with index: ${withIdx.nodes}`);
        assert.ok(!withIdx.nodes.includes('Seq Scan'), `${label} with index still scans: ${withIdx.nodes}`);
      } finally {
        await c.query('ROLLBACK').catch(() => {});
        c.release();
      }
    }
  });

  it('D7: Mongo COLLSCAN becomes IXSCAN and totalDocsExamined drops', async (t) => {
    const client = new MongoClient(mongoUri(), { serverSelectionTimeoutMS: 3000 });
    await client.connect();
    const db = client.db(`seatrush_it_d7_${process.pid}`);
    try {
      const col = db.collection('activity_logs');
      await insertActivity(col, 20000);
      const before = await explainAll(col);
      await createIndexes(col);
      const after = await explainAll(col);
      before.forEach((b, i) => {
        const a = after[i];
        t.diagnostic(`D7 ${b.name}: ${b.scan} ${b.totalDocsExamined} docs -> ${a.scan} ${a.totalDocsExamined} docs`);
        assert.equal(b.scan, 'COLLSCAN', b.name);
        assert.equal(a.scan, 'IXSCAN', a.name);
        assert.equal(a.nReturned, b.nReturned, a.name);
        assert.ok(a.totalDocsExamined < b.totalDocsExamined, a.name);
      });
    } finally {
      await db.dropDatabase().catch(() => {});
      await client.close();
    }
  });
});
