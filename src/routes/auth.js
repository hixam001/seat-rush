'use strict';

/**
 * Auth endpoints (docs/02_API_CONTRACT.md, Auth section):
 *   POST /auth/register  (public)  201 { userId, email, role }
 *   POST /auth/login     (public)  200 { token, expiresIn, user: { userId, role } }
 *   POST /auth/logout    (auth)    204, revokes the presented token
 *   GET  /auth/me        (auth)    200 user profile
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const { ApiError } = require('../errors/codes');
const { validateRegister, validateLogin } = require('../auth/validation');
const { requireAuth } = require('../middleware/auth');

const DEFAULT_ROUNDS = 10;
// Compared against when the email is unknown so response time does not reveal it.
const DUMMY_HASH = bcrypt.hashSync('seatrush-dummy-password', 4);

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function createAuthRouter({ users, tokens, bcryptRounds = DEFAULT_ROUNDS }) {
  const router = express.Router();
  const authed = requireAuth(tokens);

  router.post('/register', wrap(async (req, res) => {
    const input = validateRegister(req.body);
    const passwordHash = await bcrypt.hash(input.password, bcryptRounds);
    const user = await users.create({
      email: input.email,
      passwordHash,
      fullName: input.fullName,
      city: input.city,
    });
    res.status(201).json({ userId: user.userId, email: user.email, role: user.role });
  }));

  router.post('/login', wrap(async (req, res) => {
    const { email, password } = validateLogin(req.body);
    const user = await users.findByEmail(email);
    const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
    if (!user || !ok) throw new ApiError('UNAUTHENTICATED', 'Invalid email or password.');
    const { token, expiresIn } = tokens.sign(user);
    res.status(200).json({ token, expiresIn, user: { userId: user.userId, role: user.role } });
  }));

  router.post('/logout', authed, (req, res) => {
    tokens.revoke(req.auth);
    res.status(204).end();
  });

  router.get('/me', authed, wrap(async (req, res) => {
    const user = await users.findById(req.auth.userId);
    if (!user) throw new ApiError('UNAUTHENTICATED', 'Account no longer exists.');
    res.status(200).json({
      userId: user.userId,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      city: user.city,
      createdAt: user.createdAt,
    });
  }));

  return router;
}

module.exports = { createAuthRouter };
