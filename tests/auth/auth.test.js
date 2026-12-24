'use strict';

/**
 * Auth endpoint tests. Uses an in-memory users repository so no database
 * is needed; the PostgreSQL repo is covered by a mocked-pool test below.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createApp } = require('../../src/app');
const { createTokenService } = require('../../src/auth/tokens');
const { createUsersRepo } = require('../../src/repositories/users');
const { ApiError } = require('../../src/errors/codes');

const SECRET = 'test-secret';

function memoryUsers() {
  const rows = [];
  return {
    rows,
    async create({ email, passwordHash, fullName, city }) {
      if (rows.some((r) => r.email === email)) throw new ApiError('EMAIL_TAKEN');
      const user = { userId: 101 + rows.length, email, passwordHash, fullName, city, role: 'customer',
        createdAt: new Date().toISOString() };
      rows.push(user);
      return user;
    },
    async findByEmail(email) { return rows.find((r) => r.email === email.toLowerCase()) || null; },
    async findById(id) { return rows.find((r) => r.userId === id) || null; },
  };
}

describe('auth endpoints', () => {
  let server;
  let base;
  const users = memoryUsers();
  const tokens = createTokenService({ secret: SECRET, expiresIn: '1h' });

  before(async () => {
    const app = createApp({ users, tokens, bcryptRounds: 4, logger: { error() {} } });
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((r) => server.close(r)));

  async function call(method, path, body, token) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(base + path, {
      method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  const reg = { email: 'Ayesha@Example.com', password: 'S3cure-pass', fullName: 'Ayesha Khan', city: 'Lahore' };

  test('register creates a customer with a bcrypt hash', async () => {
    const res = await call('POST', '/api/v1/auth/register', reg);
    assert.equal(res.status, 201);
    assert.deepEqual(res.body, { userId: 101, email: 'ayesha@example.com', role: 'customer' });
    const stored = users.rows[0];
    assert.notEqual(stored.passwordHash, reg.password);
    assert.match(stored.passwordHash, /^\$2[aby]\$/);
    assert.ok(await bcrypt.compare(reg.password, stored.passwordHash));
  });

  test('register accepts `name` alias on /api/auth', async () => {
    const res = await call('POST', '/api/auth/register', { email: 'test@example.com', password: 'password123', name: 'Test User' });
    assert.equal(res.status, 201);
    assert.equal(users.rows[1].fullName, 'Test User');
  });

  test('duplicate email returns 409 EMAIL_TAKEN', async () => {
    const res = await call('POST', '/api/v1/auth/register', reg);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'EMAIL_TAKEN');
  });

  test('invalid register input returns 400 VALIDATION_ERROR', async () => {
    for (const body of [
      { ...reg, email: 'nope' },
      { ...reg, email: 'x@y.com', password: 'short' },
      { ...reg, email: 'x@y.com', fullName: '' },
      { email: 'x@y.com', password: 'longenough' },
      [],
    ]) {
      const res = await call('POST', '/api/v1/auth/register', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    }
    const bad = await call('POST', '/api/v1/auth/register', '{not json');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  });

  test('login returns a JWT with user id and expiry', async () => {
    const res = await call('POST', '/api/v1/auth/login', { email: reg.email, password: reg.password });
    assert.equal(res.status, 200);
    assert.equal(res.body.expiresIn, 3600);
    assert.deepEqual(res.body.user, { userId: 101, role: 'customer' });
    const claims = jwt.verify(res.body.token, SECRET);
    assert.equal(claims.sub, '101');
    assert.equal(claims.exp - claims.iat, 3600);
  });

  test('wrong credentials return 401 with a generic message', async () => {
    const wrongPw = await call('POST', '/api/v1/auth/login', { email: reg.email, password: 'wrong-password' });
    const noUser = await call('POST', '/api/v1/auth/login', { email: 'ghost@example.com', password: 'whatever1' });
    for (const res of [wrongPw, noUser]) {
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHENTICATED');
    }
    assert.equal(wrongPw.body.error.message, noUser.body.error.message);
    const missing = await call('POST', '/api/v1/auth/login', { email: reg.email });
    assert.equal(missing.status, 400);
  });

  test('me requires a valid token and returns the profile', async () => {
    assert.equal((await call('GET', '/api/v1/auth/me')).status, 401);
    assert.equal((await call('GET', '/api/v1/auth/me', undefined, 'garbage')).status, 401);
    const forged = jwt.sign({ sub: '101', role: 'admin', jti: 'x' }, 'other-secret');
    assert.equal((await call('GET', '/api/v1/auth/me', undefined, forged)).status, 401);
    const expired = jwt.sign({ sub: '101', jti: 'y' }, SECRET, { expiresIn: -10 });
    assert.equal((await call('GET', '/api/v1/auth/me', undefined, expired)).status, 401);

    const { body } = await call('POST', '/api/v1/auth/login', { email: reg.email, password: reg.password });
    const me = await call('GET', '/api/v1/auth/me', undefined, body.token);
    assert.equal(me.status, 200);
    assert.equal(me.body.userId, 101);
    assert.equal(me.body.email, 'ayesha@example.com');
    assert.equal(me.body.fullName, 'Ayesha Khan');
    assert.equal(me.body.passwordHash, undefined);
  });

  test('logout revokes the token', async () => {
    const { body } = await call('POST', '/api/v1/auth/login', { email: reg.email, password: reg.password });
    assert.equal((await call('POST', '/api/v1/auth/logout', undefined, body.token)).status, 204);
    const after = await call('GET', '/api/v1/auth/me', undefined, body.token);
    assert.equal(after.status, 401);
    assert.equal((await call('POST', '/api/v1/auth/logout', undefined, body.token)).status, 401);
    const fresh = await call('POST', '/api/v1/auth/login', { email: reg.email, password: reg.password });
    assert.equal((await call('GET', '/api/v1/auth/me', undefined, fresh.body.token)).status, 200);
  });

  test('unknown route returns 404 NOT_FOUND', async () => {
    const res = await call('GET', '/api/v1/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });
});

describe('auth endpoints when the users repo throws a plain Error', () => {
  let server;
  let base;
  const boom = async () => { throw new Error('connection reset'); };
  const users = { create: boom, findByEmail: boom, findById: boom };
  const tokens = createTokenService({ secret: SECRET, expiresIn: '1h' });

  before(async () => {
    const app = createApp({ users, tokens, bcryptRounds: 4, logger: { error() {} } });
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((r) => server.close(r)));

  test('returns 500 with the contract INTERNAL code', async () => {
    for (const [path, body] of [
      ['/api/v1/auth/register', { email: 'x@example.com', password: 'S3cure-pass', fullName: 'X Y', city: 'Lahore' }],
      ['/api/v1/auth/login', { email: 'x@example.com', password: 'S3cure-pass' }],
    ]) {
      const res = await fetch(base + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(res.status, 500, path);
      const json = await res.json();
      assert.deepEqual(json, { error: { code: 'INTERNAL', message: 'Internal server error.' } });
    }
  });
});

describe('users repository (mocked pool)', () => {
  test('maps unique violation to EMAIL_TAKEN and uses parameters', async () => {
    const calls = [];
    const pool = { query: async (sql, params) => { calls.push({ sql, params }); throw Object.assign(new Error('dup'), { code: '23505' }); } };
    const repo = createUsersRepo(pool);
    await assert.rejects(repo.create({ email: 'a@b.co', passwordHash: 'h', fullName: 'A', city: null }),
      (e) => e instanceof ApiError && e.code === 'EMAIL_TAKEN');
    assert.deepEqual(calls[0].params, ['a@b.co', 'h', 'A', null]);
  });

  test('maps connection failures to DB_UNAVAILABLE', async () => {
    const pool = { query: async () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); } };
    await assert.rejects(createUsersRepo(pool).findByEmail('a@b.co'),
      (e) => e instanceof ApiError && e.code === 'DB_UNAVAILABLE' && e.status === 503);
  });

  test('maps rows to camelCase users', async () => {
    const pool = { query: async () => ({ rows: [{ user_id: 7, email: 'a@b.co', full_name: 'A', role: 'admin',
      city: null, created_at: new Date(0), password_hash: 'h' }] }) };
    const user = await createUsersRepo(pool).findById(7);
    assert.deepEqual(user, { userId: 7, email: 'a@b.co', fullName: 'A', role: 'admin', city: null,
      createdAt: '1970-01-01T00:00:00.000Z', passwordHash: 'h' });
  });
});
