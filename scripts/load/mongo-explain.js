'use strict';

/**
 * MongoDB volume + explain helpers shared by load:L7 and the D7 integration
 * test (docs/LOAD_TEST_PLAN.md L7, docs/04_TEST_PLAN.md D7).
 *
 * The three L7 queries run against `activity_logs`:
 *   Q1 by pgEventId + type in a time range   -> index event_type_ts
 *   Q2 latest N entries                      -> index ttl_ts (ts: -1)
 *   Q3 event funnel aggregation ($match + $group by type) -> event_type_ts
 */

const { performance } = require('node:perf_hooks');
const { COLLECTIONS } = require('../../db/mongo/collections');

const TYPES = ['view_event', 'search', 'seat_hold', 'checkout_start', 'booking_confirmed'];
const EVENTS = 500;
const BASE = Date.UTC(2026, 11, 1);
const DAY = 24 * 3600 * 1000;

/** Deterministic activity_logs document i. */
function activityDoc(i) {
  return {
    ts: new Date(BASE + ((i * 7919) % (20 * DAY))),
    sessionId: `s${Math.floor(i / 8)}`,
    pgUserId: (i % 2000) + 1,
    type: TYPES[Math.floor(i / EVENTS) % TYPES.length],
    pgEventId: (i % EVENTS) + 1,
    meta: { i },
  };
}

/** insertMany in batches; returns elapsed ms. */
async function insertActivity(col, count, batch = 10000) {
  const t0 = performance.now();
  for (let start = 0; start < count; start += batch) {
    const docs = [];
    for (let i = start; i < Math.min(count, start + batch); i += 1) docs.push(activityDoc(i));
    await col.insertMany(docs, { ordered: false });
  }
  return Math.round(performance.now() - t0);
}

/** The activity_logs indexes from db/mongo/collections.js (TTL dropped for synthetic past dates). */
function activityIndexes() {
  return COLLECTIONS.activity_logs.indexes.map(({ key, name }) => ({ key, name }));
}

const createIndexes = (col) => col.createIndexes(activityIndexes());

function queries(eventId = 42) {
  const from = new Date(BASE + 2 * DAY);
  const to = new Date(BASE + 9 * DAY);
  return [
    { name: 'Q1 event+type in time range', kind: 'find',
      filter: { pgEventId: eventId, type: 'seat_hold', ts: { $gte: from, $lt: to } }, sort: { ts: -1 } },
    { name: 'Q2 latest 20', kind: 'find', filter: {}, sort: { ts: -1 }, limit: 20 },
    { name: 'Q3 event funnel aggregation', kind: 'aggregate',
      pipeline: [{ $match: { pgEventId: eventId } }, { $group: { _id: '$type', n: { $sum: 1 } } }] },
  ];
}

/** Collect every `stage` name in a (possibly nested) explain plan. */
function stagesOf(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (typeof node.stage === 'string') out.add(node.stage);
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') stagesOf(v, out);
  }
  return out;
}

/** First executionStats object found anywhere in an explain document. */
function findStats(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.executionStats && typeof node.executionStats === 'object') return node.executionStats;
  for (const v of Object.values(node)) {
    const r = v && typeof v === 'object' ? findStats(v) : null;
    if (r) return r;
  }
  return null;
}

/** Explain every query; returns [{ name, scan, totalDocsExamined, nReturned, executionTimeMillis }]. */
async function explainAll(col, eventId) {
  const out = [];
  for (const q of queries(eventId)) {
    let exp;
    if (q.kind === 'find') {
      let cur = col.find(q.filter).sort(q.sort);
      if (q.limit) cur = cur.limit(q.limit);
      exp = await cur.explain('executionStats');
    } else {
      exp = await col.aggregate(q.pipeline).explain('executionStats');
    }
    const stats = findStats(exp) || {};
    const winning = exp.queryPlanner ? exp.queryPlanner.winningPlan : exp;
    const stages = stagesOf(winning && Object.keys(winning).length ? winning : exp);
    let scan = 'OTHER';
    if (stages.has('COLLSCAN')) scan = 'COLLSCAN';
    else if (stages.has('IXSCAN') || stages.has('DISTINCT_SCAN')) scan = 'IXSCAN';
    out.push({
      name: q.name, scan, totalDocsExamined: stats.totalDocsExamined ?? null,
      nReturned: stats.nReturned ?? null, executionTimeMillis: stats.executionTimeMillis ?? null,
    });
  }
  return out;
}

module.exports = { activityDoc, insertActivity, activityIndexes, createIndexes, queries, explainAll, stagesOf, findStats };
