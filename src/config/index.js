'use strict';

/**
 * Central configuration for SeatRush.
 *
 * Reads environment variables (via dotenv from the project root) and
 * validates them at load time. A missing REQUIRED variable or a malformed
 * value throws immediately, so misconfiguration is never silent.
 *
 * Canonical key list: docs/ARCHITECTURE.md section 9 ("Configuration")
 * and .env.example. Defaults follow the documented contract:
 *   - PORT 3000, PG_PORT 5432, PG_DATABASE seatrush, MONGO_DB seatrush
 *   - JWT 1 hour (JWT_EXPIRES_IN)
 */

const path = require('node:path');

// Load .env from the project root before reading process.env.
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const DEFAULTS = Object.freeze({
  PORT: '3000',
  NODE_ENV: 'development',
  PG_HOST: 'localhost',
  PG_PORT: '5432',
  PG_DATABASE: 'seatrush',
  PG_POOL_MAX: '10',
  MONGO_DB: 'seatrush',
  JWT_EXPIRES_IN: '1h',
  HOLD_MINUTES: '10',
  MAX_SEATS_PER_BOOKING: '6',
  DEMO_MODE: 'false',
  PAYMENT_FAILURE_RATE: '0',
  OUTBOX_POLL_MS: '500',
});

// Secrets and connection identities must always be supplied explicitly.
const REQUIRED = Object.freeze(['PG_USER', 'PG_PASSWORD', 'MONGO_URI', 'JWT_SECRET']);

function rawValue(envVars, name) {
  const raw = envVars[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULTS[name];
  }
  return String(raw).trim();
}

function toInt(problems, name, envVars) {
  const value = rawValue(envVars, name);
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    problems.push(`${name} must be an integer (got "${value}")`);
    return undefined;
  }
  return parsed;
}

function toNumber(problems, name, envVars) {
  const value = rawValue(envVars, name);
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    problems.push(`${name} must be a number (got "${value}")`);
    return undefined;
  }
  return parsed;
}

function toBool(problems, name, envVars) {
  const value = rawValue(envVars, name).toLowerCase();
  if (value !== 'true' && value !== 'false') {
    problems.push(`${name} must be "true" or "false" (got "${value}")`);
    return undefined;
  }
  return value === 'true';
}

/**
 * Validate an environment-object and return the typed config.
 *
 * @param {Record<string, string|undefined>} envVars - usually `process.env`
 * @returns {object} frozen, typed configuration
 * @throws {Error} listing every invalid or missing variable (not just the first)
 */
function buildConfig(envVars = process.env) {
  const problems = [];

  for (const name of REQUIRED) {
    const value = envVars[name];
    if (value === undefined || value === null || String(value).trim() === '') {
      problems.push(`${name} is required but missing`);
    }
  }

  const port = toInt(problems, 'PORT', envVars);
  if (port !== undefined && (port < 1 || port > 65535)) {
    problems.push(`PORT must be between 1 and 65535 (got ${port})`);
  }

  const pgPort = toInt(problems, 'PG_PORT', envVars);
  if (pgPort !== undefined && (pgPort < 1 || pgPort > 65535)) {
    problems.push(`PG_PORT must be between 1 and 65535 (got ${pgPort})`);
  }

  const pgPoolMax = toInt(problems, 'PG_POOL_MAX', envVars);
  if (pgPoolMax !== undefined && pgPoolMax < 1) {
    problems.push(`PG_POOL_MAX must be >= 1 (got ${pgPoolMax})`);
  }

  const holdMinutes = toInt(problems, 'HOLD_MINUTES', envVars);
  if (holdMinutes !== undefined && holdMinutes < 1) {
    problems.push(`HOLD_MINUTES must be >= 1 (got ${holdMinutes})`);
  }

  const maxSeats = toInt(problems, 'MAX_SEATS_PER_BOOKING', envVars);
  if (maxSeats !== undefined && maxSeats < 1) {
    problems.push(`MAX_SEATS_PER_BOOKING must be >= 1 (got ${maxSeats})`);
  }

  const failureRate = toNumber(problems, 'PAYMENT_FAILURE_RATE', envVars);
  if (failureRate !== undefined && (failureRate < 0 || failureRate > 1)) {
    problems.push(`PAYMENT_FAILURE_RATE must be between 0 and 1 (got ${failureRate})`);
  }

  const outboxPollMs = toInt(problems, 'OUTBOX_POLL_MS', envVars);
  if (outboxPollMs !== undefined && outboxPollMs < 0) {
    problems.push(`OUTBOX_POLL_MS must be >= 0 (got ${outboxPollMs})`);
  }

  const demoMode = toBool(problems, 'DEMO_MODE', envVars);

  const config = {
    PORT: port,
    NODE_ENV: rawValue(envVars, 'NODE_ENV'),
    PG_HOST: rawValue(envVars, 'PG_HOST'),
    PG_PORT: pgPort,
    PG_USER: rawValue(envVars, 'PG_USER'),
    PG_PASSWORD: rawValue(envVars, 'PG_PASSWORD'),
    PG_DATABASE: rawValue(envVars, 'PG_DATABASE'),
    PG_POOL_MAX: pgPoolMax,
    MONGO_URI: rawValue(envVars, 'MONGO_URI'),
    MONGO_DB: rawValue(envVars, 'MONGO_DB'),
    JWT_SECRET: rawValue(envVars, 'JWT_SECRET'),
    JWT_EXPIRES_IN: rawValue(envVars, 'JWT_EXPIRES_IN'),
    HOLD_MINUTES: holdMinutes,
    MAX_SEATS_PER_BOOKING: maxSeats,
    DEMO_MODE: demoMode,
    PAYMENT_FAILURE_RATE: failureRate,
    OUTBOX_POLL_MS: outboxPollMs,
  };

  if (problems.length > 0) {
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }

  return Object.freeze(config);
}

// Validate the real environment once at require time.
const config = buildConfig(process.env);

module.exports = { config, buildConfig, DEFAULTS, REQUIRED };