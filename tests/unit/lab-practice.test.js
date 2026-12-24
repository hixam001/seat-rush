'use strict';

// Structural checks for the lab_practice solved-query files (docs/LAB_MAPPING.md).
// Running the queries against real databases is done by npm run lab:verify:postgres / lab:verify:mongo.

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const PG_DIR = path.join(ROOT, 'db', 'postgres', 'lab_practice');
const MONGO_DIR = path.join(ROOT, 'db', 'mongo', 'lab_practice');
const pad = (n) => String(n).padStart(2, '0');
const labFile = (dir, n, ext) => fs.readdirSync(dir).find((f) => f.startsWith(`02_lab${pad(n)}_`) && f.endsWith(ext));

function assertExercises(file, prefix) {
  const text = fs.readFileSync(file, 'utf8');
  const exercises = text.match(new RegExp(`^\\s*${prefix} Exercise \\d+\\.\\d+$`, 'gm')) || [];
  const manual = text.match(new RegExp(`^\\s*${prefix} Manual: .+`, 'gm')) || [];
  const explain = text.match(new RegExp(`^\\s*${prefix} Explain: .+`, 'gm')) || [];
  assert.ok(exercises.length >= 4, `${path.basename(file)} has at least 4 exercises`);
  assert.equal(manual.length, exercises.length, `${path.basename(file)}: one Manual line per exercise`);
  assert.equal(explain.length, exercises.length, `${path.basename(file)}: one Explain line per exercise`);
}

test('PostgreSQL setup creates the lab_practice schema and every lab table', () => {
  const sql = fs.readFileSync(path.join(PG_DIR, '01_setup.sql'), 'utf8');
  assert.match(sql, /CREATE SCHEMA lab_practice/);
  for (const t of ['departments', 'employees', 'projects', 'employee_audit', 'salary_history',
    'students', 'customers', 'products', 'orders', 'order_items']) {
    assert.match(sql, new RegExp(`CREATE TABLE ${t} \\(`), `table ${t}`);
  }
});

test('MongoDB seed loads every lab collection into lab_practice', () => {
  const js = fs.readFileSync(path.join(MONGO_DIR, '01_seed.mongosh.js'), 'utf8');
  assert.match(js, /getSiblingDB\('lab_practice'\)/);
  for (const c of ['students', 'posts', 'categories', 'products', 'authors', 'books', 'members',
    'orders', 'employees', 'departments', 'projects', 'users', 'reviews']) {
    assert.match(js, new RegExp(`lab\\.${c}\\.insertMany`), `collection ${c}`);
  }
});

for (let n = 1; n <= 13; n += 1) {
  test(`Lab ${n} has a solved PostgreSQL file with Manual/Explain per exercise and a final ROLLBACK`, () => {
    const f = labFile(PG_DIR, n, '.sql');
    assert.ok(f, `db/postgres/lab_practice/02_lab${pad(n)}_*.sql exists`);
    assertExercises(path.join(PG_DIR, f), '--');
    assert.match(fs.readFileSync(path.join(PG_DIR, f), 'utf8'), /^ROLLBACK;\s*$/m);
  });
}

for (let n = 7; n <= 13; n += 1) {
  test(`Lab ${n} has a solved MongoDB file with Manual/Explain per exercise`, () => {
    const f = labFile(MONGO_DIR, n, '.js');
    assert.ok(f, `db/mongo/lab_practice/02_lab${pad(n)}_*.js exists`);
    assertExercises(path.join(MONGO_DIR, f), '//');
  });
}

test('package.json exposes the lab seed and verify scripts', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const s of ['lab:seed:postgres', 'lab:seed:mongo', 'lab:verify:postgres', 'lab:verify:mongo']) {
    assert.ok(scripts[s], s);
  }
});
