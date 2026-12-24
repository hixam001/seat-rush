'use strict';

/**
 * requireAuth: reads `Authorization: Bearer <JWT>`, verifies it and sets
 * req.auth = { userId, role, jti, exp }. Otherwise 401 UNAUTHENTICATED.
 */

const { ApiError } = require('../errors/codes');

function requireAuth(tokens) {
  return function authMiddleware(req, _res, next) {
    const header = req.get('authorization') || '';
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const claims = match ? tokens.verify(match[1]) : null;
    if (!claims) return next(new ApiError('UNAUTHENTICATED', 'Missing, invalid or expired token.'));
    req.auth = claims;
    return next();
  };
}

module.exports = { requireAuth };
