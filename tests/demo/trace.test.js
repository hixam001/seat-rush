'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { createTracer, safeParam, safeDoc } = require('../../src/demo/trace');

test('values that identify a person or are secret are hidden', () => {
  assert.deepStrictEqual(
    [12, true, null, 'available', 'booking.held', [1, 2]].map(safeParam),
    [12, true, null, 'available', 'booking.held', [1, 2]],
  );
  for (const v of ['ayesha@example.com', '$2a$10$abcdefghij', 'Ayesha Khan', { a: 1 }]) assert.strictEqual(safeParam(v), '‹hidden›');
  assert.deepStrictEqual(
    safeDoc({ pgEventId: 12, userName: 'Ayesha', body: 'Great', city: 'Lahore', note: 'a@b.co' }),
    { pgEventId: 12, userName: '‹hidden›', body: '‹hidden›', city: 'Lahore', note: '‹hidden›' },
  );
});

/** Run `work` inside a traced request and return the finished trace. */
async function traced(tracer, work, url = '/api/v1/events/1?q=x') {
  const req = { originalUrl: url, method: 'GET' };
  const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {} });
  res.setHeader = (k, v) => { res.headers[k] = v; };
  await new Promise((resolve, reject) => tracer.middleware(req, res, () => { work().then(resolve, reject); }));
  res.emit('finish');
  return res.headers['X-Demo-Trace'] ? tracer.byIds([res.headers['X-Demo-Trace']])[0] : null;
}

function fakePool() {
  const client = { query: async () => ({ rows: [] }) };
  return { query: async () => ({ rows: [] }), connect: async () => client };
}

test('SQL run during a request is recorded once, with why; nothing outside it', async () => {
  const tracer = createTracer();
  const pool = tracer.instrumentPool(fakePool());
  await pool.query('SELECT 1');
  const trace = await traced(tracer, async () => {
    await pool.connect();
    const client = await pool.connect(); // the same client twice must not be wrapped twice
    await client.query('BEGIN');
    await client.query('SELECT book_seats($1, $2, $3::int[], $4, $5)', [1, 2, [3], 10, 6]);
  });
  assert.strictEqual(trace.path, '/api/v1/events/1');
  assert.strictEqual(trace.status, 200);
  assert.deepStrictEqual(trace.steps.map((s) => s.statement.split('(')[0]), ['BEGIN', 'SELECT book_seats']);
  assert.match(trace.steps[1].why, /Locks the chosen seat rows/);
  assert.ok(!('userId' in trace) && !('t0' in trace));
});

test('a failed query keeps its error code, and demo requests are not traced', async () => {
  const tracer = createTracer();
  const pool = tracer.instrumentPool({
    query: async () => { throw Object.assign(new Error('boom'), { code: '23505' }); },
    connect: async () => ({}),
  });
  const trace = await traced(tracer, () => pool.query('INSERT INTO outbox VALUES (1)').catch(() => {}));
  assert.strictEqual(trace.steps[0].error, '23505');
  assert.strictEqual(await traced(tracer, async () => {}, '/api/v1/demo/traces'), null);
});
