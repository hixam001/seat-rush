'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../../web/components/table.mjs');

const columns = [
  { key: 'seat', label: 'Seat' },
  { key: 'price', label: 'Price', numeric: true },
];
const rows = [{ seat: 'A-1', price: '2,500' }, { seat: 'A-2', price: '2,600' }];

test('Table: caption names the table and the scroll region', async () => {
  const { Table } = await load();
  const html = Table({ id: 'seats', caption: 'Available seats', columns, rows });
  assert.match(html, /<caption id="seats-caption">Available seats<\/caption>/);
  assert.match(html, /^<div class="table-wrap" role="region" tabindex="0" aria-labelledby="seats-caption">/);
});

test('Table: without an id the scroll region is labelled by the caption text', async () => {
  const { Table } = await load();
  const html = Table({ caption: 'Seats', columns, rows });
  assert.match(html, /aria-label="Seats"/);
  assert.ok(!html.includes('aria-labelledby'));
});

test('Table: column headers are th with scope="col"', async () => {
  const { Table } = await load();
  const html = Table({ id: 't', caption: 'C', columns, rows });
  const head = html.match(/<thead>(.*)<\/thead>/)[1];
  assert.deepEqual(head.match(/<th[^>]*>[^<]*<\/th>/g), ['<th scope="col">Seat</th>', '<th scope="col" class="num">Price</th>']);
});

test('Table: row header column uses th scope="row", other cells use td', async () => {
  const { Table } = await load();
  const html = Table({ id: 't', caption: 'C', columns, rows, rowHeaderKey: 'seat' });
  const body = html.match(/<tbody>(.*)<\/tbody>/)[1];
  assert.equal((body.match(/<tr>/g) || []).length, 2);
  assert.match(body, /<tr><th scope="row">A-1<\/th><td class="num">2,500<\/td><\/tr>/);
});

test('Table: cell content is escaped and a caption is required', async () => {
  const { Table } = await load();
  const html = Table({ caption: 'C', columns, rows: [{ seat: '<script>', price: '1' }] });
  assert.ok(!html.includes('<script>'));
  assert.throws(() => Table({ columns, rows }), /caption/);
});
