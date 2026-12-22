'use strict';

/**
 * Test harness entry point for SeatRush.
 *
 * Provides database connection helpers for integration tests (see
 * docs/04_TEST_PLAN.md: Node's built-in runner `node --test` against a
 * test database). Tests that do NOT need a database import nothing from
 * here — keep unit tests dependency-free.
 *
 * Connection details come from SEATRUSH_TEST_* environment variables and
 * fall back to the regular PG_* / MONGO_URI values. If no test database is
 * reachable, call hasTestDatabase() and skip the test rather than failing.
 */

const { Pool } = require('pg');
const { MongoClient } = require('mongodb');

function pgConnectionOptions() {
  return {
    host: process.env.SEATRUSH_TEST_PG_HOST || process.env.PG_HOST || 'localhost',
    port: Number(process.env.SEATRUSH_TEST_PG_PORT || process.env.PG_PORT || 5432),
    user: process.env.SEATRUSH_TEST_PG_USER || process.env.PG_USER,
    password: process.env.SEATRUSH_TEST_PG_PASSWORD || process.env.PG_PASSWORD,
    database: process.env.SEATRUSH_TEST_PG_DATABASE || process.env.PG_DATABASE || 'seatrush_test',
  };
}

function mongoConnectionUri() {
  return process.env.SEATRUSH_TEST_MONGO_URI || process.env.MONGO_URI || null;
}

/** True when both a PostgreSQL user and a Mongo URI are configured. */
function hasTestDatabase() {
  return Boolean(pgConnectionOptions().user && mongoConnectionUri());
}

/** Create a pg Pool for the test database and fail fast if unreachable. */
async function connectPostgres() {
  const pool = new Pool(pgConnectionOptions());
  await pool.query('SELECT 1');
  return pool;
}

/** Create a MongoDB client for the test database and fail fast if unreachable. */
async function connectMongo() {
  const uri = mongoConnectionUri();
  if (!uri) {
    throw new Error('No test MongoDB URI configured (SEATRUSH_TEST_MONGO_URI or MONGO_URI)');
  }
  const client = new MongoClient(uri);
  await client.connect();
  return client;
}

/** Close every handle returned by connectPostgres()/connectMongo(). */
async function disconnectAll(handles = {}) {
  await Promise.allSettled([
    handles.pgPool && handles.pgPool.end(),
    handles.mongoClient && handles.mongoClient.close(),
  ]);
}

module.exports = {
  connectPostgres,
  connectMongo,
  disconnectAll,
  hasTestDatabase,
  pgConnectionOptions,
  mongoConnectionUri,
};