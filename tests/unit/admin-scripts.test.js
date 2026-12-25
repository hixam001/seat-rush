'use strict';

// The scripts that create schema objects or fixture rows must connect as the admin setup user
// (SEATRUSH_SETUP_PG_USER, default postgres), never as the app role from .env (PG_USER=seatrush_app).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { adminConfig } = require('../../scripts/load/lib');

const APP = { PG_HOST: 'db', PG_PORT: 5433, PG_USER: 'seatrush_app', PG_PASSWORD: 'app', PG_DATABASE: 'x', MONGO_DB: 'm' };

test('adminConfig swaps the app role for SEATRUSH_SETUP_PG_USER and PGPASSWORD', () => {
  const c = adminConfig(APP, { SEATRUSH_SETUP_PG_USER: 'boss', PGPASSWORD: 'secret' });
  assert.deepEqual(c, { ...APP, PG_USER: 'boss', PG_PASSWORD: 'secret' });
  assert.equal(APP.PG_USER, 'seatrush_app', 'input is not mutated');
});

test('adminConfig defaults to postgres and leaves the password to ~/.pgpass', () => {
  const c = adminConfig(APP, {});
  assert.equal(c.PG_USER, 'postgres');
  assert.equal(c.PG_PASSWORD, undefined);
  assert.equal(c.PG_HOST, 'db');
  assert.equal(c.PG_DATABASE, 'x');
});

/** Run a copy of scripts/lab-postgres.sh in a temp tree with a fake psql that records its connection. */
function runLabSeed(extraEnv) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seatrush-lab-'));
  try {
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.mkdirSync(path.join(root, 'db', 'postgres', 'lab_practice'), { recursive: true });
    fs.mkdirSync(path.join(root, 'bin'));
    fs.copyFileSync(path.join(__dirname, '..', '..', 'scripts', 'lab-postgres.sh'), path.join(root, 'scripts', 'lab-postgres.sh'));
    fs.writeFileSync(path.join(root, 'db', 'postgres', 'lab_practice', '01_setup.sql'), 'SELECT 1;\n');
    fs.writeFileSync(path.join(root, '.env'), 'PG_USER=seatrush_app\nPG_PASSWORD=app\nPG_DATABASE=scratch_lab\n');
    const out = path.join(root, 'psql.out');
    fs.writeFileSync(path.join(root, 'bin', 'psql'),
      `#!/usr/bin/env bash\necho "$PGUSER|\${PGPASSWORD:-}|$PGDATABASE" > "${out}"\n`, { mode: 0o755 });
    const env = { PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, HOME: root, ...extraEnv };
    execFileSync('bash', [path.join(root, 'scripts', 'lab-postgres.sh'), 'seed'], { env, stdio: 'pipe' });
    const [user, password, database] = fs.readFileSync(out, 'utf8').trim().split('|');
    return { user, password, database };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('lab-postgres.sh ignores PG_USER/PG_PASSWORD from .env and uses the admin user', () => {
  assert.deepEqual(runLabSeed({ PGPASSWORD: 'adminpw' }), { user: 'postgres', password: 'adminpw', database: 'scratch_lab' });
  assert.deepEqual(runLabSeed({ SEATRUSH_SETUP_PG_USER: 'boss' }), { user: 'boss', password: '', database: 'scratch_lab' });
});

test('lab-postgres.sh prefers LAB_PG_USER and LAB_PG_PASSWORD', () => {
  assert.deepEqual(runLabSeed({ SEATRUSH_SETUP_PG_USER: 'boss', PGPASSWORD: 'a', LAB_PG_USER: 'lab', LAB_PG_PASSWORD: 'b' }),
    { user: 'lab', password: 'b', database: 'scratch_lab' });
});
