'use strict';

/**
 * MongoDB setup for SeatRush: collections with $jsonSchema validation,
 * indexes, seed data (`seatrush`) and lab practice datasets (`lab_practice`).
 *
 * Usage:
 *   node db/mongo/setup.js               # schema + indexes + full seed + lab data
 *   node db/mongo/setup.js --no-seed     # schema + indexes only (keeps data)
 *   node db/mongo/setup.js --lab-only    # rebuild lab_practice only
 *   node db/mongo/setup.js --scale=0.1   # smaller seed (also MONGO_SEED_SCALE)
 *
 * Env: MONGO_URI (default mongodb://localhost:27017), MONGO_DB (default
 * seatrush), MONGO_LAB_DB (default lab_practice). Seeding drops and recreates
 * the seatrush collections, so re-running always gives the same data.
 */

const path = require('node:path');
const { MongoClient } = require('mongodb');
const { COLLECTIONS, ensureCollections } = require('./collections');
const { seedSeatrush } = require('./seed');
const { seedLabPractice } = require('./lab_practice/01_seed');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

function parseArgs(argv, env = process.env) {
  const opts = {
    uri: env.MONGO_URI || 'mongodb://localhost:27017',
    dbName: env.MONGO_DB || 'seatrush',
    labDbName: env.MONGO_LAB_DB || 'lab_practice',
    scale: Number(env.MONGO_SEED_SCALE || 1),
    seed: true,
    lab: true,
    main: true,
  };
  for (const arg of argv) {
    if (arg === '--no-seed') opts.seed = false;
    else if (arg === '--no-lab') opts.lab = false;
    else if (arg === '--lab-only') opts.main = false;
    else if (arg.startsWith('--scale=')) opts.scale = Number(arg.slice(8));
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(opts.scale) || opts.scale <= 0 || opts.scale > 1) {
    throw new Error(`Seed scale must be in (0, 1] (got ${opts.scale})`);
  }
  return opts;
}

/**
 * Run the setup against an already connected client.
 *
 * @param {import('mongodb').MongoClient} client
 * @param {{dbName?: string, labDbName?: string, scale?: number, seed?: boolean, lab?: boolean, main?: boolean, now?: Date}} [options]
 * @returns {Promise<{seatrush?: object, lab_practice?: object}>} inserted counts
 */
async function setup(client, options = {}) {
  const { dbName = 'seatrush', labDbName = 'lab_practice', scale = 1, seed = true, lab = true, main = true, now } = options;
  const result = {};
  if (main) {
    const db = client.db(dbName);
    if (seed) {
      const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
      for (const name of Object.keys(COLLECTIONS)) {
        if (names.has(name)) await db.collection(name).drop();
      }
    }
    await ensureCollections(db);
    if (seed) result.seatrush = await seedSeatrush(db, { scale, now });
  }
  if (lab && seed) result.lab_practice = await seedLabPractice(client.db(labDbName));
  return result;
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const client = new MongoClient(opts.uri, { serverSelectionTimeoutMS: 5000 });
  const started = Date.now();
  try {
    await client.connect();
    const result = await setup(client, opts);
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    process.stdout.write(`MongoDB setup complete in ${secs}s\n${JSON.stringify(result, null, 2)}\n`);
    return result;
  } finally {
    await client.close();
  }
}

module.exports = { setup, main, parseArgs };

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`MongoDB setup failed: ${err.message}\n`);
    process.exitCode = 1;
  });
}
