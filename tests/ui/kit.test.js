'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createKitApp, WEB_ROOT } = require('../../scripts/ui-kit-server');

test('components.css takes every colour, size and spacing value from tokens', () => {
  const css = fs.readFileSync(path.join(WEB_ROOT, 'styles', 'components.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@media[^{]*\{/g, '@media{');
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g), null, 'no hex colours');
  assert.deepEqual(css.match(/\brgba?\(/g), null, 'no rgb colours');
  assert.deepEqual(css.match(/\b\d*\.?\d+(px|rem|em|ms)\b/g), null, 'no raw lengths or durations');
});

test('tokens.css defines light and dark values together', () => {
  const css = fs.readFileSync(path.join(WEB_ROOT, 'styles', 'tokens.css'), 'utf8');
  const colours = css.match(/--color-[\w-]+:[^;]+;/g);
  assert.ok(colours.length >= 10);
  for (const decl of colours) assert.match(decl, /light-dark\(/, decl);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test('kit server serves the page and its modules as JavaScript', async (t) => {
  const server = createKitApp().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(`${base}/kit/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<html lang="en">/);
  const mod = await fetch(`${base}/kit/kit.mjs`);
  assert.equal(mod.status, 200);
  assert.match(mod.headers.get('content-type'), /javascript/);
});
