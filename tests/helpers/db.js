'use strict';

/**
 * Database helpers for SeatRush tests.
 *
 * resetPostgres() / resetMongo() restore a clean state between integration
 * tests so tests never leak data into each other. They assume the schema
 * from db/postgres and the collections from db/mongo have already been
 * applied (see docs/SETUP.md: `npm run db:setup` / `npm run db:seed`).
 */

const DEFAULT_PG_SCHEMA = process.env.PG_SCHEMA || 'public';
const DEFAULT_MONGO_DB = process.env.MONGO_DB || 'seatrush';

/**
 * Truncate every table in `schema` (default: public) inside one transaction.
 * Table identifiers come from the pg catalog, never from user input.
 *
 * @param {import('pg').Pool} pool
 * @param {{schema?: string}} [options]
 */
async function resetPostgres(pool, options = {}) {
  const schema = options.schema || DEFAULT_PG_SCHEMA;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT tablename FROM pg_tables WHERE schemaname = $1',
      [schema],
    );
    if (rows.length > 0) {
      const list = rows.map((r) => `"${schema}"."${r.tablename}"`).join(', ');
      await client.query(`TRUNCATE TABLE ${list} CASCADE`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Drop every collection in the test MongoDB database.
 *
 * @param {import('mongodb').MongoClient} client
 * @param {{dbName?: string}} [options]
 */
async function resetMongo(client, options = {}) {
  const dbName = options.dbName || DEFAULT_MONGO_DB;
  const collections = await client.db(dbName).collections();
  await Promise.all(collections.map((c) => c.drop()));
}

/**
 * Reset both databases in parallel. Pass only the handles you opened.
 *
 * @param {{pgPool?: import('pg').Pool, mongoClient?: import('mongodb').MongoClient}} handles
 */
async function resetAll(handles = {}) {
  await Promise.all([
    handles.pgPool ? resetPostgres(handles.pgPool) : Promise.resolve(),
    handles.mongoClient ? resetMongo(handles.mongoClient) : Promise.resolve(),
  ]);
}

module.exports = { resetPostgres, resetMongo, resetAll };