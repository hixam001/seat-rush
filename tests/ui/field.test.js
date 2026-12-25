'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../../web/components/forms.mjs');

function attr(html, tag, name) {
  const el = html.match(new RegExp(`<${tag}\\b[^>]*>`));
  assert.ok(el, `expected a <${tag}> element`);
  const m = el[0].match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1] : null;
}

test('Field: visible label is tied to the input by for/id', async () => {
  const { Field } = await load();
  const html = Field({ id: 'email', label: 'Email', type: 'email' });
  assert.equal(attr(html, 'label', 'for'), 'email');
  assert.equal(attr(html, 'input', 'id'), 'email');
  assert.equal(attr(html, 'input', 'type'), 'email');
  assert.match(html, /<label[^>]*>Email<\/label>/);
  assert.equal(attr(html, 'input', 'aria-describedby'), null);
  assert.equal(attr(html, 'input', 'aria-invalid'), null);
});

test('Field: hint and error are referenced by aria-describedby in order', async () => {
  const { Field } = await load();
  const html = Field({ id: 'pw', label: 'Password', hint: 'At least 8 characters.', error: 'Too short.' });
  assert.equal(attr(html, 'input', 'aria-describedby'), 'pw-hint pw-error');
  assert.equal(attr(html, 'input', 'aria-invalid'), 'true');
  assert.match(html, /<span class="field__hint" id="pw-hint">At least 8 characters\.<\/span>/);
  assert.match(html, /<span class="field__error" id="pw-error">Too short\.<\/span>/);
});

test('Field: hint alone is described without marking the input invalid', async () => {
  const { Field } = await load();
  const html = Field({ id: 'n', label: 'Name', hint: 'Your full name.' });
  assert.equal(attr(html, 'input', 'aria-describedby'), 'n-hint');
  assert.equal(attr(html, 'input', 'aria-invalid'), null);
});

test('Field: label text and values are escaped', async () => {
  const { Field } = await load();
  const html = Field({ id: 'q', label: '<b>Search</b>', value: '"x"' });
  assert.ok(!html.includes('<b>'));
  assert.match(html, /&lt;b&gt;Search&lt;\/b&gt;/);
  assert.equal(attr(html, 'input', 'value'), '&quot;x&quot;');
});

test('Field: refuses to render without a label', async () => {
  const { Field } = await load();
  assert.throws(() => Field({ id: 'x' }), /visible label/);
});

test('Select: label, hint and error wired like Field', async () => {
  const { Select } = await load();
  const html = Select({ id: 'city', label: 'City', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], selected: 'b', error: 'Pick one.' });
  assert.equal(attr(html, 'label', 'for'), 'city');
  assert.equal(attr(html, 'select', 'aria-describedby'), 'city-error');
  assert.match(html, /<option value="b" selected>B<\/option>/);
});

test('ChoiceGroup: fieldset and legend group the options, each with its own label', async () => {
  const { ChoiceGroup } = await load();
  const html = ChoiceGroup({ id: 'm', legend: 'Payment method', type: 'radio', options: [{ value: 'card', label: 'Card' }, { value: 'wallet', label: 'Wallet' }], checked: ['card'], error: 'Choose one.' });
  assert.match(html, /^<fieldset[^>]*aria-describedby="m-error"[^>]*><legend>Payment method<\/legend>/);
  assert.match(html, /<input type="radio" id="m-0" name="m" value="card" checked><label for="m-0">Card<\/label>/);
  assert.match(html, /<label for="m-1">Wallet<\/label>/);
  assert.throws(() => ChoiceGroup({ id: 'z', legend: 'Z', type: 'switch', options: [] }), /Unknown ChoiceGroup type/);
});
