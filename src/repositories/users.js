'use strict';

/**
 * User persistence (PostgreSQL `seatrush.users`). Parameterized queries only.
 * Errors that mean "database unreachable" are mapped to DB_UNAVAILABLE.
 */

const { ApiError } = require('../errors/codes');

const UNIQUE_VIOLATION = '23505';
const PUBLIC_COLUMNS = 'user_id, email, full_name, role, city, created_at';

function isConnectionError(err) {
  if (!err) return false;
  if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', '57P01', '57P03'].includes(err.code)) {
    return true;
  }
  // 08xxx connection exceptions, 28xxx bad credentials/role, 3D000 unknown database.
  return typeof err.code === 'string' && (/^(08|28)/.test(err.code) || err.code === '3D000');
}

function mapError(err) {
  if (err instanceof ApiError) return err;
  if (isConnectionError(err)) return new ApiError('DB_UNAVAILABLE');
  return err;
}

function toUser(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    city: row.city,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    passwordHash: row.password_hash,
  };
}

function createUsersRepo(pool) {
  async function run(sql, params) {
    try {
      return await pool.query(sql, params);
    } catch (err) {
      throw mapError(err);
    }
  }

  return {
    /** Insert a customer. Throws EMAIL_TAKEN on duplicate email. */
    async create({ email, passwordHash, fullName, city }) {
      try {
        const { rows } = await run(
          `INSERT INTO users (email, password_hash, full_name, role, city)
           VALUES ($1, $2, $3, 'customer', $4) RETURNING ${PUBLIC_COLUMNS}`,
          [email, passwordHash, fullName, city],
        );
        return toUser(rows[0]);
      } catch (err) {
        if (err && err.code === UNIQUE_VIOLATION) throw new ApiError('EMAIL_TAKEN');
        throw err;
      }
    },

    async findByEmail(email) {
      const { rows } = await run(
        `SELECT ${PUBLIC_COLUMNS}, password_hash FROM users WHERE lower(email) = lower($1)`,
        [email],
      );
      return toUser(rows[0]);
    },

    async findById(userId) {
      const { rows } = await run(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE user_id = $1`, [userId]);
      return toUser(rows[0]);
    },
  };
}

module.exports = { createUsersRepo, isConnectionError };
