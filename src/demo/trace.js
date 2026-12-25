'use strict';

/**
 * Per-request record of the database work, for Under the hood mode (demos only).
 * Nothing here runs unless DEMO_MODE is on: src/app.js decides.
 *
 * Values that could identify a person or act as a secret are never recorded.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const { explainSql, explainMongo } = require('./explain');

const HIDDEN = '‹hidden›';
const SECRET_KEYS = /^(email|password|password_?hash|full_?name|user_?name|name|user|body|text|title|message|token)$/i;
const MONGO_COMMANDS = new Set(['find', 'aggregate', 'insert', 'update', 'delete', 'count', 'findAndModify', 'getMore']);
const MONGO_PARTS = ['filter', 'sort', 'limit', 'skip', 'pipeline', 'updates', 'deletes', 'documents', 'query'];
const MAX_STEPS = 40;
const WRAPPED = Symbol('demoTraced');

/** A SQL parameter is shown only if it is a number, boolean, null or a short code word. */
function safeParam(v) {
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return v ?? null;
  if (Array.isArray(v)) return v.slice(0, 20).map(safeParam);
  if (typeof v === 'string' && /^([a-z_.]{1,30}|\d{1,18})$/.test(v)) return v;
  return HIDDEN;
}

function safeDoc(value, depth = 0) {
  if (Array.isArray(value)) return value.slice(0, 10).map((v) => safeDoc(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    if (value._bsontype) return String(value);
    if (depth > 6) return '…';
    return Object.fromEntries(Object.entries(value)
      .map(([k, v]) => [k, SECRET_KEYS.test(k) ? HIDDEN : safeDoc(v, depth + 1)]));
  }
  if (typeof value === 'string') return value.includes('@') || value.length > 60 ? HIDDEN : value;
  return value;
}

const squash = (sql) => sql.replace(/\s+/g, ' ').trim().slice(0, 600);

function createTracer({ capacity = 500 } = {}) {
  const store = new AsyncLocalStorage();
  const traces = new Map();

  const elapsed = (trace) => Math.round((performance.now() - trace.t0) * 10) / 10;

  function addStep(trace, step) {
    if (trace.steps.length < MAX_STEPS) trace.steps.push(step);
  }

  function middleware(req, res, next) {
    const path = req.originalUrl.split('?')[0];
    if (!path.startsWith('/api/') || /^\/api\/(v1\/)?demo(\/|$)/.test(path)) return next();
    const trace = {
      id: randomUUID(), method: req.method, path, at: Date.now(), t0: performance.now(),
      status: null, durationMs: null, userId: null, steps: [],
    };
    traces.set(trace.id, trace);
    if (traces.size > capacity) traces.delete(traces.keys().next().value);
    res.setHeader('X-Demo-Trace', trace.id);
    res.on('finish', () => {
      trace.status = res.statusCode;
      trace.durationMs = elapsed(trace);
      trace.userId = req.auth ? req.auth.userId : null;
    });
    return store.run(trace, next);
  }

  /** Time one SQL call made while a request is being traced. */
  function timed(trace, args, call) {
    const text = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].text) || '';
    const values = Array.isArray(args[1]) ? args[1] : (args[0] && args[0].values) || [];
    const step = {
      db: 'postgres', statement: squash(text), params: values.map(safeParam),
      why: explainSql(text), startMs: elapsed(trace), ms: null, error: null,
    };
    addStep(trace, step);
    const done = (error) => {
      step.ms = Math.round((elapsed(trace) - step.startMs) * 10) / 10;
      if (error) step.error = String(error.code || 'error');
    };
    return call().then((r) => { done(); return r; }, (err) => { done(err); throw err; });
  }

  // Callback-style calls pass through: pg's own pool.query uses them internally.
  const isCallback = (args) => typeof args[args.length - 1] === 'function';

  function wrapClient(client) {
    if (client[WRAPPED]) return client;
    const query = client.query.bind(client);
    client.query = (...args) => {
      const trace = store.getStore();
      return trace && !isCallback(args) ? timed(trace, args, () => query(...args)) : query(...args);
    };
    client[WRAPPED] = true;
    return client;
  }

  function instrumentPool(pool) {
    const query = pool.query.bind(pool);
    const connect = pool.connect.bind(pool);
    pool.query = (...args) => {
      const trace = store.getStore();
      return trace && !isCallback(args) ? timed(trace, args, () => query(...args)) : query(...args);
    };
    pool.connect = (...args) => {
      if (isCallback(args)) return connect(...args);
      const trace = store.getStore();
      const startMs = trace ? elapsed(trace) : 0;
      return connect().then((client) => {
        if (trace) {
          const ms = Math.round((elapsed(trace) - startMs) * 10) / 10;
          if (ms >= 1) {
            addStep(trace, {
              db: 'postgres', statement: 'wait for a free connection', params: [], startMs, ms, error: null,
              why: 'The pool has a fixed number of connections (PG_POOL_MAX). Extra requests queue here.',
            });
          }
        }
        return wrapClient(client);
      });
    };
    return pool;
  }

  /** `client` must be created with { monitorCommands: true }. */
  function instrumentMongo(client) {
    const pending = new Map();
    client.on('commandStarted', (event) => {
      const trace = store.getStore();
      const name = event.commandName;
      if (!trace || !MONGO_COMMANDS.has(name)) return;
      const collection = String(name === 'getMore' ? event.command.collection : event.command[name]);
      const shown = {};
      for (const part of MONGO_PARTS) if (event.command[part] !== undefined) shown[part] = safeDoc(event.command[part]);
      const step = {
        db: 'mongodb', statement: `${collection}.${name}`, params: shown,
        why: explainMongo(name, collection), startMs: elapsed(trace), ms: null, error: null,
      };
      addStep(trace, step);
      pending.set(event.requestId, step);
    });
    const finish = (error) => (event) => {
      const step = pending.get(event.requestId);
      if (!step) return;
      pending.delete(event.requestId);
      step.ms = Math.round(event.duration * 10) / 10;
      if (error) step.error = 'error';
    };
    client.on('commandSucceeded', finish(false));
    client.on('commandFailed', finish(true));
  }

  const view = ({ t0: _t0, userId: _userId, ...trace }) => trace;

  return {
    middleware,
    instrumentPool,
    instrumentMongo,
    /** Traces by id: the random id is only known to whoever made the request. */
    byIds: (ids) => ids.map((id) => traces.get(id)).filter(Boolean).map(view),
  };
}

module.exports = { createTracer, safeParam, safeDoc };
