'use strict';

/**
 * MongoDB client factory for the API process. Connects lazily on first use
 * (the driver auto-connects), so the API can start while Mongo is down and
 * report DB_UNAVAILABLE per request instead.
 */

const { MongoClient } = require('mongodb');

function createMongo(config, options = {}) {
  const client = new MongoClient(config.MONGO_URI, { serverSelectionTimeoutMS: 3000, ...options });
  return { client, db: client.db(config.MONGO_DB) };
}

module.exports = { createMongo };
