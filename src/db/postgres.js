'use strict';

/**
 * Lazily-created PostgreSQL pool for the API process.
 * search_path points at the `seatrush` schema (db/postgres/schema.sql).
 */

const { Pool } = require('pg');

function createPool(config) {
  return new Pool({
    host: config.PG_HOST,
    port: config.PG_PORT,
    user: config.PG_USER,
    password: config.PG_PASSWORD,
    database: config.PG_DATABASE,
    max: config.PG_POOL_MAX,
    options: '-c search_path=seatrush,public',
  });
}

module.exports = { createPool };
