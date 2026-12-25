'use strict';

/**
 * npm run load:L7 — MongoDB volume and indexes (docs/LOAD_TEST_PLAN.md L7).
 *
 * In a throwaway database (MONGO_URI, db `seatrush_load_l7_<pid>`, dropped
 * afterwards):
 *   1. insert LOAD_L7_DOCS (default 500,000) activity_logs with no indexes
 *      and explain the three L7 queries (expect COLLSCAN);
 *   2. create the planned indexes and explain again (expect IXSCAN and fewer
 *      documents examined);
 *   3. insert the same volume into a second collection that already has the
 *      indexes, to record the write cost of the indexes.
 * Pass: every query is COLLSCAN before, IXSCAN after, and examines fewer docs.
 */

const { MongoClient } = require('mongodb');
const { check, logResult, run } = require('./lib');
const { insertActivity, createIndexes, explainAll } = require('./mongo-explain');

const DOCS = Number(process.env.LOAD_L7_DOCS || 500000);

async function main() {
  if (!Number.isInteger(DOCS) || DOCS < 1000) throw new Error('LOAD_L7_DOCS must be an integer >= 1000');
  const client = new MongoClient(process.env.MONGO_URI || 'mongodb://localhost:27017', { serverSelectionTimeoutMS: 3000 });
  await client.connect();
  const db = client.db(`seatrush_load_l7_${process.pid}`);
  try {
    const plain = db.collection('activity_logs');
    const insertNoIndexMs = await insertActivity(plain, DOCS);
    const before = await explainAll(plain);
    await createIndexes(plain);
    const after = await explainAll(plain);

    const indexed = db.collection('activity_logs_indexed');
    await createIndexes(indexed);
    const insertWithIndexMs = await insertActivity(indexed, DOCS);

    const checks = [check('documents inserted', await plain.countDocuments(), DOCS)];
    before.forEach((b, i) => {
      const a = after[i];
      checks.push(check(`${b.name}: stage before`, b.scan, 'COLLSCAN'));
      checks.push(check(`${b.name}: stage after`, a.scan, 'IXSCAN'));
      checks.push(check(`${b.name}: same result count`, a.nReturned, b.nReturned));
      checks.push(check(`${b.name}: docs examined drop (${b.totalDocsExamined} -> ${a.totalDocsExamined})`,
        a.totalDocsExamined < b.totalDocsExamined, true));
    });
    const pass = checks.every((c) => c.pass);
    logResult({
      scenario: 'L7 MongoDB volume and indexes', docs: DOCS,
      summary: { insertNoIndexMs, insertWithIndexMs, before, after }, checks, pass,
    });
    return pass;
  } finally {
    await db.dropDatabase().catch(() => {});
    await client.close();
  }
}

if (require.main === module) run(main);

module.exports = { main };
