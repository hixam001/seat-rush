'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../../web/components/status.mjs');

test('Badge: shows its word and tone class, escapes text', async () => {
  const { Badge } = await load();
  const html = Badge({ label: 'Held <now>', tone: 'warning' });
  assert.match(html, /class="badge badge--warning"/);
  assert.match(html, /Held &lt;now&gt;/);
  assert.doesNotMatch(html, /badge__dot/);
});

test('Badge: live dot is hidden from assistive technology', async () => {
  const { Badge } = await load();
  assert.match(Badge({ label: 'On sale', tone: 'success', live: true }), /<span class="badge__dot" aria-hidden="true"><\/span>On sale/);
});

test('Badge: rejects a missing label and an unknown tone', async () => {
  const { Badge } = await load();
  assert.throws(() => Badge({ label: '' }), /visible label/);
  assert.throws(() => Badge({ label: 'Sold', tone: 'grey' }), /Unknown Badge tone/);
});
