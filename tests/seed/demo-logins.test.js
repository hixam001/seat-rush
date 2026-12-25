'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const DEMO = {
  'demo.customer@seatrush.example': 'customer',
  'demo.organizer@seatrush.example': 'organizer',
  'demo.admin@seatrush.example': 'admin',
  'demo.boxoffice@seatrush.example': 'box_office',
};

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}

test('seed.sql demo hashes match the password documented in docs/SETUP.md', () => {
  const seed = read('db/postgres/seed.sql');
  const setup = read('docs/SETUP.md');
  const ids = [];
  for (const [email, role] of Object.entries(DEMO)) {
    const row = new RegExp(`\\((\\d+), '${email.replace(/\./g, '\\.')}', '([^']+)', '[^']*', '(\\w+)'`).exec(seed);
    assert.ok(row, `${email} missing from seed.sql`);
    assert.strictEqual(row[3], role);
    ids.push(Number(row[1]));
    const doc = new RegExp(`\\| ${email.replace(/\./g, '\\.')} \\| (\\S+) \\| ${role} \\|`).exec(setup);
    assert.ok(doc, `${email} not documented in docs/SETUP.md`);
    assert.ok(bcrypt.compareSync(doc[1], row[2]), `hash mismatch for ${email}`);
  }
  const maxGen = Number(/FROM generate_series\(1, (\d+)\) g CROSS JOIN np/.exec(seed)[1]);
  const setval = Number(/'seatrush\.users','user_id'\),(\d+),/.exec(seed)[1]);
  for (const id of ids) assert.ok(id > maxGen && id <= setval, `user_id ${id} out of range`);
  assert.match(seed, /UPDATE events SET organizer_id = 5002 WHERE event_id = 140;/);
  assert.match(read('db/mongo/seed.js'), /140: 5002/);
});

test('demo emails appear only in seed.sql among db/postgres, e2e/harness.js and src/', () => {
  const files = [...walk(path.join(root, 'db/postgres')), path.join(root, 'e2e/harness.js'), ...walk(path.join(root, 'src'))]
    .filter((f) => f !== path.join(root, 'db/postgres/seed.sql') && fs.existsSync(f));
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const email of Object.keys(DEMO)) assert.ok(!text.includes(email), `${email} found in ${f}`);
  }
});
