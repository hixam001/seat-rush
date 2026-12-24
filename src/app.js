'use strict';

/**
 * Express application factory and process entry point.
 * Routes are mounted under /api/v1 (contract base path) and /api (alias).
 */

const express = require('express');
const { createAuthRouter } = require('./routes/auth');
const { notFound, errorHandler } = require('./middleware/errors');

/**
 * @param {object} deps
 * @param {object} deps.users   users repository (create, findByEmail, findById)
 * @param {object} deps.tokens  token service (sign, verify, revoke)
 * @param {number} [deps.bcryptRounds]
 * @param {object} [deps.logger]
 */
function createApp({ users, tokens, bcryptRounds, logger } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  const auth = createAuthRouter({ users, tokens, bcryptRounds });
  app.use('/api/v1/auth', auth);
  app.use('/api/auth', auth);

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}

function main() {
  const { config } = require('./config');
  const { defaultLogger } = require('./utils/logger');
  const { createPool } = require('./db/postgres');
  const { createUsersRepo } = require('./repositories/users');
  const { createTokenService } = require('./auth/tokens');

  const pool = createPool(config);
  pool.on('error', (err) => defaultLogger.error('pg pool error', { err: err.message }));
  const app = createApp({
    users: createUsersRepo(pool),
    tokens: createTokenService({ secret: config.JWT_SECRET, expiresIn: config.JWT_EXPIRES_IN }),
    logger: defaultLogger,
  });
  app.listen(config.PORT, () => defaultLogger.info('SeatRush API listening', { port: config.PORT }));
}

if (require.main === module) main();

module.exports = { createApp };
