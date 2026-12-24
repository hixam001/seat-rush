'use strict';

/**
 * JWT issue/verify plus an in-memory revocation list used by logout.
 * Tokens carry `sub` (user id), `role`, a unique `jti`, `iat` and `exp`.
 * Revoked jtis are kept only until the token would have expired anyway.
 */

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const ALGORITHM = 'HS256';

function createTokenService({ secret, expiresIn = '1h', now = () => Date.now() } = {}) {
  if (!secret) throw new Error('createTokenService: secret is required');
  const revoked = new Map(); // jti -> exp (seconds)

  function prune() {
    const nowSec = Math.floor(now() / 1000);
    for (const [jti, exp] of revoked) {
      if (exp <= nowSec) revoked.delete(jti);
    }
  }

  return {
    /** Returns { token, expiresIn } where expiresIn is in seconds. */
    sign(user) {
      const token = jwt.sign({ sub: String(user.userId), role: user.role }, secret, {
        algorithm: ALGORITHM,
        expiresIn,
        jwtid: crypto.randomUUID(),
      });
      const decoded = jwt.decode(token);
      return { token, expiresIn: decoded.exp - decoded.iat };
    },

    /** Verify signature, expiry and revocation. Returns claims or null. */
    verify(token) {
      let claims;
      try {
        claims = jwt.verify(token, secret, {
          algorithms: [ALGORITHM],
          clockTimestamp: Math.floor(now() / 1000),
        });
      } catch {
        return null;
      }
      if (!claims || !claims.sub || !claims.jti || revoked.has(claims.jti)) return null;
      const userId = Number(claims.sub);
      if (!Number.isInteger(userId)) return null;
      return { userId, role: claims.role, jti: claims.jti, exp: claims.exp };
    },

    revoke(claims) {
      prune();
      revoked.set(claims.jti, claims.exp);
    },

    isRevoked(jti) {
      return revoked.has(jti);
    },
  };
}

module.exports = { createTokenService };
